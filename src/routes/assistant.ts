import type { Knex } from 'knex';
import { z } from 'zod';
import type { Permission, Place } from '../access';
import { aiChatter, costInPaise, type Turn } from '../ai/chat';
import { levelOf, type Level } from '../ai/levels';
import { outboundFetch } from '../connections/store';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { findBusiness, officeAsAWhole, placeOfBusiness } from '../services/businesses';
import { findDocument, maySee, noSuchDocument } from '../services/documents';
import { pageOf } from '../services/reach';
import { OFFICE_SETTINGS, SETTING_DEFAULTS, readSetting } from '../services/settings';
import { canRead, HEAVY, readWithTools } from '../text/tools';
import { extractText, MOST_BYTES, READERS } from '../text/extract';
import { aiChoices, runtimeAiSettings } from './ai';

/**
 * The Assistant (Batch 37, Sri, 23 Dec 2026: "they use full Claude here only, instead of the Claude
 * app"): each person's own chats with the office's AI. Follow-ups, any topic, English and Telugu; an
 * office paper they may open, or a file or a photo from their phone, added to a question.
 *
 * Claude's safeguards, kept here: the AI only answers. It never files, stamps, sends or changes anything;
 * "Make this a Word paper" opens the office's own editor, and the person saves. A paper of the
 * Confidential room is not sent to the AI company unless the admin allowed it (`ai.confidential`). A chat
 * is its owner's alone, the admin's view included; the admin sees only what the AI cost. A file keeps
 * only its words, never the file.
 */
const chats = (tx: Knex.Transaction) => tx.withSchema('office').table('assistant_chats');
const messages = (tx: Knex.Transaction) => tx.withSchema('office').table('assistant_messages');
const files = (tx: Knex.Transaction) => tx.withSchema('office').table('assistant_files');

interface ChatRow {
  id: string;
  org_id: string;
  campus_id: string;
  user_id: string;
  title: string;
  last_at: Date;
  put_away_at: Date | null;
}
interface MessageRow {
  id: string;
  chat_id: string;
  speaker: 'person' | 'assistant';
  text: string;
  added: Added[];
  model: string | null;
  level: string | null;
  cost_paise: number;
  created_at: Date;
}
interface FileRow {
  id: string;
  user_id: string;
  name: string;
  kind: string;
  state: 'read' | 'no_words';
  words: string;
  chars: number;
}
/** What a person added to a question, as the chat shows it again. The words themselves are not kept here. */
type Added =
  | { kind: 'paper'; id: string; title: string; business: string; matter: string }
  | { kind: 'file'; id: string; name: string; chars: number; state: 'read' | 'no_words' };

/** The most words of one paper or one file the AI is given; and of the whole chat it is sent. */
export const MOST_ADDED_CHARS = 24_000;
export const MOST_CHAT_CHARS = 120_000;
/** The most papers and files added to one question. */
export const MOST_ADDED = 5;
/** Photos and files read for their words: the kinds a phone or a computer usually has. */
const FILE_KINDS = new Set([...READERS, ...HEAVY, 'jpg', 'jpeg', 'png', 'webp']);

/** What the Assistant is told before every chat. */
export const ASSISTANT_SYSTEM = [
  "You are the assistant of the Chairman's Office of St. Mary's group of institutions, in India.",
  'You help the office staff and the Chairman with their work: letters and replies, translation,',
  'summaries of long papers, notes for meetings, emails, checking a draft, working out figures, and',
  'any question they have. Answer in the language the person writes in: English, Telugu, Hindi, or',
  'Telugu written in English letters. Indian English spelling; amounts in rupees as ₹1,25,000.',
  'When a paper or a file is added, base the answer on it and name it. If it does not say, say so.',
  'You only answer. You never file, stamp, send, delete or change anything in the office: the',
  'person does that themselves. Never invent a reference number, a date or a name that is not given.',
  'Write plainly. For a letter, give the letter itself, ready to copy, with no notes around it unless',
  'asked. Keep answers as short as the question allows.',
].join(' ');

const cut = (words: string, most: number) =>
  words.length <= most ? words : `${words.slice(0, most)}\n[… the rest is not shown]`;

/** The chat, if it is this person's own and not put away. Anyone else is told there is no such chat. */
async function ownChat(tx: Knex.Transaction, id: string, userId: string): Promise<ChatRow> {
  const found = await chats(tx)
    .where({ id, user_id: userId })
    .whereNull('put_away_at')
    .first<ChatRow | undefined>();
  if (found === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such chat.');
  return found;
}

/** What this office's AI cost this month so far, in paise (India's month). */
async function monthCost(tx: Knex.Transaction, campusId: string, at: Date): Promise<number> {
  const [row] = await messages(tx)
    .where('campus_id', campusId)
    .where('cost_paise', '>', 0)
    .whereRaw(
      `created_at >= (date_trunc('month', ?::timestamptz at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`,
      [at.toISOString()],
    )
    .sum<{ paise: string | null }[]>('cost_paise as paise');
  return Number(row?.paise ?? 0);
}

async function budgetOf(tx: Knex.Transaction, campusId: string, at: Date) {
  const place = { campusId, businessId: null };
  const rupees =
    (await readSetting(tx, OFFICE_SETTINGS, 'assistant.monthly_rupees', place, at)) ??
    SETTING_DEFAULTS['assistant.monthly_rupees'];
  const rate =
    (await readSetting(tx, OFFICE_SETTINGS, 'ai.rupees_per_dollar', place, at)) ??
    SETTING_DEFAULTS['ai.rupees_per_dollar'];
  return { budgetPaise: rupees * 100, rate };
}

/** A paper added to a question: one the person may open, never a Confidential one unless allowed. */
async function paperFor(
  tx: Knex.Transaction,
  access: { may: (permission: Permission, place: Place) => boolean },
  campusId: string,
  id: string,
  at: Date,
): Promise<{ added: Added; words: string }> {
  const paper = await findDocument(tx, id);
  const business = await findBusiness(tx, paper.business_id);
  if (
    !access.may('office.document.view', placeOfBusiness(business)) ||
    !maySee(access, paper, business)
  )
    throw noSuchDocument();
  if (paper.room === 'confidential') {
    const allowed =
      (await readSetting(
        tx,
        OFFICE_SETTINGS,
        'ai.confidential',
        { campusId, businessId: null },
        at,
      )) ?? SETTING_DEFAULTS['ai.confidential'];
    if (!allowed)
      throw new Refusal(
        403,
        'CONFIDENTIAL',
        `"${paper.title}" is in the Confidential room, and its papers are not sent to the AI company. Ask without it, or ask the admin.`,
      );
  }
  const matter = await tx
    .withSchema('office')
    .table('matters')
    .where('id', paper.matter_id)
    .first<{ title: string }>('title');
  const text = await tx
    .withSchema('office')
    .table('document_texts')
    .where('document_id', paper.id)
    .first<{ body: string } | undefined>('body');
  return {
    added: {
      kind: 'paper',
      id: paper.id,
      title: paper.title,
      business: business.code,
      matter: matter?.title ?? '',
    },
    words: text?.body ?? '',
  };
}

/** The chat as the AI is sent it: the newest turns, with what was added to each, within the limit. */
async function turnsOf(tx: Knex.Transaction, chatId: string): Promise<Turn[]> {
  const said = await messages(tx)
    .where('chat_id', chatId)
    .orderBy('n', 'desc')
    .limit(40)
    .select<MessageRow[]>('*');
  const fileIds = said.flatMap((m) => m.added.filter((a) => a.kind === 'file').map((a) => a.id));
  const paperIds = said.flatMap((m) => m.added.filter((a) => a.kind === 'paper').map((a) => a.id));
  const fileWords = new Map(
    (fileIds.length === 0
      ? []
      : await files(tx).whereIn('id', fileIds).select<FileRow[]>('id', 'words')
    ).map((f) => [f.id, f.words]),
  );
  const paperWords = new Map(
    (paperIds.length === 0
      ? []
      : await tx
          .withSchema('office')
          .table('document_texts')
          .whereIn('document_id', paperIds)
          .select<{ document_id: string; body: string }[]>('document_id', 'body')
    ).map((p) => [p.document_id, p.body]),
  );
  const turns: Turn[] = [];
  let left = MOST_CHAT_CHARS;
  for (const message of said) {
    const material = message.added
      .map((a) =>
        a.kind === 'paper'
          ? `--- The office paper "${a.title}" (${a.business}, ${a.matter}) ---\n${cut(paperWords.get(a.id) ?? '(Its words are not read yet: only its title is known.)', MOST_ADDED_CHARS)}`
          : `--- The file "${a.name}" ---\n${a.state === 'read' ? cut(fileWords.get(a.id) ?? '', MOST_ADDED_CHARS) : '(No words could be read from it.)'}`,
      )
      .join('\n\n');
    const text = material === '' ? message.text : `${message.text}\n\n${material}`;
    if (text.length > left && turns.length > 0) break;
    left -= text.length;
    turns.unshift({ speaker: message.speaker, text: cut(text, Math.max(left, 2000)) });
  }
  // A chat sent to the company starts with the person.
  while (turns[0]?.speaker === 'assistant') turns.shift();
  return turns;
}

const showMessage = (m: MessageRow) => ({
  id: m.id,
  speaker: m.speaker,
  text: m.text,
  added: m.added,
  level: m.level,
  costPaise: m.cost_paise,
  at: m.created_at.toISOString(),
});

const PERMISSION = 'office.assistant.use';

export const ASSISTANT_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/assistant/chats',
    permission: PERMISSION,
    kind: 'read',
    input: { query: paged({}) },
    async work({ tx, user, query, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const page = await pageOf<ChatRow>(
        chats(tx)
          .where('campus_id', user.campusId)
          .where('user_id', user.userId)
          .whereNull('put_away_at'),
        query,
        [
          { column: 'last_at', order: 'desc' },
          { column: 'id', order: 'asc' },
        ],
        ['id', 'title', 'last_at'],
      );
      return {
        status: 200,
        body: {
          ...query,
          total: page.total,
          rows: page.rows.map((c) => ({
            id: c.id,
            title: c.title,
            lastAt: c.last_at.toISOString(),
          })),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/assistant/chats/:id',
    permission: PERMISSION,
    kind: 'read',
    input: { params: z.strictObject({ id: input.id('There is no such chat.') }) },
    async work({ tx, user, params, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const chat = await ownChat(tx, params.id, user.userId);
      const said = await messages(tx)
        .where('chat_id', chat.id)
        .orderBy('n', 'desc')
        .limit(200)
        .select<MessageRow[]>('*');
      // The newest 200, shown oldest first.
      return {
        status: 200,
        body: { id: chat.id, title: chat.title, messages: said.reverse().map(showMessage) },
      };
    },
  }),

  route({
    method: 'post',
    path: '/assistant/files',
    permission: PERMISSION,
    kind: 'act',
    input: {
      query: z.strictObject({
        name: z
          .string({ error: 'Give the file its name.' })
          .trim()
          .min(1, { error: 'Give the file its name.' })
          .max(200, { error: 'The name of the file is too long.' }),
      }),
      body: z.custom<Buffer>((sent) => Buffer.isBuffer(sent), {
        error: 'Add a file. It is sent as it is, not as text.',
      }),
    },
    /** A file or a photo for a question: its words are read now and kept; the file itself is not. */
    async work({ tx, user, query, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const kind = (/\.([a-z0-9]+)$/i.exec(query.name)?.[1] ?? '').toLowerCase();
      if (!FILE_KINDS.has(kind)) {
        throw new Refusal(
          400,
          'KIND',
          'The Assistant reads Word, Excel, PowerPoint, PDF and text files, and photos. Save it as one of those.',
        );
      }
      if (body.length > MOST_BYTES)
        throw new Refusal(413, 'TOO_BIG', 'That file is too big for the Assistant: 25 MB at most.');
      let words = '';
      try {
        const as = kind === 'webp' ? 'png' : kind;
        if (HEAVY.has(as) || ['jpg', 'jpeg', 'png'].includes(as)) {
          if (canRead(as)) words = (await readWithTools(body, as)).text;
        } else words = extractText(body, as).text;
      } catch {
        words = '';
      }
      words = words.trim().slice(0, 400_000);
      const [made] = await files(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          user_id: user.userId,
          name: query.name,
          kind,
          state: words === '' ? 'no_words' : 'read',
          words,
          chars: words.length,
        })
        .returning<FileRow[]>(['id', 'name', 'kind', 'state', 'chars']);
      if (made === undefined) throw new Error('The file was not kept.');
      await record({
        place: office,
        recordType: 'assistant_file',
        recordId: made.id,
        // Only that a file was added, and its name: never its words.
        change: { name: made.name, chars: made.chars },
      });
      return {
        status: 201,
        body: {
          id: made.id,
          name: made.name,
          kind: made.kind,
          state: made.state,
          chars: made.chars,
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/assistant/ask',
    permission: PERMISSION,
    kind: 'act',
    input: {
      body: z.strictObject({
        // A new chat when none is given.
        chatId: input.id('There is no such chat.').optional(),
        text: z
          .string({ error: 'Type your question.' })
          .trim()
          .min(1, { error: 'Type your question.' })
          .max(20_000, {
            error: 'Keep one question under 20,000 letters. Add a long text as a file.',
          }),
        model: z.string().trim().min(1).max(120).optional(),
        paperIds: z
          .array(input.id('There is no such paper.'))
          .max(MOST_ADDED, { error: `Add at most ${MOST_ADDED} papers to one question.` })
          .default([]),
        fileIds: z
          .array(input.id('There is no such file.'))
          .max(MOST_ADDED, { error: `Add at most ${MOST_ADDED} files to one question.` })
          .default([]),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const choices = await aiChoices(tx, user.campusId, now);
      if (choices === null) {
        throw new Refusal(
          409,
          'AI_OFF',
          'No AI is connected to the office yet. The admin connects one in Admin → Connections.',
        );
      }
      const { budgetPaise, rate } = await budgetOf(tx, user.campusId, now);
      const spent = await monthCost(tx, user.campusId, now);
      if (spent >= budgetPaise) {
        throw new Refusal(
          429,
          'AI_BUDGET',
          `This month's AI budget of ₹${(budgetPaise / 100).toLocaleString('en-IN')} is used up. It opens again on the 1st; the admin can raise it in Settings.`,
        );
      }

      // What was added: papers the person may open, and their own files.
      const added: Added[] = [];
      for (const id of [...new Set(body.paperIds)]) {
        added.push((await paperFor(tx, access, user.campusId, id, now)).added);
      }
      if (body.fileIds.length > 0) {
        const own = await files(tx)
          .whereIn('id', [...new Set(body.fileIds)])
          .where('user_id', user.userId)
          .select<FileRow[]>('id', 'name', 'state', 'chars');
        if (own.length !== new Set(body.fileIds).size)
          throw new Refusal(404, 'NOT_FOUND', 'One of the files is not there. Add it again.');
        for (const f of own)
          added.push({ kind: 'file', id: f.id, name: f.name, chars: f.chars, state: f.state });
      }

      const chat =
        body.chatId !== undefined
          ? await ownChat(tx, body.chatId, user.userId)
          : (
              await chats(tx)
                .insert({
                  org_id: user.orgId,
                  campus_id: user.campusId,
                  user_id: user.userId,
                  title: body.text.replace(/\s+/g, ' ').slice(0, 80),
                  last_at: now,
                })
                .returning<ChatRow[]>('*')
            )[0]!;

      await messages(tx).insert({
        org_id: user.orgId,
        campus_id: user.campusId,
        chat_id: chat.id,
        user_id: user.userId,
        speaker: 'person',
        text: body.text,
        added: JSON.stringify(added),
        created_at: now,
      });

      // Counted against the person's daily and the office's monthly number of uses, as every AI use is.
      // Low by default (Sri, 23 Dec): the cheapest model unless the person picks another level.
      const settings = await runtimeAiSettings(
        tx,
        user.campusId,
        body.model ?? choices.models[0]?.id,
        {
          ...user,
          at: now,
          what: 'assistant',
        },
      );
      if (settings === null) {
        throw new Refusal(
          409,
          'AI_OFF',
          'No AI is connected to the office yet. The admin connects one in Admin → Connections.',
        );
      }
      const level: Level =
        choices.models.find((m) => m.id === settings.model)?.level ??
        levelOf(choices.provider, settings.model);
      const chat_ = aiChatter(settings, process.env.AI_PROVIDER?.trim() ? fetch : outboundFetch);
      const answer = await chat_(ASSISTANT_SYSTEM, await turnsOf(tx, chat.id));
      const cost = costInPaise(settings.model, level, answer, rate);
      const [kept] = await messages(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          chat_id: chat.id,
          user_id: user.userId,
          speaker: 'assistant',
          text:
            answer.text === ''
              ? '(The AI gave no answer. Ask again, or in other words.)'
              : answer.text,
          model: settings.model,
          level,
          input_tokens: answer.inputTokens,
          output_tokens: answer.outputTokens,
          cost_paise: cost,
          created_at: now,
        })
        .returning<MessageRow[]>('*');
      await chats(tx).where('id', chat.id).update({ last_at: now, updated_at: tx.fn.now() });
      await record({
        place: office,
        recordType: 'assistant_chat',
        recordId: chat.id,
        // That the Assistant was asked, at which level and what it cost: never the question or the answer.
        change: { asked: true, level, costPaise: cost, added: added.length },
      });
      return {
        status: 200,
        body: { chatId: chat.id, title: chat.title, answer: showMessage(kept!) },
      };
    },
  }),

  route({
    method: 'post',
    path: '/assistant/chats/:id/put-away',
    permission: PERMISSION,
    kind: 'act',
    input: { params: z.strictObject({ id: input.id('There is no such chat.') }) },
    /** Put a chat away: gone from the list, kept as the history says it was (never what was said). */
    async work({ tx, user, now, params, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const chat = await ownChat(tx, params.id, user.userId);
      const changed = await chats(tx)
        .where({ id: chat.id })
        .whereNull('put_away_at')
        .update({ put_away_at: now, updated_at: tx.fn.now() });
      if (changed === 0) throw new Refusal(404, 'NOT_FOUND', 'There is no such chat.');
      await record({
        place: office,
        recordType: 'assistant_chat',
        recordId: chat.id,
        change: { putAway: true },
      });
      return { status: 200, body: { id: chat.id, putAway: true } };
    },
  }),

  route({
    method: 'get',
    path: '/assistant/usage',
    permission: PERMISSION,
    kind: 'read',
    /** This month's AI cost for the office against its budget, and this person's own share. */
    async work({ tx, user, now, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const { budgetPaise } = await budgetOf(tx, user.campusId, now);
      const spent = await monthCost(tx, user.campusId, now);
      const [mine] = await messages(tx)
        .where('campus_id', user.campusId)
        .where('user_id', user.userId)
        .whereRaw(
          `created_at >= (date_trunc('month', ?::timestamptz at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`,
          [now.toISOString()],
        )
        .sum<{ paise: string | null }[]>('cost_paise as paise');
      const choices = await aiChoices(tx, user.campusId, now);
      return {
        status: 200,
        body: {
          spentPaise: spent,
          budgetPaise,
          minePaise: Number(mine?.paise ?? 0),
          connected: choices !== null,
          models:
            choices?.models.map((m) => ({
              id: m.id,
              label: m.label,
              level: m.level,
              levelName: m.levelName,
              cost: m.cost,
            })) ?? [],
          usual: choices?.usual ?? null,
        },
      };
    },
  }),
];
