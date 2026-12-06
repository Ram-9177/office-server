import { VaultError } from '../vault';
import type { ErrorRequestHandler, RequestHandler } from 'express';

/** The one shape of every error the API sends: a sentence a person can read, and a short code. */
export interface ApiError {
  error: string;
  code: string;
}

/**
 * A "no" that the API says on purpose: the request was understood and a rule refuses it.
 *
 * A route throws it. Throwing rolls back everything the request did so far, so a refused request
 * never leaves half its work behind. The caller gets the status, the code and the sentence.
 * Write the sentence for a cook, not a developer: what happened, and what to do next.
 */
export class Refusal extends Error {
  /**
   * @param status 400 to 499: a "no" to the caller. Anything else is a fault of the code, found here.
   * @param code a short code a screen can act on, such as `ALREADY_DONE`.
   * @param sentence what the person reads.
   */
  constructor(
    readonly status: number,
    readonly code: string,
    sentence: string,
  ) {
    if (!Number.isInteger(status) || status < 400 || status > 499) {
      throw new RangeError(`A Refusal's status must be between 400 and 499. It was ${status}.`);
    }
    super(sentence);
    this.name = 'Refusal';
  }
}

/** What a caller reads when something they sent is wrong and no check has a sentence of its own for it. */
export const SOMETHING_NOT_RIGHT =
  'Something in what was sent is not right. Check it and try again.';

/**
 * What the reader of request bodies could not take: text that is not JSON, or more than it accepts.
 * That is a mistake of the caller, not a failure of the server, so it gets a plain "no" and is not reported.
 */
function refusalForBody(err: unknown): Refusal | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const { type, status } = err as { type?: unknown; status?: unknown };
  if (typeof type !== 'string' || typeof status !== 'number') return undefined;
  if (status === 413) return new Refusal(413, 'TOO_LARGE', 'That is too much to send in one go.');
  if (status >= 400 && status <= 499) return new Refusal(400, 'INVALID_INPUT', SOMETHING_NOT_RIGHT);
  return undefined;
}

/** The last ordinary handler: no route matched. */
export const notFound: RequestHandler = (_req, res) => {
  const body: ApiError = { error: 'There is nothing at this address.', code: 'NOT_FOUND' };
  res.status(404).json(body);
};

/**
 * The last handler of all.
 *
 * A `Refusal` is answered as it is, and so is a body that could not be read. Anything else is a failure inside the server: the caller gets one
 * plain sentence and never the details, and the details go to `report`, which decides what is safe
 * to write in the log.
 */
/**
 * The database was too busy for this request: PostgreSQL stopped a statement that ran too long (57014)
 * or waited too long for a lock (55P03), or no connection came free in time. The request was undone.
 */
function isBusy(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { code, name } = err as { code?: unknown; name?: unknown };
  return code === '57014' || code === '55P03' || name === 'KnexTimeoutError';
}

export function createErrorHandler(report: (err: unknown) => void): ErrorRequestHandler {
  // Express knows an error handler by its four arguments, so `_next` must stay.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (err, _req, res, _next) => {
    const no = err instanceof Refusal ? err : refusalForBody(err);
    if (no !== undefined) {
      const refused: ApiError = { error: no.message, code: no.code };
      res.status(no.status).json(refused);
      return;
    }
    report(err);
    if (err instanceof VaultError && (err.code === 'AWAY' || err.code === 'NOT_FOUND')) {
      const away: ApiError =
        err.code === 'AWAY'
          ? {
              error:
                'The file store is not answering. Nothing was changed. Please try again in a moment.',
              code: 'VAULT_AWAY',
            }
          : {
              error:
                'This file is no longer in the file store. Nothing was changed. Tell the records owner.',
              code: 'FILE_MISSING',
            };
      res.status(err.code === 'AWAY' ? 503 : 409).json(away);
      return;
    }
    if (isBusy(err)) {
      const busy: ApiError = {
        error: 'The server is busy. Nothing was changed. Please try again in a moment.',
        code: 'BUSY',
      };
      res.status(503).json(busy);
      return;
    }
    const body: ApiError = {
      error: 'Something went wrong on our side. Please try again.',
      code: 'INTERNAL_ERROR',
    };
    res.status(500).json(body);
  };
}
