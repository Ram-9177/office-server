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

/**
 * The office's own editor (Batch 32, Sri, 11 Dec 2026: "the user should not depend on outside").
 *
 * A paper is opened from its Word file and saved back as a new Word version, so every other part of
 * the office (versions, compare, Mark Final, the clean copy, print, search) works as before, and the
 * file still opens in Word for anyone who has it. A new paper written here arrives in the Inbox and is
 * filed like any other.
 */

const note = z.string().trim().max(200, { error: 'Keep the note under 200 letters.' }).optional();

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

export const EDITOR_ROUTES: RouteDefinition[] = [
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
];
