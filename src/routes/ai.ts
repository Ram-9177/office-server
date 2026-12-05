import type { Knex } from 'knex';
import { connectionOf, outboundFetch, secretOf } from '../connections/store';
import { Secret } from '../secret';
import { z } from 'zod';
import {
  aiCache,
  aiClientFromSettings,
  DEFAULT_MODEL,
  standinAiClient,
  type AiClient,
  type AskCitation,
  type SuggestedTags,
} from '../ai';
import { Refusal } from '../http/errors';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { mailMessages, type MailMessageRow } from '../mail';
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
): Promise<{ client: AiClient; on: boolean }> {
  const env = process.env.AI_PROVIDER?.trim();
  if (env === 'openai' || env === 'gemini' || env === 'claude') {
    return { client: await runtimeAiClient(tx, campusId, model), on: true };
  }
  const row = await connectionOf(tx, campusId, 'ai');
  const on = row?.enabled === true && secretOf(row) !== undefined;
  return { client: await runtimeAiClient(tx, campusId, model), on };
}

/**
 * The models a person may pick for a piece of work (Batch 17): quick, careful and most careful, of the
 * provider the office connected, and the connection's own model. A model not on the list is never used.
 */
export const MODELS: Record<'claude' | 'openai' | 'gemini', { id: string; label: string }[]> = {
  claude: [
    { id: 'claude-haiku-5-5', label: 'Quick (Claude Haiku)' },
    { id: 'claude-sonnet-5-5', label: 'Careful (Claude Sonnet)' },
    { id: 'claude-opus-5-5', label: 'Most careful (Claude Opus)' },
  ],
  openai: [
    { id: 'gpt-4o-mini', label: 'Quick (GPT-4o mini)' },
    { id: 'gpt-4o', label: 'Careful (GPT-4o)' },
  ],
  gemini: [
    { id: 'gemini-2.0-flash', label: 'Quick (Gemini Flash)' },
    { id: 'gemini-2.5-pro', label: 'Careful (Gemini Pro)' },
  ],
};

/** The provider and model the office uses now, and the models a person may pick; nothing when the AI is off. */
export async function aiChoices(
  tx: Knex.Transaction,
  campusId: string,
): Promise<{
  provider: 'claude' | 'openai' | 'gemini';
  usual: string;
  models: { id: string; label: string }[];
} | null> {
  const env = process.env.AI_PROVIDER?.trim();
  let provider: 'claude' | 'openai' | 'gemini';
  let usual: string;
  if (env === 'openai' || env === 'gemini' || env === 'claude') {
    provider = env;
    usual = process.env.AI_MODEL?.trim() || DEFAULT_MODEL[env];
  } else {
    const row = await connectionOf(tx, campusId, 'ai');
    const chosen = row?.settings.provider;
    if (row?.enabled !== true || secretOf(row) === undefined || chosen === undefined) return null;
    provider = chosen;
    usual = row.settings.model ?? DEFAULT_MODEL[chosen];
  }
  const models = [...MODELS[provider]];
  if (!models.some((m) => m.id === usual))
    models.unshift({ id: usual, label: `The office's usual (${usual})` });
  return { provider, usual, models };
}

export async function runtimeAiClient(
  tx: Knex.Transaction,
  campusId: string,
  model?: string,
): Promise<AiClient> {
  const picked = async (
    provider: 'claude' | 'openai' | 'gemini',
    usual: string,
  ): Promise<string> => {
    if (model === undefined) return usual;
    const allowed = MODELS[provider].some((m) => m.id === model) || model === usual;
    if (!allowed) throw new Refusal(400, 'UNKNOWN_MODEL', 'Pick a model from the list.');
    return Promise.resolve(model);
  };
  const provider = process.env.AI_PROVIDER?.trim();
  const key = process.env.AI_API_KEY?.trim();
  if (provider === 'openai' || provider === 'gemini' || provider === 'claude') {
    return aiClientFromSettings({
      provider,
      model: await picked(provider, process.env.AI_MODEL?.trim() || DEFAULT_MODEL[provider]),
      ...(key === undefined || key === '' ? {} : { apiKey: new Secret(key) }),
      ...(process.env.AI_BASE_URL?.trim() ? { baseUrl: process.env.AI_BASE_URL.trim() } : {}),
    });
  }
  const row = await connectionOf(tx, campusId, 'ai');
  const secret = secretOf(row);
  const chosen = row?.settings.provider;
  if (row?.enabled !== true || secret === undefined || chosen === undefined) {
    return standinAiClient();
  }
  return aiClientFromSettings(
    {
      provider: chosen,
      model: await picked(chosen, row.settings.model ?? DEFAULT_MODEL[chosen]),
      apiKey: new Secret(secret),
    },
    outboundFetch,
  );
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
    async work({ tx, user, body, access, vault, record, unchanged }) {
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
        await runtimeAiClient(tx, user.campusId)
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
    async work({ tx, user, body, access, unchanged }) {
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
        const seesChairman = access.may('office.mail.chairman', officeAsAWhole(user.campusId));
        const mails = await mailMessages(tx)
          .where('campus_id', user.campusId)
          .whereNull('hidden_at')
          .andWhere((vis) => {
            void vis.where('visibility', 'office');
            if (seesChairman) void vis.orWhere('visibility', 'chairman');
            void vis.orWhereRaw('owner_ids @> ?::jsonb', [JSON.stringify([user.userId])]);
          })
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
        await runtimeAiClient(tx, user.campusId)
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
    async work({ tx, user, body, access, vault, unchanged }) {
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
        await runtimeAiClient(tx, user.campusId)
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
