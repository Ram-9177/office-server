import type { AiSettings } from '../config';
import { externalApiHeaders, type FetchLike } from '../auth/external';
import { refusal } from './index';

/**
 * A conversation with the office's AI (Batch 37, the Assistant): the whole chat so far goes with each
 * question, so a follow-up ("make it shorter", "now in Telugu") knows what came before. The answer
 * comes back with how many tokens the company counted, so the office knows what each answer cost.
 * The key goes only in the request's own header (Claude, OpenAI) or address (Gemini): never in a log.
 */
export interface Turn {
  speaker: 'person' | 'assistant';
  text: string;
}

export interface ChatAnswer {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/** The longest answer, in tokens: a long letter or a full translation fits. */
export const MOST_ANSWER_TOKENS = 4096;

export function aiChatter(
  settings: AiSettings,
  fetchFn: FetchLike = fetch,
): (system: string, turns: readonly Turn[]) => Promise<ChatAnswer> {
  const apiKey = settings.apiKey?.reveal() ?? '';
  return async function chat(system, turns) {
    if (settings.provider === 'claude') {
      const url =
        (settings.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '') + '/messages';
      const messages = turns.map((turn, at) => ({
        role: turn.speaker === 'person' ? 'user' : 'assistant',
        content: [
          {
            type: 'text',
            text: turn.text,
            // The chat so far is kept by the company for a few minutes, so a follow-up pays a tenth for
            // what it already read (prompt caching): marked on the turn before the newest.
            ...(at === turns.length - 2 ? { cache_control: { type: 'ephemeral' } } : {}),
          },
        ],
      }));
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: settings.model,
          max_tokens: MOST_ANSWER_TOKENS,
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          messages,
        }),
      });
      if (!res.ok) throw await refusal(res, 'Claude');
      const data = (await res.json()) as {
        content?: { type?: string; text?: string }[];
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
      };
      const usage = data.usage ?? {};
      return {
        text: (data.content ?? [])
          .filter((part) => part.type === 'text')
          .map((part) => part.text ?? '')
          .join('')
          .trim(),
        // What was read from the cache costs a tenth; it is counted as a tenth here.
        inputTokens:
          (usage.input_tokens ?? 0) +
          Math.ceil((usage.cache_read_input_tokens ?? 0) / 10) +
          Math.ceil(((usage.cache_creation_input_tokens ?? 0) * 5) / 4),
        outputTokens: usage.output_tokens ?? 0,
      };
    }
    if (settings.provider === 'openai') {
      const url =
        (settings.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions';
      const res = await fetchFn(url, {
        method: 'POST',
        headers: externalApiHeaders(apiKey, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: settings.model,
          messages: [
            { role: 'system', content: system },
            ...turns.map((turn) => ({
              role: turn.speaker === 'person' ? 'user' : 'assistant',
              content: turn.text,
            })),
          ],
        }),
      });
      if (!res.ok) throw await refusal(res, 'OpenAI');
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      return {
        text: data.choices?.[0]?.message?.content?.trim() ?? '',
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    }
    if (settings.provider === 'gemini') {
      const base = (settings.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
        /\/+$/,
        '',
      );
      const url = `${base}/models/${encodeURIComponent(settings.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((turn) => ({
            role: turn.speaker === 'person' ? 'user' : 'model',
            parts: [{ text: turn.text }],
          })),
        }),
      });
      if (!res.ok) throw await refusal(res, 'Gemini');
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      return {
        text: (data.candidates?.[0]?.content?.parts ?? [])
          .map((part) => part.text ?? '')
          .join('')
          .trim(),
        inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
      };
    }
    // The stand-in, for practice and tests: says what it was asked, and costs nothing.
    const last = turns.at(-1)?.text ?? '';
    return {
      text: `(Practice assistant, no AI connected) You asked: ${last.slice(0, 300)}`,
      inputTokens: 0,
      outputTokens: 0,
    };
  };
}

/**
 * What a model costs, in US dollars a million tokens, read in and written out: the companies' list
 * prices (checked 23 Dec 2026). Claude Haiku 5.5 doubles past 100,000 tokens of question, which an
 * Assistant question never reaches (it is trimmed well below). A model not listed is priced as the
 * dearest of its level, so the office's count errs on the high side.
 */
export const DOLLARS_A_MILLION: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-fable-5-2': { input: 10, output: 50 },
};
export const DOLLARS_BY_LEVEL = {
  low: { input: 1, output: 5 },
  medium: { input: 3, output: 15 },
  top: { input: 15, output: 75 },
  topmost: { input: 15, output: 75 },
} as const;

/** What an answer cost, in paise, at the office's rupees to the dollar. Never below zero; rounded up. */
export function costInPaise(
  model: string,
  level: keyof typeof DOLLARS_BY_LEVEL,
  tokens: { inputTokens: number; outputTokens: number },
  rupeesADollar: number,
): number {
  const price = DOLLARS_A_MILLION[model] ?? DOLLARS_BY_LEVEL[level];
  const dollars =
    (tokens.inputTokens * price.input + tokens.outputTokens * price.output) / 1_000_000;
  return Math.max(0, Math.ceil(dollars * rupeesADollar * 100));
}
