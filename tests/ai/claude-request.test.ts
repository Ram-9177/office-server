import { describe, expect, it } from 'vitest';
import { aiCompleter } from '../../src/ai';
import { Secret } from '../../src/secret';

/**
 * Claude's newer models (Opus 4.7 and later, Sonnet 5.5, Haiku 5.5) answer status 400 to a request that
 * sets temperature, top_p or top_k to anything but the default (Anthropic's migration guides). Found on
 * live, 16 Dec 2026: every test of the AI connection failed with "does not know the model".
 */
describe('the request the app sends to Claude', () => {
  it('sets no sampling values, so every current Claude model takes it', async () => {
    const sent: Record<string, unknown>[] = [];
    const fakeFetch = ((_url: string, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Promise.resolve(
        new Response(JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }), { status: 200 }),
      );
    }) as unknown as typeof fetch;
    const complete = aiCompleter(
      { provider: 'claude', model: 'claude-sonnet-5-5', apiKey: new Secret('made-up-key') },
      fakeFetch,
    );
    expect(await complete('Answer with the single word OK.', 'Are you there?')).toBe('OK');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.model).toBe('claude-sonnet-5-5');
    expect(sent[0]).not.toHaveProperty('temperature');
    expect(sent[0]).not.toHaveProperty('top_p');
    expect(sent[0]).not.toHaveProperty('top_k');
  });
});
