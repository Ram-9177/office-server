import type { Request, RequestHandler } from 'express';
import type { Knex } from 'knex';
import { passUser, type PassUser } from '../auth';
import { inScope } from '../db/scope';

/** What a route gives back when it succeeded. A "no" is never given back: it is thrown, as a `Refusal`. */
export interface Reply {
  /** 200 to 299. */
  status: number;
  /** What is sent, as JSON. There is always something to send. */
  body: unknown;
}

/** What a route's work is handed. */
export interface RequestContext {
  /** The transaction of this request. Every query of the request goes through it, and through nothing else. */
  tx: Knex.Transaction;
  /** Who is calling: the checked fields of the pass. */
  user: PassUser;
  req: Request;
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
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => {
        const user = passUser(req);
        return inScope(db, user, async (tx) => {
          const reply = await work({ tx, user, req });
          if (reply.status < 200 || reply.status > 299) {
            // Rolls the transaction back. A route that wants to say no must throw a Refusal.
            throw new Error(
              `A route gave back status ${reply.status}. To refuse a request, throw a Refusal.`,
            );
          }
          return { status: reply.status, json: asJson(reply.body) };
        });
      })
      .then(({ status, json }) => {
        res.status(status).type('application/json').send(json);
      })
      .catch(next);
  };
}
