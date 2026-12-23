import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { docxToEditor, NotAWordFile } from '../editor/read';
import { editorDoc } from '../editor/shape';
import { editorToDocx } from '../editor/write';
import { pageLayout, PLAIN_PAGE } from '../editor/page';
import { XmlRefused } from '../editor/xml';
import { inboxPlace, showArrival, takeIn } from '../services/arrivals';
import { enterBusiness, findBusiness } from '../services/businesses';
import {
  addVersion,
  documents,
  findDocument,
  maySee,
  noSuchDocument,
  versions,
  type DocumentRow,
} from '../services/documents';
import { catchUp } from '../services/revisions';
import { fingerprintOf } from '../vault';
import { lockPaper, refuseIfReadOnly } from './working';
import { outgoingFrom } from './outgoing';
import { liveTrace, trailStep } from '../services/trace';
import { readingsOf } from '../text/diff';
import { safeName } from '../vault';

/**
 * The office's own editor (Batch 32, Sri, 11 Dec 2026: "the user should not depend on outside").
 *
 * A paper is opened from its Word file and saved back as a new Word version, so every other part of
 * the office (versions, compare, Mark Final, the clean copy, print, search) works as before, and the
 * file still opens in Word for anyone who has it. A new paper written here arrives in the Inbox and is
 * filed like any other.
 */

const note = z.string().trim().max(200, { error: 'Keep the note under 200 letters.' }).optional();

/** A letterhead to see the output on: none, or one the office keeps in use (Batch 35). */
const onLetterhead = input.id('Pick a letterhead from the list.').nullable().default(null);

const outputBody = z.strictObject({
  doc: editorDoc,
  page: pageLayout.default(PLAIN_PAGE),
  letterheadId: onLetterhead,
});

const notWord = () =>
  new Refusal(
    409,
    'CHANGE_IN_ITS_PROGRAM',
    'Only Word files open in the editor. Open this file in its own program to change it.',
  );

const unreadable = () =>
  new Refusal(
    422,
    'NOT_READABLE',
    'This Word file could not be opened in the editor. Download it and check it opens in Word.',
  );

const latestVersion = async (tx: Parameters<typeof versions>[0], paper: DocumentRow) =>
  Number(
    (
      await versions(tx).where('document_id', paper.id).max<{ last: number | null }[]>('n as last')
    )[0]?.last ?? 0,
  );

const drafts = (tx: Parameters<typeof versions>[0]) =>
  tx.withSchema('office').table('editor_drafts');

interface DraftRow {
  base_version: number | null;
  title: string | null;
  doc: unknown;
  page: unknown;
  updated_at: Date;
}

/** A person's own draft as the screen gets it. */
const shownDraft = (row: DraftRow | undefined) =>
  row === undefined
    ? null
    : {
        ...(row.base_version === null ? {} : { baseVersion: row.base_version }),
        ...(row.title === null ? {} : { title: row.title }),
        doc: row.doc,
        page: row.page,
        savedAt: row.updated_at.toISOString(),
      };

/** The paper a person may write a draft of: one they may see, a working Word file. */
async function paperToDraft(
  tx: Parameters<typeof versions>[0],
  id: string,
  access: Parameters<typeof enterBusiness>[0] & Parameters<typeof maySee>[0],
) {
  const paper = await findDocument(tx, id);
  const business = await findBusiness(tx, paper.business_id);
  const place = enterBusiness(access, business);
  if (!maySee(access, paper, business)) throw noSuchDocument();
  if (paper.ext.toLowerCase() !== 'docx') throw notWord();
  return { paper, place };
}

const draftTitle = z
  .string()
  .trim()
  .max(150, { error: 'Keep the title under 150 letters.' })
  .refine((title) => ![...title].some((letter) => letter.charCodeAt(0) < 32), {
    error: 'The title holds plain words only.',
  });

export const EDITOR_ROUTES: RouteDefinition[] = [
  // Batch 35: the trace beside the editor. What is typed and not saved, word by word, beside who wrote
  // the rest. It saves nothing: an act only because it is sent, and it writes no history.
  route({
    method: 'post',
    path: '/documents/:id/editable/trace',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        baseVersion: z.number().int().min(1).max(1_000_000),
        doc: editorDoc,
        page: pageLayout.default(PLAIN_PAGE),
      }),
    },
    async work({ tx, user, now, params, body, access, vault, actingAt, unchanged }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      const place = enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      if (paper.ext.toLowerCase() !== 'docx') throw notWord();
      unchanged();
      const grant = actingAt(place);
      const name =
        (
          await tx
            .withSchema('office')
            .table('shadow_users')
            .where('id', user.userId)
            .first<{ display_name: string } | undefined>('display_name')
        )?.display_name ?? 'You';
      // Read as a saved Word file is read, so an untouched paragraph is never shown as changed.
      const inside = readingsOf(await editorToDocx(body.doc, body.page), 'docx').inside;
      const trace = await liveTrace(tx, vault, paper, {
        baseVersion: body.baseVersion,
        inside,
        who: { name, role: grant.role, at: now },
      });
      return { status: 200, body: trace };
    },
  }),

  // Batch 35: the output side. The page as it will print, made from what is typed, on a letterhead if
  // one is picked. Nothing is saved; the PDF is the same as a print of the paper once saved.
  route({
    method: 'post',
    path: '/documents/:id/editable/pdf',
    permission: 'office.document.edit',
    kind: 'act',
    input: { params: z.object({ id: input.id() }), body: outputBody },
    async work({ tx, user, params, body, access, vault, unchanged }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      if (paper.ext.toLowerCase() !== 'docx') throw notWord();
      unchanged();
      const file = await outgoingFrom(
        tx,
        vault,
        user.campusId,
        { title: paper.title, ext: 'docx', bytes: await editorToDocx(body.doc, body.page) },
        { letterheadId: body.letterheadId, format: 'pdf' },
      );
      return {
        status: 200,
        body: null,
        file: { bytes: file.bytes, name: file.name, type: file.type },
      };
    },
  }),

  // Batch 35: the history trail, one version at a time, in order: what it changed, who, when, the note.
  route({
    method: 'get',
    path: '/documents/:id/trail',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      query: z.strictObject({
        step: z.coerce
          .number({ error: 'Pick a step of the trail.' })
          .int({ error: 'Pick a step of the trail.' })
          .min(1, { error: 'The trail starts at step 1.' })
          .max(1_000_000)
          .optional(),
      }),
    },
    async work({ tx, params, query, access, vault }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      return { status: 200, body: await trailStep(tx, vault, paper, query.step) };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id/editable',
    permission: 'office.document.edit',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access, vault }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      if (paper.ext.toLowerCase() !== 'docx') throw notWord();
      let opened;
      try {
        opened = docxToEditor(await vault.read(paper.vault_item_id));
      } catch (err) {
        if (err instanceof NotAWordFile || err instanceof XmlRefused) throw unreadable();
        throw err;
      }
      return {
        status: 200,
        body: {
          id: paper.id,
          title: paper.title,
          version: await latestVersion(tx, paper),
          // A stamped copy or a closed place is read here, never changed.
          canSave: paper.room === 'working',
          doc: opened.doc,
          page: opened.page,
          warnings: opened.warnings,
        },
      };
    },
  }),

  route({
    method: 'put',
    path: '/documents/:id/editable',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        // The version the person opened: a save over someone else's newer one is refused.
        baseVersion: z.number().int().min(1).max(1_000_000),
        doc: editorDoc,
        // The page; a save without it keeps a plain A4 page.
        page: pageLayout.default(PLAIN_PAGE),
        note,
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault, actingAt }) {
      const held = await lockPaper(tx, params.id, access);
      if (held.paper.room !== 'working') {
        throw new Refusal(
          409,
          'NOT_A_WORKING_PAPER',
          'Only a working paper can be changed. A stamped copy never changes.',
        );
      }
      refuseIfReadOnly(held.business, held.matter);
      if (held.paper.ext.toLowerCase() !== 'docx') throw notWord();
      // What Word saved since the app last looked is kept first, as its own version.
      const { paper } = await catchUp(tx, vault, held.paper);
      if ((await latestVersion(tx, paper)) !== body.baseVersion) {
        throw new Refusal(
          409,
          'SOMEONE_SAVED',
          'Someone saved this paper after you opened it. Copy your changes, open it again, and add them.',
        );
      }
      const bytes = await editorToDocx(body.doc, body.page);
      // A Word file carries the moment it was written, so the same words never give the same bytes:
      // what is compared is the paper as the editor reads it, before and after.
      const asRead = (file: Buffer) => {
        try {
          const read = docxToEditor(file);
          return JSON.stringify([read.doc, read.page]);
        } catch {
          return null;
        }
      };
      const before = asRead(await vault.read(paper.vault_item_id));
      if (
        fingerprintOf(bytes) === paper.fingerprint ||
        (before !== null && before === asRead(bytes))
      ) {
        throw new Refusal(409, 'NOTHING_CHANGED', 'Nothing changed, so nothing was saved.');
      }
      const grant = actingAt(held.place);
      const saved = await vault.save(paper.vault_item_id, bytes, now);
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
        body.note === undefined || body.note === '' ? 'Written in the app' : body.note,
        { how: 'app', role: grant.role, assignmentId: grant.assignmentId },
      );
      await documents(tx)
        .where('id', paper.id)
        .update({ fingerprint: saved.fingerprint, size: saved.size, updated_at: tx.fn.now() });
      // The version holds the work now: the person's auto-saved draft of it has done its job.
      await drafts(tx).where({ user_id: user.userId, document_id: paper.id }).delete();
      await record({
        place: held.place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          editor: true,
          version: version.n,
          before: { fingerprint: paper.fingerprint },
          after: { fingerprint: saved.fingerprint },
        },
      });
      return { status: 201, body: { version: version.n } };
    },
  }),

  route({
    method: 'post',
    path: '/inbox/written',
    permission: 'office.inbox.add',
    kind: 'act',
    input: {
      body: z.strictObject({
        title: z
          .string({ error: 'Give the paper a title.' })
          .trim()
          .min(3, { error: 'Give the paper a title of at least 3 letters.' })
          .max(150, { error: 'Keep the title under 150 letters.' })
          .refine((title) => !/[\\/:*?"<>|]/.test(title), {
            error: 'A title cannot hold \\ / : * ? " < > or |.',
          }),
        doc: editorDoc,
        page: pageLayout.default(PLAIN_PAGE),
        private: z.boolean().default(false),
      }),
    },
    async work({ tx, user, now, body, access, record, vault }) {
      const { place: office, whole } = inboxPlace(access, user.campusId);
      access.requireAt(office);
      const made = await takeIn(
        tx,
        vault,
        {
          orgId: user.orgId,
          campusId: user.campusId,
          name: `${body.title}.docx`,
          bytes: await editorToDocx(body.doc, body.page),
          by: user.userId,
          at: now,
          keepPrivate: body.private || !whole,
        },
        access,
      );
      await drafts(tx)
        .where({ user_id: user.userId, campus_id: user.campusId })
        .whereNull('document_id')
        .delete();
      await record({
        place: office,
        recordType: 'arrival',
        recordId: made.id,
        change: {
          writtenInTheApp: true,
          after: { name: made.name, fingerprint: made.fingerprint },
        },
      });
      return { status: 201, body: showArrival(made) };
    },
  }),

  // Auto-save (Sri, 16 Dec 2026): the person's own draft, kept a few seconds after they stop typing.
  // Not a version and not in the history: a version is made only by "Save as a new version".
  route({
    method: 'get',
    path: '/documents/:id/draft',
    permission: 'office.document.edit',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, params, access }) {
      const { paper } = await paperToDraft(tx, params.id, access);
      const row = await drafts(tx)
        .where({ user_id: user.userId, document_id: paper.id })
        .first<DraftRow | undefined>();
      return { status: 200, body: { draft: shownDraft(row) } };
    },
  }),

  route({
    method: 'put',
    path: '/documents/:id/draft',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        baseVersion: z.number().int().min(1).max(1_000_000),
        doc: editorDoc,
        page: pageLayout.default(PLAIN_PAGE),
      }),
    },
    async work({ tx, user, now, params, body, access, unchanged }) {
      const { paper } = await paperToDraft(tx, params.id, access);
      if (paper.room !== 'working') {
        throw new Refusal(
          409,
          'NOT_A_WORKING_PAPER',
          'Only a working paper can be changed. A stamped copy never changes.',
        );
      }
      unchanged();
      await drafts(tx)
        .insert({
          org_id: paper.org_id,
          campus_id: paper.campus_id,
          user_id: user.userId,
          document_id: paper.id,
          base_version: body.baseVersion,
          doc: JSON.stringify(body.doc),
          page: JSON.stringify(body.page),
          updated_at: now,
        })
        .onConflict(tx.raw('(campus_id, user_id, document_id) where document_id is not null'))
        .merge(['base_version', 'doc', 'page', 'updated_at']);
      return { status: 200, body: { savedAt: now.toISOString() } };
    },
  }),

  route({
    method: 'delete',
    path: '/documents/:id/draft',
    permission: 'office.document.edit',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, params, access, unchanged }) {
      const { paper } = await paperToDraft(tx, params.id, access);
      unchanged();
      await drafts(tx).where({ user_id: user.userId, document_id: paper.id }).delete();
      return { status: 200, body: { draft: null } };
    },
  }),

  route({
    method: 'get',
    path: '/drafts/new',
    permission: 'office.inbox.add',
    kind: 'read',
    async work({ tx, user, access }) {
      access.requireAt(inboxPlace(access, user.campusId).place);
      const row = await drafts(tx)
        .where({ user_id: user.userId, campus_id: user.campusId })
        .whereNull('document_id')
        .first<DraftRow | undefined>();
      return { status: 200, body: { draft: shownDraft(row) } };
    },
  }),

  route({
    method: 'put',
    path: '/drafts/new',
    permission: 'office.inbox.add',
    kind: 'act',
    input: {
      body: z.strictObject({
        title: draftTitle.default(''),
        doc: editorDoc,
        page: pageLayout.default(PLAIN_PAGE),
      }),
    },
    async work({ tx, user, now, body, access, unchanged }) {
      access.requireAt(inboxPlace(access, user.campusId).place);
      unchanged();
      await drafts(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          user_id: user.userId,
          document_id: null,
          base_version: null,
          title: body.title === '' ? null : body.title,
          doc: JSON.stringify(body.doc),
          page: JSON.stringify(body.page),
          updated_at: now,
        })
        .onConflict(tx.raw('(user_id, campus_id) where document_id is null'))
        .merge(['title', 'doc', 'page', 'updated_at']);
      return { status: 200, body: { savedAt: now.toISOString() } };
    },
  }),

  route({
    method: 'delete',
    path: '/drafts/new',
    permission: 'office.inbox.add',
    kind: 'act',
    async work({ tx, user, access, unchanged }) {
      access.requireAt(inboxPlace(access, user.campusId).place);
      unchanged();
      await drafts(tx)
        .where({ user_id: user.userId, campus_id: user.campusId })
        .whereNull('document_id')
        .delete();
      return { status: 200, body: { draft: null } };
    },
  }),
  // Batch 35: the output side of a new paper, before it is saved to the Inbox.
  route({
    method: 'post',
    path: '/inbox/written/pdf',
    permission: 'office.inbox.add',
    kind: 'act',
    input: { body: outputBody },
    async work({ tx, user, body, access, vault, unchanged }) {
      const { place: office } = inboxPlace(access, user.campusId);
      access.requireAt(office);
      unchanged();
      const file = await outgoingFrom(
        tx,
        vault,
        user.campusId,
        { title: 'New paper', ext: 'docx', bytes: await editorToDocx(body.doc, body.page) },
        { letterheadId: body.letterheadId, format: 'pdf' },
      );
      return {
        status: 200,
        body: null,
        file: { bytes: file.bytes, name: `${safeName('New paper')}.pdf`, type: file.type },
      };
    },
  }),
];
