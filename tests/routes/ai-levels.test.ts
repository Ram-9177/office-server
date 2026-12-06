import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { levelOf } from '../../src/ai/levels';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/** Batch 20: people pick a level, Low to Topmost, never above the admin's highest; cheapest by default. */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const later = () => clock.set(new Date(clock.now().getTime() + 60_000));
let paperId: string;
const models: string[] = [];

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  const arrival = (await as(PERSON.babu).drop('Lease.docx', makeDocx(['Lease', 'The rent.'])))
    .body as { id: string };
  later();
  paperId = (
    (
      await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
        matterId: MATTER.uniGeneral.id,
        room: 'working',
        docType: 'letter',
        title: 'Lease',
      })
    ).body as { id: string }
  ).id;
  later();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  models.length = 0;
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const useClaude = (usual?: string) => {
  vi.stubEnv('AI_PROVIDER', 'claude');
  vi.stubEnv('AI_API_KEY', 'made-up-key');
  if (usual !== undefined) vi.stubEnv('AI_MODEL', usual);
  vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
    models.push((JSON.parse(init.body) as { model: string }).model);
    return Promise.resolve(
      new Response(JSON.stringify({ content: [{ type: 'text', text: 'An answer.' }] }), {
        status: 200,
      }),
    );
  });
};

describe('the level of each model', () => {
  it('is read from its name, for each company', () => {
    expect(
      ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'].map((m) =>
        levelOf('claude', m),
      ),
    ).toEqual(['low', 'medium', 'top', 'topmost']);
    expect(
      ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-pro-preview'].map((m) =>
        levelOf('gemini', m),
      ),
    ).toEqual(['low', 'medium', 'top']);
    expect(
      ['gpt-5-mini', 'gpt-5.5', 'gpt-6.2-astra', 'gpt-6-pro'].map((m) => levelOf('openai', m)),
    ).toEqual(['low', 'medium', 'top', 'topmost']);
    expect(levelOf('claude', 'claude-something-new')).toBe('medium');
  });
});

describe('picking a level', () => {
  it('lists the levels cheapest first, up to Top unless the admin allows more, and starts at the cheapest', async () => {
    useClaude('claude-sonnet-5-5');
    const res = (await as(PERSON.babu).get('/ai/models')).body as {
      usual: string;
      mostLevel: string;
      models: { id: string; level: string; levelName: string; cost: string }[];
    };
    expect(res.models.map((m) => [m.levelName, m.cost])).toEqual([
      ['Low', '₹'],
      ['Medium', '₹₹'],
      ['Top', '₹₹₹'],
    ]);
    expect(res.mostLevel).toBe('top');
    // The admin's usual is Sonnet, but with nothing picked the cheapest is used.
    expect(res.usual).toBe('claude-haiku-5-5');
    await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
      question: 'What is the rent?',
      research: 'paper',
    });
    expect(models).toEqual(['claude-haiku-5-5']);
    // Topmost is not offered, and not taken if asked for by name.
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
          question: 'What is the rent?',
          research: 'paper',
          model: 'claude-fable-5-2',
        }),
      ).slice(0, 2),
    ).toEqual([400, 'UNKNOWN_MODEL']);
  });

  it('the admin lowers the highest level to Low: only Low is offered, and Medium is refused', async () => {
    expect((await as(PERSON.msFarah).put('/settings/ai.most_level', { value: 1 })).status).toBe(
      200,
    );
    later();
    useClaude();
    const res = (await as(PERSON.babu).get('/ai/models')).body as { models: { id: string }[] };
    expect(res.models.map((m) => m.id)).toEqual(['claude-haiku-5-5']);
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
          question: 'What is the rent?',
          research: 'paper',
          model: 'claude-sonnet-5-5',
        }),
      )[1],
    ).toBe('UNKNOWN_MODEL');
    expect(no(await as(PERSON.msFarah).put('/settings/ai.most_level', { value: 5 }))[1]).toBe(
      'NOT_ALLOWED_VALUE',
    );
    await as(PERSON.msFarah).put('/settings/ai.most_level', { value: 4 });
    later();
    const all = (await as(PERSON.babu).get('/ai/models')).body as { models: { level: string }[] };
    expect(all.models.map((m) => m.level)).toEqual(['low', 'medium', 'top', 'topmost']);
  });
});
