import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../access';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness } from '../services/businesses';
import { findDocument, maySee, noSuchDocument } from '../services/documents';

/**
 * A paper's own history (Batch 17, Sri: "in file should be there history, not in the complete audit").
 *
 * Everyone who may open the paper sees, newest first, what was done to it: every act of the app (filed,
 * opened in Word, saved, marked Final, a clean copy made, printed, sent, moved, withdrawn) with the person,
 * the role they used and the time, and every save Word made, with the person and role the app tied it to
 * and the Microsoft account it was saved under. Nothing here can be changed.
 */
interface Line {
  at: Date;
  actor_id: string | null;
  actor_name: string | null;
  role: string | null;
  act: string;
  change: Record<string, unknown>;
  how: string | null;
  word_account: string | null;
  n: number | null;
  note: string | null;
}

const WORDS: Record<string, string> = {
  'office.inbox.file': 'Filed it',
  'office.document.edit': 'Worked on it',
  'office.document.stamp': 'Marked it Final',
  'office.document.refile': 'Moved it',
  'office.draft.delete': 'Removed the draft',
  'office.revision.withdraw': 'Withdrew a stamped copy',
  'office.copy.make': 'Made a clean copy for outside',
  'office.print.make': 'Printed it',
  'office.submission.record': 'Recorded where it went',
  'office.scan.attach': 'Attached the signed scan',
  'office.research.check': 'Checked the AI note',
};

/** "— For the bank: to SBI Guntur", from the reason kept with the act (Batch 19). */
function because(part: unknown): string {
  const reason = (part as { reason?: { pick?: string; note?: string } } | undefined)?.reason;
  if (reason?.pick === undefined) return '';
  return ` — ${reason.pick}${reason.note ? `: ${reason.note}` : ''}`;
}

/** What an act did, in a sentence a person reads, from its permission and what it changed. */
export function whatWasDone(act: string, change: Record<string, unknown>): string {
  return (
    said(act, change) +
    because(
      change.downloaded ??
        change.printedOnLetterhead ??
        change.mailed ??
        change.mailFailed ??
        change.shared ??
        change.printed,
    )
  );
}

const LANGUAGE_NAMES: Record<string, string> = {
  te: 'Telugu',
  hi: 'Hindi',
  en: 'English',
  ta: 'Tamil',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  ur: 'Urdu',
  or: 'Odia',
  bn: 'Bengali',
  gu: 'Gujarati',
};

function said(act: string, change: Record<string, unknown>): string {
  if (change.voiceNote !== undefined) {
    const v = change.voiceNote as { language?: string };
    const name = LANGUAGE_NAMES[v.language ?? ''];
    return `Left a voice note${name === undefined ? '' : ` in ${name}`}`;
  }
  if (change.voiceRecorded !== undefined) return 'Recorded a voice note';
  if (change.printedOnLetterhead !== undefined) {
    const d = change.printedOnLetterhead as { letterhead?: string | null };
    return `Printed it${d.letterhead ? ` on the letterhead “${d.letterhead}”` : ''}`;
  }
  if (act === 'office.document.edit') {
    if (change.editOpened !== undefined) return 'Opened it in Word';
    if (change.paragraph !== undefined) {
      const p = change.paragraph as { op?: string; viaAi?: boolean };
      const verb =
        p.op === 'add'
          ? 'Added a paragraph'
          : p.op === 'remove'
            ? 'Removed a paragraph'
            : 'Changed a paragraph';
      return p.viaAi === true ? `${verb} with the AI` : verb;
    }
    if (change.accepted !== undefined) {
      const n = (change.accepted as { suggestions?: number }).suggestions ?? 0;
      return `Accepted ${n} suggestion${n === 1 ? '' : 's'}, so they go out`;
    }
    if (change.layout !== undefined) {
      return (change.layout as { viaAi?: boolean }).viaAi === true
        ? 'Improved the layout with the AI'
        : 'Tidied the layout';
    }
    if (typeof change.version === 'number') return `Saved version ${change.version} in the app`;
    if (change.before !== undefined) return 'Changed the title or tags';
  }
  if (act === 'office.document.stamp') {
    const after = change.after as { currentRevision?: unknown } | undefined;
    return typeof after?.currentRevision === 'string'
      ? `Marked it Final, Rev ${after.currentRevision}`
      : 'Marked it Final';
  }
  if (change.downloaded !== undefined) {
    const d = change.downloaded as { letterhead?: string | null; format?: string };
    return `Downloaded it${d.letterhead ? ` on the letterhead “${d.letterhead}”` : ''}${d.format ? `, as ${d.format === 'pdf' ? 'PDF' : 'Word'}` : ''}`;
  }
  if (change.mailed !== undefined) {
    const m = change.mailed as { to?: string[]; register?: string };
    return `Mailed it to ${(m.to ?? []).join(', ')}${m.register ? ` (${m.register})` : ''}`;
  }
  if (change.mailFailed !== undefined) {
    const m = change.mailFailed as { to?: string[] };
    return `Tried to mail it to ${(m.to ?? []).join(', ')}; the mail flow did not send it`;
  }
  if (change.editClosed !== undefined) {
    return `Finished working on it: “${String((change.editClosed as { note?: string }).note ?? '')}”`;
  }
  if (change.shared !== undefined) {
    const how = (change.shared as { how?: string }).how;
    return `Shared its link${how === 'whatsapp' ? ' on WhatsApp' : how === 'mail' ? ' by mail' : how === 'qr' ? ' as a QR code' : ''}`;
  }
  return WORDS[act] ?? 'Acted on it';
}

/** A role as the screen shows it: its key and the name a person reads; nothing when none was chosen. */
const roleShown = (key: string | null) =>
  key ? { key, label: OFFICE_CATALOGUE.labelOf(key) ?? key } : null;

const HOW_WORDS: Record<string, string> = {
  word: 'Saved in Word',
  preview: 'Changed in the app',
  ai: 'Changed with the AI',
  app: 'Saved a new version',
  inbox: 'Arrived',
};

export const FILE_HISTORY_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/documents/:id/history',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }), query: paged({}) },
    async work({ tx, params, query, access }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();

      // The acts of the app, and the saves Word made (which no act of the app wrote).
      const acts = tx
        .withSchema('office')
        .table('history')
        .leftJoin('shadow_users', 'shadow_users.id', 'history.actor_id')
        .where({ 'history.record_type': 'document', 'history.record_id': paper.id })
        .select(
          'history.at',
          'history.actor_id',
          'shadow_users.display_name as actor_name',
          'history.role',
          'history.act',
          'history.change',
          'history.seq',
          tx.raw('null::text as how'),
          tx.raw('null::text as word_account'),
          tx.raw('null::int as n'),
          tx.raw('null::text as note'),
        );
      const saves = tx
        .withSchema('office')
        .table('versions')
        .leftJoin('shadow_users', 'shadow_users.id', 'versions.saved_by')
        .where('versions.document_id', paper.id)
        .whereIn('versions.how', ['word'])
        .select(
          'versions.saved_at as at',
          'versions.saved_by as actor_id',
          'shadow_users.display_name as actor_name',
          'versions.saved_role as role',
          tx.raw("'office.document.edit'::text as act"),
          tx.raw("'{}'::jsonb as change"),
          tx.raw('null::bigint as seq'),
          'versions.how',
          'versions.word_account',
          'versions.n',
          'versions.note',
        );
      const all = tx.queryBuilder().from(acts.unionAll(saves, true).as('lines'));
      const [actCount] = await tx
        .withSchema('office')
        .table('history')
        .where({ record_type: 'document', record_id: paper.id })
        .count<{ count: string }[]>({ count: '*' });
      const [saveCount] = await tx
        .withSchema('office')
        .table('versions')
        .where({ document_id: paper.id, how: 'word' })
        .count<{ count: string }[]>({ count: '*' });
      const total = Number(actCount?.count ?? 0) + Number(saveCount?.count ?? 0);
      const rows = await all
        .orderByRaw('at desc, seq desc nulls last')
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .select<Line[]>('*');

      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((line) => ({
            at: line.at.toISOString(),
            who:
              line.actor_id === null
                ? null
                : { id: line.actor_id, name: line.actor_name ?? 'A person who has left' },
            role: roleShown(line.role),
            what:
              line.how === null
                ? whatWasDone(line.act, line.change)
                : `${HOW_WORDS[line.how] ?? 'Saved'}${line.n === null ? '' : `, version ${line.n}`}`,
            // A save Word made: the Microsoft account it was saved under, as Microsoft named it.
            wordAccount: line.word_account,
            note: line.note,
          })),
        },
      };
    },
  }),
];
