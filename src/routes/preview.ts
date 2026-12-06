import type { Knex } from 'knex';
import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../access';
import { Refusal } from '../http/errors';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness } from '../services/businesses';
import { addVersion, documents, findDocument, maySee, noSuchDocument } from '../services/documents';
import { previewOf } from '../services/preview';
import { catchUp } from '../services/revisions';
import { OFFICE_SETTINGS, SETTING_DEFAULTS, readSetting } from '../services/settings';
import { acceptAllWordChanges, cleanFile, cleanPdf, pdfOfFile } from '../text/clean';
import { readingsOf } from '../text/diff';
import { wordsOf } from './paper-ai';
import { editWordParagraph, ParagraphMoved } from '../text/word-edit';
import { safeName } from '../vault';
import { runtimeAi } from './ai';
import { lockPaper, refuseIfReadOnly } from './working';

/**
 * Reading a paper inside the app (Batch 17): the tagged view, the exact look as a PDF, and changing one
 * paragraph from the preview, by hand or with the AI. The preview and its tags stay in the office.
 */
const paragraphChange = z.strictObject({
  op: z.enum(['replace', 'add', 'remove'], {
    error: 'Say whether to change, add or remove the paragraph.',
  }),
  index: z.number({ error: 'Pick the paragraph.' }).int().min(0).max(100_000),
  expected: z.string({ error: 'Pick the paragraph.' }).max(20_000),
  text: z
    .string()
    .trim()
    .min(1, { error: 'Type the words of the paragraph.' })
    .max(20_000, { error: 'Keep a paragraph under 20,000 letters.' })
    .optional(),
  viaAi: z.boolean().default(false),
  note: z.string().trim().max(200).optional(),
});

const paperViews = (tx: Knex.Transaction) => tx.withSchema('office').table('paper_views');

export const PREVIEW_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/documents/:id/preview',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      // Batch 19: mark only what changed after this version.
      query: z.strictObject({
        since: z.coerce
          .number({ error: 'Pick a version to compare from.' })
          .int()
          .min(1, { error: 'Pick a version to compare from.' })
          .max(1_000_000)
          .optional(),
      }),
    },
    async work({ tx, user, params, query, access, vault }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      const seen = await paperViews(tx)
        .where({ user_id: user.userId, document_id: paper.id })
        .first<{ version_n: number; seen_at: Date } | undefined>('version_n', 'seen_at');
      const preview = await previewOf(
        tx,
        vault,
        paper,
        query.since === undefined ? {} : { since: query.since },
      );
      return {
        status: 200,
        body: {
          ...preview,
          // The version this person last read here, and when: "what changed since you last looked".
          lastSeen:
            seen === undefined ? null : { version: seen.version_n, at: seen.seen_at.toISOString() },
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/seen',
    permission: 'office.document.view',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        version: z.number({ error: 'Say which version was read.' }).int().min(1).max(1_000_000),
      }),
    },
    async work({ tx, user, now, params, body, access, unchanged }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      // A look is not an act on the paper: no history line, only the person's own place kept.
      unchanged();
      const newest = await tx
        .withSchema('office')
        .table('versions')
        .where('document_id', paper.id)
        .max<{ n: number | null }>('n as n')
        .first();
      const version = Math.min(body.version, newest?.n ?? body.version);
      await tx.raw(
        `insert into office.paper_views (org_id, campus_id, user_id, document_id, version_n, seen_at)
         values (?, ?, ?, ?, ?, ?)
         on conflict (org_id, user_id, document_id)
         do update set version_n = greatest(office.paper_views.version_n, excluded.version_n),
                       seen_at = excluded.seen_at, updated_at = now()`,
        [paper.org_id, paper.campus_id, user.userId, paper.id, version, now],
      );
      return { status: 200, body: { version } };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id/pdf',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access, vault }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      // The exact look is the paper as it goes out: open suggestions left out, no comment, no saved name. The
      // tags are in the tagged view; a printer reached from here never gets the office's own marks.
      const made = await pdfOfFile(
        await cleanFile(await vault.read(paper.vault_item_id), paper.ext),
        paper.ext,
      );
      const pdf = made === null ? null : await cleanPdf(made);
      if (pdf === null) {
        throw new Refusal(
          409,
          'NO_EXACT_LOOK',
          'This kind of file cannot be shown as it prints here. Read it in the tagged view, or open it in Word.',
        );
      }
      return {
        status: 200,
        body: null,
        file: { bytes: pdf, name: `${safeName(paper.title)}.pdf`, type: 'application/pdf' },
      };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/paragraphs',
    permission: 'office.document.edit',
    kind: 'act',
    input: { params: z.object({ id: input.id() }), body: paragraphChange },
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
      if (held.paper.ext.toLowerCase() !== 'docx') {
        throw new Refusal(
          409,
          'CHANGE_IN_ITS_PROGRAM',
          'Paragraphs are changed here only in Word files. Open this file in its own program to change it.',
        );
      }
      if (body.op !== 'remove' && body.text === undefined) {
        throw new Refusal(400, 'NO_WORDS', 'Type the words of the paragraph.');
      }
      // What Word saved since the app last looked is kept first, as its own version.
      const { paper } = await catchUp(tx, vault, held.paper);
      const grant = actingAt(held.place);
      const name =
        (
          await tx
            .withSchema('office')
            .table('shadow_users')
            .where('id', user.userId)
            .first<{ display_name: string } | undefined>('display_name')
        )?.display_name ?? 'A person';
      const roleLabel = OFFICE_CATALOGUE.labelOf(grant.role) ?? grant.role;

      let changed: Buffer;
      try {
        changed = editWordParagraph(await vault.read(paper.vault_item_id), {
          op: body.op,
          index: body.index,
          expected: body.expected,
          ...(body.text === undefined ? {} : { text: body.text }),
          author: `${name} (${roleLabel}${body.viaAi ? ', with the AI' : ''})`,
          at: now,
        });
      } catch (err) {
        if (err instanceof ParagraphMoved) {
          throw new Refusal(
            409,
            'PARAGRAPH_MOVED',
            'This paragraph changed since you opened the paper. Look at it again, then make your change.',
          );
        }
        throw err;
      }

      const saved = await vault.save(paper.vault_item_id, changed, now);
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
        body.note ?? null,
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
          paragraph: { op: body.op, index: body.index, viaAi: body.viaAi },
          version: version.n,
          before: { fingerprint: paper.fingerprint },
          after: { fingerprint: saved.fingerprint },
        },
      });
      return { status: 201, body: { version: version.n } };
    },
  }),

  // Accept every open suggestion (Batch 17, E2): only then do they go out. The person's own choice.
  route({
    method: 'post',
    path: '/documents/:id/accept-changes',
    permission: 'office.document.edit',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        // The number the person saw: if more came in since, they look again first.
        seen: z.number().int().min(1).max(100_000),
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault, actingAt }) {
      const held = await lockPaper(tx, params.id, access);
      if (held.paper.room !== 'working') {
        throw new Refusal(409, 'NOT_A_WORKING_PAPER', 'Only a working paper can be changed.');
      }
      refuseIfReadOnly(held.business, held.matter);
      if (held.paper.ext.toLowerCase() !== 'docx') {
        throw new Refusal(409, 'WORD_ONLY', 'Only a Word paper holds suggestions to accept.');
      }
      const { paper } = await catchUp(tx, vault, held.paper);
      const bytes = await vault.read(paper.vault_item_id);
      const open = readingsOf(bytes, 'docx').open;
      if (open === 0) {
        throw new Refusal(409, 'NOTHING_OPEN', 'There is no suggestion waiting in this paper.');
      }
      if (open !== body.seen) {
        throw new Refusal(
          409,
          'PAPER_CHANGED',
          `The paper now holds ${open} suggestions, not ${body.seen}. Look at them again, then accept.`,
        );
      }
      const grant = actingAt(held.place);
      const saved = await vault.save(paper.vault_item_id, acceptAllWordChanges(bytes), now);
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
        `Accepted ${open} suggestion${open === 1 ? '' : 's'}`,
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
          accepted: { suggestions: open },
          version: version.n,
          before: { fingerprint: paper.fingerprint },
          after: { fingerprint: saved.fingerprint },
        },
      });
      return { status: 201, body: { version: version.n, accepted: open } };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/ai-rewrite',
    permission: 'office.document.edit',
    // An act that changes nothing: the suggestion is only shown, and the person decides.
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        passage: z
          .string()
          .trim()
          .min(1, { error: 'Pick the words for the AI.' })
          .max(8_000, { error: 'Pick fewer words: at most 8,000 letters.' }),
        ask: z
          .string()
          .trim()
          .min(2, { error: 'Say what the AI should do.' })
          .max(500, { error: 'Keep the ask under 500 letters.' }),
        model: z
          .string()
          .regex(/^[A-Za-z0-9._:-]{2,80}$/, { error: 'Pick a model from the list.' })
          .optional(),
      }),
    },
    async work({ tx, user, now, params, body, access, unchanged }) {
      const paper = await findDocument(tx, params.id);
      const business = await findBusiness(tx, paper.business_id);
      // Asks "may this person change papers here?": the AI is offered only to who may then use its words.
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();
      unchanged();
      if (paper.room === 'confidential') {
        const allowed =
          (await readSetting(
            tx,
            OFFICE_SETTINGS,
            'ai.confidential',
            { campusId: paper.campus_id, businessId: null },
            now,
          )) ?? SETTING_DEFAULTS['ai.confidential'];
        if (!allowed) {
          throw new Refusal(
            403,
            'CONFIDENTIAL',
            'Papers of the Confidential room are not sent to the AI.',
          );
        }
      }
      const ai = await runtimeAi(tx, paper.campus_id, body.model, {
        ...user,
        at: now,
        what: 'rewrite',
      });
      if (!ai.on) {
        throw new Refusal(
          409,
          'AI_OFF',
          'The AI is not switched on. An admin switches it on in Connections.',
        );
      }
      try {
        const suggestion = await ai.client.rewrite({
          title: paper.title,
          passage: body.passage,
          ask: body.ask,
          // The whole paper goes with it, so the change fits the rest (Batch 18).
          paper: await wordsOf(tx, paper),
        });
        return { status: 200, body: { suggestion } };
      } catch {
        throw new Refusal(424, 'AI_AWAY', 'The AI did not answer. Try again in a minute.');
      }
    },
  }),
];
