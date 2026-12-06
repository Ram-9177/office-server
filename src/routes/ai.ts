import type { Knex } from 'knex';
import { connectionOf, outboundFetch, secretOf } from '../connections/store';
import { Secret } from '../secret';
import { z } from 'zod';
import { mailReaderOf } from '../services/mail-reach';
import {
  aiCache,
  aiClientFromSettings,
  DEFAULT_MODEL,
  standinAiClient,
  type AiClient,
  type AskCitation,
  type SuggestedTags,
  aiResearcher,
  aiCompleter,
  type AiModel,
} from '../ai';
import type { AiSettings } from '../config';
import { Refusal } from '../http/errors';
import { spendAi, type AiSpender } from '../services/ai-budget';
import { LEVEL_WORDS, LEVELS, levelOf, levelRank, type Level } from '../ai/levels';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from '../services/settings';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { mailMessages, visibleMail, type MailMessageRow } from '../mail';
import { inboxPlace } from '../services/arrivals';
import {
  businesses,
  enterBusiness,
  officeAsAWhole,
  tidy,
  type BusinessRow,
} from '../services/businesses';
import {
  documents,
  findDocument,
  noSuchDocument,
  versions,
  type VersionRow,
} from '../services/documents';
import { findMatter, matters } from '../services/matters';
import { withinReach } from '../services/reach';
import { registerEntries, type RegisterRow } from '../services/registers';
import { waitingArrival } from '../mcp/mcp-helpers';
import { diffParagraphs, readWordTrackedChanges } from '../text/diff';
import { extractText } from '../text/extract';

/**
 * The AI the office uses now. The server's file wins when it names a provider (laptops, tests); otherwise
 * the office's own connection, while an admin has it switched on in Admin → Connections (Batch 16).
 * Off, or a key this server cannot open: the offline helper, as before.
 */
/** The AI as connected now, and whether a real one is on (off: the stand-in, which invents nothing). */
export async function runtimeAi(
  tx: Knex.Transaction,
  campusId: string,
  model?: string,
  who?: AiSpender,
): Promise<{ client: AiClient; on: boolean }> {
  const env = process.env.AI_PROVIDER?.trim();
  if (env === 'openai' || env === 'gemini' || env === 'claude') {
    return { client: await runtimeAiClient(tx, campusId, model, who), on: true };
  }
  const row = await connectionOf(tx, campusId, 'ai');
  const on = row?.enabled === true && secretOf(row) !== undefined;
  return { client: await runtimeAiClient(tx, campusId, model, who), on };
}

/**
 * The models a person may pick for a piece of work (Batch 17): quick, careful and most careful, of the
 * provider the office connected, and the connection's own model. A model not on the list is never used.
 */
export const MODELS: Record<'claude' | 'openai' | 'gemini', AiModel[]> = {
  // Used until the admin's test reads the live list from the company (Batch 18).
  claude: [
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', web: true },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', web: true },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', web: true },
    { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', web: true },
  ],
  openai: [
    { id: 'gpt-5.5', label: 'GPT-5.5', web: true },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2', web: true },
  ],
  gemini: [{ id: 'gemini-3.8-flash', label: 'Gemini Flash', web: true }],
};

/** A model as people pick it: its level, what the level is for, and how much it costs, in ₹ signs. */
export type LevelledModel = AiModel & {
  level: Level;
  levelName: string;
  says: string;
  cost: string;
};

/** The provider and model the office uses now, and the models a person may pick; nothing when the AI is off. */
export async function aiChoices(
  tx: Knex.Transaction,
  campusId: string,
  at: Date = new Date(),
): Promise<{
  provider: 'claude' | 'openai' | 'gemini';
  usual: string;
  models: LevelledModel[];
  mostLevel: Level;
} | null> {
  const env = process.env.AI_PROVIDER?.trim();
  let provider: 'claude' | 'openai' | 'gemini';
  let usual: string;
  let live: AiModel[] | undefined;
  if (env === 'openai' || env === 'gemini' || env === 'claude') {
    provider = env;
    usual = process.env.AI_MODEL?.trim() || DEFAULT_MODEL[env];
  } else {
    const row = await connectionOf(tx, campusId, 'ai');
    const chosen = row?.settings.provider;
    if (row?.enabled !== true || secretOf(row) === undefined || chosen === undefined) return null;
    provider = chosen;
    usual = row.settings.model ?? DEFAULT_MODEL[chosen];
    live = row.settings.models;
  }
  const found = [...(live !== undefined && live.length > 0 ? live : MODELS[provider])];
  if (!found.some((m) => m.id === usual))
    found.unshift({ id: usual, label: `The office's usual (${usual})`, web: true });
  // Batch 20: each model at its level; none above the highest level the admin allows; cheapest first.
  const most =
    (await readSetting(tx, OFFICE_SETTINGS, 'ai.most_level', { campusId, businessId: null }, at)) ??
    SETTING_DEFAULTS['ai.most_level'];
  const mostLevel = LEVELS.at(most - 1) ?? 'top';
  const models = found
    .map((m) => {
      const level = levelOf(provider, m.id);
      const words = LEVEL_WORDS[level];
      return { ...m, level, levelName: words.name, says: words.says, cost: words.cost };
    })
    .filter((m) => levelRank(m.level) <= most)
    .sort((a, b) => levelRank(a.level) - levelRank(b.level));
  if (models.length === 0) return null;
  // With no level picked, the cheapest: the office's usual when it is one of the cheapest, else the first.
  const lowest = models[0]?.level;
  const cheapest =
    models.find((m) => m.id === usual && m.level === lowest)?.id ?? models[0]?.id ?? usual;
  return { provider, usual: cheapest, models, mostLevel };
}

/**
 * The settings the AI is called with for one piece of work: the office's company and key, and the model
 * the person picked, which must be one of the office's list (the live list from the company, once the
 * admin has tested the key). Nothing when the AI is off.
 */
export async function runtimeAiSettings(
  tx: Knex.Transaction,
  campusId: string,
  model?: string,
  /** Batch 21: the person this use is counted against; none for the app's own work. */
  who?: AiSpender,
): Promise<AiSettings | null> {
  const choices = await aiChoices(tx, campusId);
  if (choices === null) return null;
  if (model !== undefined && !choices.models.some((m) => m.id === model)) {
    throw new Refusal(400, 'UNKNOWN_MODEL', 'Pick a model from the list.');
  }
  const picked = model ?? choices.usual;
  const env = process.env.AI_PROVIDER?.trim();
  if (env === 'openai' || env === 'gemini' || env === 'claude') {
    const key = process.env.AI_API_KEY?.trim();
    if (who !== undefined) await spendAi(tx, who, picked);
    return {
      provider: env,
      model: picked,
      ...(key === undefined || key === '' ? {} : { apiKey: new Secret(key) }),
      ...(process.env.AI_BASE_URL?.trim() ? { baseUrl: process.env.AI_BASE_URL.trim() } : {}),
    };
  }
  const row = await connectionOf(tx, campusId, 'ai');
  const secret = secretOf(row);
  if (secret === undefined) return null;
  if (who !== undefined) await spendAi(tx, who, picked);
  return { provider: choices.provider, model: picked, apiKey: new Secret(secret) };
}

export async function runtimeAiClient(
  tx: Knex.Transaction,
  campusId: string,
  model?: string,
  who?: AiSpender,
): Promise<AiClient> {
  const settings = await runtimeAiSettings(tx, campusId, model, who);
  if (settings === null) return standinAiClient();
  // Keys from the environment call the company directly; keys pasted in the app go through the office's door.
  return process.env.AI_PROVIDER?.trim()
    ? aiClientFromSettings(settings)
    : aiClientFromSettings(settings, outboundFetch);
}

/** One plain question to the office's AI with the picked model (Batch 19); null when the AI is off. */
export async function runtimeCompleter(
  tx: Knex.Transaction,
  campusId: string,
  model?: string,
  who?: AiSpender,
) {
  const settings = await runtimeAiSettings(tx, campusId, model, who);
  if (settings === null) return null;
  return {
    settings,
    complete: process.env.AI_PROVIDER?.trim()
      ? aiCompleter(settings)
      : aiCompleter(settings, outboundFetch),
  };
}

/** The research call with the office's AI and the picked model; null when the AI is off. */
export async function runtimeResearcher(
  tx: Knex.Transaction,
  campusId: string,
  model?: string,
  who?: AiSpender,
) {
  const settings = await runtimeAiSettings(tx, campusId, model, who);
  if (settings === null) return null;
  return {
    model: settings.model,
    web: (await aiChoices(tx, campusId))?.models.find((m) => m.id === settings.model)?.web ?? true,
    research: process.env.AI_PROVIDER?.trim()
      ? aiResearcher(settings)
      : aiResearcher(settings, outboundFetch),
  };
}

/**
 * In-app AI routes (batch 12): tag suggestion for waiting Inbox arrivals, cited Q&A across
 * non-Confidential papers/mail/registers, and change-note drafting for Mark Final.
 */
export const AI_ROUTES: RouteDefinition[] = [
  route({
    method: 'post',
    path: '/ai/suggest-tags',
    permission: 'office.inbox.file',
    kind: 'act',
    input: {
      body: z.strictObject({
        arrivalId: input.id('Pick a file from the Inbox.'),
      }),
    },
    async work({ tx, now, user, body, access, vault, record, unchanged }) {
      const reach = access.reachIn(user.campusId);
      const { place, whole } = inboxPlace(access, user.campusId);
      access.requireAt(place);
      const arrival = await waitingArrival(tx, body.arrivalId, user.campusId, user.userId, whole);

      const cached = await aiCache(tx)
        .where({ campus_id: user.campusId, kind: 'tags', fingerprint: arrival.fingerprint })
        .first<{ payload: SuggestedTags } | undefined>();
      if (cached !== undefined) {
        unchanged();
        return { status: 200, body: { ...cached.payload, source: 'cache' as const } };
      }

      const raw = await vault.read(arrival.vault_item_id);
      const extracted = extractText(raw, arrival.ext);
      const text = extracted.state === 'read' ? extracted.text : arrival.name;

      const bizRows = await withinReach(
        businesses(tx).where({ campus_id: user.campusId, state: 'open' }),
        reach,
        'id',
        'limited',
      ).select<{ id: string; code: string; name: string }[]>('id', 'code', 'name');
      const matterRows = await matters(tx)
        .where({ campus_id: user.campusId, state: 'open' })
        .whereIn(
          'business_id',
          bizRows.map((b) => b.id),
        )
        .select<{ id: string; business_id: string; title: string }[]>('id', 'business_id', 'title');

      const suggested = await (
        await runtimeAiClient(tx, user.campusId, undefined, { ...user, at: now, what: 'tags' })
      ).suggestTags({
        fileName: arrival.name,
        text,
        businesses: bizRows,
        matters: matterRows.map((m) => ({
          id: m.id,
          businessId: m.business_id,
          title: m.title,
        })),
      });

      await aiCache(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          kind: 'tags',
          fingerprint: arrival.fingerprint,
          payload: JSON.stringify(suggested),
          created_by: user.userId,
        })
        .onConflict(['campus_id', 'kind', 'fingerprint'])
        .ignore();

      await record({
        place,
        recordType: 'arrival',
        recordId: arrival.id,
        change: { suggestedTags: true },
      });
      return { status: 200, body: suggested };
    },
  }),

  route({
    method: 'post',
    path: '/ai/ask',
    permission: 'office.search.use',
    kind: 'act',
    input: {
      body: z.strictObject({
        question: z
          .string({ error: 'Type a question for the office assistant.' })
          .transform(tidy)
          .pipe(z.string().min(3).max(400)),
      }),
    },
    async work({ tx, now, user, body, access, unchanged }) {
      const reach = access.reachIn(user.campusId);
      const likeTerms = body.question
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(
          (w) =>
            w.length >= 3 &&
            !['what', 'when', 'where', 'which', 'who', 'how', 'the', 'and', 'for'].includes(w),
        )
        .slice(0, 5);
      const terms = likeTerms.length > 0 ? likeTerms : [body.question];

      // Strictly exclude Confidential room papers from AI Q&A context.
      const papers = await documents(tx)
        .join('businesses', 'businesses.id', 'documents.business_id')
        .leftJoin('document_texts', 'document_texts.document_id', 'documents.id')
        .where('documents.campus_id', user.campusId)
        .whereNull('documents.removed_at')
        .whereNot('documents.room', 'confidential')
        .modify((q) => {
          void withinReach(q, reach);
          void q.andWhere((any) => {
            for (const term of terms) {
              const pat = `%${term}%`;
              void any
                .orWhereILike('documents.title', pat)
                .orWhereILike('documents.summary', pat)
                .orWhereILike('document_texts.body', pat);
            }
            if (terms.length > 0) {
              void any.orWhereRaw("document_texts.tsv @@ websearch_to_tsquery('english', ?)", [
                terms.join(' OR '),
              ]);
            }
          });
        })
        .limit(5)
        .select<{ id: string; title: string; business_code: string; body: string | null }[]>(
          'documents.id',
          'documents.title',
          'businesses.code as business_code',
          'document_texts.body',
        );

      const hits: AskCitation[] = papers.map((p) => ({
        kind: 'paper',
        id: p.id,
        label: `${p.business_code} · ${p.title}`,
        excerpt: (p.body ?? p.title).replace(/\s+/g, ' ').slice(0, 240),
      }));

      if (access.may('office.mail.view', officeAsAWhole(user.campusId))) {
        const mails = await visibleMail(
          mailMessages(tx).where('campus_id', user.campusId).whereNull('hidden_at'),
          await mailReaderOf(tx, user, access),
        )
          .andWhere((any) => {
            for (const term of terms) {
              const pat = `%${term}%`;
              void any.orWhereILike('subject', pat).orWhereILike('body_text', pat);
            }
          })
          .limit(3)
          .select<MailMessageRow[]>('*');
        for (const m of mails) {
          hits.push({
            kind: 'mail',
            id: m.id,
            label: `Mail: ${m.subject} (${m.sender})`,
            excerpt: m.body_text.replace(/\s+/g, ' ').slice(0, 200),
          });
        }
      }

      if (access.may('office.register.view', officeAsAWhole(user.campusId))) {
        const bizIds = (
          await withinReach(
            businesses(tx).where('campus_id', user.campusId),
            reach,
            'id',
            'limited',
          ).select<BusinessRow[]>('id')
        ).map((b) => b.id);
        const regs = await registerEntries(tx)
          .where('campus_id', user.campusId)
          .where('confidential', false)
          .whereIn('business_id', bizIds)
          .whereNull('struck_at')
          .andWhere((any) => {
            for (const term of terms) {
              const pat = `%${term}%`;
              void any.orWhereILike('subject', pat).orWhereILike('party', pat);
            }
          })
          .limit(3)
          .select<RegisterRow[]>('*');
        for (const r of regs) {
          hits.push({
            kind: 'register',
            id: r.id,
            label: `Register ${r.number}: ${r.subject}`,
            excerpt: `${r.direction} · ${r.party} (${r.entry_date instanceof Date ? r.entry_date.toISOString().slice(0, 10) : String(r.entry_date)})`,
          });
        }
      }

      const answer = await (
        await runtimeAiClient(tx, user.campusId, undefined, { ...user, at: now, what: 'ask' })
      ).askOffice({ question: body.question, hits });
      unchanged();
      return { status: 200, body: answer };
    },
  }),

  route({
    method: 'post',
    path: '/ai/summarise-changes',
    permission: 'office.document.stamp',
    kind: 'act',
    input: {
      body: z.strictObject({
        documentId: input.id('Pick a paper.'),
      }),
    },
    async work({ tx, now, user, body, access, vault, unchanged }) {
      const doc = await findDocument(tx, body.documentId);
      const { business } = await findMatter(tx, doc.matter_id);
      enterBusiness(access, business);
      if (doc.room === 'confidential') throw noSuchDocument();

      const vers = await versions(tx)
        .where('document_id', doc.id)
        .orderBy('n', 'asc')
        .select<VersionRow[]>('*');
      if (vers.length === 0) {
        throw new Refusal(404, 'NOT_FOUND', 'This paper has no saved version yet.');
      }

      const latest = vers.at(-1)!;
      const previous = vers.length >= 2 ? vers.at(-2)! : latest;
      const bytesNew = await vault.read(doc.vault_item_id, latest.vault_version_id);
      const bytesOld =
        previous.id === latest.id
          ? Buffer.alloc(0)
          : await vault.read(doc.vault_item_id, previous.vault_version_id);

      const extNew = extractText(bytesNew, doc.ext);
      const extOld =
        bytesOld.length === 0
          ? { state: 'read' as const, text: '' }
          : extractText(bytesOld, doc.ext);
      const linesNew = extNew.state === 'read' ? extNew.text.split('\n').filter(Boolean) : [];
      const linesOld = extOld.state === 'read' ? extOld.text.split('\n').filter(Boolean) : [];

      const diffLines = diffParagraphs(linesOld, linesNew);
      const tracked = doc.ext === 'docx' ? readWordTrackedChanges(bytesNew) : null;
      const authors = tracked?.authors.map((a) => a.author) ?? [];

      const draft = await (
        await runtimeAiClient(tx, user.campusId, undefined, {
          ...user,
          at: now,
          what: 'change-note',
        })
      ).summariseChanges({
        title: doc.title,
        diffLines,
        authors,
      });

      unchanged();
      return {
        status: 200,
        body: {
          documentId: doc.id,
          draftNote: draft,
          authors,
          createdBy: user.userId,
        },
      };
    },
  }),
];
