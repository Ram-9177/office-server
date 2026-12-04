import type { Knex } from 'knex';
import { Refusal } from '../http/errors';
import { dayOnly } from './documents';
import { labelOf, type RevisionRow } from './revisions';

/**
 * The registers: the inward and the outward, numbered by the app (the plan, "Register").
 *
 * A number runs through the financial year of India (April to March), per office: `IN/2026-27/0001`.
 * It is given inside the act that writes the line, so two people entering at once get two numbers, in
 * order, and a number is never given twice. A line is never removed: a wrong one is struck and keeps
 * its number, so the register has no gap that nobody can explain.
 */
export const DIRECTIONS = ['inward', 'outward'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** How a paper travels, with the words a person reads. */
export const MODES: Readonly<Record<string, string>> = {
  hand: 'By hand',
  post: 'By post',
  courier: 'By courier',
  email: 'By email',
  other: 'Another way',
};
export const MODE_KEYS = Object.keys(MODES) as [string, ...string[]];

const PREFIX: Record<Direction, string> = { inward: 'IN', outward: 'OUT' };

export interface RegisterRow {
  id: string;
  org_id: string;
  campus_id: string;
  business_id: string;
  direction: Direction;
  fin_year: string;
  seq: number;
  number: string;
  entry_date: Date | string;
  party: string;
  subject: string;
  mode: string;
  their_ref: string | null;
  taken_by: string | null;
  proof: string | null;
  due_date: Date | string | null;
  kept_at: string | null;
  document_id: string | null;
  revision_id: string | null;
  confidential: boolean;
  entered_by: string;
  entered_at: Date;
  struck_at: Date | null;
  struck_by: string | null;
  struck_reason: string | null;
}

export const registerEntries = (tx: Knex.Transaction) =>
  tx.withSchema('office').table('register_entries');

export const noSuchEntry = () =>
  new Refusal(404, 'NOT_FOUND', 'There is no such line in the register.');

/** The financial year of India a day falls in, as the register writes it: 3 Dec 2026 is in "2026-27". */
export function finYearOf(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const starts = month >= 4 ? year : year - 1;
  return `${starts}-${String((starts + 1) % 100).padStart(2, '0')}`;
}

/** `IN/2026-27/0001`. Past 9,999 the number simply grows longer. */
export const numberOf = (direction: Direction, finYear: string, seq: number): string =>
  `${PREFIX[direction]}/${finYear}/${String(seq).padStart(4, '0')}`;

/** Takes the next number of a register for a financial year. The counter's row is held until the act ends. */
async function nextSeq(
  tx: Knex.Transaction,
  office: { orgId: string; campusId: string },
  direction: Direction,
  finYear: string,
): Promise<number> {
  const taken = await tx.raw<{ rows: { last: number }[] }>(
    `insert into office.register_counters (org_id, campus_id, direction, fin_year, last)
     values (?, ?, ?, ?, 1)
     on conflict (campus_id, direction, fin_year)
     do update set last = office.register_counters.last + 1, updated_at = now()
     returning last`,
    [office.orgId, office.campusId, direction, finYear],
  );
  const last = taken.rows[0]?.last;
  if (last === undefined) throw new Error('The register gave no number.');
  return last;
}

export interface NewEntry {
  orgId: string;
  campusId: string;
  businessId: string;
  direction: Direction;
  /** The day the paper came or went, as year-month-day. */
  entryDate: string;
  party: string;
  subject: string;
  mode: string;
  theirRef: string | null;
  takenBy: string | null;
  proof: string | null;
  dueDate: string | null;
  keptAt: string | null;
  documentId: string | null;
  revisionId: string | null;
  confidential: boolean;
  by: string;
  at: Date;
  /** Today in India, as year-month-day: the number is of the year the line is written in. */
  today: string;
}

/** Writes a line in a register and gives it the next number. */
export async function addEntry(tx: Knex.Transaction, given: NewEntry): Promise<RegisterRow> {
  if (given.entryDate > given.today) {
    throw new Refusal(
      400,
      'DATE_AHEAD',
      'That day has not come yet. Give the day the paper came or went.',
    );
  }
  const finYear = finYearOf(given.today);
  const seq = await nextSeq(tx, given, given.direction, finYear);
  const [made] = await registerEntries(tx)
    .insert({
      org_id: given.orgId,
      campus_id: given.campusId,
      business_id: given.businessId,
      direction: given.direction,
      fin_year: finYear,
      seq,
      number: numberOf(given.direction, finYear, seq),
      entry_date: given.entryDate,
      party: given.party,
      subject: given.subject,
      mode: given.mode,
      their_ref: given.theirRef,
      taken_by: given.takenBy,
      proof: given.proof,
      due_date: given.dueDate,
      kept_at: given.keptAt,
      document_id: given.documentId,
      revision_id: given.revisionId,
      confidential: given.confidential,
      entered_by: given.by,
      entered_at: given.at,
    })
    .returning<RegisterRow[]>('*');
  if (made === undefined) throw new Error('The line was not written in the register.');
  return made;
}

export function showEntry(
  row: RegisterRow & {
    entered_by_name?: string | null;
    business_code?: string | null;
    business_name?: string | null;
    document_title?: string | null;
    revision_label?: string | null;
  },
) {
  return {
    id: row.id,
    number: row.number,
    direction: row.direction,
    businessId: row.business_id,
    business:
      row.business_code == null ? null : { code: row.business_code, name: row.business_name },
    entryDate: dayOnly(row.entry_date),
    party: row.party,
    subject: row.subject,
    mode: row.mode,
    modeLabel: MODES[row.mode] ?? row.mode,
    theirRef: row.their_ref,
    takenBy: row.taken_by,
    proof: row.proof,
    dueDate: dayOnly(row.due_date),
    keptAt: row.kept_at,
    documentId: row.document_id,
    documentTitle: row.document_title ?? null,
    revisionId: row.revision_id,
    // Inside the office only: which stamped copy went. It is never printed on what leaves.
    revision: row.revision_label ?? null,
    confidential: row.confidential,
    enteredBy: { id: row.entered_by, name: row.entered_by_name ?? null },
    enteredAt: row.entered_at.toISOString(),
    struck:
      row.struck_at === null
        ? null
        : { at: row.struck_at.toISOString(), reason: row.struck_reason },
  };
}

/** The lines that say where the stamped copies of a paper went, oldest first. Struck lines are left out. */
export const wentOf = (tx: Knex.Transaction, documentId: string) =>
  registerEntries(tx)
    .leftJoin('shadow_users', 'shadow_users.id', 'register_entries.entered_by')
    .where({ 'register_entries.document_id': documentId, 'register_entries.direction': 'outward' })
    .whereNotNull('register_entries.revision_id')
    .whereNull('register_entries.struck_at')
    .orderBy([
      { column: 'register_entries.entry_date', order: 'asc' },
      { column: 'register_entries.seq', order: 'asc' },
    ])
    .select<(RegisterRow & { entered_by_name: string | null })[]>(
      'register_entries.*',
      'shadow_users.display_name as entered_by_name',
    );

/**
 * Who holds which final (the plan: "the app flags anyone holding an old one"). For each receiver, the
 * last stamped copy that went to them; `behind` when that is no longer the current final.
 * Two spellings of a name count as one receiver only when they differ in capitals or spaces.
 */
export function holdersOf(
  went: readonly RegisterRow[],
  stamped: readonly RevisionRow[],
  current: RevisionRow | undefined,
) {
  const byId = new Map(stamped.map((each) => [each.id, each]));
  const last = new Map<string, RegisterRow>();
  for (const line of went) last.set(line.party.toLowerCase().replace(/\s+/g, ' ').trim(), line);
  return [...last.values()].flatMap((line) => {
    const holds = line.revision_id === null ? undefined : byId.get(line.revision_id);
    if (holds === undefined) return [];
    return [
      {
        receiver: line.party,
        holds: labelOf(holds),
        since: dayOnly(line.entry_date),
        number: line.number,
        behind: current !== undefined && current.id !== holds.id,
      },
    ];
  });
}
