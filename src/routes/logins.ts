import { z } from 'zod';
import type { Place } from '../access';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { generateQrSvg } from '../paper/qr';
import { officeAsAWhole } from '../services/businesses';
import { giveLogin, personOf } from '../services/people';
import { mailLogin as mailed } from '../signin/mail-login';
import { pageOf } from '../services/reach';
import { logins, plainLogin, showLogin, type LoginRow } from '../signin/logins';
import {
  authenticatorUri,
  codeMatches,
  hashPassword,
  newAuthenticatorKey,
  passwordMatches,
  passwordProblem,
  stepOf,
  temporaryPassword,
} from '../signin/secrets';

/**
 * Logins (the plan, "People and roles"): the admin gives each person a login with a password to start
 * with, shown once, and can reset it, unlock it or switch it off. Each person changes their own
 * password and sets up their authenticator app. A password is never stored, never shown again and
 * never written in the history.
 */
const noSuchLogin = () => new Refusal(404, 'NOT_FOUND', 'There is no such login.');

/** The place of the person's own sign-in: wherever their first role is. Every role carries `office.me.view`. */
function ownPlace(access: {
  roles: () => readonly { campusId: string; businessId: string | null }[];
}): Place {
  const first = access.roles()[0];
  if (first === undefined)
    throw new Refusal(403, 'NOT_ALLOWED', 'You have no role in the office yet.');
  return { campusId: first.campusId, businessId: first.businessId };
}

async function myLogin(tx: Parameters<typeof logins>[0], userId: string, campusId: string) {
  const row = await logins(tx)
    .where({ user_id: userId, campus_id: campusId })
    .forUpdate()
    .first<LoginRow | undefined>();
  if (row === undefined) {
    throw new Refusal(
      404,
      'NO_LOGIN',
      'You have no login of your own yet. Ask the admin to give you one.',
    );
  }
  return row;
}

const loginName = z
  .string({ error: 'Type the login name.' })
  .transform(plainLogin)
  .pipe(
    z.string().regex(/^[a-z0-9][a-z0-9._@-]{2,79}$/, {
      error:
        'A login name is 3 to 80 small letters, digits, dots, dashes or @, like babu or babu@office.',
    }),
  );

export const LOGIN_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/logins',
    permission: 'office.login.manage',
    kind: 'read',
    input: { query: paged({}) },
    async work({ tx, user, now, query, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const found = logins(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'logins.user_id')
        .where('logins.campus_id', user.campusId);
      const { total, rows } = await pageOf<LoginRow & { person_name: string | null }>(
        found,
        query,
        ['shadow_users.display_name', 'logins.id'],
        ['logins.*', 'shadow_users.display_name as person_name'],
      );
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((row) => showLogin(row, now)),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/logins',
    permission: 'office.login.manage',
    kind: 'act',
    input: {
      body: z.strictObject({
        userId: input.id('Pick the person from the list.'),
        login: loginName,
        mail: z.boolean().optional(),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const person = await personOf(tx, user.campusId, body.userId);
      const given = await giveLogin(tx, user, now, record, person, body.login);
      const made = given.row;
      const shown = showLogin({ ...made, person_name: person.display_name }, now);
      if (body.mail === true) {
        const out = await mailed(
          tx,
          user.campusId,
          person.id,
          made.login,
          given.temporaryPassword,
          false,
        );
        if (out.mailedTo !== null) {
          await record({
            place,
            recordType: 'login',
            recordId: made.id,
            change: { mailedTo: out.mailedTo },
          });
          return { status: 201, body: { ...shown, mailedTo: out.mailedTo } };
        }
        return {
          status: 201,
          body: { ...shown, ...out, temporaryPassword: given.temporaryPassword },
        };
      }
      return {
        status: 201,
        body: {
          ...shown,
          // Shown this once. Hand it over in person; it must be changed at the first sign-in.
          temporaryPassword: given.temporaryPassword,
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/logins/:id/reset',
    permission: 'office.login.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        authenticator: z.boolean({ error: 'Say whether the authenticator is reset too.' }),
        mail: z.boolean().optional(),
      }),
    },
    async work({ tx, user, now, params, body, access, record }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const row = await logins(tx).where('id', params.id).forUpdate().first<LoginRow | undefined>();
      if (row === undefined) throw noSuchLogin();
      if (row.user_id === user.userId) {
        throw new Refusal(
          403,
          'OWN_LOGIN',
          'You cannot reset your own login here. Change your password from "Your sign-in", or ask another admin.',
        );
      }
      const given = temporaryPassword();
      const [done] = await logins(tx)
        .where('id', row.id)
        .update({
          password_hash: await hashPassword(given),
          must_change: true,
          failed: 0,
          locked_until: null,
          password_set_at: now,
          // Batch 21: whoever was signed in with the old password is signed out.
          passes_valid_from: now,
          ...(body.authenticator
            ? { totp_secret: null, totp_pending: null, totp_last_step: null }
            : {}),
          updated_at: tx.fn.now(),
        })
        .returning<LoginRow[]>('*');
      if (done === undefined) throw noSuchLogin();
      await record({
        place,
        recordType: 'login',
        recordId: row.id,
        change: { reset: true, authenticatorReset: body.authenticator },
      });
      if (body.mail === true) {
        const out = await mailed(tx, user.campusId, row.user_id, row.login, given, true);
        if (out.mailedTo !== null) {
          await record({
            place,
            recordType: 'login',
            recordId: row.id,
            change: { mailedTo: out.mailedTo },
          });
          return { status: 200, body: { ...showLogin(done, now), mailedTo: out.mailedTo } };
        }
        return { status: 200, body: { ...showLogin(done, now), ...out, temporaryPassword: given } };
      }
      return { status: 200, body: { ...showLogin(done, now), temporaryPassword: given } };
    },
  }),

  route({
    method: 'post',
    path: '/logins/:id/switch',
    permission: 'office.login.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({ on: z.boolean({ error: 'Say whether the login is on or off.' }) }),
    },
    async work({ tx, user, now, params, body, access, record, unchanged }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const row = await logins(tx).where('id', params.id).forUpdate().first<LoginRow | undefined>();
      if (row === undefined) throw noSuchLogin();
      if (row.user_id === user.userId) {
        throw new Refusal(403, 'OWN_LOGIN', 'You cannot switch off your own login.');
      }
      if (body.on) {
        const person = await personOf(tx, user.campusId, row.user_id);
        if (person.left_at !== null) {
          throw new Refusal(
            409,
            'HAS_LEFT',
            `${person.display_name} has left the office. Bring them back first.`,
          );
        }
      }
      if ((row.off_at === null) === body.on) {
        unchanged();
        return { status: 200, body: showLogin(row, now) };
      }
      const [done] = await logins(tx)
        .where('id', row.id)
        .update(
          body.on
            ? { off_at: null, off_by: null, failed: 0, locked_until: null, updated_at: tx.fn.now() }
            : {
                off_at: now,
                off_by: user.userId,
                // Batch 21: a login switched off ends its passes at once, not when they run out.
                passes_valid_from: now,
                updated_at: tx.fn.now(),
              },
        )
        .returning<LoginRow[]>('*');
      if (done === undefined) throw noSuchLogin();
      await record({
        place,
        recordType: 'login',
        recordId: row.id,
        change: { before: { on: !body.on }, after: { on: body.on } },
      });
      return { status: 200, body: showLogin(done, now) };
    },
  }),

  route({
    method: 'get',
    path: '/me/login',
    permission: 'office.me.view',
    kind: 'read',
    place: 'anywhere',
    async work({ tx, user, now }) {
      const row = await logins(tx)
        .where({ user_id: user.userId, campus_id: user.campusId })
        .first<LoginRow | undefined>();
      return { status: 200, body: row === undefined ? { login: null } : showLogin(row, now) };
    },
  }),

  route({
    method: 'post',
    path: '/me/sign-out',
    permission: 'office.me.view',
    kind: 'act',
    // Batch 21: signing out ends every pass of this person's, on every device, at once.
    async work({ tx, user, now, access, unchanged }) {
      // Anyone signed in may sign themselves out, in whichever role: no role is asked for.
      access.reachIn(user.campusId);
      // Every pass made up to this very second ends (a pass says its time in whole seconds).
      const from = new Date(
        (Math.max(Math.floor(now.getTime() / 1000), user.issuedAt ?? 0) + 1) * 1000,
      );
      const row = await logins(tx)
        .where({ user_id: user.userId, campus_id: user.campusId })
        .first<LoginRow | undefined>();
      if (row !== undefined) {
        await logins(tx)
          .where('id', row.id)
          .update({ passes_valid_from: from, updated_at: tx.fn.now() });
      }
      // Not an act on the office's records: the login's own line says when its passes end.
      unchanged();
      return { status: 200, body: { signedOut: true } };
    },
  }),

  route({
    method: 'post',
    path: '/me/password',
    permission: 'office.me.view',
    kind: 'act',
    input: {
      body: z.strictObject({
        current: z.string({ error: 'Type your password as it is now.' }).max(200),
        next: z.string({ error: 'Type a new password.' }).max(400),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const place = ownPlace(access);
      access.requireAt(place);
      const row = await myLogin(tx, user.userId, user.campusId);
      if (!(await passwordMatches(body.current, row.password_hash))) {
        throw new Refusal(400, 'WRONG_PASSWORD', 'Your password as it is now is not right.');
      }
      const problem =
        passwordProblem(body.next, row.login) ??
        (body.next === body.current
          ? 'Choose a password that is not the one you have now.'
          : undefined);
      if (problem !== undefined) throw new Refusal(400, 'WEAK_PASSWORD', problem);
      await logins(tx)
        .where('id', row.id)
        .update({
          password_hash: await hashPassword(body.next),
          must_change: false,
          password_set_at: now,
          // Batch 21: every other pass ends; the one in this browser was made at this moment or later.
          passes_valid_from: new Date((user.issuedAt ?? Math.floor(now.getTime() / 1000)) * 1000),
          updated_at: tx.fn.now(),
        });
      await record({
        place,
        recordType: 'login',
        recordId: row.id,
        change: { passwordChanged: true },
      });
      return { status: 200, body: { changed: true } };
    },
  }),

  route({
    method: 'post',
    path: '/me/authenticator',
    permission: 'office.me.view',
    kind: 'act',
    async work({ tx, user, now, access, record }) {
      const place = ownPlace(access);
      access.requireAt(place);
      const row = await myLogin(tx, user.userId, user.campusId);
      if (row.totp_secret !== null) {
        throw new Refusal(
          409,
          'ALREADY_ON',
          'Your authenticator is already set up. If you changed your phone, ask the admin to reset it.',
        );
      }
      const key = newAuthenticatorKey();
      const uri = authenticatorUri(key, row.login, "Chairman's Office");
      const qrSvg = await generateQrSvg(uri);
      await logins(tx).where('id', row.id).update({ totp_pending: key, updated_at: tx.fn.now() });
      await record({
        place,
        recordType: 'login',
        recordId: row.id,
        change: { authenticator: 'started' },
      });
      return {
        status: 200,
        body: {
          // Shown to the person setting it up, once, to type into the app. Never written in the history.
          key,
          uri,
          qrSvg,
          at: now.toISOString(),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/me/authenticator/confirm',
    permission: 'office.me.view',
    kind: 'act',
    input: {
      body: z.strictObject({ code: z.string({ error: 'Type the six-digit code.' }).max(20) }),
    },
    async work({ tx, user, now, body, access, record }) {
      const place = ownPlace(access);
      access.requireAt(place);
      const row = await myLogin(tx, user.userId, user.campusId);
      if (row.totp_pending === null) {
        throw new Refusal(409, 'NOT_STARTED', 'Start setting up the authenticator first.');
      }
      const step = codeMatches(row.totp_pending, body.code, now, null);
      if (step === undefined) {
        throw new Refusal(
          400,
          'WRONG_CODE',
          'That code is not right. Check the key was typed exactly, and type the code the app shows now.',
        );
      }
      await logins(tx)
        .where('id', row.id)
        .update({
          totp_secret: row.totp_pending,
          totp_pending: null,
          totp_last_step: Math.max(step, stepOf(now)),
          updated_at: tx.fn.now(),
        });
      await record({
        place,
        recordType: 'login',
        recordId: row.id,
        change: { authenticator: 'on' },
      });
      return { status: 200, body: { authenticator: 'on' } };
    },
  }),
];
