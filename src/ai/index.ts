import type { Knex } from 'knex';
import { externalApiHeaders, type FetchLike } from '../auth/external';
import type { AiSettings } from '../config';
import { DOC_TYPE_KEYS, type DocType } from '../services/kinds';

export const aiCache = (tx: Knex.Transaction) => tx.withSchema('office').table('ai_cache');

export interface SuggestedTags {
  title: string;
  docType: DocType;
  businessId: string | null;
  matterId: string | null;
  party: string | null;
  docDate: string | null;
  refNo: string | null;
  summary: string | null;
  source: 'standin' | 'claude' | 'openai' | 'gemini' | 'cache';
}

export interface AskCitation {
  kind: 'paper' | 'mail' | 'register';
  id: string;
  label: string;
  excerpt: string;
}

export interface AskAnswer {
  question: string;
  answer: string;
  citations: AskCitation[];
  confidentialExcluded: true;
}

export interface AiClient {
  suggestTags(input: {
    fileName: string;
    text: string;
    businesses: { id: string; code: string; name: string }[];
    matters: { id: string; businessId: string; title: string }[];
  }): Promise<SuggestedTags>;
  askOffice(input: { question: string; hits: AskCitation[] }): Promise<AskAnswer>;
  summariseChanges(input: {
    title: string;
    diffLines: { kind: string; before: string | null; after: string | null }[];
    authors: string[];
  }): Promise<string>;
  /** Two or three plain sentences on what a paper says: who, what, amounts and dates (Batch 17). */
  summarise(input: { title: string; text: string }): Promise<string>;
  /** Rewrites a passage as a person asked, keeping the facts; gives the new passage only (Batch 17). */
  rewrite(input: { title: string; passage: string; ask: string }): Promise<string>;
  /**
   * Tidies a whole paper: its title, its paragraphs whole, each sentence clear and correct, every fact,
   * name, amount and date kept (Batch 17). Gives null when it cannot answer in the agreed shape.
   */
  improve(input: {
    title: string;
    paragraphs: string[];
  }): Promise<{ title: string | null; paragraphs: string[] } | null>;
  /** One free question to the model, with its instructions: for the search agent's steps (Batch 17). */
  think(system: string, prompt: string): Promise<string>;
}

const KNOWN_TYPE_SET = new Set<string>(DOC_TYPE_KEYS);

function inferDocType(haystack: string): DocType {
  const lower = haystack.toLowerCase();
  if (lower.includes('dpr')) return 'dpr';
  if (lower.includes('contract') || lower.includes('agreement')) return 'agreement';
  if (lower.includes('invoice') || lower.includes('bill')) return 'bill';
  if (lower.includes('order') || lower.includes('sanction')) return 'order';
  if (lower.includes('minute')) return 'minutes';
  if (lower.includes('report') || lower.includes('norm')) return 'report';
  if (lower.includes('letter') || lower.includes('dear ')) return 'letter';
  if (lower.includes('research') || lower.includes('aicte') || lower.includes('ugc')) {
    return 'research';
  }
  return 'note';
}

function inferDate(text: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(text);
  if (iso !== null) return iso[1] ?? null;
  return null;
}

function inferRefNo(text: string): string | null {
  const m = /\b(?:Ref|No|F\.No|Ref\.No)[:.\s#]*([A-Za-z0-9/_-]{3,40})/i.exec(text);
  return m?.[1] ?? null;
}

function inferParty(text: string): string | null {
  const m = /\b(?:From|To|Party|Bank|Vendor|Authority):\s*([^\n.;]{2,80})/i.exec(text);
  return m?.[1]?.trim() ?? null;
}

function buildHeuristicTags(input: {
  fileName: string;
  text: string;
  businesses: { id: string; code: string; name: string }[];
  matters: { id: string; businessId: string; title: string }[];
}): SuggestedTags {
  const combined = `${input.fileName}\n${input.text.slice(0, 4000)}`;
  const lower = combined.toLowerCase();

  const biz = input.businesses.find((b) => {
    const escaped = b.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (
      new RegExp(`\\b${escaped}\\b`, 'i').test(combined) || lower.includes(b.name.toLowerCase())
    );
  });
  const matter = input.matters.find(
    (m) => (biz === undefined || m.businessId === biz.id) && lower.includes(m.title.toLowerCase()),
  );
  const baseTitle =
    input.fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Document';
  const docType = inferDocType(combined);
  const cleanSummary = input.text.replace(/\s+/g, ' ').trim().slice(0, 200) || null;

  return {
    title: baseTitle.slice(0, 120),
    docType: KNOWN_TYPE_SET.has(docType) ? docType : 'note',
    businessId: biz?.id ?? matter?.businessId ?? null,
    matterId: matter?.id ?? null,
    party: inferParty(combined),
    docDate: inferDate(combined),
    refNo: inferRefNo(combined),
    summary: cleanSummary,
    source: 'standin',
  };
}

/** Deterministic offline AI client used whenever no external AI key is configured. */
export function standinAiClient(): AiClient {
  return {
    suggestTags(input) {
      return Promise.resolve(buildHeuristicTags(input));
    },
    askOffice({ question, hits }) {
      if (hits.length === 0) {
        return Promise.resolve({
          question,
          answer: 'No source found in reachable office papers, mail, or registers.',
          citations: [],
          confidentialExcluded: true,
        });
      }
      const lines = hits.slice(0, 5).map((h, i) => `[${i + 1}] ${h.label}: ${h.excerpt}`);
      return Promise.resolve({
        question,
        answer: `Found ${hits.length} matching source${hits.length === 1 ? '' : 's'} (Confidential room excluded): ${lines.join(' ')}`,
        citations: hits.slice(0, 5),
        confidentialExcluded: true,
      });
    },
    summariseChanges({ title, diffLines, authors }) {
      const changed = diffLines.filter((d) => d.kind === 'changed').length;
      const added = diffLines.filter((d) => d.kind === 'added').length;
      const removed = diffLines.filter((d) => d.kind === 'removed').length;
      const parts: string[] = [];
      if (changed > 0) parts.push(`${changed} paragraph${changed === 1 ? '' : 's'} revised`);
      if (added > 0) parts.push(`${added} added`);
      if (removed > 0) parts.push(`${removed} removed`);
      const body = parts.length === 0 ? 'Minor wording alignment' : parts.join(', ');
      const by = authors.length > 0 ? ` by ${authors.join(', ')}` : '';
      return Promise.resolve(`${title}: ${body}${by}.`.slice(0, 300));
    },
    summarise({ text }) {
      // Without an AI: the paper's first sentences, so a summary line is never invented.
      const plain = text.replace(/\s+/g, ' ').trim();
      const first = plain
        .split(/(?<=[.!?])\s/)
        .slice(0, 2)
        .join(' ');
      return Promise.resolve(first.slice(0, 400));
    },
    rewrite({ passage }) {
      return Promise.resolve(passage);
    },
    improve() {
      return Promise.resolve(null);
    },
    think() {
      return Promise.resolve('');
    },
  };
}

/** Creates an external OpenAI-compatible or Gemini AI client using server-side env credentials, falling back cleanly if unconfigured. */
export function aiClientFromSettings(settings: AiSettings, fetchFn: FetchLike = fetch): AiClient {
  if (settings.provider === 'standin' || settings.apiKey === undefined) {
    return standinAiClient();
  }
  const fallback = standinAiClient();
  const complete = aiCompleter(settings, fetchFn);

  return {
    async suggestTags(input) {
      const heuristic = await fallback.suggestTags(input);
      const bizIds = new Set(input.businesses.map((b) => b.id));
      const matterMap = new Map(input.matters.map((m) => [m.id, m]));
      const text = await complete(
        'Return compact JSON with keys docType, party, docDate (YYYY-MM-DD or null), refNo, summary, businessId, matterId.',
        `File: ${input.fileName}\nAllowed docTypes: ${DOC_TYPE_KEYS.join(', ')}\nAllowed businesses: ${JSON.stringify(input.businesses)}\nAllowed matters: ${JSON.stringify(input.matters)}\n\n${input.text.slice(0, 6000)}`,
      );
      try {
        const parsed = JSON.parse(text) as Partial<SuggestedTags>;
        const chosenMatter =
          typeof parsed.matterId === 'string' ? matterMap.get(parsed.matterId) : undefined;
        const chosenBiz =
          typeof parsed.businessId === 'string' && bizIds.has(parsed.businessId)
            ? parsed.businessId
            : (chosenMatter?.businessId ?? heuristic.businessId);
        return {
          title: heuristic.title,
          docType:
            parsed.docType !== undefined && KNOWN_TYPE_SET.has(parsed.docType)
              ? parsed.docType
              : heuristic.docType,
          businessId: chosenBiz,
          matterId: chosenMatter?.id ?? heuristic.matterId,
          party: typeof parsed.party === 'string' ? parsed.party.slice(0, 120) : heuristic.party,
          docDate:
            typeof parsed.docDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.docDate)
              ? parsed.docDate
              : heuristic.docDate,
          refNo: typeof parsed.refNo === 'string' ? parsed.refNo.slice(0, 80) : heuristic.refNo,
          summary:
            typeof parsed.summary === 'string' ? parsed.summary.slice(0, 500) : heuristic.summary,
          source: settings.provider,
        };
      } catch {
        return heuristic;
      }
    },

    async askOffice({ question, hits }) {
      if (hits.length === 0) return fallback.askOffice({ question, hits });
      const context = hits
        .map((h, i) => `[${i + 1}] (${h.kind}) ${h.label}: ${h.excerpt}`)
        .join('\n');
      const reply = await complete(
        'Answer strictly from the provided numbered office sources. Always cite [1], [2], etc. Never invent facts.',
        `Question: ${question}\n\nSources:\n${context}`,
      );
      return {
        question,
        answer: reply || (await fallback.askOffice({ question, hits })).answer,
        citations: hits.slice(0, 5),
        confidentialExcluded: true,
      };
    },

    async summariseChanges(input) {
      const draft = await complete(
        'Write a concise 1-sentence change note (max 250 chars) for marking an official paper Final.',
        `Paper: ${input.title}\nAuthors: ${input.authors.join(', ')}\nDiffs: ${JSON.stringify(input.diffLines.slice(0, 20))}`,
      );
      return (draft || (await fallback.summariseChanges(input))).slice(0, 300);
    },
    async summarise(input) {
      const said = await complete(
        'You summarise an office paper for the Chairman of a group of institutions. Write two or three plain sentences: who it is from or to, what it asks or decides, and every amount and date it names. No opinions, no headings.',
        `Title: ${input.title}\n\n${input.text.slice(0, 12000)}`,
      );
      return (said || (await fallback.summarise(input))).slice(0, 800);
    },
    async rewrite(input) {
      const said = await complete(
        'You edit one passage of an office letter. Do what the person asks and keep every fact, name, amount and date unless they ask to change it. Answer with the new passage only: no quotes, no notes.',
        `Paper: ${input.title}\nPassage: ${input.passage}\nAsk: ${input.ask}`,
      );
      return said.trim() === '' ? input.passage : said.trim().slice(0, 4000);
    },
    async think(system, prompt) {
      return complete(system, prompt);
    },
    async improve(input) {
      const said = await complete(
        'You tidy an office letter for printing. Keep every fact, name, number, amount and date exactly. Fix sentences, spelling, line breaks and paragraph breaks; join lines that were broken in the middle of a sentence; split a paragraph only where the subject changes; do not add or remove content. Answer with JSON only: {"title": string or null, "paragraphs": [string, ...]}.',
        `Paper: ${input.title}\n\n${JSON.stringify(input.paragraphs).slice(0, 24000)}`,
      );
      try {
        const json = /\{[\s\S]*\}/.exec(said)?.[0] ?? '';
        const read = JSON.parse(json) as { title?: unknown; paragraphs?: unknown };
        if (!Array.isArray(read.paragraphs) || read.paragraphs.some((p) => typeof p !== 'string'))
          return null;
        const paragraphs = (read.paragraphs as string[])
          .map((p) => p.trim())
          .filter((p) => p !== '');
        if (paragraphs.length === 0) return null;
        return {
          title:
            typeof read.title === 'string' && read.title.trim() !== '' ? read.title.trim() : null,
          paragraphs,
        };
      } catch {
        return null;
      }
    },
  };
}

/** The default model of each provider, when the admin names none. */
export const DEFAULT_MODEL = {
  claude: 'claude-haiku-5-5',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
} as const;

/**
 * One question to the provider, one answer back. The key goes only in the request's own header (Claude,
 * OpenAI) or address (Gemini, its documented way): never in a log or an error.
 */
export function aiCompleter(
  settings: AiSettings,
  fetchFn: FetchLike = fetch,
): (system: string, userPrompt: string) => Promise<string> {
  const apiKey = settings.apiKey?.reveal() ?? '';
  return async function complete(system: string, userPrompt: string): Promise<string> {
    if (settings.provider === 'claude') {
      const url =
        (settings.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '') + '/messages';
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: settings.model,
          max_tokens: 4096,
          temperature: 0.1,
          system,
          messages: [{ role: 'user', content: userPrompt }],
        }),
      });
      if (!res.ok) throw new Error(`Claude returned status ${res.status}.`);
      const data = (await res.json()) as { content?: { type?: string; text?: string }[] };
      return (data.content?.find((part) => part.type === 'text')?.text ?? '').trim();
    }
    if (settings.provider === 'openai') {
      const url =
        (settings.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions';
      const res = await fetchFn(url, {
        method: 'POST',
        headers: externalApiHeaders(apiKey, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: settings.model,
          temperature: 0.1,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`AI provider returned status ${res.status}.`);
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      return data.choices?.[0]?.message?.content?.trim() ?? '';
    }

    const base = (settings.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/+$/,
      '',
    );
    const url = `${base}/models/${encodeURIComponent(settings.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${system}\n\n${userPrompt}` }] }],
      }),
    });
    if (!res.ok) throw new Error(`Gemini returned status ${res.status}.`);
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
  };
}
