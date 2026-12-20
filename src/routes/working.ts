import type { Knex } from 'knex';
import { cleanFile } from '../text/clean';
import { z } from 'zod';
import { checkedReason, reasonInput } from '../services/reasons';
import { Refusal } from '../http/errors';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness, tidy, type BusinessRow } from '../services/businesses';
import {
  addVersion,
  documents,
  fileNameOf,
  folderOf,
  maySee,
  noSuchDocument,
  showDocument,
  showVersion,
  titleTaken,
  twinInMatter,
  type DocumentRow,
} from '../services/documents';
import { typeOf } from '../services/kinds';
import { matters, type MatterRow } from '../services/matters';
import {
  catchUp,
  currentOf,
  labelOf,
  outwardName,
  revisions,
  revisionsOf,
  showRevision,
  stamp,
  withdraw,
  type RevisionRow,
} from '../services/revisions';
import { wentOf } from '../services/registers';
import { readTextOf } from '../services/texts';
import { refuseStateMarks } from '../services/titles';
import { extensionOf, fingerprintOf, VaultError } from '../vault';
import { paperTags, paperTitle } from './inbox';

/**
 * Working on a paper, and marking it Final (the plan, "One file per document. Final is a stamp").
 *
 * A working paper is one living file: every save is a new version of the same file. Marking it Final
 * freezes a copy into Records, as a new revision or a small correction, with a change note every time.
 * Whoever did the work presses the stamp: nobody approves, and the Chairman has nothing to click.
 * After a stamp the work goes on in the same file, and the next stamp follows.
 */
export const reason = (why: string) =>
  z
    .string({ error: why })
    .transform(tidy)
    .pipe(
      z.string().min(3, { error: why }).max(300, { error: 'Keep the reason under 300 letters.' }),
    );

/** A tag as it is changed: not sent, it is left alone; sent empty, it is cleared. */
const tagToChange = (most: number, what: string) =>
  z
    .string({ error: `Type ${what} as plain words.` })
    .transform(tidy)
    .pipe(z.string().max(most, { error: `Keep ${what} under ${most} letters.` }))
    .nullable()
    .transform((typed) => (typed === '' ? null : typed))
    .optional();

/** A paper, locked for this request, with its Business and its Matter. Hidden papers are "no such paper". */
export async function lockPaper(
  tx: Knex.Transaction,
  id: string,
  access: Parameters<typeof enterBusiness>[0] & Parameters<typeof maySee>[0],
) {
  const paper = await documents(tx)
    .where('id', id)
    .whereNull('removed_at')
    .forUpdate()
    .first<DocumentRow | undefined>();
  if (paper === undefined) throw noSuchDocument();
  const business = await findBusiness(tx, paper.business_id);
  const place = enterBusiness(access, business);
  if (!maySee(access, paper, business)) throw noSuchDocument();
  const matter = await matters(tx).where('id', paper.matter_id).first<MatterRow | undefined>();
  if (matter === undefined) throw noSuchDocument();
  return { paper, business, matter, place };
}

/** What is filed under a closed Business or a closed Matter stays, read-only. */
export function refuseIfReadOnly(business: BusinessRow, matter: MatterRow): void {
  const closed =
    business.state === 'closed' ? business.name : matter.state !== 'open' ? matter.title : null;
  if (closed !== null) {
    throw new Refusal(
      409,
      'READ_ONLY',
      `"${closed}" is closed, so its papers are read-only. Ask the records owner to reopen it.`,
    );
  }
}

const notWorking = () =>
  new Refusal(
    409,
    'NOT_A_WORKING_PAPER',
    'This paper is kept as it came, and is not changed. Only a working paper takes a new version.',
  );

/** A revision with its paper locked, its Business and its Matter. */
export async function lockRevision(
  tx: Knex.Transaction,
  id: string,
  access: Parameters<typeof lockPaper>[2],
) {
  const found = await revisions(tx).where('id', id).first<RevisionRow | undefined>();
  if (found === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such stamped copy.');
  const held = await lockPaper(tx, found.document_id, access);
  return { revision: found, ...held };
}

export const WORKING_ROUTES: RouteDefinition[] = [
  route({
    method: 'post',
    path: '/documents/:id/versions',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      query: z.strictObject({
        name: z
          .string({ error: 'Give the file its name, as it is on your computer.' })
          .min(1, { error: 'Give the file its name, as it is on your computer.' })
          .max(400, { error: 'The name of the file is too long.' }),
        note: z
          .string()
          .transform(tidy)
          .pipe(z.string().max(200, { error: 'Keep the note under 200 letters.' }))
          .optional(),
      }),
      body: z.custom<Buffer>((sent) => Buffer.isBuffer(sent), {
        error: 'Attach a file. It is sent as it is, not as text.',
      }),
    },
    async work({ tx, user, now, params, query, body, access, record, vault, actingAt }) {
      const held = await lockPaper(tx, params.id, access);
      if (held.paper.room !== 'working') throw notWorking();
      refuseIfReadOnly(held.business, held.matter);
      if (body.length === 0) {
        throw new Refusal(
          400,
          'EMPTY_FILE',
          'This file is empty. Check it on your computer and send it again.',
        );
      }
      const ext = extensionOf(query.name);
      if (ext !== held.paper.ext) {
        throw new Refusal(
          400,
          'OTHER_KIND_OF_FILE',
          `This paper is a ${held.paper.ext === '' ? 'file with no extension' : `.${held.paper.ext} file`}. Save your work as that, or file the other file as a new paper.`,
        );
      }
      // What Word saved since the app last looked is kept as a version of its own first.
      const { paper } = await catchUp(tx, vault, held.paper);
      if (fingerprintOf(body) === paper.fingerprint) {
        throw new Refusal(
          409,
          'NOTHING_CHANGED',
          'This is the same file as the last version. Nothing was saved.',
        );
      }

      const saved = await vault.save(paper.vault_item_id, body, now);
      const version = await addVersion(
        tx,
        paper,
        {
          versionId: saved.versionId,
          fingerprint: saved.fingerprint,
          size: saved.size,
          savedAt: now,
        },
        user.userId,
        query.note === undefined || query.note === '' ? null : query.note,
        {
          how: 'app',
          role: actingAt(held.place).role,
          assignmentId: actingAt(held.place).assignmentId,
        },
      );
      const [updated] = await documents(tx)
        .where('id', paper.id)
        .update({ fingerprint: saved.fingerprint, size: saved.size, updated_at: tx.fn.now() })
        .returning<DocumentRow[]>('*');
      if (updated === undefined) throw noSuchDocument();
      await record({
        place: held.place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          version: version.n,
          before: { fingerprint: paper.fingerprint },
          after: { fingerprint: saved.fingerprint, size: saved.size },
        },
      });
      await readTextOf(tx, vault, updated, now, body);
      return { status: 201, body: { ...showDocument(updated), version: showVersion(version) } };
    },
  }),

  route({
    method: 'patch',
    path: '/documents/:id',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      // Only what is sent is changed: a tag that is not named keeps its value, and one sent empty is cleared.
      body: z
        .strictObject({
          title: paperTitle.optional(),
          docType: paperTags.docType.optional(),
          party: tagToChange(120, 'the party'),
          docDate: z.iso
            .date({ error: 'Give the date of the paper as year-month-day.' })
            .nullable()
            .optional(),
          refNo: tagToChange(80, 'the reference number'),
          summary: tagToChange(500, 'the summary'),
        })
        .refine((sent) => Object.values(sent).some((each) => each !== undefined), {
          error: 'Say what to change.',
        }),
    },
    async work({ tx, params, body, access, record, unchanged, vault }) {
      const { paper, business, matter, place } = await lockPaper(tx, params.id, access);
      refuseIfReadOnly(business, matter);

      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const set = (key: string, column: keyof DocumentRow, value: unknown, was: unknown) => {
        if (value === undefined || value === was) return;
        before[key] = was;
        after[key] = value;
        columns[column] = value;
      };
      const columns: Record<string, unknown> = {};
      set('title', 'title', body.title, paper.title);
      set('docType', 'doc_type', body.docType, paper.doc_type);
      set('party', 'party', body.party, paper.party);
      set('docDate', 'doc_date', body.docDate, showDocument(paper).docDate);
      set('refNo', 'ref_no', body.refNo, paper.ref_no);
      set('summary', 'summary', body.summary, paper.summary);
      if (Object.keys(after).length === 0) {
        unchanged();
        return { status: 200, body: showDocument(paper) };
      }

      if (typeof after.title === 'string') {
        refuseStateMarks(after.title);
        if ((await twinInMatter(tx, matter.id, after.title, paper.ext, paper.id)) !== undefined) {
          throw titleTaken(after.title);
        }
        try {
          await vault.rename(paper.vault_item_id, {
            folder: folderOf(business, matter),
            name: fileNameOf(after.title, paper.ext),
          });
        } catch (err) {
          if (err instanceof VaultError && err.code === 'NAME_TAKEN') throw titleTaken(after.title);
          throw err;
        }
      }
      const [updated] = await documents(tx)
        .where('id', paper.id)
        .update({ ...columns, updated_at: tx.fn.now() })
        .returning<DocumentRow[]>('*');
      if (updated === undefined) throw noSuchDocument();
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: { before, after },
      });
      return { status: 200, body: showDocument(updated) };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/remove',
    permission: 'office.draft.delete',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        reason: reason('Say in a few words why this draft is being deleted.'),
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault, afterCommit }) {
      const { paper, place } = await lockPaper(tx, params.id, access);
      if (paper.room !== 'working') {
        throw new Refusal(
          409,
          'NOT_A_DRAFT',
          'Only a draft can be deleted. A paper that was filed as it came is kept; the records owner can re-file it.',
        );
      }
      if ((await revisionsOf(tx, paper.id)).length > 0) {
        throw new Refusal(
          409,
          'HAS_STAMPS',
          'This paper has been marked Final, so it is kept. A stamped copy can be withdrawn, with a reason.',
        );
      }
      if (paper.created_by !== user.userId && !access.may('office.draft.deleteany', place)) {
        throw new Refusal(
          403,
          'NOT_YOURS',
          'This draft is not yours. The person who filed it or the records owner can delete it.',
        );
      }

      await documents(tx)
        .where('id', paper.id)
        .update({ removed_at: now, removed_by: user.userId, updated_at: tx.fn.now() });
      // The file leaves the vault only once the paper is written as deleted for good.
      afterCommit(() => vault.remove(paper.vault_item_id));
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          before: { title: paper.title, status: paper.status, fingerprint: paper.fingerprint },
          after: { removed: true, reason: body.reason },
        },
      });
      return { status: 200, body: { id: paper.id, removed: true } };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/stamp',
    permission: 'office.document.stamp',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        size: z.enum(['revision', 'correction'], {
          error: 'Say whether this is a new revision or a small correction.',
        }),
        changeNote: reason('Say in one line what changed. Every stamp says why.'),
        onWhoseWord: z
          .string()
          .transform(tidy)
          .pipe(z.string().max(120, { error: 'Keep the name under 120 letters.' }))
          .nullable()
          .optional()
          .transform((typed) => (typed === undefined || typed === '' ? null : typed)),
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault }) {
      const held = await lockPaper(tx, params.id, access);
      refuseIfReadOnly(held.business, held.matter);

      const { revision, paper } = await stamp(tx, vault, held.paper, held.business, held.matter, {
        size: body.size,
        changeNote: body.changeNote,
        onWhoseWord: body.onWhoseWord,
        by: user.userId,
        at: now,
      });
      await record({
        place: held.place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          before: { currentRevision: held.paper.current_revision, status: held.paper.status },
          after: { currentRevision: paper.current_revision, status: paper.status },
          revisionId: revision.id,
          changeNote: revision.change_note,
          onWhoseWord: revision.on_whose_word,
          fingerprint: revision.fingerprint,
        },
      });
      // If Word had saved the file since the last look, its words are read now too.
      await readTextOf(tx, vault, paper, now);
      return {
        status: 201,
        body: { ...showDocument(paper), revision: showRevision(revision, revision) },
      };
    },
  }),

  route({
    method: 'post',
    path: '/revisions/:id/withdraw',
    permission: 'office.revision.withdraw',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        reason: reason('Say in a few words why this stamped copy is being withdrawn.'),
      }),
    },
    async work({ tx, user, now, params, body, access, record, unchanged }) {
      const { revision, place } = await lockRevision(tx, params.id, access);
      if (
        revision.stamped_by !== user.userId &&
        !access.may('office.revision.withdrawany', place)
      ) {
        throw new Refusal(
          403,
          'NOT_YOURS',
          'You did not stamp this copy. The person who did or the records owner can withdraw it.',
        );
      }
      const [gone] = (await wentOf(tx, revision.document_id)).filter(
        (line) => line.revision_id === revision.id,
      );
      if (gone !== undefined && revision.withdrawn_at === null) {
        throw new Refusal(
          409,
          'ALREADY_WENT',
          `This copy has gone out: ${gone.party} holds it (${gone.number}). It cannot be taken back here. Mark a correction Final and send that.`,
        );
      }
      const done = await withdraw(tx, revision, { by: user.userId, at: now, reason: body.reason });
      if (done === 'already') {
        unchanged();
        return { status: 200, body: { id: revision.id, withdrawn: true } };
      }
      await record({
        place,
        recordType: 'document',
        recordId: revision.document_id,
        change: {
          revisionId: revision.id,
          before: { withdrawn: false, label: labelOf(revision) },
          after: {
            withdrawn: true,
            reason: body.reason,
            currentRevision: done.paper.current_revision,
            status: done.paper.status,
          },
        },
      });
      return { status: 200, body: showDocument(done.paper) };
    },
  }),

  route({
    method: 'get',
    path: '/revisions/:id/content',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access, vault }) {
      const found = await revisions(tx).where('id', params.id).first<RevisionRow | undefined>();
      if (found === undefined)
        throw new Refusal(404, 'NOT_FOUND', 'There is no such stamped copy.');
      const paper = await documents(tx)
        .where('id', found.document_id)
        .first<DocumentRow | undefined>();
      if (paper === undefined) throw noSuchDocument();
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      return {
        status: 200,
        body: null,
        // Inside the office the copy keeps its stamped name, revision and all.
        file: {
          bytes: await vault.read(found.vault_item_id),
          name: found.file_name,
          type: typeOf(paper.ext),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/revisions/:id/copy',
    permission: 'office.copy.make',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      // Why it goes out, like a print (Batch 19's rule; UAT, 20 Dec 2026: the clean copy asked nothing).
      body: z.strictObject({ reason: reasonInput }),
    },
    async work({ tx, user, now, params, body, access, record, vault }) {
      const why = await checkedReason(tx, user.campusId, now, body.reason);
      const { revision, paper, place } = await lockRevision(tx, params.id, access);
      const current = currentOf(await revisionsOf(tx, paper.id));
      if (revision.withdrawn_at !== null) {
        throw new Refusal(
          409,
          'WITHDRAWN',
          'This stamped copy was withdrawn. It is not sent outside.',
        );
      }
      if (current !== undefined && current.id !== revision.id) {
        throw new Refusal(
          409,
          'NOT_CURRENT',
          `This is not the current final. Send Rev ${labelOf(current)} instead.`,
        );
      }

      // Nothing that leaves the office shows a revision: the copy carries the title, and no more.
      const name = outwardName(paper);
      const [made] = await tx
        .withSchema('office')
        .table('outward_copies')
        .insert({
          org_id: paper.org_id,
          campus_id: paper.campus_id,
          revision_id: revision.id,
          file_name: name,
          fingerprint: revision.fingerprint,
          made_by: user.userId,
          made_at: now,
        })
        .returning<{ id: string }[]>('id');
      if (made === undefined) throw new Error('The copy was not written down.');
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          outwardCopy: made.id,
          revisionId: revision.id,
          fileName: name,
          fingerprint: revision.fingerprint,
          reason: why,
        },
      });
      return {
        status: 201,
        body: null,
        // Law 7: the copy that leaves holds no tracked change, comment or name saved inside the file.
        file: {
          bytes: await cleanFile(await vault.read(revision.vault_item_id), paper.ext),
          name,
          type: typeOf(paper.ext),
        },
      };
    },
  }),
];
