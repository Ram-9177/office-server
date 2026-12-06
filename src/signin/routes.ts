import type { KeyObject } from 'node:crypto';
import express, { Router, type Response } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { mintPass } from '../auth';
import type { Clock } from '../clock';
import { inScope } from '../db/scope';
import { parseInput } from '../http/input';
import {
  locked,
  logins,
  logSignIn,
  plainLogin,
  REST_MINUTES,
  TRIES,
  type LoginRow,
} from './logins';
import { codeMatches, hashPassword, NOBODY, passwordMatches, passwordProblem } from './secrets';

/**
 * The office's own sign-in: a login name and a password, and, for whoever set one up, the six-digit
 * code of an authenticator app. It gives a pass like the platform's, signed with the office's key.
 *
 * It sits before the pass check: whoever calls it has no pass yet. One server serves one office, named
 * in its settings. Every try is written down. Whatever was wrong (no such name, a wrong password, a
 * login resting after five wrong tries), the answer is the same, so a stranger learns nothing.
 * A temporary password never gives a pass: it must be changed in the same step.
 */
export interface Office {
  orgId: string;
  campusId: string;
}

const NOT_SET_UP = {
  error: 'This office is not set up yet. Open the setup link the server was given.',
  code: 'NOT_SET_UP',
};

export interface SignInParts {
  /** The private half of the key pair whose public half the server checks passes with. */
  privateKey: KeyObject;
  /**
   * The one office this server serves: from the server's file, or from the setup in the app.
   * Undefined until the office is set up; the sign-in then says so.
   */
  office: () => Promise<Office | undefined>;
  /** How long a pass lasts: a working day. */
  passMinutes: number;
}

const WRONG = {
  error:
    'That login name, password or code is not right. After five wrong tries in a row, the login rests for fifteen minutes.',
  code: 'NOT_RIGHT',
};

const sent = z.strictObject({
  login: z
    .string({ error: 'Type your login name.' })
    .min(1, { error: 'Type your login name.' })
    .max(80, { error: WRONG.error }),
  password: z
    .string({ error: 'Type your password.' })
    .min(1, { error: 'Type your password.' })
    .max(200, { error: WRONG.error }),
  code: z.string().max(20).optional(),
});
const sentFirst = sent.extend({
  newPassword: z.string({ error: 'Type a new password.' }).max(400),
});

type Answer = { status: number; body: unknown };
const say = (res: Response, answer: Answer) => res.status(answer.status).json(answer.body);

export function signInRouter(
  parts: SignInParts & { db: Knex; moduleId: string; clock: Clock },
): Router {
  const router = Router();
  const scopeOf = (office: Office) => ({
    ...office,
    campusScope: 'SINGLE' as const,
    allowedCampuses: [],
  });

  /**
   * Checks the name, the password and the code, inside one transaction that is always committed:
   * a wrong try must be counted even though the answer is "no". Gives the login when all is right.
   */
  async function check(
    tx: Knex.Transaction,
    office: Office,
    given: z.infer<typeof sent>,
    at: Date,
  ): Promise<{ row: LoginRow; step: number | null } | Answer> {
    const row = await logins(tx)
      .where({ campus_id: office.campusId, login: plainLogin(given.login) })
      .forUpdate()
      .first<LoginRow | undefined>();
    // The password is always checked, so that every "no" takes as long as every other.
    const right = await passwordMatches(given.password, row?.password_hash ?? (await NOBODY));
    const no = async (reason: string, wrongTry: boolean): Promise<Answer> => {
      if (row !== undefined && wrongTry) {
        const failed = row.failed + 1;
        await logins(tx)
          .where('id', row.id)
          .update(
            failed >= TRIES
              ? {
                  failed: 0,
                  locked_until: new Date(at.getTime() + REST_MINUTES * 60_000),
                  updated_at: tx.fn.now(),
                }
              : { failed, updated_at: tx.fn.now() },
          );
      }
      await logSignIn(tx, office, row?.id ?? null, at, false, reason);
      return { status: 401, body: WRONG };
    };

    if (row === undefined) return no('unknown', false);
    if (locked(row, at)) return no('locked', false);
    if (!right) return no('wrong_password', true);
    if (row.off_at !== null) {
      await logSignIn(tx, office, row.id, at, false, 'off');
      return {
        status: 403,
        body: { error: 'This login is switched off. Ask the admin.', code: 'LOGIN_OFF' },
      };
    }
    let step: number | null = null;
    if (row.totp_secret !== null) {
      if (given.code === undefined || given.code.trim() === '') {
        await logSignIn(tx, office, row.id, at, false, 'code_needed');
        return {
          status: 401,
          body: {
            error: 'Type the six-digit code your authenticator app shows now.',
            code: 'CODE_NEEDED',
          },
        };
      }
      const last = row.totp_last_step === null ? null : Number(row.totp_last_step);
      const matched = codeMatches(row.totp_secret, given.code, at, last);
      if (matched === undefined) return no('wrong_code', true);
      step = matched;
    }
    return { row, step };
  }

  async function signedIn(
    tx: Knex.Transaction,
    office: Office,
    row: LoginRow,
    step: number | null,
    at: Date,
  ) {
    await logins(tx)
      .where('id', row.id)
      .update({
        failed: 0,
        locked_until: null,
        last_sign_in_at: at,
        ...(step === null ? {} : { totp_last_step: step }),
        updated_at: tx.fn.now(),
      });
    await logSignIn(tx, office, row.id, at, true, 'signed_in');
    const pass = mintPass(
      parts.privateKey,
      { userId: row.user_id, ...office, campusScope: 'SINGLE' },
      { moduleId: parts.moduleId, now: at, minutes: parts.passMinutes },
    );
    return {
      status: 200,
      body: { pass, expiresAt: new Date(at.getTime() + parts.passMinutes * 60_000).toISOString() },
    };
  }

  router.post('/', express.json({ limit: '10kb' }), (req, res, next) => {
    const given = parseInput(sent, req.body);
    const at = parts.clock.now();
    parts
      .office()
      .then((office) =>
        office === undefined
          ? { status: 503, body: NOT_SET_UP }
          : inScope(parts.db, scopeOf(office), async (tx): Promise<Answer> => {
              const checked = await check(tx, office, given, at);
              if ('status' in checked) return checked;
              if (checked.row.must_change) {
                await logSignIn(tx, office, checked.row.id, at, false, 'must_change');
                return {
                  status: 409,
                  body: {
                    error:
                      'This password was given to you to start with. Choose your own password now.',
                    code: 'PASSWORD_MUST_CHANGE',
                  },
                };
              }
              return signedIn(tx, office, checked.row, checked.step, at);
            }),
      )
      .then((answer) => say(res, answer))
      .catch(next);
  });

  router.post('/first', express.json({ limit: '10kb' }), (req, res, next) => {
    const given = parseInput(sentFirst, req.body);
    const at = parts.clock.now();
    parts
      .office()
      .then((office) =>
        office === undefined
          ? { status: 503, body: NOT_SET_UP }
          : inScope(parts.db, scopeOf(office), async (tx): Promise<Answer> => {
              const checked = await check(tx, office, given, at);
              if ('status' in checked) return checked;
              const problem =
                passwordProblem(given.newPassword, checked.row.login) ??
                (given.newPassword === given.password
                  ? 'Choose a password that is not the one you were given.'
                  : undefined);
              if (problem !== undefined) {
                return { status: 400, body: { error: problem, code: 'WEAK_PASSWORD' } };
              }
              await logins(tx)
                .where('id', checked.row.id)
                .update({
                  password_hash: await hashPassword(given.newPassword),
                  must_change: false,
                  password_set_at: at,
                  updated_at: tx.fn.now(),
                });
              await logSignIn(tx, office, checked.row.id, at, true, 'password_changed');
              return signedIn(tx, office, checked.row, checked.step, at);
            }),
      )
      .then((answer) => say(res, answer))
      .catch(next);
  });

  return router;
}
