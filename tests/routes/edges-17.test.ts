import type { Knex } from 'knex';
import type request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useOutbound } from '../../src/connections/store';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { forgetEveryone } from '../../src/services/presence';
import { makeDocx, extractText } from '../../src/text/extract';
import { makeZip, readZip } from '../../src/text/zip';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office, REASON } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * Batch 17, Sri's answers of 5 December on the edge cases: suggestions nobody accepted never go out
 * (E2); who is on a paper and where (E3); the closing notes the next person reads (E5); every mail kept,
 * never sent twice; the reminder for a note left unwritten.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const later = (seconds = 60) => clock.set(new Date(clock.now().getTime() + seconds * 1000));
const asBytes = (call: request.Test) =>
  call.buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
  });

const FLOW =
  'https://prod-01.centralindia.logic.azure.com/workflows/made-up/triggers/manual/paths/invoke?sig=made-up';
let flowCalls = 0;
let flowAnswers = 202;

/** A Word letter with two suggestions nobody accepted: 2,20,000 struck, 2,40,000 put in. */
const SUGGESTED = (() => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const out: Record<string, Buffer | string> = {};
  for (const [name, content] of readZip(makeDocx(['x']), () => true)) out[name] = content;
  out['word/document.xml'] =
    `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>Lease of the hostel land</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Rent is </w:t></w:r><w:del w:id="1" w:author="Babu"><w:r><w:delText>2,20,000</w:delText></w:r></w:del><w:ins w:id="2" w:author="Anand"><w:r><w:t>2,40,000</w:t></w:r></w:ins><w:r><w:t xml:space="preserve"> a month.</w:t></w:r></w:p></w:body></w:document>`;
  return makeZip(out);
})();

let paperId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  useOutbound((input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === FLOW) flowCalls += 1;
    return Promise.resolve(new Response('', { status: url === FLOW ? flowAnswers : 404 }));
  });
  const arrival = (await as(PERSON.babu).drop('Lease.docx', SUGGESTED)).body as { id: string };
  later();
  paperId = (
    (
      await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
        matterId: MATTER.uniGeneral.id,
        room: 'working',
        docType: 'letter',
        title: 'Lease of the hostel land',
      })
    ).body as { id: string }
  ).id;
  later();
  await as(PERSON.msFarah).put('/connections/flow', { address: FLOW });
  later();
  await as(PERSON.msFarah).post('/connections/flow/test');
  later();
  await as(PERSON.msFarah).post('/connections/flow/switch', { on: true });
  later();
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('E2: a suggestion nobody accepted never goes out', () => {
  it('the paper reads with it inside the office, without it as it goes out, and says how many are open', async () => {
    const preview = (await as(PERSON.anand).get(`/documents/${paperId}/preview`)).body as {
      outside: string[];
      openChanges: number;
    };
    expect(preview.openChanges).toBe(2);
    expect(preview.outside).toContain('Rent is 2,20,000 a month.');
    expect(preview.outside.join(' ')).not.toContain('2,40,000');
  });

  it('a download carries the paper as it stood before the suggestions', async () => {
    const res = await asBytes(
      as(PERSON.babu).post(`/documents/${paperId}/download`, {
        reason: REASON,
        letterheadId: null,
        format: 'docx',
      }),
    );
    expect(res.status).toBe(201);
    const text = extractText(res.body as Buffer, 'docx').text;
    expect(text).toContain('Rent is 2,20,000 a month.');
    expect(text).not.toContain('2,40,000');
  });

  it('a paper is not marked Final while it holds suggestions nobody accepted (the Final would go out without them)', async () => {
    const res = no(
      await as(PERSON.anand).post(`/documents/${paperId}/stamp`, {
        size: 'revision',
        changeNote: 'Rent revised',
      }),
    );
    expect(res.slice(0, 2)).toEqual([409, 'SUGGESTIONS_OPEN']);
    expect(res[2]).toContain('2 suggestions');
    later();
  });

  it('“Accept them” is the person’s own choice; after it the suggestions go out', async () => {
    expect(
      no(await as(PERSON.babu).post(`/documents/${paperId}/accept-changes`, { seen: 5 })).slice(
        0,
        2,
      ),
    ).toEqual([409, 'PAPER_CHANGED']);
    later();
    const done = await as(PERSON.babu).post(`/documents/${paperId}/accept-changes`, { seen: 2 });
    expect(done.status).toBe(201);
    later();
    const preview = (await as(PERSON.anand).get(`/documents/${paperId}/preview`)).body as {
      outside: string[];
      openChanges: number;
    };
    expect(preview.openChanges).toBe(0);
    expect(preview.outside).toContain('Rent is 2,40,000 a month.');
    const history = (await as(PERSON.anand).get(`/documents/${paperId}/history`)).body as {
      rows: { what: string }[];
    };
    expect(history.rows.some((r) => r.what.startsWith('Accepted 2 suggestions'))).toBe(true);
    expect(
      no(await as(PERSON.msFarah).post(`/documents/${paperId}/accept-changes`, { seen: 1 }))[0],
    ).toBe(403);
  });
});

describe('E3: who is on the paper, and where', () => {
  beforeEach(() => forgetEveryone());

  it('each person sees the others on their paragraph, by name and role, and never themselves', async () => {
    await as(PERSON.babu).post(`/documents/${paperId}/here`, { paragraph: 1, mode: 'editing' });
    const seen = (
      await as(PERSON.anand).post(`/documents/${paperId}/here`, { paragraph: 0, mode: 'reading' })
    ).body as { others: { name: string; role: string; paragraph: number; mode: string }[] };
    expect(seen.others).toEqual([
      expect.objectContaining({ name: 'Babu', paragraph: 1, mode: 'editing' }),
    ]);
    expect(seen.others[0]?.role).toBeTruthy();
  });

  it('a person drops off when they leave, or when their screen has been quiet for 20 seconds', async () => {
    await as(PERSON.babu).post(`/documents/${paperId}/here`, { paragraph: 1, mode: 'reading' });
    await as(PERSON.anand).post(`/documents/${paperId}/here`, { paragraph: 0, mode: 'reading' });
    await as(PERSON.babu).post(`/documents/${paperId}/here`, {
      paragraph: null,
      mode: 'reading',
      gone: true,
    });
    const after = (
      await as(PERSON.anand).post(`/documents/${paperId}/here`, { paragraph: 0, mode: 'reading' })
    ).body as { others: unknown[] };
    expect(after.others).toEqual([]);
    await as(PERSON.suresh).post(`/documents/${paperId}/here`, { paragraph: 2, mode: 'reading' });
    later(21);
    const quiet = (
      await as(PERSON.anand).post(`/documents/${paperId}/here`, { paragraph: 0, mode: 'reading' })
    ).body as { others: unknown[] };
    expect(quiet.others).toEqual([]);
  });

  it('nobody who may not open the paper can see or say who is on it', async () => {
    expect(
      no(
        await as(PERSON.msFarah).post(`/documents/${paperId}/here`, {
          paragraph: 0,
          mode: 'reading',
        }),
      )[0],
    ).toBe(403);
  });
});

describe('E5: the next person reads who was on it before, and their closing note', () => {
  it('shows the newest notes, by name and role', async () => {
    later();
    await as(PERSON.babu).post(`/documents/${paperId}/open-edit`, {});
    later();
    await as(PERSON.babu).post(`/documents/${paperId}/close-edit`, {
      note: 'Rent line agreed with Accounts.',
    });
    later();
    const now = (await as(PERSON.anand).get(`/documents/${paperId}/editing`)).body as {
      notes: { name: string; role: string | null; note: string; mine: boolean }[];
    };
    expect(now.notes[0]).toMatchObject({
      name: 'Babu',
      note: 'Rent line agreed with Accounts.',
      mine: false,
    });
    expect(now.notes[0]?.role).toBeTruthy();
  });
});

describe('the reminder for a closing note left unwritten', () => {
  it('is on the Today page of the person who left it open, and goes once they write it', async () => {
    later();
    await as(PERSON.suresh).post(`/documents/${paperId}/open-edit`, {});
    later();
    const today = (await as(PERSON.suresh).get('/today')).body as { leftOpen: { id: string }[] };
    expect(today.leftOpen.map((p) => p.id)).toContain(paperId);
    expect(
      ((await as(PERSON.babu).get('/today')).body as { leftOpen: { id: string }[] }).leftOpen.map(
        (p) => p.id,
      ),
    ).not.toContain(paperId);
    later();
    await as(PERSON.suresh).post(`/documents/${paperId}/close-edit`, {
      note: 'Read it; nothing to change.',
    });
    later();
    expect(
      ((await as(PERSON.suresh).get('/today')).body as { leftOpen: { id: string }[] }).leftOpen,
    ).toEqual([]);
  });
});

describe('mail: every attempt kept, one click sent once', () => {
  const mail = (key: string) => ({
    reason: REASON,
    to: ['registrar@made-up.example'],
    receiver: 'The Registrar',
    subject: 'Lease of the hostel land',
    format: 'docx',
    requestKey: key,
  });

  it('the same click twice sends once, and gives the same register line', async () => {
    const key = randomUUID();
    flowCalls = 0;
    const first = await as(PERSON.babu).post(`/documents/${paperId}/mail`, mail(key));
    later();
    const again = await as(PERSON.babu).post(`/documents/${paperId}/mail`, mail(key));
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect((again.body as { register: string }).register).toBe(
      (first.body as { register: string }).register,
    );
    expect(flowCalls).toBe(1);
  });

  it('a mail the flow did not take is kept as tried, with no register line', async () => {
    flowAnswers = 500;
    try {
      later();
      const res = await as(PERSON.babu).post(`/documents/${paperId}/mail`, mail(randomUUID()));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ sent: false, code: 'FLOW_REFUSED' });
    } finally {
      flowAnswers = 202;
    }
    later();
    const kept = (await as(PERSON.anand).get(`/documents/${paperId}/mails`)).body as {
      rows: { sent: boolean; register: string | null; by: string }[];
    };
    expect(kept.rows.map((r) => r.sent)).toEqual([false, true]);
    expect(kept.rows[0]).toMatchObject({ register: null, by: 'Babu' });
    const history = (await as(PERSON.anand).get(`/documents/${paperId}/history`)).body as {
      rows: { what: string }[];
    };
    expect(history.rows.some((r) => r.what.startsWith('Tried to mail it'))).toBe(true);
  });
});
