import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { costInPaise } from '../../src/ai/chat';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * The Assistant (Batch 37, Sri: "they use full Claude here only, instead of the Claude app"): each
 * person's own chats with the office's AI, with follow-ups, a paper they may open or a file of theirs.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const scope = {
  orgId: CAMPUS.aMain.orgId,
  campusId: CAMPUS.aMain.id,
  campusScope: 'SINGLE' as const,
  allowedCampuses: [],
};

interface Sent {
  model: string;
  system: { text: string }[];
  messages: { role: string; content: { text: string }[] }[];
}
const sent: Sent[] = [];

/** The AI company, played here: answers "Here is the letter." and counts 2,000 tokens in, 500 out. */
function aiOn(answer = 'Here is the letter.'): void {
  vi.stubEnv('AI_PROVIDER', 'claude');
  vi.stubEnv('AI_API_KEY', 'made-up-key');
  vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body) as Sent);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          content: [{ type: 'text', text: answer }],
          usage: { input_tokens: 2000, output_tokens: 500 },
        }),
        { status: 200 },
      ),
    );
  });
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sent.length = 0;
});

/** Files a made-up text file as a paper, in a room, and gives its id. */
async function fileOne(name: string, words: string, room = 'working'): Promise<string> {
  const arrival = (await as(PERSON.babu).drop(name, Buffer.from(words))).body as { id: string };
  const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.uniGeneral.id,
    room,
    docType: 'letter',
    title: name.replace(/\.[^.]+$/, ''),
  });
  return (filed.body as { id: string }).id;
}

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('asking the Assistant', () => {
  it('says plainly when no AI is connected', async () => {
    const [status, code] = no(await as(PERSON.babu).post('/assistant/ask', { text: 'Hello' }));
    expect([status, code]).toEqual([409, 'AI_OFF']);
  });

  it('starts a chat, answers on the cheapest model by default, and keeps what it cost', async () => {
    aiOn();
    const res = await as(PERSON.babu).post('/assistant/ask', {
      text: 'Write a short letter to the bank asking for the hostel loan statement.',
    });
    expect(res.status).toBe(200);
    const body = res.body as {
      chatId: string;
      title: string;
      answer: { text: string; level: string; costPaise: number };
    };
    expect(body.answer.text).toBe('Here is the letter.');
    expect(body.answer.level).toBe('low');
    expect(sent[0]?.model).toBe('claude-haiku-5-5');
    expect(sent[0]?.system[0]?.text).toContain("Chairman's Office");
    // 2,000 in and 500 out at $0.10 and $0.50 a million, ₹88 a dollar: 4 paise, rounded up.
    expect(body.answer.costPaise).toBe(
      costInPaise('claude-haiku-5-5', 'low', { inputTokens: 2000, outputTokens: 500 }, 88),
    );
    expect(body.answer.costPaise).toBe(4);
    expect(body.title).toContain('Write a short letter');
  });

  it('a follow-up sends the chat so far, so "make it shorter" knows what to shorten', async () => {
    aiOn('First answer.');
    const first = (await as(PERSON.babu).post('/assistant/ask', { text: 'Draft a notice.' }))
      .body as { chatId: string };
    aiOn('Shorter.');
    await as(PERSON.babu).post('/assistant/ask', {
      chatId: first.chatId,
      text: 'Make it shorter.',
    });
    const last = sent.at(-1)!;
    expect(last.messages.map((m) => [m.role, m.content[0]?.text])).toEqual([
      ['user', 'Draft a notice.'],
      ['assistant', 'First answer.'],
      ['user', 'Make it shorter.'],
    ]);
    const chat = (await as(PERSON.babu).get(`/assistant/chats/${first.chatId}`)).body as {
      messages: { speaker: string; text: string }[];
    };
    expect(chat.messages.map((m) => m.speaker)).toEqual([
      'person',
      'assistant',
      'person',
      'assistant',
    ]);
  });

  it('the person may pick a higher level from the office list; one not on it is refused', async () => {
    aiOn();
    const res = await as(PERSON.babu).post('/assistant/ask', {
      text: 'Check this agreement carefully.',
      model: 'claude-sonnet-5-5',
    });
    expect(res.status).toBe(200);
    expect((res.body as { answer: { level: string } }).answer.level).toBe('medium');
    expect(
      no(await as(PERSON.babu).post('/assistant/ask', { text: 'Hi', model: 'made-up-model' }))[0],
    ).toBe(400);
  });
});

describe('papers and files added to a question', () => {
  it('a paper the person may open goes to the AI with its words, named', async () => {
    const id = await fileOne('Hostel loan sanction.txt', 'Sanctioned 2.5 crore at 8.4 percent.');
    aiOn();
    const res = await as(PERSON.babu).post('/assistant/ask', {
      text: 'Summarise this.',
      paperIds: [id],
    });
    expect(res.status).toBe(200);
    const text = sent[0]!.messages[0]!.content[0]!.text;
    expect(text).toContain('Hostel loan sanction');
    expect(text).toContain('Sanctioned 2.5 crore');
  });

  it('a Confidential paper is not sent to the AI company, even for a person named for the room', async () => {
    const id = await fileOne(
      'Senior appointments.txt',
      'Made-up names for the posts.',
      'confidential',
    );
    aiOn();
    const [status, code] = no(
      await as(PERSON.babu).post('/assistant/ask', { text: 'Summarise', paperIds: [id] }),
    );
    expect([status, code]).toEqual([403, 'CONFIDENTIAL']);
    expect(sent).toHaveLength(0);
  });

  it('a paper the person may not open is "no such paper", and nothing is sent', async () => {
    const id = await fileOne('Hostel water.txt', 'The tank leaks.', 'confidential');
    aiOn();
    expect(
      no(
        await as(PERSON.suresh).post('/assistant/ask', { text: 'What is it?', paperIds: [id] }),
      )[0],
    ).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it('a file of the person is read for its words and goes with the question; the file itself is not kept', async () => {
    const up = await as(PERSON.babu).upload(
      `/assistant/files?name=${encodeURIComponent('Quote from Vasavi.txt')}`,
      'Generator 125 kVA, 18 lakh, delivery in four weeks.',
    );
    expect(up.status).toBe(201);
    const file = up.body as { id: string; state: string; chars: number };
    expect(file.state).toBe('read');
    aiOn();
    await as(PERSON.babu).post('/assistant/ask', {
      text: 'Compare with 16 lakh.',
      fileIds: [file.id],
    });
    expect(sent[0]!.messages[0]!.content[0]!.text).toContain('Generator 125 kVA');
    // Someone else's file is not theirs to add.
    expect(
      no(
        await as(PERSON.suresh).post('/assistant/ask', { text: 'Read it', fileIds: [file.id] }),
      )[0],
    ).toBe(404);
  });

  it('refuses a kind of file it cannot read, in words a person understands', async () => {
    const [status, code, words] = no(
      await as(PERSON.babu).upload('/assistant/files?name=setup.exe', 'MZ'),
    );
    expect([status, code]).toEqual([400, 'KIND']);
    expect(words).toContain('Word, Excel, PowerPoint, PDF');
  });
});

describe('whose chats', () => {
  it("a chat is its owner's alone: another person, the Chairman included, is told there is no such chat", async () => {
    aiOn();
    const mine = (await as(PERSON.babu).post('/assistant/ask', { text: 'Private question.' }))
      .body as { chatId: string };
    expect(no(await as(PERSON.suresh).get(`/assistant/chats/${mine.chatId}`))[0]).toBe(404);
    expect(no(await as(PERSON.drIyer).get(`/assistant/chats/${mine.chatId}`))[0]).toBe(404);
    const list = (await as(PERSON.suresh).get('/assistant/chats')).body as { rows: unknown[] };
    expect(list.rows).toEqual([]);
  });

  it('the admin does not use the Assistant (she runs the system and does not read the papers)', async () => {
    expect(no(await as(PERSON.msFarah).get('/assistant/chats'))[0]).toBe(403);
  });

  it('the history keeps that the Assistant was asked and what it cost, never the question or the answer', async () => {
    aiOn('A made-up secret answer.');
    await as(PERSON.babu).post('/assistant/ask', { text: 'A made-up secret question.' });
    const rows = await inScope(db, scope, (tx) =>
      tx
        .withSchema('office')
        .table('history')
        .where('record_type', 'assistant_chat')
        .select<{ change: unknown }[]>('change'),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('secret');
  });

  it('put away, a chat leaves the list and cannot be opened again', async () => {
    aiOn();
    const made = (await as(PERSON.babu).post('/assistant/ask', { text: 'To put away.' })).body as {
      chatId: string;
    };
    expect((await as(PERSON.babu).post(`/assistant/chats/${made.chatId}/put-away`)).status).toBe(
      200,
    );
    const list = (await as(PERSON.babu).get('/assistant/chats')).body as { rows: { id: string }[] };
    expect(list.rows.map((r) => r.id)).not.toContain(made.chatId);
    expect(no(await as(PERSON.babu).get(`/assistant/chats/${made.chatId}`))[0]).toBe(404);
  });
});

describe("the month's budget", () => {
  it('shows what the office spent against its budget, and stops when the budget is used up', async () => {
    aiOn();
    const usage = (await as(PERSON.babu).get('/assistant/usage')).body as {
      spentPaise: number;
      budgetPaise: number;
      connected: boolean;
      models: { id: string; level: string }[];
    };
    expect(usage.budgetPaise).toBe(200_000);
    expect(usage.spentPaise).toBeGreaterThan(0);
    expect(usage.connected).toBe(true);
    expect(usage.models[0]?.level).toBe('low');
    expect(
      (await as(PERSON.msFarah).put('/settings/assistant.monthly_rupees', { value: 0 })).status,
    ).toBe(200);
    const [status, code, words] = no(
      await as(PERSON.babu).post('/assistant/ask', { text: 'One more?' }),
    );
    expect([status, code]).toEqual([429, 'AI_BUDGET']);
    expect(words).toContain('budget');
    await as(PERSON.msFarah).put('/settings/assistant.monthly_rupees', { value: 2000 });
  });
});
