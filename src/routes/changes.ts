import type { Knex } from 'knex';
import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness } from '../services/businesses';
import {
  findDocument,
  maySee,
  noSuchDocument,
  versions,
  type DocumentRow,
  type VersionRow,
} from '../services/documents';
import { pageOf } from '../services/reach';
import { revisions, labelOf, type RevisionRow } from '../services/revisions';
import { diffParagraphs, paragraphsOf, readWordTrackedChanges } from '../text/diff';
import type { Vault } from '../vault';
import { lockPaper, refuseIfReadOnly } from './working';
import { runtimeCompleter } from './ai';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from '../services/settings';

interface SessionRow {
  id: string;
  org_id: string;
  campus_id: string;
  document_id: string;
  user_id: string;
  opened_at: Date;
}

const editSessions = (tx: Knex.Transaction) => tx.withSchema('office').table('edit_sessions');

const REF_SHAPE = /^(working|v\d+|rev:[0-9a-f-]{36})$/;

async function resolveSnapshot(
  tx: Knex.Transaction,
  vault: Vault,
  paper: DocumentRow,
  ref: string,
): Promise<{
  label: string;
  at: Date;
  bytes: Buffer;
}> {
  if (ref === 'working') {
    return {
      label: 'Working file',
      at: paper.updated_at,
      bytes: await vault.read(paper.vault_item_id),
    };
  }
  if (ref.startsWith('v')) {
    const n = Number(ref.slice(1));
    const v = await versions(tx)
      .where({ document_id: paper.id, n })
      .first<VersionRow | undefined>();
    if (v === undefined) throw new Refusal(404, 'NOT_FOUND', `There is no version ${ref}.`);
    return {
      label: `v${v.n}`,
      at: v.saved_at,
      bytes: await vault.read(paper.vault_item_id, v.vault_version_id),
    };
  }
  const revId = ref.slice(4);
  const rev = await revisions(tx)
    .where({ id: revId, document_id: paper.id })
    .first<RevisionRow | undefined>();
  if (rev === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such stamped copy.');
  return {
    label: `Rev ${labelOf(rev)}`,
    at: rev.stamped_at,
    bytes: await vault.read(rev.vault_item_id),
  };
}

type ReadAccess = Parameters<typeof enterBusiness>[0] & Parameters<typeof maySee>[0];

/** A paper the person may read, or "no such paper". */
async function readable(tx: Knex.Transaction, access: ReadAccess, id: string) {
  const paper = await findDocument(tx, id);
  const business = await findBusiness(tx, paper.business_id);
  enterBusiness(access, business);
  if (!maySee(access, paper, business)) throw noSuchDocument();
  return paper;
}

/**
 * The two sides of a comparison: `to` is always of this paper; `from` is of this paper, or of another
 * paper the person may read (Batch 19). Both are read as paragraphs.
 */
async function twoSides(
  tx: Knex.Transaction,
  vault: Vault,
  access: ReadAccess,
  id: string,
  ask: { from: string; to: string; fromDoc?: string | undefined },
) {
  const paper = await readable(tx, access, id);
  const other =
    ask.fromDoc === undefined || ask.fromDoc === paper.id
      ? null
      : await readable(tx, access, ask.fromDoc);
  const left = other ?? paper;
  const fromSnap = await resolveSnapshot(tx, vault, left, ask.from);
  const toSnap = await resolveSnapshot(tx, vault, paper, ask.to);
  return {
    paper,
    other,
    fromSnap,
    toSnap,
    beforeParas: paragraphsOf(fromSnap.bytes, left.ext),
    afterParas: paragraphsOf(toSnap.bytes, paper.ext),
  };
}

/**
 * Who changed what: editing sessions, Word tracked changes, and comparing any two versions (batch 8).
 */
export const CHANGE_ROUTES: RouteDefinition[] = [
  route({
    method: 'post',
    path: '/documents/:id/open-edit',
    permission: 'office.document.edit',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access, record, vault, actingAt }) {
      const { paper, business, matter, place } = await lockPaper(tx, params.id, access);
      if (paper.room !== 'working') {
        throw new Refusal(
          409,
          'NOT_A_WORKING_PAPER',
          'Only a working paper can be opened for editing.',
        );
      }
      refuseIfReadOnly(business, matter);

      const editLink = await vault.editLink(paper.vault_item_id);
      const grant = actingAt(place);
      const [session] = await editSessions(tx)
        .insert({
          org_id: paper.org_id,
          campus_id: paper.campus_id,
          document_id: paper.id,
          user_id: user.userId,
          opened_at: now,
          assignment_id: grant.assignmentId,
          role: grant.role,
        })
        .returning<SessionRow[]>('*');
      if (session === undefined) throw new Error('The editing session was not written.');

      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: { editOpened: { sessionId: session.id } },
      });

      return {
        status: 201,
        body: {
          sessionId: session.id,
          openedAt: session.opened_at.toISOString(),
          editLink,
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id/changes',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      query: paged({}),
    },
    async work({ tx, params, query, access, vault }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();

      const found = editSessions(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'edit_sessions.user_id')
        .where('edit_sessions.document_id', paper.id);
      const { total, rows } = await pageOf<SessionRow & { user_name: string | null }>(
        found,
        query,
        [
          { column: 'edit_sessions.opened_at', order: 'desc' },
          { column: 'edit_sessions.id', order: 'asc' },
        ],
        ['edit_sessions.*', 'shadow_users.display_name as user_name'],
      );

      let tracked = {
        supported: false,
        paragraphs: [] as ReturnType<typeof readWordTrackedChanges>['paragraphs'],
        authors: [] as { author: string; count: number }[],
        totalChanges: 0,
      };
      if (paper.ext.toLowerCase() === 'docx') {
        const bytes = await vault.read(paper.vault_item_id);
        tracked = readWordTrackedChanges(bytes);
      }

      return {
        status: 200,
        body: {
          tracked,
          sessions: {
            page: query.page,
            pageSize: query.pageSize,
            total,
            rows: rows.map((each) => ({
              id: each.id,
              user: { id: each.user_id, name: each.user_name },
              openedAt: each.opened_at.toISOString(),
            })),
          },
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id/compare',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      query: z.strictObject({
        from: z
          .string({ error: 'Pick the earlier version to compare from.' })
          .regex(REF_SHAPE, { error: 'Give the version as v1, rev:<id>, or working.' }),
        to: z
          .string({ error: 'Pick the newer version to compare to.' })
          .regex(REF_SHAPE, { error: 'Give the version as v1, rev:<id>, or working.' }),
        // Batch 19: the left side may be another paper altogether, that the person may also read.
        fromDoc: input.id('Pick the other paper to compare with.').optional(),
      }),
    },
    async work({ tx, params, query, access, vault }) {
      const { paper, other, fromSnap, toSnap, beforeParas, afterParas } = await twoSides(
        tx,
        vault,
        access,
        params.id,
        query,
      );
      const diffs = diffParagraphs(beforeParas, afterParas);

      const tracked =
        paper.ext.toLowerCase() === 'docx' ? readWordTrackedChanges(toSnap.bytes) : null;

      // Attribute session editors between `from` and `to` (or prior to `to`).
      const low = fromSnap.at <= toSnap.at ? fromSnap.at : toSnap.at;
      const high = fromSnap.at <= toSnap.at ? toSnap.at : fromSnap.at;
      const windowSessions = await editSessions(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'edit_sessions.user_id')
        .where('edit_sessions.document_id', paper.id)
        .where('edit_sessions.opened_at', '>=', new Date(low.getTime() - 60_000))
        .where('edit_sessions.opened_at', '<=', high)
        .select<{ user_id: string; user_name: string | null; opened_at: Date }[]>(
          'edit_sessions.user_id',
          'shadow_users.display_name as user_name',
          'edit_sessions.opened_at',
        );

      const sessionEditors = [
        ...new Set(
          windowSessions
            .map((s) => s.user_name)
            .filter((name): name is string => name !== null && name !== ''),
        ),
      ];

      const summary = {
        same: diffs.filter((d) => d.kind === 'same').length,
        added: diffs.filter((d) => d.kind === 'added').length,
        removed: diffs.filter((d) => d.kind === 'removed').length,
        changed: diffs.filter((d) => d.kind === 'changed').length,
      };

      return {
        status: 200,
        body: {
          from: {
            ref: query.from,
            label: fromSnap.label,
            at: fromSnap.at.toISOString(),
            paper: other === null ? null : { id: other.id, title: other.title },
          },
          to: { ref: query.to, label: toSnap.label, at: toSnap.at.toISOString() },
          summary,
          paragraphs: diffs,
          trackedAuthors: tracked?.authors ?? [],
          sessionEditors: sessionEditors.length > 0 ? sessionEditors : ['Not known'],
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/compare/ask',
    permission: 'office.document.view',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        from: z
          .string()
          .regex(REF_SHAPE, { error: 'Give the version as v1, rev:<id>, or working.' }),
        to: z.string().regex(REF_SHAPE, { error: 'Give the version as v1, rev:<id>, or working.' }),
        fromDoc: input.id('Pick the other paper to compare with.').optional(),
        question: z.string().trim().max(2000).default(''),
        model: z
          .string()
          .regex(/^[A-Za-z0-9._:-]{2,80}$/, { error: 'Pick a model from the list.' })
          .optional(),
      }),
    },
    async work({ tx, user, now, params, body, access, vault, unchanged }) {
      const sides = await twoSides(tx, vault, access, params.id, body);
      unchanged();
      const confidentialAllowed =
        (await readSetting(
          tx,
          OFFICE_SETTINGS,
          'ai.confidential',
          { campusId: sides.paper.campus_id, businessId: null },
          now,
        )) ?? SETTING_DEFAULTS['ai.confidential'];
      const secret = [sides.paper, sides.other].some((each) => each?.room === 'confidential');
      if (secret && !confidentialAllowed) {
        throw new Refusal(
          403,
          'CONFIDENTIAL',
          'Papers of the Confidential room are not sent to the AI.',
        );
      }
      const ai = await runtimeCompleter(tx, sides.paper.campus_id, body.model, {
        ...user,
        at: now,
        what: 'compare',
      });
      if (ai === null) {
        throw new Refusal(
          409,
          'AI_OFF',
          'The AI is not switched on. An admin switches it on in Connections.',
        );
      }
      const side = (label: string, paras: string[]) =>
        `${label}\n${paras.map((p, i) => `[${i + 1}] ${p}`).join('\n')}`.slice(0, 60_000);
      const leftName =
        sides.other === null
          ? sides.fromSnap.label
          : `${sides.other.title} (${sides.fromSnap.label})`;
      let answer: string;
      try {
        answer = await ai.complete(
          [
            'You compare two versions of an office paper, or two papers, for an Indian office.',
            'Answer in plain, short English. Name paragraphs by their numbers, like [3].',
            'Say what differs that matters (amounts, dates, names, duties, conditions), what one has',
            'that the other lacks, and anything that looks risky. Do not invent; if unsure, say so.',
            'You only advise: you never change either paper.',
          ].join(' '),
          [
            side(`LEFT: ${leftName}`, sides.beforeParas),
            side(`RIGHT: ${sides.paper.title} (${sides.toSnap.label})`, sides.afterParas),
            body.question === ''
              ? 'QUESTION: What are the differences that matter, and which side is safer for the office?'
              : `QUESTION: ${body.question}`,
          ].join('\n\n'),
        );
      } catch {
        throw new Refusal(503, 'AI_AWAY', 'The AI did not answer. Try again in a minute.');
      }
      return { status: 200, body: { answer, model: ai.settings.model } };
    },
  }),
];
