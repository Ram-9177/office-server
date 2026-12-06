import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness } from '../services/businesses';
import {
  carry,
  documents,
  FILING_ROOMS,
  findDocument,
  folderOf,
  maySee,
  noSuchDocument,
  showDocument,
  showVersion,
  statusIn,
  titleTaken,
  twinInMatter,
  versions,
  whereOf,
  type DocumentRow,
  type VersionRow,
} from '../services/documents';
import { typeOf } from '../services/kinds';
import { findMatter, matters, refuseIfClosed, type MatterRow } from '../services/matters';
import { pageOf } from '../services/reach';
import { holdersOf, showEntry, wentOf } from '../services/registers';
import { printsAndScansOf, showPrint, showScan } from '../services/prints';
import { documentTexts, showText, type TextRow } from '../services/texts';
import { currentOf, revisions, showRevision, type RevisionRow } from '../services/revisions';
import { VaultError } from '../vault';

/**
 * Papers: what is filed under a Matter (the plan, "The six screens": Matter and Document).
 *
 * A paper is seen by whoever may see papers in its Business; one in the Confidential room only by the
 * people named for that room. To anyone else such a paper is "no such paper": asking cannot show that
 * it exists.
 */
export const DOCUMENT_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/matters/:id/documents',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      query: paged({
        room: z
          .enum([...FILING_ROOMS, 'legacy'], { error: 'Pick a room from the list.' })
          .optional(),
      }),
    },
    async work({ tx, params, query, access }) {
      const { matter, business } = await findMatter(tx, params.id);
      const place = enterBusiness(access, business);
      const confidential = access.may('office.confidential.open', place);

      const found = documents(tx)
        .where('matter_id', matter.id)
        .whereNull('removed_at')
        .modify((q) => {
          if (query.room !== undefined) void q.where('room', query.room);
          if (!confidential) void q.whereNot('room', 'confidential');
        });
      const { total, rows } = await pageOf<DocumentRow>(found, query, [
        { column: 'updated_at', order: 'desc' },
        { column: 'created_at', order: 'desc' },
        { column: 'id', order: 'asc' },
      ]);
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map(showDocument),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      const matter = await matters(tx).where('id', paper.matter_id).first<MatterRow>();
      const saved = await versions(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'versions.saved_by')
        // Batch 17: each version's short summary, made by the heartbeat when the AI is on.
        .leftJoin('version_texts', 'version_texts.version_id', 'versions.id')
        .where('versions.document_id', paper.id)
        .orderBy('versions.n', 'desc')
        .select<(VersionRow & { saved_by_name: string | null; summary: string | null })[]>(
          'versions.*',
          'shadow_users.display_name as saved_by_name',
          'version_texts.summary',
        );

      const stamped = await revisions(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'revisions.stamped_by')
        .leftJoin('versions', 'versions.id', 'revisions.from_version_id')
        .where('revisions.document_id', paper.id)
        .orderBy([
          { column: 'revisions.major', order: 'desc' },
          { column: 'revisions.minor', order: 'desc' },
        ])
        .select<(RevisionRow & { stamped_by_name: string | null; from_version: number | null })[]>(
          'revisions.*',
          'shadow_users.display_name as stamped_by_name',
          'versions.n as from_version',
        );
      const current = currentOf(stamped);
      const went = await wentOf(tx, paper.id);
      const { printRows, scanRows } = await printsAndScansOf(tx, paper.id);
      const words = await documentTexts(tx)
        .where('document_id', paper.id)
        .first<TextRow | undefined>();

      return {
        status: 200,
        body: {
          ...showDocument(paper),
          business: { id: business.id, code: business.code, name: business.name },
          matter: { id: matter?.id ?? paper.matter_id, title: matter?.title ?? null },
          // True when the working file has moved on since the current final: the next stamp is due.
          changedSinceStamp: current !== undefined && current.fingerprint !== paper.fingerprint,
          revisions: stamped.map((each) => ({
            ...showRevision(each, current),
            // Where this stamped copy went: who received it, on what day, how, and the proof.
            went: went.filter((line) => line.revision_id === each.id).map(showEntry),
            prints: printRows.filter((p) => p.revision_id === each.id).map(showPrint),
            scans: scanRows.filter((s) => s.revision_id === each.id).map(showScan),
          })),
          // Who holds which final. `behind` marks a receiver who still holds an old one.
          holders: holdersOf(went, stamped, current),
          // Whether the words inside the file are searched, in words a person reads.
          text: showText(words),
          versions: saved.map(showVersion),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id/content',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      query: z.strictObject({
        version: z.coerce
          .number({ error: 'Give the version as a whole number, from 1.' })
          .int({ error: 'Give the version as a whole number, from 1.' })
          .min(1, { error: 'Give the version as a whole number, from 1.' })
          .optional(),
      }),
    },
    async work({ tx, params, query, access, vault }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();

      let versionId: string | undefined;
      if (query.version !== undefined) {
        const wanted = await versions(tx)
          .where({ document_id: paper.id, n: query.version })
          .first<VersionRow | undefined>();
        if (wanted === undefined) {
          throw new Refusal(404, 'NOT_FOUND', 'This paper has no such version.');
        }
        versionId = wanted.vault_version_id;
      }
      return {
        status: 200,
        body: null,
        file: {
          bytes: await vault.read(paper.vault_item_id, versionId),
          name: showDocument(paper).fileName,
          type: typeOf(paper.ext),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/refile',
    permission: 'office.document.refile',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        matterId: input.id('Pick the Matter this paper belongs to.'),
        room: z.enum(FILING_ROOMS, { error: 'Pick the room this paper goes to.' }).optional(),
      }),
    },
    async work({ tx, now, params, body, access, record, unchanged, vault, afterCommit }) {
      const paper = await documents(tx)
        .where('id', params.id)
        .whereNull('removed_at')
        .forUpdate()
        .first<DocumentRow | undefined>();
      if (paper === undefined) throw noSuchDocument();
      const from = await findBusiness(tx, paper.business_id);
      // The paper leaves one place and enters another: the person must be allowed in both.
      enterBusiness(access, from);
      if (!maySee(access, paper, from)) throw noSuchDocument();
      const { matter, business } = await findMatter(tx, body.matterId);
      const place = enterBusiness(access, business);
      const room = body.room ?? (paper.room === 'legacy' ? 'records' : paper.room);

      if (room === 'confidential' && !access.may('office.confidential.open', place)) {
        throw new Refusal(
          403,
          'NOT_NAMED',
          'You are not named for the Confidential room, so you cannot file a paper there.',
        );
      }
      if (paper.matter_id === matter.id && paper.room === room) {
        unchanged();
        return { status: 200, body: showDocument(paper) };
      }
      const stamps = await revisions(tx).where('document_id', paper.id).select<RevisionRow[]>('*');
      if (stamps.length > 0 && (room !== paper.room || business.id !== from.id)) {
        // A stamped copy carries the Business's short code in its name, and stays where it was frozen.
        throw new Refusal(
          409,
          'HAS_STAMPS',
          'This paper has stamped copies, so it stays in its room and its Business. It can be moved to another Matter of the same Business.',
        );
      }
      refuseIfClosed(business);
      if (matter.state !== 'open') {
        throw new Refusal(
          409,
          'MATTER_NOT_OPEN',
          `"${matter.title}" is not open. Pick an open Matter, or ask the records owner to reopen it.`,
        );
      }
      if ((await twinInMatter(tx, matter.id, paper.title, paper.ext, paper.id)) !== undefined) {
        throw titleTaken(paper.title);
      }

      let moved: { itemId: string; versionId: string };
      try {
        moved = await carry(
          vault,
          { itemId: paper.vault_item_id, room: paper.room, fingerprint: paper.fingerprint },
          whereOf(room, business, matter, paper.title, paper.ext),
          now,
          afterCommit,
        );
      } catch (err) {
        if (err instanceof VaultError && err.code === 'NAME_TAKEN') throw titleTaken(paper.title);
        throw err;
      }
      const [refiled] = await documents(tx)
        .where('id', paper.id)
        .update({
          business_id: business.id,
          matter_id: matter.id,
          room,
          // A draft that leaves Working is no longer pencil; a record that enters it becomes a draft.
          status: room === paper.room ? paper.status : statusIn(room),
          vault_item_id: moved.itemId,
          updated_at: tx.fn.now(),
        })
        .returning<DocumentRow[]>('*');
      if (refiled === undefined) throw noSuchDocument();
      // Its stamped copies follow it to the new Matter's folder in Records.
      for (const each of stamps) {
        await vault.rename(each.vault_item_id, {
          folder: folderOf(business, matter),
          name: each.file_name,
        });
      }
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          before: { businessId: paper.business_id, matterId: paper.matter_id, room: paper.room },
          after: { businessId: business.id, matterId: matter.id, room },
        },
      });
      return { status: 200, body: showDocument(refiled) };
    },
  }),
];
