import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../access';
import { Refusal } from '../http/errors';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { generateQrPng } from '../paper/qr';
import { enterBusiness, findBusiness, officeAsAWhole } from '../services/businesses';
import { addVersion, documents, findDocument, maySee, noSuchDocument } from '../services/documents';
import { catchUp, labelOf, revisions, type RevisionRow } from '../services/revisions';
import { OFFICE_SETTINGS, SETTING_DEFAULTS, readSetting } from '../services/settings';
import { cleanFile, cleanPdf, pdfOfFile } from '../text/clean';
import {
  intoLetterhead,
  LayoutRefused,
  tidyByRules,
  wordParagraphsOf,
  writeLaidOut,
} from '../text/layout';
import { ALIGNS, fitBody, fitWord, type Align } from '../text/fit';
import { checkedReason, reasonInput } from '../services/reasons';
import { ZipError } from '../text/zip';
import { extensionOf, fingerprintOf, safeName, type Vault } from '../vault';
import { connectionOf, outboundFetch, secretOf } from '../connections/store';
import { addEntry } from '../services/registers';
import { indiaDay } from '../services/revisions';
import { aiChoices, runtimeAi } from './ai';
import { lockPaper, refuseIfReadOnly } from './working';

/**
 * Making a paper ready to leave, and sharing it (Batch 17):
 * - improve the whole paper with one click (the AI, or the office's rules when it is off), seen beside
 *   the paper before anything changes, then saved as a new version in the person's name and role;
 * - the models a person may pick for it;
 * - the office's letterheads, and downloading a paper inside one, as a PDF or a Word file, clean;
 * - sharing the app's own link to a paper by mail, WhatsApp or its QR code: whoever opens it signs in to
 *   the app and sees only what their role allows. Each share is written in the paper's history.
 */
const letterheads = (tx: Parameters<typeof documents>[0]) =>
  tx.withSchema('office').table('letterheads');

interface LetterheadRow {
  id: string;
  name: string;
  vault_item_id: string;
  fingerprint: string;
  added_at: Date;
  retired_at: Date | null;
}

/**
 * The file that leaves the office: clean, on a letterhead or plain, as PDF or Word. The name holds the
 * title only (law 7). Shared by the download and the mail.
 */
export async function outgoingFile(
  tx: Parameters<typeof documents>[0],
  vault: Vault,
  campusId: string,
  paper: { title: string; ext: string; vault_item_id: string },
  ask: {
    letterheadId: string | null;
    format: 'pdf' | 'docx';
    /** Batch 19: each paragraph's alignment, as the person saw it in the look before printing. */
    align?: (Align | null)[] | null;
  },
): Promise<OutgoingFile> {
  return outgoingFrom(
    tx,
    vault,
    campusId,
    {
      title: paper.title,
      ext: paper.ext,
      bytes: await vault.read(paper.vault_item_id),
    },
    ask,
  );
}

export interface OutgoingFile {
  bytes: Buffer;
  ext: string;
  letterheadName: string | null;
  name: string;
  type: string;
}

/**
 * The same, from a file's bytes (Batch 35): the editor's output side shows what is typed, before it is
 * saved, exactly as a print of the saved paper would go out.
 */
export async function outgoingFrom(
  tx: Parameters<typeof documents>[0],
  vault: Vault,
  campusId: string,
  paper: { title: string; ext: string; bytes: Buffer },
  ask: {
    letterheadId: string | null;
    format: 'pdf' | 'docx';
    align?: (Align | null)[] | null;
  },
): Promise<OutgoingFile> {
  let bytes = await cleanFile(paper.bytes, paper.ext);
  let ext = paper.ext.toLowerCase();
  let letterheadName: string | null = null;
  if (ask.letterheadId !== null) {
    const head = await letterheads(tx)
      .where({ id: ask.letterheadId, campus_id: campusId })
      .whereNull('retired_at')
      .first<LetterheadRow | undefined>();
    if (head === undefined)
      throw new Refusal(404, 'NOT_FOUND', 'There is no such letterhead in use.');
    if (ext !== 'docx') {
      throw new Refusal(
        409,
        'WORD_ONLY',
        'Only a Word paper is placed on a letterhead. Send it without one.',
      );
    }
    try {
      // Fitted to the letterhead's page every time; aligned as the person saw it (Batch 19).
      bytes = await cleanFile(
        intoLetterhead(bytes, await vault.read(head.vault_item_id), (body) =>
          fitBody(body, ask.align ?? null),
        ),
        'docx',
      );
    } catch (err) {
      if (err instanceof LayoutRefused) throw new Refusal(409, 'LAYOUT_REFUSED', err.message);
      throw err;
    }
    letterheadName = head.name;
  } else if (ask.align !== undefined && ask.align !== null) {
    if (ext !== 'docx') {
      throw new Refusal(409, 'WORD_ONLY', 'Only a Word paper can be aligned here.');
    }
    bytes = fitWord(bytes, ask.align);
  }
  if (ask.format === 'pdf') {
    const pdf = await pdfOfFile(bytes, ext);
    if (pdf === null) {
      throw new Refusal(
        409,
        'NO_PDF_HERE',
        'A PDF of this kind of file cannot be made here. Send it as it is.',
      );
    }
    bytes = await cleanPdf(pdf);
    ext = 'pdf';
  }
  return {
    bytes,
    ext,
    letterheadName,
    name: `${safeName(paper.title)}.${ext}`,
    type:
      ext === 'pdf'
        ? 'application/pdf'
        : ext === 'docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/octet-stream',
  };
}

/** Each paragraph's alignment, as the person saw it before it left (Batch 19). */
const alignInput = z
  .array(
    z.enum(ALIGNS, { error: 'Align each paragraph left, centre, right or justified.' }).nullable(),
  )
  .max(5000)
  .nullable()
  .default(null);

const laid = z.strictObject({
  title: z.string().trim().max(300).nullable(),
  paragraphs: z
    .array(z.string().trim().min(1).max(20_000), { error: 'Send the paragraphs of the paper.' })
    .min(1, { error: 'A paper needs at least one paragraph.' })
    .max(2_000),
});

const model = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{2,80}$/, { error: 'Pick a model from the list.' })
  .optional();

export async function readablePaper(
  tx: Parameters<typeof documents>[0],
  id: string,
  access: Parameters<typeof enterBusiness>[0] & Parameters<typeof maySee>[0],
) {
  const paper = await findDocument(tx, id);
  const business = await findBusiness(tx, paper.business_id);
  const place = enterBusiness(access, business);
  if (!maySee(access, paper, business)) throw noSuchDocument();
  return { paper, place };
}

const mailSends = (tx: Parameters<typeof documents>[0]) =>
  tx.withSchema('office').table('mail_sends');

export const OUTGOING_ROUTES: RouteDefinition[] = [
  // Every mail sent or tried for a paper, newest first (Batch 17: "all acted on mail").
  route({
    method: 'get',
    path: '/documents/:id/mails',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access }) {
      const { paper } = await readablePaper(tx, params.id, access);
      const rows = await mailSends(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'mail_sends.sent_by')
        .where('mail_sends.document_id', paper.id)
        .orderBy('mail_sends.at', 'desc')
        .limit(50)
        .select<
          {
            to_list: string;
            receiver: string;
            subject: string;
            letterhead: string | null;
            format: string;
            sent: boolean;
            message: string | null;
            register_no: string | null;
            name: string | null;
            role: string | null;
            at: Date;
          }[]
        >(
          'mail_sends.to_list',
          'mail_sends.receiver',
          'mail_sends.subject',
          'mail_sends.letterhead',
          'mail_sends.format',
          'mail_sends.sent',
          'mail_sends.message',
          'mail_sends.register_no',
          'shadow_users.display_name as name',
          'mail_sends.role',
          'mail_sends.at',
        );
      return {
        status: 200,
        body: {
          rows: rows.map((each) => ({
            to: each.to_list,
            receiver: each.receiver,
            subject: each.subject,
            letterhead: each.letterhead,
            format: each.format,
            sent: each.sent,
            message: each.message,
            register: each.register_no,
            by: each.name ?? 'A person who has left',
            role: each.role ? (OFFICE_CATALOGUE.labelOf(each.role) ?? each.role) : null,
            at: each.at.toISOString(),
          })),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/ai/models',
    permission: 'office.document.view',
    kind: 'read',
    async work({ tx, user, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const choices = await aiChoices(tx, user.campusId);
      return { status: 200, body: choices ?? { provider: null, usual: null, models: [] } };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/improve',
    permission: 'office.document.edit',
    // A suggestion only: nothing is saved, so no history line; the person decides.
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z
        .strictObject({
          model,
          // Batch 18: what the person asks of the whole paper; none = tidy the layout only.
          ask: z.string().trim().max(1000, { error: 'Keep it under 1,000 letters.' }).optional(),
        })
        .default({}),
    },
    async work({ tx, user, now, params, body, access, vault, unchanged }) {
      const { paper } = await readablePaper(tx, params.id, access);
      unchanged();
      if (paper.ext.toLowerCase() !== 'docx') {
        throw new Refusal(
          409,
          'CHANGE_IN_ITS_PROGRAM',
          'Only a Word paper is improved here. Open this file in its own program.',
        );
      }
      let words: string[];
      try {
        words = wordParagraphsOf(await vault.read(paper.vault_item_id));
      } catch (err) {
        if (err instanceof ZipError)
          throw new Refusal(409, 'NOT_A_WORD_FILE', 'This file cannot be read as a Word paper.');
        throw err;
      }
      const byRules = tidyByRules(words);
      let after = byRules;
      let by: 'ai' | 'rules' = 'rules';
      const confidentialAllowed =
        paper.room !== 'confidential' ||
        ((await readSetting(
          tx,
          OFFICE_SETTINGS,
          'ai.confidential',
          { campusId: paper.campus_id, businessId: null },
          now,
        )) ??
          SETTING_DEFAULTS['ai.confidential']);
      const ai = await runtimeAi(tx, paper.campus_id, body.model, {
        ...user,
        at: now,
        what: 'improve',
      });
      const asked = body.ask !== undefined && body.ask !== '';
      // A change the person asks for is the AI's work alone: the office's rules cannot stand in for it.
      if (asked && !ai.on) {
        throw new Refusal(
          409,
          'AI_OFF',
          'The AI is not switched on. An admin switches it on in Connections.',
        );
      }
      if (asked && !confidentialAllowed) {
        throw new Refusal(
          403,
          'CONFIDENTIAL',
          'Papers of the Confidential room are not sent to the AI.',
        );
      }
      if (ai.on && confidentialAllowed) {
        try {
          const improved = await ai.client.improve({
            title: paper.title,
            paragraphs: words,
            ...(body.ask === undefined || body.ask === '' ? {} : { ask: body.ask }),
          });
          if (improved !== null) {
            after = improved;
            by = 'ai';
          }
        } catch {
          // The AI is away: the office's rules stand in for a tidy, and the screen says so.
          if (asked) {
            throw new Refusal(
              424,
              'AI_AWAY',
              'The AI did not answer. Try again in a minute, or pick another model.',
            );
          }
        }
        if (asked && by !== 'ai') {
          throw new Refusal(
            424,
            'AI_AWAY',
            'The AI could not change the paper as asked. Try saying it another way.',
          );
        }
      }
      return {
        status: 200,
        body: { before: words, after, by, fingerprint: paper.fingerprint },
      };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/improve/accept',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        laid,
        // The file the suggestion was made from: if it changed since, nothing is written.
        fingerprint: z.string().regex(/^[0-9a-f]{64}$/, { error: 'Ask for the suggestion again.' }),
        viaAi: z.boolean().default(false),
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
      const { paper } = await catchUp(tx, vault, held.paper);
      if (paper.fingerprint !== body.fingerprint) {
        throw new Refusal(
          409,
          'PAPER_CHANGED',
          'The paper changed since the suggestion was made. Ask for it again.',
        );
      }
      let made: Buffer;
      try {
        made = writeLaidOut(await vault.read(paper.vault_item_id), {
          title: body.laid.title === '' ? null : body.laid.title,
          paragraphs: body.laid.paragraphs,
        });
      } catch (err) {
        if (err instanceof LayoutRefused) throw new Refusal(409, 'LAYOUT_REFUSED', err.message);
        throw err;
      }
      const grant = actingAt(held.place);
      const saved = await vault.save(paper.vault_item_id, made, now);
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
        body.viaAi ? 'Layout improved with the AI' : 'Layout tidied',
        { how: body.viaAi ? 'ai' : 'preview', role: grant.role, assignmentId: grant.assignmentId },
      );
      await documents(tx)
        .where('id', paper.id)
        .update({ fingerprint: saved.fingerprint, size: saved.size, updated_at: tx.fn.now() });
      await record({
        place: held.place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          layout: { viaAi: body.viaAi, paragraphs: body.laid.paragraphs.length },
          version: version.n,
          before: { fingerprint: paper.fingerprint },
          after: { fingerprint: saved.fingerprint },
        },
      });
      return { status: 201, body: { version: version.n } };
    },
  }),

  route({
    method: 'get',
    path: '/letterheads',
    permission: 'office.document.view',
    kind: 'read',
    async work({ tx, user, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const rows = await letterheads(tx)
        .where('campus_id', user.campusId)
        .whereNull('retired_at')
        .orderBy('name')
        .select<LetterheadRow[]>('*');
      return {
        status: 200,
        body: {
          rows: rows.map((row) => ({
            id: row.id,
            name: row.name,
            addedAt: row.added_at.toISOString(),
          })),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/letterheads/kept',
    permission: 'office.letterhead.manage',
    kind: 'read',
    async work({ tx, user, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const rows = await letterheads(tx)
        .where('campus_id', user.campusId)
        .orderBy([{ column: 'retired_at', order: 'desc' }, { column: 'name' }])
        .select<LetterheadRow[]>('*');
      return {
        status: 200,
        body: {
          rows: rows.map((row) => ({
            id: row.id,
            name: row.name,
            addedAt: row.added_at.toISOString(),
            retiredAt: row.retired_at?.toISOString() ?? null,
          })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/letterheads',
    permission: 'office.letterhead.manage',
    kind: 'act',
    input: {
      query: z.strictObject({
        name: z
          .string()
          .trim()
          .min(2, { error: 'Name the letterhead, like "Sunrise Educational Trust".' })
          .max(80),
        file: z.string().min(1).max(400),
      }),
      body: z.custom<Buffer>((sent) => Buffer.isBuffer(sent), {
        error: 'Attach the letterhead as a Word file.',
      }),
    },
    async work({ tx, user, now, query, body, access, record, vault }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      if (extensionOf(query.file) !== 'docx') {
        throw new Refusal(
          400,
          'WORD_ONLY',
          'A letterhead is a Word file (.docx) with the header, logo and footer.',
        );
      }
      try {
        intoLetterhead(body, body);
      } catch {
        throw new Refusal(
          400,
          'NOT_A_LETTERHEAD',
          'This file could not be read as a Word letterhead.',
        );
      }
      const twin = await letterheads(tx)
        .where({ campus_id: user.campusId })
        .whereNull('retired_at')
        .whereRaw('lower(name) = lower(?)', [query.name])
        .first<{ id: string } | undefined>('id');
      if (twin !== undefined)
        throw new Refusal(409, 'NAME_TAKEN', 'A letterhead of that name is already in use.');
      const file = await vault.put(
        {
          room: 'records',
          folder: 'Letterheads',
          name: `${safeName(query.name)} ${now.getTime()}.docx`,
        },
        body,
        now,
      );
      const [made] = await letterheads(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          name: query.name,
          vault_item_id: file.itemId,
          fingerprint: fingerprintOf(body),
          added_by: user.userId,
          added_at: now,
        })
        .returning<LetterheadRow[]>('*');
      if (made === undefined) throw new Error('The letterhead was not written.');
      await record({
        place: office,
        recordType: 'letterhead',
        recordId: made.id,
        change: { after: { name: made.name } },
      });
      return {
        status: 201,
        body: { id: made.id, name: made.name, addedAt: made.added_at.toISOString() },
      };
    },
  }),

  route({
    method: 'post',
    path: '/letterheads/:id/retire',
    permission: 'office.letterhead.manage',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const changed = await letterheads(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .whereNull('retired_at')
        .update({ retired_at: now, updated_at: tx.fn.now() });
      if (changed === 0) throw new Refusal(404, 'NOT_FOUND', 'There is no such letterhead in use.');
      await record({
        place: office,
        recordType: 'letterhead',
        recordId: params.id,
        change: { after: { retired: true } },
      });
      return { status: 200, body: null };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/download',
    permission: 'office.copy.make',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        letterheadId: input.id('Pick a letterhead from the list.').nullable().default(null),
        format: z.enum(['pdf', 'docx'], { error: 'Pick PDF or Word.' }).default('pdf'),
        align: alignInput,
        // Why it leaves (Batch 19): a reason from the office's list and a note.
        reason: reasonInput,
        // A print is a download straight to the printer: kept in the history as a print.
        printing: z.boolean().default(false),
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault }) {
      const { paper, place } = await readablePaper(tx, params.id, access);
      const reason = await checkedReason(tx, user.campusId, now, body.reason);
      const { bytes, ext, letterheadName } = await outgoingFile(
        tx,
        vault,
        user.campusId,
        paper,
        body,
      );
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          [body.printing ? 'printedOnLetterhead' : 'downloaded']: {
            letterhead: letterheadName,
            format: ext,
            aligned: body.align !== null,
            reason,
          },
        },
      });
      return {
        status: 201,
        body: null,
        file: {
          // No revision, no date, no "final" in a name that leaves the office (law 7).
          bytes,
          name: `${safeName(paper.title)}.${ext}`,
          type:
            ext === 'pdf'
              ? 'application/pdf'
              : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        },
      };
    },
  }),

  // Mail from the office's own mailbox, through the Power Automate flow the admin connected (Batch 17):
  // the clean file attached, on a letterhead or plain. The line in the outward register is written by
  // the app; the history says who sent it, as which role, and to whom.
  route({
    method: 'post',
    path: '/documents/:id/mail',
    permission: 'office.submission.record',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        to: z
          .array(
            z
              .string()
              .trim()
              .toLowerCase()
              .regex(/^[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}$/, {
                error: 'Type each address like name@example.org.',
              }),
            {
              error: 'Type who it goes to.',
            },
          )
          .min(1, { error: 'Type who it goes to.' })
          .max(20, { error: 'Send it to at most 20 addresses at once.' }),
        receiver: z
          .string()
          .trim()
          .min(2, { error: 'Say who it goes to, for the register.' })
          .max(120),
        subject: z
          .string()
          .trim()
          .min(2, { error: 'Give the mail a subject.' })
          .max(200)
          .regex(/^[^\r\n]*$/, { error: 'Keep the subject on one line.' }),
        message: z.string().trim().max(5000).default(''),
        letterheadId: input.id('Pick a letterhead from the list.').nullable().default(null),
        format: z.enum(['pdf', 'docx'], { error: 'Pick PDF or Word.' }).default('pdf'),
        align: alignInput,
        reason: reasonInput,
        // One key for one click (Batch 17): the same click sent twice is sent once.
        requestKey: z.uuid({ error: 'Send the key of this click.' }).optional(),
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault, actingAt, unchanged }) {
      const { paper, place } = await readablePaper(tx, params.id, access);
      if (body.requestKey !== undefined) {
        // Two of the same click at once wait for each other here.
        await tx.raw('select pg_advisory_xact_lock(hashtext(?))', [body.requestKey]);
        const before = await mailSends(tx)
          .where({ request_key: body.requestKey })
          .first<{ sent: boolean; register_no: string | null; message: string | null } | undefined>(
            'sent',
            'register_no',
            'message',
          );
        if (before !== undefined) {
          unchanged();
          return before.sent
            ? { status: 201, body: { register: before.register_no, sent: true } }
            : {
                status: 424,
                body: {
                  error: before.message ?? 'That mail was not sent.',
                  code: 'FLOW_REFUSED',
                  sent: false,
                },
              };
        }
      }
      const reason = await checkedReason(tx, user.campusId, now, body.reason);
      const flow = await connectionOf(tx, user.campusId, 'flow');
      const address = secretOf(flow);
      if (flow?.enabled !== true || address === undefined) {
        throw new Refusal(
          409,
          'NO_FLOW',
          'Mail is not connected yet. An admin connects Power Automate in Connections.',
        );
      }
      const file = await outgoingFile(tx, vault, user.campusId, paper, body);
      const mostMb =
        (await readSetting(
          tx,
          OFFICE_SETTINGS,
          'mail.most_mb',
          { campusId: user.campusId, businessId: null },
          now,
        )) ?? SETTING_DEFAULTS['mail.most_mb'];
      if (file.bytes.length > mostMb * 1024 * 1024) {
        throw new Refusal(
          413,
          'TOO_BIG_TO_MAIL',
          `This file is larger than ${mostMb} MB, the most the office sends by mail. Send the app's link instead, or ask the admin to raise the limit.`,
        );
      }
      // When the working file is the current Final, the mail is that Final going out: the card then
      // knows who holds it, and a Final that went out cannot be withdrawn. Otherwise it is the working
      // file, and the register line says no Final.
      const final = await revisions(tx)
        .where('document_id', paper.id)
        .whereNull('withdrawn_at')
        .orderBy([
          { column: 'major', order: 'desc' },
          { column: 'minor', order: 'desc' },
        ])
        .first<RevisionRow | undefined>()
        .then((row) =>
          row !== undefined && row.fingerprint === paper.fingerprint ? row : undefined,
        );
      // Written first, sent last: if anything here fails, nothing went and nothing is written; once the
      // flow takes the mail, only the commit is left. When the flow does not take it, what was written
      // for it is undone (back to the savepoint), and the attempt itself is kept: every mail acted on is
      // on the paper (Sri, 5 Dec).
      const grant = actingAt(place);
      await tx.raw('savepoint mail_send');
      const entry = await addEntry(tx, {
        orgId: paper.org_id,
        campusId: paper.campus_id,
        businessId: paper.business_id,
        direction: 'outward',
        entryDate: indiaDay(now),
        party: body.receiver,
        subject: paper.title,
        mode: 'email',
        theirRef: null,
        takenBy: null,
        proof: `Mailed to ${body.to.join(', ')}`.slice(0, 300),
        dueDate: null,
        keptAt: null,
        documentId: paper.id,
        revisionId: final?.id ?? null,
        confidential: paper.room === 'confidential',
        by: user.userId,
        at: now,
        today: indiaDay(now),
      });
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          mailed: {
            to: body.to,
            final: final === undefined ? null : labelOf(final),
            letterhead: file.letterheadName,
            format: file.ext,
            register: entry.number,
            reason,
          },
        },
      });
      let failure: string | null = null;
      let sent: Response | null = null;
      try {
        sent = await outboundFetch(address, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'mail',
            to: body.to.join(';'),
            subject: body.subject,
            body: body.message,
            attachment: {
              name: file.name,
              contentType: file.type,
              contentBytes: file.bytes.toString('base64'),
            },
          }),
        });
      } catch {
        failure = 'The mail flow could not be reached. Nothing was sent; try again in a minute.';
      }
      if (failure === null && sent !== null && !sent.ok) {
        failure = `The mail flow answered ${sent.status}. Nothing was sent; ask the admin to look at the flow.`;
      }
      const attempt = {
        org_id: paper.org_id,
        campus_id: paper.campus_id,
        document_id: paper.id,
        request_key: body.requestKey ?? randomUUID(),
        to_list: body.to.join(', '),
        receiver: body.receiver,
        subject: body.subject,
        letterhead: file.letterheadName,
        format: file.ext === 'pdf' ? 'pdf' : 'docx',
        sent_by: user.userId,
        role: grant.role,
        assignment_id: grant.assignmentId,
        at: now,
      };
      if (failure !== null) {
        await tx.raw('rollback to savepoint mail_send');
        await mailSends(tx).insert({ ...attempt, sent: false, message: failure });
        await record({
          place,
          recordType: 'document',
          recordId: paper.id,
          change: {
            mailFailed: {
              to: body.to,
              letterhead: file.letterheadName,
              format: file.ext,
              reason,
            },
          },
        });
        // Answered, not thrown: the attempt and its line in the history are kept. `sent: false` says so.
        return { status: 200, body: { sent: false, error: failure, code: 'FLOW_REFUSED' } };
      }
      await tx.raw('release savepoint mail_send');
      await mailSends(tx).insert({ ...attempt, sent: true, register_no: entry.number });
      return { status: 201, body: { register: entry.number, sent: true } };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/shared',
    permission: 'office.paper.share',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        how: z.enum(['mail', 'whatsapp', 'qr', 'link'], { error: 'Say how it was shared.' }),
        reason: reasonInput,
      }),
    },
    async work({ tx, user, now, params, body, access, record }) {
      const { paper, place } = await readablePaper(tx, params.id, access);
      const reason = await checkedReason(tx, user.campusId, now, body.reason);
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: { shared: { how: body.how, reason } },
      });
      return { status: 201, body: null };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id/qr',
    permission: 'office.paper.share',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      // Where the app is served, as the person's browser sees it: the code holds the app's own link.
      query: z.strictObject({
        origin: z
          .string()
          .regex(/^https:\/\/[a-z0-9.-]+(:\d+)?$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, {
            error: 'The app’s address is not one a code can point to.',
          }),
      }),
    },
    async work({ tx, params, query, access }) {
      const { paper } = await readablePaper(tx, params.id, access);
      const png = await generateQrPng(`${query.origin}/documents/${paper.id}`);
      return {
        status: 200,
        body: null,
        file: { bytes: png, name: 'paper-code.png', type: 'image/png' },
      };
    },
  }),
];
