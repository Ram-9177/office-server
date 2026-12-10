import { createHash, randomBytes, type KeyObject } from 'node:crypto';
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
import { people } from '../services/people';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from '../services/settings';
import { officeUrl } from './address';
import { sendNotice } from './mailer';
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

const sentForgot = z.strictObject({
  login: z
    .string({ error: 'Type your login name.' })
    .min(1, { error: 'Type your login name.' })
    .max(80),
});
const sentReset = z.strictObject({
  token: z.string({ error: 'Open the link from the mail.' }).max(200),
  newPassword: z.string({ error: 'Type a new password.' }).max(400),
});
/** At most this many links an hour for one login, so nobody can flood a person's mailbox. */
const LINKS_AN_HOUR = 3;
const fingerprint = (token: string) => createHash('sha256').update(token).digest('hex');
const LINK_NOT_RIGHT = {
  error:
    'This link is not right, was used already, or has run out. Ask for a new one from the sign-in page.',
  code: 'LINK_NOT_RIGHT',
};
const resets = (tx: Knex.Transaction) => tx.withSchema('office').table('password_resets');

type Answer = { status: number; body: unknown };

/**
 * The login a person typed: by its login name, or by the email on their record (Sri, 8 Dec 2026:
 * "login through the mail and password"). The email is matched whatever its capitals; the login row is
 * locked either way.
 */
async function findLogin(
  tx: Knex.Transaction,
  office: Office,
  typed: string,
): Promise<LoginRow | undefined> {
  const byName = await logins(tx)
    .where({ campus_id: office.campusId, login: plainLogin(typed) })
    .forUpdate()
    .first<LoginRow | undefined>();
  if (byName !== undefined || !typed.includes('@')) return byName;
  const owner = await people(tx)
    .where({ campus_id: office.campusId })
    .whereRaw('lower(email) = lower(?)', [typed.trim()])
    .first<{ id: string } | undefined>('id');
  if (owner === undefined) return undefined;
  return logins(tx)
    .where({ campus_id: office.campusId, user_id: owner.id })
    .forUpdate()
    .first<LoginRow | undefined>();
}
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
    const row = await findLogin(tx, office, given.login);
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
    if (row.must_change) {
      // Security, 10 Dec: a first password that waits unused in a mailbox runs out.
      const days =
        (await readSetting(
          tx,
          OFFICE_SETTINGS,
          'signin.first_password_days',
          { campusId: office.campusId, businessId: null },
          at,
        )) ?? SETTING_DEFAULTS['signin.first_password_days'];
      if (at.getTime() - row.password_set_at.getTime() > days * 24 * 60 * 60_000) {
        await logSignIn(tx, office, row.id, at, false, 'first_expired');
        return {
          status: 401,
          body: {
            error:
              'This first password has run out. Use "Forgot your password?" to get a new link, or ask the admin to send a new one.',
            code: 'FIRST_PASSWORD_OLD',
          },
        };
      }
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

  /**
   * "Forgot your password?" (Sri, 8 Dec 2026). Whatever the name, the answer is the same, so a stranger
   * learns nothing. When the login exists, is on, has an email address and the mail flow is connected, a
   * link goes to that address: the office's own address, never one taken from the request. It works once,
   * for `signin.reset_minutes`. It changes the password and nothing else: an authenticator still asks
   * for its code, and every pass made with the old password ends.
   */
  router.post('/forgot', express.json({ limit: '10kb' }), (req, res, next) => {
    const given = parseInput(sentForgot, req.body);
    const at = parts.clock.now();
    parts
      .office()
      .then((office) =>
        office === undefined
          ? { status: 503, body: NOT_SET_UP }
          : inScope(parts.db, scopeOf(office), async (tx): Promise<Answer> => {
              const minutes =
                (await readSetting(
                  tx,
                  OFFICE_SETTINGS,
                  'signin.reset_minutes',
                  { campusId: office.campusId, businessId: null },
                  at,
                )) ?? SETTING_DEFAULTS['signin.reset_minutes'];
              const answer: Answer = {
                status: 202,
                body: {
                  said: `If that login has an email address, a link to choose a new password is on its way. It works once, for ${minutes} minutes.`,
                },
              };
              const row = await findLogin(tx, office, given.login);
              const where = officeUrl();
              if (row === undefined || row.off_at !== null || where === undefined) {
                await logSignIn(tx, office, row?.id ?? null, at, false, 'reset_not_sent');
                return answer;
              }
              const person = await people(tx)
                .where({ id: row.user_id, campus_id: office.campusId })
                .first<{ email: string | null; display_name: string } | undefined>(
                  'email',
                  'display_name',
                );
              const lately = await resets(tx)
                .where('login_id', row.id)
                .andWhere('created_at', '>', new Date(at.getTime() - 3_600_000))
                .count<{ n: string }[]>({ n: '*' });
              if (person?.email == null || Number(lately[0]?.n ?? 0) >= LINKS_AN_HOUR) {
                await logSignIn(tx, office, row.id, at, false, 'reset_not_sent');
                return answer;
              }
              const token = randomBytes(32).toString('base64url');
              await resets(tx).insert({
                org_id: office.orgId,
                campus_id: office.campusId,
                login_id: row.id,
                token_hash: fingerprint(token),
                expires_at: new Date(at.getTime() + minutes * 60_000),
                created_at: at,
              });
              const sent = await sendNotice(tx, office.campusId, {
                to: person.email,
                subject: 'Choose a new password for the Chairman’s Office',
                body: [
                  `Dear ${person.display_name},`,
                  '',
                  `Someone asked to choose a new password for the login "${row.login}".`,
                  'To choose one, open this link. It works once, for ' + `${minutes} minutes:`,
                  '',
                  `${where}/reset#token=${token}`,
                  '',
                  'If it was not you, do nothing: your password stays as it is. You may tell the office admin.',
                ].join('\n'),
              });
              await logSignIn(
                tx,
                office,
                row.id,
                at,
                sent.sent,
                sent.sent ? 'reset_sent' : 'reset_not_sent',
              );
              return answer;
            }),
      )
      .then((answer) => say(res, answer))
      .catch(next);
  });

  router.post('/reset', express.json({ limit: '10kb' }), (req, res, next) => {
    const given = parseInput(sentReset, req.body);
    const at = parts.clock.now();
    parts
      .office()
      .then((office) =>
        office === undefined
          ? { status: 503, body: NOT_SET_UP }
          : inScope(parts.db, scopeOf(office), async (tx): Promise<Answer> => {
              const link = await resets(tx)
                .where('token_hash', fingerprint(given.token))
                .forUpdate()
                .first<
                  | { id: string; login_id: string; expires_at: Date; used_at: Date | null }
                  | undefined
                >();
              if (link === undefined || link.used_at !== null || link.expires_at <= at) {
                return { status: 400, body: LINK_NOT_RIGHT };
              }
              const row = await logins(tx)
                .where({ id: link.login_id, campus_id: office.campusId })
                .forUpdate()
                .first<LoginRow | undefined>();
              if (row === undefined || row.off_at !== null)
                return { status: 400, body: LINK_NOT_RIGHT };
              const problem = passwordProblem(given.newPassword, row.login);
              if (problem !== undefined) {
                return { status: 400, body: { error: problem, code: 'WEAK_PASSWORD' } };
              }
              await logins(tx)
                .where('id', row.id)
                .update({
                  password_hash: await hashPassword(given.newPassword),
                  must_change: false,
                  failed: 0,
                  locked_until: null,
                  password_set_at: at,
                  passes_valid_from: at,
                  updated_at: tx.fn.now(),
                });
              await resets(tx)
                .where('id', link.id)
                .update({ used_at: at, updated_at: tx.fn.now() });
              await logSignIn(tx, office, row.id, at, true, 'password_reset');
              return {
                status: 200,
                body: { said: 'Your password is changed. Sign in with it now.' },
              };
            }),
      )
      .then((answer) => say(res, answer))
      .catch(next);
  });

  return router;
}
