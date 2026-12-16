import type { Request, RequestHandler } from 'express';
import type { Knex } from 'knex';
import { passUser, type PassUser } from '../auth';
import { inScope } from '../db/scope';
import { Refusal } from './errors';

/** What a route gives back when it succeeded. A "no" is never given back: it is thrown, as a `Refusal`. */
export interface Reply {
  /** 200 to 299. */
  status: number;
  /** What is sent, as JSON. There is always something to send. */
  body: unknown;
  /** Given, the answer is this file, and `body` is not sent. */
  file?: FileReply;
}

/** A file a route hands back in place of JSON: its bytes, the name to save it under, and what kind it is. */
export interface FileReply {
  bytes: Buffer;
  name: string;
  type: string;
}

/** The header that names a file to save: a plain name for old browsers, and the real one beside it. */
export function savedAs(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** What a route's work is handed. */
export interface RequestContext {
  /** The transaction of this request. Every query of the request goes through it, and through nothing else. */
  tx: Knex.Transaction;
  /** Who is calling: the checked fields of the pass. */
  user: PassUser;
  req: Request;
  /**
   * Work to do once the request's changes are saved for good, and never if they were undone: taking
   * the old copy of a file out of the vault after its new place has been written down. If it fails,
   * the request has still succeeded; the failure is reported, and what was left behind is harmless.
   */
  afterCommit: (later: () => Promise<void>) => void;
}

/**
 * Turns a route's answer into the text that will be sent, while its transaction can still be undone.
 * An answer that cannot be written as JSON, or no answer at all, is a fault of the code: it is found
 * here, before the commit, and never after the work has been saved.
 */
function asJson(body: unknown): string {
  const text: string | undefined = JSON.stringify(body);
  if (text === undefined) {
    throw new Error('A route gave back a body that cannot be sent as JSON.');
  }
  return text;
}

/**
 * One transaction per request (Nihal's build guide §3.2).
 *
 * Opens a transaction, sets the organisation and campus of the pass for it, runs the route's work,
 * makes the answer ready, commits, and only then answers. So the caller never hears "done" for
 * something that was not saved, and nothing is saved behind an answer that could not be made.
 * If the work throws, a `Refusal` or a failure, everything it did is rolled back and the error
 * handler answers.
 */
export function transactional(
  db: Knex,
  work: (context: RequestContext) => Promise<Reply>,
  report: (err: unknown) => void = (err) => console.error(err),
): RequestHandler {
  return (req, res, next) => {
    const later: (() => Promise<void>)[] = [];
    Promise.resolve()
      .then(() => {
        const user = passUser(req);
        return inScope(db, user, async (tx) => {
          // Batch 21: a pass made before the person signed out (or changed their password, or had the
          // login reset or switched off) is no longer taken. The same answer as any other bad pass.
          const login = await tx
            .withSchema('office')
            .table('logins')
            .where('user_id', user.userId)
            .first<{ passes_valid_from: Date | null } | undefined>('passes_valid_from');
          const from = login?.passes_valid_from;
          if (from != null && (user.issuedAt ?? 0) * 1000 < from.getTime()) {
            throw new Refusal(401, 'NOT_SIGNED_IN', 'Please sign in again.');
          }
          const reply = await work({ tx, user, req, afterCommit: (each) => later.push(each) });
          if (reply.status < 200 || reply.status > 299) {
            // Rolls the transaction back. A route that wants to say no must throw a Refusal.
            throw new Error(
              `A route gave back status ${reply.status}. To refuse a request, throw a Refusal.`,
            );
          }
          return reply.file === undefined
            ? { status: reply.status, json: asJson(reply.body) }
            : { status: reply.status, file: reply.file };
        });
      })
      .then(async (out) => {
        // The transaction is committed. What was left for afterwards is done now, in order.
        for (const each of later) {
          try {
            await each();
          } catch (err) {
            report(err);
          }
        }
        return out;
      })
      .then((out) => {
        if (out.file === undefined) {
          // Nothing the office sends is kept by the browser or anything between (13 Dec, Sri: no data
          // left in the browser): every answer is read once, for the screen in front of the person.
          res
            .status(out.status)
            .type('application/json')
            .set('Cache-Control', 'private, no-store')
            .set('Pragma', 'no-cache')
            .send(out.json);
          return;
        }
        // A file is always handed over to be saved, never shown by the browser as a page of ours:
        // a paper someone uploaded must not be able to run as part of the app.
        res
          .status(out.status)
          .set('Content-Type', out.file.type)
          .set('Content-Disposition', savedAs(out.file.name))
          .set('X-Content-Type-Options', 'nosniff')
          .set('Cache-Control', 'private, no-store')
          .send(out.file.bytes);
      })
      .catch(next);
  };
}
