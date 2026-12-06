import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../access';
import { hear, readWav, VOICE_LANGUAGES, VoiceRefused, type VoiceLanguage } from '../ai/voice';
import { outboundFetch } from '../connections/store';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness } from '../services/businesses';
import { findDocument, maySee, noSuchDocument } from '../services/documents';
import { findMatter } from '../services/matters';
import { pageOf } from '../services/reach';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from '../services/settings';
import { aiChoices, runtimeAiSettings } from './ai';

/**
 * Voice notes (Batch 19, Sri, 6 December): speak in Telugu, Hindi, English or a mix, and the office's AI
 * writes it down, in the language spoken and in English. Three uses: a note left on a paper or a
 * Matter (the sound is kept, in the vault); dictating a paragraph into a paper; asking the AI by voice.
 * For dictating and asking, the sound is not kept: only the words the person then uses.
 *
 * The person reads and corrects the words before a note is kept. A note is never changed or deleted.
 */
const clips = (tx: Knex.Transaction) => tx.withSchema('office').table('voice_clips');
const notes = (tx: Knex.Transaction) => tx.withSchema('office').table('voice_notes');

interface ClipRow {
  id: string;
  org_id: string;
  campus_id: string;
  by_user: string;
  document_id: string | null;
  matter_id: string | null;
  vault_item_id: string;
  bytes: number;
  language: string;
  heard: string;
  english: string | null;
}

interface NoteRow {
  id: string;
  clip_id: string;
  by_user: string;
  by_name: string | null;
  by_role: string;
  language: string;
  text: string;
  english: string | null;
  created_at: Date;
  seconds: number;
}

type Access = Parameters<typeof enterBusiness>[0] & Parameters<typeof maySee>[0];

/** Where a note is: a paper the person may read, or a Matter they reach. */
async function placeOf(
  tx: Knex.Transaction,
  access: Access,
  on: { documentId?: string; matterId?: string },
) {
  if (on.documentId !== undefined) {
    const paper = await findDocument(tx, on.documentId);
    const business = await findBusiness(tx, paper.business_id);
    const place = enterBusiness(access, business);
    if (!maySee(access, paper, business)) throw noSuchDocument();
    return {
      place,
      paper,
      matterId: null,
      documentId: paper.id,
      confidential: paper.room === 'confidential',
    };
  }
  if (on.matterId !== undefined) {
    const { matter, business } = await findMatter(tx, on.matterId);
    const place = enterBusiness(access, business);
    return { place, paper: null, matterId: matter.id, documentId: null, confidential: false };
  }
  throw new Refusal(400, 'SAY_WHERE', 'Say which paper or Matter the voice is for.');
}

const showNote = (row: NoteRow) => ({
  id: row.id,
  clipId: row.clip_id,
  by: { id: row.by_user, name: row.by_name },
  role: row.by_role,
  roleLabel: OFFICE_CATALOGUE.labelOf(row.by_role) ?? row.by_role,
  language: row.language,
  languageName:
    (VOICE_LANGUAGES as Record<string, string>)[row.language] ?? row.language.toUpperCase(),
  text: row.text,
  english: row.english,
  seconds: Math.round(Number(row.seconds) * 10) / 10,
  at: row.created_at.toISOString(),
});

const noteInput = z.strictObject({
  clipId: input.id('Record the note first.'),
  text: z
    .string({ error: 'Check the words of the note.' })
    .trim()
    .min(1, { error: 'Check the words of the note.' })
    .max(20_000, { error: 'Keep a note under 20,000 letters.' }),
  english: z.string().trim().max(20_000).nullable().default(null),
});

async function keepNote(
  tx: Knex.Transaction,
  ctx: {
    user: { userId: string; orgId: string; campusId: string };
    on: { documentId: string | null; matterId: string | null };
    role: string;
    body: z.infer<typeof noteInput>;
  },
) {
  const clip = await clips(tx).where({ id: ctx.body.clipId }).first<ClipRow | undefined>();
  if (
    clip === undefined ||
    clip.by_user !== ctx.user.userId ||
    clip.document_id !== ctx.on.documentId ||
    clip.matter_id !== ctx.on.matterId
  ) {
    throw new Refusal(
      404,
      'NOT_FOUND',
      'There is no such recording of yours here. Record it again.',
    );
  }
  const already = () =>
    new Refusal(409, 'ALREADY_KEPT', 'This recording is already kept as a note.');
  const twice = await notes(tx).where({ clip_id: clip.id }).first<{ id: string } | undefined>('id');
  if (twice !== undefined) throw already();
  // Two of the same click at once: the database keeps one, and the other is told it is kept.
  const [made] = await notes(tx)
    .insert({
      org_id: clip.org_id,
      campus_id: clip.campus_id,
      clip_id: clip.id,
      document_id: ctx.on.documentId,
      matter_id: ctx.on.matterId,
      by_user: ctx.user.userId,
      by_role: ctx.role,
      language: clip.language,
      text: ctx.body.text,
      english: ctx.body.english,
    })
    .onConflict(['org_id', 'clip_id'])
    .ignore()
    .returning<{ id: string; created_at: Date }[]>(['id', 'created_at']);
  if (made === undefined) throw already();
  return { made, clip };
}

async function listNotes(
  tx: Knex.Transaction,
  where: { document_id?: string; matter_id?: string },
  query: { page: number; pageSize: number },
) {
  const found = notes(tx)
    .join('voice_clips', 'voice_clips.id', 'voice_notes.clip_id')
    .leftJoin('shadow_users', 'shadow_users.id', 'voice_notes.by_user')
    .where(Object.fromEntries(Object.entries(where).map(([k, v]) => [`voice_notes.${k}`, v])));
  const { total, rows } = await pageOf<NoteRow>(
    found,
    query,
    [
      { column: 'voice_notes.created_at', order: 'desc' },
      { column: 'voice_notes.id', order: 'asc' },
    ],
    [
      'voice_notes.*',
      'shadow_users.display_name as by_name',
      // 16,000 samples a second, two bytes each, after the 44 bytes that head the file.
      tx.raw('greatest(voice_clips.bytes - 44, 0) / 32000.0 as seconds'),
    ],
  );
  return { page: query.page, pageSize: query.pageSize, total, rows: rows.map(showNote) };
}

export const VOICE_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/voice/settings',
    permission: 'office.document.view',
    kind: 'read',
    async work({ tx, user, now, access }) {
      access.reachIn(user.campusId);
      const choices = await aiChoices(tx, user.campusId);
      const mostMinutes =
        (await readSetting(
          tx,
          OFFICE_SETTINGS,
          'voice.most_minutes',
          { campusId: user.campusId, businessId: null },
          now,
        )) ?? SETTING_DEFAULTS['voice.most_minutes'];
      const on = choices !== null && choices.provider !== 'claude';
      return {
        status: 200,
        body: {
          on,
          provider: choices?.provider ?? null,
          // Said on the screen before anyone records, so nobody speaks for nothing.
          why: on
            ? null
            : choices === null
              ? 'Voice needs the AI. An admin connects Gemini or OpenAI in Connections.'
              : 'Voice needs the office’s AI to be Gemini or OpenAI: Claude cannot listen to sound.',
          mostMinutes,
          languages: Object.entries(VOICE_LANGUAGES).map(([code, name]) => ({ code, name })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/voice/hear',
    permission: 'office.document.view',
    kind: 'act',
    input: {
      query: z
        .strictObject({
          for: z.enum(['note', 'dictate', 'ask'], { error: 'Say what the voice is for.' }),
          documentId: input.id('Pick the paper.').optional(),
          matterId: input.id('Pick the Matter.').optional(),
          language: z
            .enum(Object.keys(VOICE_LANGUAGES) as [VoiceLanguage, ...VoiceLanguage[]], {
              error: 'Pick the language spoken, or Any.',
            })
            .default('auto'),
        })
        .refine((q) => !(q.documentId !== undefined && q.matterId !== undefined), {
          error: 'A voice note is for one paper or one Matter.',
        }),
      body: z.custom<Buffer>((sent) => Buffer.isBuffer(sent), {
        error: 'Record your voice first.',
      }),
    },
    async work({ tx, user, now, query, body, access, record, vault, unchanged }) {
      const where = await placeOf(tx, access, query);
      const at = { campusId: user.campusId, businessId: null };
      const most =
        (await readSetting(tx, OFFICE_SETTINGS, 'voice.most_minutes', at, now)) ??
        SETTING_DEFAULTS['voice.most_minutes'];
      let seconds: number;
      try {
        seconds = readWav(body).seconds;
      } catch (err) {
        if (err instanceof VoiceRefused) throw new Refusal(400, err.code, err.message);
        throw err;
      }
      if (seconds < 0.5) {
        throw new Refusal(
          400,
          'TOO_SHORT',
          'The recording is too short. Hold and speak, then stop.',
        );
      }
      if (seconds > most * 60 + 2) {
        throw new Refusal(
          413,
          'TOO_LONG',
          `A voice note is at most ${most} minutes. Record it in parts.`,
        );
      }
      const confidentialAllowed =
        (await readSetting(tx, OFFICE_SETTINGS, 'ai.confidential', at, now)) ??
        SETTING_DEFAULTS['ai.confidential'];
      if (where.confidential && !confidentialAllowed) {
        throw new Refusal(
          403,
          'CONFIDENTIAL',
          'Voice is heard by the AI company, and papers of the Confidential room are not sent to it. Type the note instead.',
        );
      }
      const choices = await aiChoices(tx, user.campusId);
      const settings = await runtimeAiSettings(tx, user.campusId, undefined, {
        ...user,
        at: now,
        what: 'voice',
      });
      if (choices === null || settings === null) {
        throw new Refusal(
          409,
          'AI_OFF',
          'Voice needs the AI. An admin connects Gemini or OpenAI in Connections.',
        );
      }
      let heard;
      try {
        heard = await hear(
          settings,
          process.env.AI_PROVIDER?.trim() ? fetch : outboundFetch,
          body,
          query.language,
        );
      } catch (err) {
        if (err instanceof VoiceRefused) {
          throw new Refusal(
            err.code === 'VOICE_AWAY' ? 503 : err.code === 'VOICE_NOT_WITH_CLAUDE' ? 409 : 422,
            err.code,
            err.message,
          );
        }
        throw err;
      }
      if (query.for !== 'note') {
        // Dictation and questions keep no sound: only the words, once the person uses them.
        unchanged();
        return { status: 200, body: { clipId: null, seconds, ...heard } };
      }
      const file = await vault.put(
        {
          room: where.confidential ? 'confidential' : 'records',
          folder: 'Voice notes',
          // Its own name always: two recordings in the same moment are two files.
          name: `voice ${now.getTime()} ${randomUUID()}.wav`,
        },
        body,
        now,
      );
      const [clip] = await clips(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          by_user: user.userId,
          document_id: where.documentId,
          matter_id: where.matterId,
          vault_item_id: file.itemId,
          mime: 'audio/wav',
          bytes: body.length,
          language: heard.language,
          heard: heard.text,
          english: heard.english,
        })
        .returning<{ id: string }[]>('id');
      if (clip === undefined) throw new Error('The recording was not written.');
      await record({
        place: where.place,
        recordType: where.documentId === null ? 'matter' : 'document',
        recordId: where.documentId ?? where.matterId ?? '',
        change: { voiceRecorded: { clipId: clip.id, language: heard.language, seconds } },
      });
      return { status: 201, body: { clipId: clip.id, seconds, ...heard } };
    },
  }),

  route({
    method: 'post',
    path: '/documents/:id/voice-notes',
    permission: 'office.document.view',
    kind: 'act',
    input: { params: z.object({ id: input.id() }), body: noteInput },
    async work({ tx, user, params, body, access, record, actingAt }) {
      const where = await placeOf(tx, access, { documentId: params.id });
      const role = actingAt(where.place).role;
      const { made, clip } = await keepNote(tx, {
        user,
        on: { documentId: where.documentId, matterId: null },
        role,
        body,
      });
      await record({
        place: where.place,
        recordType: 'document',
        recordId: params.id,
        change: {
          voiceNote: {
            noteId: made.id,
            language: clip.language,
            // Whether the person corrected what the AI heard.
            corrected: body.text !== clip.heard,
          },
        },
      });
      return { status: 201, body: { id: made.id, at: made.created_at.toISOString() } };
    },
  }),

  route({
    method: 'post',
    path: '/matters/:id/voice-notes',
    permission: 'office.document.view',
    kind: 'act',
    input: { params: z.object({ id: input.id() }), body: noteInput },
    async work({ tx, user, params, body, access, record, actingAt }) {
      const where = await placeOf(tx, access, { matterId: params.id });
      const role = actingAt(where.place).role;
      const { made, clip } = await keepNote(tx, {
        user,
        on: { documentId: null, matterId: where.matterId },
        role,
        body,
      });
      await record({
        place: where.place,
        recordType: 'matter',
        recordId: params.id,
        change: {
          voiceNote: {
            noteId: made.id,
            language: clip.language,
            corrected: body.text !== clip.heard,
          },
        },
      });
      return { status: 201, body: { id: made.id, at: made.created_at.toISOString() } };
    },
  }),

  route({
    method: 'get',
    path: '/documents/:id/voice-notes',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }), query: paged({}) },
    async work({ tx, params, query, access }) {
      await placeOf(tx, access, { documentId: params.id });
      return { status: 200, body: await listNotes(tx, { document_id: params.id }, query) };
    },
  }),

  route({
    method: 'get',
    path: '/matters/:id/voice-notes',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }), query: paged({}) },
    async work({ tx, params, query, access }) {
      await placeOf(tx, access, { matterId: params.id });
      return { status: 200, body: await listNotes(tx, { matter_id: params.id }, query) };
    },
  }),

  route({
    method: 'get',
    path: '/voice-clips/:id/audio',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access, vault }) {
      const clip = await clips(tx).where({ id: params.id }).first<ClipRow | undefined>();
      if (clip === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such recording.');
      // Heard only by whoever may read the paper or reach the Matter it was left on.
      await placeOf(tx, access, {
        ...(clip.document_id === null ? {} : { documentId: clip.document_id }),
        ...(clip.matter_id === null ? {} : { matterId: clip.matter_id }),
      });
      return {
        status: 200,
        body: null,
        file: {
          bytes: await vault.read(clip.vault_item_id),
          name: 'voice-note.wav',
          type: 'audio/wav',
        },
      };
    },
  }),
];
