import { randomUUID, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { Clock } from '../clock';
import { parseInput } from '../http/input';
import type { Secret } from '../secret';
import { writeHistory } from '../services/history';
import { plainLogin } from '../signin/logins';
import { hashPassword, passwordProblem } from '../signin/secrets';
import { instanceTable, type Instance } from './instance';
import { setUpOffice } from './office';

/**
 * The first-visit setup page's two addresses (Batch 16). They sit before the pass check: nobody has
 * a pass before the office exists.
 *
 * `GET /setup` says only whether the office is set up. `POST /setup` takes the setup link's token,
 * the organisation's and the office's names and the first admin, who chooses the password here. It
 * works once: after that, the answer is that the office is already set up, and nothing is written.
 */
export interface SetupParts {
  db: Knex;
  clock: Clock;
  /** The token in the setup link. Without it, the office cannot be set up from the app. */
  token?: Secret;
  /** Which office this server serves, once it is set up. */
  instance: () => Promise<Instance | undefined>;
}

const name = (what: string) =>
  z
    .string({ error: `Type the ${what}.` })
    .trim()
    .min(2, { error: `Type the ${what}.` })
    .max(120, { error: `The ${what} is at most 120 letters.` });

const sent = z.strictObject({
  token: z.string({ error: 'Open the setup link you were given.' }).max(200),
  organisation: z.strictObject({ name: name('name of the organisation') }),
  office: z.strictObject({ name: name('name of the office') }),
  admin: z.strictObject({
    name: name('admin’s name'),
    login: z
      .string({ error: 'Type a login name for the admin.' })
      .transform(plainLogin)
      .pipe(
        z.string().regex(/^[a-z0-9][a-z0-9._@-]{2,79}$/, {
          error: 'A login name is 3 to 80 small letters, digits, dots, dashes or @, like sri.',
        }),
      ),
    password: z.string({ error: 'Choose a password.' }).max(400),
  }),
});

const WRONG_LINK = {
  error: 'This setup link is not right. Ask whoever installed the server for the setup link.',
  code: 'WRONG_SETUP_LINK',
};
const ALREADY = {
  error: 'This office is already set up. Sign in instead.',
  code: 'ALREADY_SET_UP',
};

function sameToken(given: string, expected: Secret | undefined): boolean {
  if (expected === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected.reveal());
  return a.length === b.length && timingSafeEqual(a, b);
}

export function setupRouter(parts: SetupParts): Router {
  const router = Router();

  router.get('/', (_req, res, next) => {
    parts
      .instance()
      .then((found) =>
        res.json({ setUp: found !== undefined, officeName: found?.officeName ?? null }),
      )
      .catch(next);
  });

  router.post('/', express.json({ limit: '10kb' }), (req, res, next) => {
    const given = parseInput(sent, req.body);
    const at = parts.clock.now();
    void (async () => {
      if (!sameToken(given.token, parts.token)) return res.status(403).json(WRONG_LINK);
      if ((await parts.instance()) !== undefined) return res.status(409).json(ALREADY);
      const weak = passwordProblem(given.admin.password, given.admin.login);
      if (weak !== undefined) {
        return res.status(400).json({ error: weak, code: 'WEAK_PASSWORD' });
      }
      const orgId = randomUUID();
      const campusId = randomUUID();
      const adminId = randomUUID();
      const done = await parts.db.transaction(async (trx) => {
        // The one row: a second setup at the same moment finds it taken, and writes nothing.
        const claimed = await instanceTable(trx)
          .insert({
            org_id: orgId,
            campus_id: campusId,
            office_name: given.office.name,
            set_up_at: at,
          })
          .onConflict('id')
          .ignore()
          .returning('campus_id');
        if (claimed.length === 0) return undefined;
        const made = await setUpOffice(
          trx,
          {
            organisation: { id: orgId, name: given.organisation.name },
            office: { id: campusId, name: given.office.name },
            people: [
              { id: adminId, name: given.admin.name, admin: true, login: given.admin.login },
            ],
          },
          at,
        );
        // The setup works inside the new office's scope. The admin chose the password here, so it is
        // theirs: nothing to change at first sign-in.
        await trx
          .withSchema('office')
          .table('logins')
          .where({ campus_id: campusId, user_id: adminId })
          .update({
            password_hash: await hashPassword(given.admin.password),
            must_change: false,
            password_set_at: at,
          });
        await writeHistory(trx, {
          orgId,
          place: { campusId, businessId: null },
          at,
          actorId: adminId,
          as: { role: 'admin', assignmentId: made.adminAssignmentId, campusId, businessId: null },
          act: 'office.person.manage',
          recordType: 'office',
          recordId: campusId,
          change: {
            after: {
              organisation: given.organisation.name,
              office: given.office.name,
              firstAdmin: given.admin.name,
              login: made.firstLogin?.login ?? given.admin.login,
            },
          },
        });
        return made;
      });
      if (done === undefined) return res.status(409).json(ALREADY);
      return res.status(201).json({ officeName: given.office.name, login: given.admin.login });
    })().catch(next);
  });

  return router;
}
