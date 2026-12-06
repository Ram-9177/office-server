import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * The AI beside a paper (Batch 18): the same question works with Claude, OpenAI or Gemini; the AI reads
 * the whole paper; the web gets only the question unless the admin allows the paper's words; a
 * Confidential paper is never sent.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const later = () => clock.set(new Date(clock.now().getTime() + 60_000));

let paperId: string;
let secretId: string;
const sent: { url: string; body: string }[] = [];

async function filed(name: string, lines: string[], room: 'working' | 'confidential') {
  const arrival = (await as(PERSON.babu).drop(name, makeDocx(lines))).body as { id: string };
  later();
  const res = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.uniGeneral.id,
    room,
    docType: 'letter',
    title: lines[0],
  });
  later();
  return (res.body as { id: string }).id;
}

/** Answers like each company does, from its own documented format. */
function companies(url: string, body: string): Response {
  sent.push({ url, body });
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  if (url.includes('anthropic.com')) {
    return json({
      content: [
        { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'hostel norms' } },
        {
          type: 'web_search_tool_result',
          tool_use_id: 's1',
          content: [
            {
              type: 'web_search_result',
              url: 'https://example.org/ugc-hostel',
              title: 'UGC hostel norms',
            },
          ],
        },
        {
          type: 'text',
          text: 'The norm is one warden for 100 students.',
          citations: [
            {
              type: 'web_search_result_location',
              url: 'https://example.org/ugc-hostel',
              title: 'UGC hostel norms',
              cited_text: 'one warden',
            },
          ],
        },
      ],
      stop_reason: 'end_turn',
    });
  }
  if (url.includes('openai.com')) {
    return json({
      output: [
        { type: 'web_search_call', status: 'completed' },
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: 'One warden for 100 students.',
              annotations: [
                { type: 'url_citation', url: 'https://example.org/aicte', title: 'AICTE handbook' },
              ],
            },
          ],
        },
      ],
    });
  }
  return json({
    candidates: [
      {
        content: { parts: [{ text: 'One warden for every 100 students.' }] },
        groundingMetadata: {
          groundingChunks: [{ web: { uri: 'https://example.org/gov', title: 'Ministry note' } }],
        },
      },
    ],
  });
}

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  paperId = await filed(
    'Hostel.docx',
    [
      'Girls hostel at Chebrolu',
      'The trust will build a hostel for 400 girls.',
      'The rent is 2,40,000 a month.',
    ],
    'working',
  );
  secretId = await filed(
    'Land.docx',
    ['Land offer', 'The made-up seller asks 9 crore.'],
    'confidential',
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sent.length = 0;
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const useCompany = (provider: 'claude' | 'openai' | 'gemini') => {
  vi.stubEnv('AI_PROVIDER', provider);
  vi.stubEnv('AI_API_KEY', 'made-up-key');
  vi.stubGlobal('fetch', (url: string, init: { body?: string }) =>
    Promise.resolve(companies(url, init.body ?? '')),
  );
};

describe('the same web research with any company', () => {
  for (const provider of ['claude', 'openai', 'gemini'] as const) {
    it(`${provider}: an answer with its web sources, and only the question goes by default`, async () => {
      useCompany(provider);
      const res = await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
        question: 'What is the national norm for wardens in a girls hostel?',
        research: 'web',
      });
      expect(res.status).toBe(200);
      const body = res.body as {
        answer: string;
        sources: { kind: string; url: string }[];
        sentPaper: boolean;
      };
      expect(body.answer).toMatch(/warden/);
      expect(body.sources[0]).toMatchObject({
        kind: 'web',
        url: expect.stringMatching(/^https:\/\/example\.org\//) as unknown,
      });
      expect(body.sentPaper).toBe(false);
      const out = sent.map((s) => s.body).join('\n');
      expect(out).toContain('national norm for wardens');
      expect(out).not.toContain('400 girls');
      // Each company's own web search tool was asked for.
      expect(out).toMatch(
        provider === 'claude'
          ? /web_search_20250305/
          : provider === 'openai'
            ? /"type":"web_search"/
            : /google_search/,
      );
    });
  }
});

describe('the AI reads the whole paper', () => {
  it('a question about this paper is answered from all of it, with a selection marking the part meant', async () => {
    useCompany('claude');
    const res = await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
      question: 'What does the selected line commit us to?',
      selection: 'The rent is 2,40,000 a month.',
      research: 'paper',
    });
    expect(res.status).toBe(200);
    const out = sent.map((s) => s.body).join('\n');
    expect(out).toContain('400 girls');
    expect(out).toContain('The part of the paper the person selected');
    expect(out).not.toContain('web_search');
  });

  it('changing selected words sends the whole paper with them', async () => {
    useCompany('claude');
    expect(
      (
        await as(PERSON.babu).post(`/documents/${paperId}/ai-rewrite`, {
          passage: 'The rent is 2,40,000 a month.',
          ask: 'Make it formal.',
        })
      ).status,
    ).toBe(200);
    expect(sent.map((s) => s.body).join('\n')).toContain('400 girls');
  });

  it('a change of the whole paper asked in words needs the AI, and says so when it is off', async () => {
    const res = await as(PERSON.babu).post(`/documents/${paperId}/improve`, {
      ask: 'Make it shorter.',
    });
    expect(no(res).slice(0, 2)).toEqual([409, 'AI_OFF']);
  });
});

describe('what never goes to the AI', () => {
  it('a Confidential paper', async () => {
    useCompany('openai');
    const res = await as(PERSON.babu).post(`/documents/${secretId}/ask`, {
      question: 'How much?',
      research: 'paper',
    });
    expect(no(res).slice(0, 2)).toEqual([403, 'CONFIDENTIAL']);
    expect(sent).toEqual([]);
  });

  it('nothing, when the AI is off: it says so', async () => {
    const res = await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
      question: 'Anything?',
      research: 'paper',
    });
    expect(no(res).slice(0, 2)).toEqual([409, 'AI_OFF']);
  });

  it('a model not on the office list is refused', async () => {
    useCompany('gemini');
    const res = await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
      question: 'Anything?',
      research: 'paper',
      model: 'some-model-nobody-listed',
    });
    expect(no(res).slice(0, 2)).toEqual([400, 'UNKNOWN_MODEL']);
  });
});
