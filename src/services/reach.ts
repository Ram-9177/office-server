import type { Knex } from 'knex';
import type { Reach } from '../access';

/**
 * Cuts a query to the Businesses a person's reach allows: an open Business if they hold the permission
 * for the whole office or are named for it; a limited one only if they are named, or reach every
 * limited Business. With no reach at all, nothing is left.
 *
 * @param idColumn the column that holds the id of the Business on the rows asked for
 * @param limitedColumn the column that says whether that Business is limited
 */
export function withinReach<Q extends Knex.QueryBuilder>(
  query: Q,
  reach: Reach,
  idColumn = 'businesses.id',
  limitedColumn = 'businesses.limited',
): Q {
  void query.where((any) => {
    void any.whereIn(idColumn, [...reach.named]);
    if (reach.open) void any.orWhere(limitedColumn, false);
    if (reach.limited) void any.orWhere(limitedColumn, true);
  });
  return query;
}

/** One page of a query: the rows of that page, and how many rows there are in all. */
export async function pageOf<Row>(
  query: Knex.QueryBuilder,
  page: { page: number; pageSize: number },
  order: readonly (string | { column: string; order: 'asc' | 'desc' })[],
  columns: readonly (string | Knex.Raw)[] = ['*'],
): Promise<{ total: number; rows: Row[] }> {
  const [{ total } = { total: '0' }] = await query
    .clone()
    .clearSelect()
    .clearOrder()
    .count<{ total: string }[]>({ total: '*' });
  const rows = (await query
    .clone()
    .orderBy([...order] as never)
    .limit(page.pageSize)
    .offset((page.page - 1) * page.pageSize)
    .select(...columns)) as Row[];
  return { total: Number(total), rows };
}
