import type { Knex } from 'knex';
import { z } from 'zod';
import { Refusal } from '../http/errors';
import type { RouteAccess } from '../http/route';
import { arrivals, waitingArrival } from './mcp-helpers';
import { enterBusiness, officeAsAWhole } from '../services/businesses';
import {
  documents,
  findDocument,
  noSuchDocument,
  showDocument,
  statusIn,
  titleTaken,
  twinInMatter,
  whereOf,
  type DocumentRow,
} from '../services/documents';
import { DOC_TYPE_KEYS } from '../services/kinds';
import { findMatter, matters, refuseIfClosed } from '../services/matters';
import { withinReach } from '../services/reach';
import { addEntry, MODE_KEYS } from '../services/registers';
import { indiaDay, labelOf, revisions } from '../services/revisions';
import { readTextOf } from '../services/texts';
import { refuseStateMarks } from '../services/titles';
import type { Vault } from '../vault';

export interface AiAppRow {
  id: string;
  org_id: string;
  campus_id: string;
  client_key: string;
  name: string;
  enabled: boolean;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

export interface AiConnectionRow {
  id: string;
  org_id: string;
  campus_id: string;
  user_id: string;
  app_id: string;
  active: boolean;
  revoked_by: string | null;
  revoked_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface AiCallRow {
  id: string;
  org_id: string;
  campus_id: string;
  user_id: string;
  app_id: string | null;
  tool_name: string;
  summary: string;
  allowed: boolean;
  created_at: Date;
}

export const aiApps = (tx: Knex.Transaction) => tx.withSchema('office').table('ai_apps');
export const aiConnections = (tx: Knex.Transaction) =>
  tx.withSchema('office').table('ai_connections');
export const aiCalls = (tx: Knex.Transaction) => tx.withSchema('office').table('ai_calls');

export const MCP_TOOLS = [
  {
    name: 'search',
    description:
      'Search non-Confidential office papers by title, tags, and content. Never returns Confidential room papers.',
  },
  {
    name: 'fetch',
    description:
      'Fetch paged text chunks of a non-Confidential paper, prefixed with its title, status, revision, and check state.',
  },
  {
    name: 'see',
    description: 'List open Matters of a Business or non-Confidential papers inside a Matter.',
  },
  {
    name: 'save_note',
    description:
      'Save an AI research note into the Library room as an Unchecked reference paper (origin = ai, checked = false).',
  },
  {
    name: 'file_item',
    description:
      'File an Inbox arrival into a Matter (Working, Records, or Library only; never Confidential).',
  },
  {
    name: 'tag',
    description: 'Update metadata tags on a non-Confidential paper.',
  },
  {
    name: 'record_submission',
    description:
      'Record an outward submission entry for a stamped Final paper outside Confidential.',
  },
] as const;

export const ALLOWED_MCP_TOOL_NAMES = new Set<string>(MCP_TOOLS.map((t) => t.name));

const FETCH_CHUNK_CHARS = 4000;

export async function runMcpTool(
  tx: Knex.Transaction,
  vault: Vault,
  ctx: {
    userId: string;
    orgId: string;
    campusId: string;
    now: Date;
    access: RouteAccess;
  },
  toolName: string,
  rawArgs: Record<string, unknown>,
): Promise<unknown> {
  const reach = ctx.access.reachIn(ctx.campusId);

  if (toolName === 'search') {
    const parsed = z
      .strictObject({
        q: z.string().trim().min(2).max(120),
        limit: z.number().int().min(1).max(25).default(10),
      })
      .parse(rawArgs);
    const like = `%${parsed.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await documents(tx)
      .join('businesses', 'businesses.id', 'documents.business_id')
      .join('matters', 'matters.id', 'documents.matter_id')
      .leftJoin('document_texts', 'document_texts.document_id', 'documents.id')
      .where('documents.campus_id', ctx.campusId)
      .whereNull('documents.removed_at')
      .whereNot('documents.room', 'confidential')
      .modify((q) => {
        void withinReach(q, reach);
      })
      .andWhere((any) => {
        void any
          .whereILike('documents.title', like)
          .orWhereILike('documents.party', like)
          .orWhereRaw("document_texts.tsv @@ websearch_to_tsquery('english', ?)", [parsed.q]);
      })
      .orderBy('documents.updated_at', 'desc')
      .limit(parsed.limit)
      .select<(DocumentRow & { business_code: string; matter_title: string })[]>(
        'documents.*',
        'businesses.code as business_code',
        'matters.title as matter_title',
      );
    return {
      total: rows.length,
      papers: rows.map((r) => ({
        id: r.id,
        title: r.title,
        room: r.room,
        status: r.status,
        checked: r.checked,
        origin: r.origin,
        businessCode: r.business_code,
        matterTitle: r.matter_title,
      })),
    };
  }

  if (toolName === 'fetch') {
    const parsed = z
      .strictObject({
        documentId: z.uuid(),
        chunk: z.number().int().min(0).default(0),
      })
      .parse(rawArgs);
    const doc = await findDocument(tx, parsed.documentId);
    const { business } = await findMatter(tx, doc.matter_id);
    enterBusiness(ctx.access, business);
    if (doc.room === 'confidential') {
      throw noSuchDocument();
    }
    const textRow = await tx
      .withSchema('office')
      .table('document_texts')
      .where('document_id', doc.id)
      .first<{ words: string } | undefined>();
    let fullText = textRow?.words ?? '';
    if (fullText === '') {
      const raw = await vault.read(doc.vault_item_id);
      fullText =
        doc.ext === 'txt' ? raw.toString('utf8') : `[Binary .${doc.ext} file, ${raw.length} bytes]`;
    }
    const rev =
      doc.current_revision === null
        ? null
        : await revisions(tx)
            .where('id', doc.current_revision)
            .first<{ major: number; minor: number }>();
    const revPart =
      rev === null || rev === undefined ? 'no stamped revision' : `Rev ${labelOf(rev)}`;
    const header = `[${doc.title} · Room: ${doc.room} · Status: ${doc.status} (${revPart}) · ${doc.checked ? 'Checked' : 'Unchecked AI research'}]\n\n`;
    const totalChunks = Math.max(1, Math.ceil(fullText.length / FETCH_CHUNK_CHARS));
    const start = parsed.chunk * FETCH_CHUNK_CHARS;
    const slice = fullText.slice(start, start + FETCH_CHUNK_CHARS);
    return {
      documentId: doc.id,
      chunk: parsed.chunk,
      totalChunks,
      content: header + slice,
    };
  }

  if (toolName === 'see') {
    const parsed = z
      .strictObject({
        matterId: z.uuid().optional(),
        businessId: z.uuid().optional(),
      })
      .parse(rawArgs);
    if (parsed.matterId !== undefined) {
      const { matter, business } = await findMatter(tx, parsed.matterId);
      enterBusiness(ctx.access, business);
      const docs = await documents(tx)
        .where({ matter_id: matter.id })
        .whereNull('removed_at')
        .whereNot('room', 'confidential')
        .orderBy('updated_at', 'desc')
        .limit(50)
        .select<DocumentRow[]>('*');
      return {
        matter: { id: matter.id, title: matter.title, state: matter.state },
        papers: docs.map(showDocument),
      };
    }
    const rows = await matters(tx)
      .join('businesses', 'businesses.id', 'matters.business_id')
      .where('matters.campus_id', ctx.campusId)
      .whereNot('matters.state', 'merged')
      .modify((q) => {
        withinReach(q, reach, 'businesses.id', 'businesses.limited');
        if (parsed.businessId !== undefined) void q.where('businesses.id', parsed.businessId);
      })
      .limit(50)
      .select<{ id: string; title: string; state: string; business_code: string }[]>(
        'matters.id',
        'matters.title',
        'matters.state',
        'businesses.code as business_code',
      );
    return { matters: rows };
  }

  if (toolName === 'save_note') {
    const parsed = z
      .strictObject({
        matterId: z.uuid(),
        title: z.string().trim().min(1).max(120),
        content: z.string().min(1).max(200_000),
      })
      .parse(rawArgs);
    const { matter, business } = await findMatter(tx, parsed.matterId);
    enterBusiness(ctx.access, business);
    refuseIfClosed(business);
    refuseStateMarks(parsed.title);
    if ((await twinInMatter(tx, matter.id, parsed.title, 'txt')) !== undefined) {
      throw titleTaken(parsed.title);
    }
    const bytes = Buffer.from(parsed.content, 'utf8');
    const stored = await vault.put(
      whereOf('library', business, matter, parsed.title, 'txt'),
      bytes,
      ctx.now,
    );
    const [paper] = await documents(tx)
      .insert({
        org_id: ctx.orgId,
        campus_id: ctx.campusId,
        business_id: business.id,
        matter_id: matter.id,
        room: 'library',
        title: parsed.title,
        ext: 'txt',
        doc_type: 'research',
        status: 'reference',
        origin: 'ai',
        checked: false,
        vault_item_id: stored.itemId,
        fingerprint: stored.fingerprint,
        size: stored.size,
        created_by: ctx.userId,
      })
      .returning<DocumentRow[]>('*');
    if (paper === undefined) throw new Error('AI research note was not saved.');
    await readTextOf(tx, vault, paper, ctx.now, bytes);
    return showDocument(paper);
  }

  if (toolName === 'file_item') {
    const parsed = z
      .strictObject({
        arrivalId: z.uuid(),
        matterId: z.uuid(),
        room: z.enum(['working', 'records', 'library']),
        title: z.string().trim().min(1).max(120),
        docType: z.enum(DOC_TYPE_KEYS),
      })
      .parse(rawArgs);
    const { matter, business } = await findMatter(tx, parsed.matterId);
    enterBusiness(ctx.access, business);
    refuseIfClosed(business);
    refuseStateMarks(parsed.title);
    const whole = ctx.access.reachIn(ctx.campusId).open;
    const arrival = await waitingArrival(tx, parsed.arrivalId, ctx.campusId, ctx.userId, whole);
    if ((await twinInMatter(tx, matter.id, parsed.title, arrival.ext)) !== undefined) {
      throw titleTaken(parsed.title);
    }
    const moved = await vault.copy(
      arrival.vault_item_id,
      whereOf(parsed.room, business, matter, parsed.title, arrival.ext),
      { withHistory: true },
      ctx.now,
    );
    await vault.remove(arrival.vault_item_id);
    const [paper] = await documents(tx)
      .insert({
        org_id: ctx.orgId,
        campus_id: ctx.campusId,
        business_id: business.id,
        matter_id: matter.id,
        room: parsed.room,
        title: parsed.title,
        ext: arrival.ext,
        doc_type: parsed.docType,
        status: statusIn(parsed.room),
        origin: arrival.source,
        checked: true,
        vault_item_id: moved.itemId,
        fingerprint: moved.fingerprint,
        size: moved.size,
        created_by: ctx.userId,
      })
      .returning<DocumentRow[]>('*');
    if (paper === undefined) throw new Error('Paper was not saved from MCP.');
    await arrivals(tx).where('id', arrival.id).update({
      state: 'filed',
      document_id: paper.id,
      handled_at: ctx.now,
      handled_by: ctx.userId,
      updated_at: tx.fn.now(),
    });
    await readTextOf(tx, vault, paper, ctx.now);
    return showDocument(paper);
  }

  if (toolName === 'tag') {
    const parsed = z
      .strictObject({
        documentId: z.uuid(),
        party: z.string().max(120).nullable().optional(),
        summary: z.string().max(500).nullable().optional(),
      })
      .parse(rawArgs);
    const doc = await findDocument(tx, parsed.documentId);
    const { business } = await findMatter(tx, doc.matter_id);
    enterBusiness(ctx.access, business);
    if (doc.room === 'confidential') throw noSuchDocument();
    const [updated] = await documents(tx)
      .where('id', doc.id)
      .update({
        ...(parsed.party === undefined ? {} : { party: parsed.party }),
        ...(parsed.summary === undefined ? {} : { summary: parsed.summary }),
        updated_at: tx.fn.now(),
      })
      .returning<DocumentRow[]>('*');
    return updated === undefined ? showDocument(doc) : showDocument(updated);
  }

  if (toolName === 'record_submission') {
    const parsed = z
      .strictObject({
        documentId: z.uuid(),
        party: z.string().min(2).max(120),
        mode: z.enum(MODE_KEYS),
        entryDate: z.iso.date(),
      })
      .parse(rawArgs);
    const doc = await findDocument(tx, parsed.documentId);
    const { business } = await findMatter(tx, doc.matter_id);
    enterBusiness(ctx.access, business);
    if (doc.room === 'confidential') throw noSuchDocument();
    if (doc.current_revision === null) {
      throw new Refusal(
        409,
        'NOT_FINAL',
        'Only a stamped Final paper can be recorded as sent out.',
      );
    }
    const entry = await addEntry(tx, {
      orgId: ctx.orgId,
      campusId: ctx.campusId,
      businessId: business.id,
      direction: 'outward',
      entryDate: parsed.entryDate,
      party: parsed.party,
      subject: doc.title,
      mode: parsed.mode,
      theirRef: null,
      takenBy: null,
      proof: null,
      dueDate: null,
      keptAt: null,
      documentId: doc.id,
      revisionId: doc.current_revision,
      confidential: false,
      by: ctx.userId,
      at: ctx.now,
      today: indiaDay(ctx.now),
    });
    return { entryId: entry.id, number: entry.number };
  }

  void officeAsAWhole;
  throw new Refusal(403, 'NOT_ALLOWED', `The tool "${toolName}" is not exposed over MCP.`);
}
