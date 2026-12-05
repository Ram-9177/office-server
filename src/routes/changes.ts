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
      }),
    },
    async work({ tx, params, query, access, vault }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();

      const fromSnap = await resolveSnapshot(tx, vault, paper, query.from);
      const toSnap = await resolveSnapshot(tx, vault, paper, query.to);

      const beforeParas = paragraphsOf(fromSnap.bytes, paper.ext);
      const afterParas = paragraphsOf(toSnap.bytes, paper.ext);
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
          from: { ref: query.from, label: fromSnap.label, at: fromSnap.at.toISOString() },
          to: { ref: query.to, label: toSnap.label, at: toSnap.at.toISOString() },
          summary,
          paragraphs: diffs,
          trackedAuthors: tracked?.authors ?? [],
          sessionEditors: sessionEditors.length > 0 ? sessionEditors : ['Not known'],
        },
      };
    },
  }),
];
