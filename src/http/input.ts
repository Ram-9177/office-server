import { z, type ZodType } from 'zod';
import { Refusal, SOMETHING_NOT_RIGHT } from './errors';

/**
 * Checks what a caller sent against the shape a route expects (build guide §3.5: every input, with zod).
 *
 * The refusal is a sentence for a cook. A schema gives each of its checks a sentence of its own
 * ("The quantity must be more than zero."). A check that has none, such as a name the route does not
 * take, gets one general sentence, and never the checker's own words, which are written for developers.
 */
export function parseInput<T>(schema: ZodType<T>, sent: unknown): T {
  const result = schema.safeParse(sent, { error: () => SOMETHING_NOT_RIGHT });
  if (result.success) return result.data;
  throw new Refusal(400, 'INVALID_INPUT', result.error.issues[0]?.message ?? SOMETHING_NOT_RIGHT);
}

/** How many rows a page of a list holds: the usual number, and the most anyone may ask for. */
export const PAGE = { usual: 20, most: 100 } as const;

const wholeNumberFrom1 = (what: string) =>
  z.coerce
    .number({ error: `Give ${what} as a whole number, from 1.` })
    .int({ error: `Give ${what} as a whole number, from 1.` })
    .min(1, { error: `Give ${what} as a whole number, from 1.` });

export const input = {
  /** An id: of a record in the address, of a office in what was sent. */
  id: (sentence: string = SOMETHING_NOT_RIGHT) => z.uuid({ error: sentence }),
};

/**
 * The query of a list: `?page=&pageSize=`, and the filters the route offers, each named here.
 * Nothing else is taken. So no list can be asked for whole, and no filter or order that the route
 * does not offer can be used to feel for something the person may not see.
 */
export function paged<Filters extends z.ZodRawShape>(filters: Filters) {
  return z.strictObject({
    page: wholeNumberFrom1('the page').default(1),
    pageSize: wholeNumberFrom1('the number of rows on a page')
      .max(PAGE.most, { error: `A page holds at most ${PAGE.most} rows.` })
      .default(PAGE.usual),
    ...filters,
  });
}
