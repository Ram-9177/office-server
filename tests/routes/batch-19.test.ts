import type { Knex } from 'knex';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { readZip } from '../../src/text/zip';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office, REASON } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * Batch 19 (Sri, 6 December 2026): a reason whenever a paper leaves; "what changed since you last
 * looked"; comparing with any version or another paper, and asking the AI about the two; printing on a
 * letterhead, fitted and aligned; voice notes in any language.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const later = () => clock.set(new Date(clock.now().getTime() + 60_000));
const asBytes = (call: request.Test) =>
  call.buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
  });

async function filed(
  person: Person,
  name: string,
  lines: string[],
  where: { matterId: string; room: 'working' | 'confidential' },
) {
  const arrival = (await as(person).drop(name, makeDocx(lines))).body as { id: string };
  later();
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId: where.matterId,
    room: where.room,
    docType: 'letter',
    title: lines[0],
  });
  later();
  expect(res.status).toBe(201);
  return (res.body as { id: string }).id;
}

/** Saves the paper anew from the preview, as a person changing one paragraph. */
async function change(id: string, index: number, expected: string, text: string) {
  const res = await as(PERSON.babu).post(`/documents/${id}/paragraphs`, {
    op: 'replace',
    index,
    expected,
    text,
  });
  later();
  expect(res.status).toBe(201);
}

/** One second of silence as the browser makes it: WAV, one channel, 16,000 samples a second. */
function wav(seconds: number): Buffer {
  const data = Math.round(seconds * 16000) * 2;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(36 + data, 4);
  head.write('WAVE', 8, 'ascii');
  head.write('fmt ', 12, 'ascii');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16000, 24);
  head.writeUInt32LE(32000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii');
  head.writeUInt32LE(data, 40);
  return Buffer.concat([head, Buffer.alloc(data)]);
}

let lease: string;
let other: string;
let familyPaper: string;
let secret: string;
const asked: { url: string; body: unknown }[] = [];

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  lease = await filed(
    PERSON.babu,
    'Lease.docx',
    [
      'Renewal of the hostel lease',
      'The rent is 2,40,000 a month.',
      'The lease runs for three years.',
    ],
    { matterId: MATTER.uniGeneral.id, room: 'working' },
  );
  other = await filed(
    PERSON.babu,
    'Offer.docx',
    [
      'Their offer for the hostel',
      'The rent is 2,60,000 a month.',
      'The lease runs for five years.',
    ],
    { matterId: MATTER.hostelDpr.id, room: 'working' },
  );
  familyPaper = await filed(
    PERSON.kiran,
    'Family.docx',
    ['Family land note', 'Only the family reads this.'],
    { matterId: MATTER.familyGeneral.id, room: 'working' },
  );
  secret = await filed(
    PERSON.babu,
    'Land.docx',
    ['Land offer', 'The made-up seller asks 9 crore.'],
    { matterId: MATTER.uniGeneral.id, room: 'confidential' },
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  asked.length = 0;
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

/** The office's AI is this company, answering with `reply` in its own documented shape. */
function useCompany(provider: 'claude' | 'openai' | 'gemini', reply: (url: string) => unknown) {
  vi.stubEnv('AI_PROVIDER', provider);
  vi.stubEnv('AI_API_KEY', 'made-up-key');
  vi.stubGlobal('fetch', (url: string, init: { body?: unknown }) => {
    asked.push({ url, body: init.body });
    return Promise.resolve(new Response(JSON.stringify(reply(url)), { status: 200 }));
  });
}
const claudeSays = (text: string) => () => ({ content: [{ type: 'text', text }] });

describe('a reason whenever a paper leaves', () => {
  it('lists the office’s reasons, and refuses a download with no reason or one not on the list', async () => {
    const list = (await as(PERSON.babu).get('/share-reasons')).body as { reasons: string[] };
    expect(list.reasons).toContain('To the bank');
    expect(
      no(await as(PERSON.babu).post(`/documents/${lease}/download`, { format: 'docx' }))[0],
    ).toBe(400);
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${lease}/download`, {
          format: 'docx',
          reason: { pick: 'Because', note: 'no such reason' },
        }),
      ).slice(0, 2),
    ).toEqual([400, 'NO_SUCH_REASON']);
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${lease}/shared`, {
          how: 'whatsapp',
          reason: { pick: 'To the bank', note: '' },
        }),
      )[0],
    ).toBe(400);
  });

  it('keeps the reason and the note in the paper’s history, in the office’s own wording', async () => {
    const res = await asBytes(
      as(PERSON.babu).post(`/documents/${lease}/download`, {
        format: 'docx',
        reason: { pick: 'to the bank', note: 'SBI Guntur, for the loan file' },
      }),
    );
    expect(res.status).toBe(201);
    later();
    expect(
      (
        await as(PERSON.babu).post(`/documents/${lease}/shared`, {
          how: 'whatsapp',
          reason: { pick: 'For signature', note: 'To the Registrar' },
        })
      ).status,
    ).toBe(201);
    later();
    const history = (await as(PERSON.babu).get(`/documents/${lease}/history`)).body as {
      rows: { what: string }[];
    };
    const lines = history.rows.map((r) => r.what);
    expect(lines).toContain('Downloaded it, as Word — To the bank: SBI Guntur, for the loan file');
    expect(lines).toContain('Shared its link on WhatsApp — For signature: To the Registrar');
  });

  it('the admin changes the list; a new reason is taken from then on, an old one no more', async () => {
    const put = await as(PERSON.msFarah).put('/settings/share.reasons', {
      value: ['To the auditor', 'For our records'],
    });
    expect(put.status).toBe(200);
    later();
    expect(
      ((await as(PERSON.babu).get('/share-reasons')).body as { reasons: string[] }).reasons,
    ).toEqual(['To the auditor', 'For our records']);
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${lease}/shared`, {
          how: 'link',
          reason: { pick: 'To the bank', note: 'SBI' },
        }),
      )[1],
    ).toBe('NO_SUCH_REASON');
    expect(
      (
        await as(PERSON.babu).post(`/documents/${lease}/shared`, {
          how: 'link',
          reason: { pick: 'To the auditor', note: 'Annual audit' },
        })
      ).status,
    ).toBe(201);
    expect(
      no(await as(PERSON.msFarah).put('/settings/share.reasons', { value: ['Same', 'same'] }))[1],
    ).toBe('NOT_ALLOWED_VALUE');
    later();
    await as(PERSON.msFarah).put('/settings/share.reasons', {
      value: ['To the bank', 'For signature', 'For our records', 'Other'],
    });
    later();
  });
});

describe('what changed since you last looked', () => {
  it('remembers the version each person last read, and marks only what came after it', async () => {
    // A change before Anand's look: it must not be marked for him afterwards.
    await change(lease, 2, 'The lease runs for three years.', 'The lease runs for four years.');
    const first = (await as(PERSON.anand).get(`/documents/${lease}/preview`)).body as {
      lastSeen: unknown;
      versions: number;
    };
    expect(first.lastSeen).toBeNull();
    expect(
      (await as(PERSON.anand).post(`/documents/${lease}/seen`, { version: first.versions })).body,
    ).toEqual({ version: first.versions });
    later();
    await change(lease, 1, 'The rent is 2,40,000 a month.', 'The rent is 2,50,000 a month.');
    const now = (await as(PERSON.anand).get(`/documents/${lease}/preview`)).body as {
      lastSeen: { version: number };
      versions: number;
    };
    expect(now.lastSeen.version).toBe(first.versions);
    expect(now.versions).toBe(first.versions + 1);
    // Babu's own place is his own: Anand's look does not move it.
    expect(
      ((await as(PERSON.babu).get(`/documents/${lease}/preview`)).body as { lastSeen: unknown })
        .lastSeen,
    ).toBeNull();

    const since = (
      await as(PERSON.anand).get(`/documents/${lease}/preview?since=${first.versions}`)
    ).body as { paragraphs: { text: string; status: string }[]; sinceVersion: number };
    expect(since.sinceVersion).toBe(first.versions);
    expect(since.paragraphs.filter((p) => p.status !== 'same').map((p) => p.text)).toEqual([
      'The rent is 2,50,000 a month.',
    ]);
    // Without a version picked, every change since the start is marked, the earlier one too.
    const all = (await as(PERSON.anand).get(`/documents/${lease}/preview`)).body as {
      paragraphs: { text: string; status: string }[];
    };
    expect(all.paragraphs.filter((p) => p.status === 'changed').map((p) => p.text)).toEqual([
      'The rent is 2,50,000 a month.',
      'The lease runs for four years.',
    ]);
    // A version that is not there yet is never claimed as read.
    expect(
      (await as(PERSON.anand).post(`/documents/${lease}/seen`, { version: 999 })).body,
    ).toEqual({ version: now.versions });
    // A look never goes backwards.
    expect((await as(PERSON.anand).post(`/documents/${lease}/seen`, { version: 1 })).status).toBe(
      200,
    );
    expect(
      (
        (await as(PERSON.anand).get(`/documents/${lease}/preview`)).body as {
          lastSeen: { version: number };
        }
      ).lastSeen.version,
    ).toBe(now.versions);
  });

  it('is only for a paper the person may read', async () => {
    expect(no(await as(PERSON.babu).get(`/documents/${familyPaper}/preview`))[0]).toBe(404);
    expect(
      no(await as(PERSON.babu).post(`/documents/${familyPaper}/seen`, { version: 1 }))[0],
    ).toBe(404);
  });
});

describe('comparing side by side', () => {
  it('compares this paper with another paper, paragraph by paragraph', async () => {
    const res = await as(PERSON.babu).get(
      `/documents/${lease}/compare?from=v1&to=working&fromDoc=${other}`,
    );
    expect(res.status).toBe(200);
    const body = res.body as {
      from: { paper: { id: string; title: string } };
      paragraphs: { kind: string; before: string | null; after: string | null }[];
    };
    expect(body.from.paper).toEqual({ id: other, title: 'Their offer for the hostel' });
    expect(body.paragraphs.map((p) => p.kind)).toContain('changed');
    expect(body.paragraphs.some((p) => p.before === 'The lease runs for five years.')).toBe(true);
  });

  it('answers “no such paper” for another paper the person may not read', async () => {
    expect(
      no(
        await as(PERSON.babu).get(
          `/documents/${lease}/compare?from=v1&to=working&fromDoc=${familyPaper}`,
        ),
      )[0],
    ).toBe(404);
  });

  it('asks the AI about the two; never with a Confidential paper', async () => {
    useCompany('claude', claudeSays('[2] The rent differs: 2,50,000 against 2,60,000.'));
    const res = await as(PERSON.babu).post(`/documents/${lease}/compare/ask`, {
      from: 'v1',
      to: 'working',
      fromDoc: other,
    });
    expect(res.body).toMatchObject({ answer: '[2] The rent differs: 2,50,000 against 2,60,000.' });
    const sent = JSON.stringify(asked[0]?.body);
    expect(sent).toContain('2,60,000');
    expect(sent).toContain('2,50,000');
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${lease}/compare/ask`, {
          from: 'v1',
          to: 'working',
          fromDoc: secret,
        }),
      ).slice(0, 2),
    ).toEqual([403, 'CONFIDENTIAL']);
  });

  it('says so when the AI is off', async () => {
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${lease}/compare/ask`, {
          from: 'v1',
          to: 'working',
        }),
      ).slice(0, 2),
    ).toEqual([409, 'AI_OFF']);
  });
});

describe('printing on a letterhead, fitted and aligned', () => {
  it('without the AI, the office’s rules plan each paragraph; the words come back unchanged', async () => {
    const res = await as(PERSON.babu).post(`/documents/${lease}/fit-plan`, {});
    expect(res.status).toBe(200);
    const plan = res.body as { paragraphs: string[]; align: (string | null)[]; by: string };
    expect(plan.by).toBe('rules');
    expect(plan.paragraphs[0]).toBe('Renewal of the hostel lease');
    expect(plan.align[0]).toBe('center');
    expect(plan.align).toHaveLength(plan.paragraphs.length);
  });

  it('with the AI, its plan is used when it answers clearly, and the rules when it does not', async () => {
    useCompany('claude', claudeSays('{"align":["center","justify","right"]}'));
    const good = (await as(PERSON.babu).post(`/documents/${lease}/fit-plan`, {})).body as {
      align: string[];
      by: string;
    };
    expect(good).toMatchObject({ by: 'ai', align: ['center', 'justify', 'right'] });
    vi.unstubAllGlobals();
    useCompany('claude', claudeSays('Centre the first line.'));
    const unclear = (await as(PERSON.babu).post(`/documents/${lease}/fit-plan`, {})).body as {
      by: string;
      note: string;
    };
    expect(unclear.by).toBe('rules');
    expect(unclear.note).toMatch(/did not answer clearly/);
    // A Confidential paper is planned by the rules: it never goes to the AI.
    asked.length = 0;
    const kept = (await as(PERSON.babu).post(`/documents/${secret}/fit-plan`, {})).body as {
      by: string;
    };
    expect(kept.by).toBe('rules');
    expect(asked).toHaveLength(0);
  });

  it('the download carries the alignment as planned, and the history says it was printed', async () => {
    const res = await asBytes(
      as(PERSON.babu).post(`/documents/${lease}/download`, {
        format: 'docx',
        align: ['center', 'justify', 'right'],
        printing: true,
        reason: REASON,
      }),
    );
    expect(res.status).toBe(201);
    const xml =
      readZip(res.body as Buffer, (n) => n === 'word/document.xml')
        .get('word/document.xml')
        ?.toString('utf8') ?? '';
    expect([...xml.matchAll(/<w:jc w:val="(\w+)"\/>/g)].map((m) => m[1])).toEqual([
      'center',
      'both',
      'right',
    ]);
    later();
    const history = (await as(PERSON.babu).get(`/documents/${lease}/history`)).body as {
      rows: { what: string }[];
    };
    expect(history.rows.map((r) => r.what)).toContain(
      'Printed it — For our records: A copy for the office file',
    );
  });

  it('shows the paper as it will print, fitted and aligned, as a PDF; a look writes no history', async (ctx) => {
    const { findTextTools, NO_TOOLS, useTextTools } = await import('../../src/text/tools');
    const tools = await findTextTools();
    // The PDF is made by LibreOffice: a machine without it (GitHub's) skips this, as the other tests do.
    if (tools.soffice === undefined) ctx.skip();
    const before = (
      (await as(PERSON.babu).get(`/documents/${lease}/history`)).body as { rows: unknown[] }
    ).rows.length;
    useTextTools(tools);
    const res = await asBytes(
      as(PERSON.babu).post(`/documents/${lease}/fit-look`, {
        align: ['center', 'justify', 'right'],
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect((res.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(
      ((await as(PERSON.babu).get(`/documents/${lease}/history`)).body as { rows: unknown[] }).rows,
    ).toHaveLength(before);
    // Only who may make a copy for outside sees how it would go out.
    expect(no(await as(PERSON.msFarah).post(`/documents/${lease}/fit-look`, {}))[0]).toBe(403);
    useTextTools(NO_TOOLS);
  }, 60_000);

  it('refuses an alignment that is not one of the four', async () => {
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${lease}/download`, {
          format: 'docx',
          align: ['middle'],
          reason: REASON,
        }),
      )[0],
    ).toBe(400);
  });
});

describe('voice notes in any language', () => {
  const telugu = {
    language: 'te',
    text: 'అద్దె 2,50,000 కి renewal చేయండి, Registrar sign కావాలి.',
    english: 'Renew at a rent of 2,50,000; the Registrar must sign.',
  };
  const gemini = () => ({
    candidates: [{ content: { parts: [{ text: JSON.stringify(telugu) }] } }],
  });

  it('Gemini hears Telugu mixed with English, writes each word in its own script, and gives the English', async () => {
    useCompany('gemini', gemini);
    const res = await as(PERSON.babu).upload(
      `/voice/hear?for=note&documentId=${lease}&language=te`,
      wav(3),
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ...telugu, seconds: 3 });
    const sent = JSON.parse(String(asked[0]?.body)) as {
      contents: { parts: { inline_data?: { mime_type: string }; text?: string }[] }[];
    };
    expect(sent.contents[0]?.parts[0]?.inline_data?.mime_type).toBe('audio/wav');
    expect(sent.contents[0]?.parts[1]?.text).toMatch(/Telugu in Telugu letters/);
    expect(sent.contents[0]?.parts[1]?.text).toMatch(/mainly speaks Telugu/);
  });

  it('OpenAI writes it with its speech model, then names the language and gives the English', async () => {
    useCompany('openai', (url) =>
      url.endsWith('/audio/transcriptions')
        ? { text: telugu.text }
        : { choices: [{ message: { content: JSON.stringify({ ...telugu, text: 'changed!' }) } }] },
    );
    const res = await as(PERSON.babu).upload(`/voice/hear?for=ask&documentId=${lease}`, wav(2));
    expect(res.status).toBe(200);
    // The words are the speech model's, whatever the chat model wrote back; nothing is kept for a question.
    expect(res.body).toMatchObject({ clipId: null, ...telugu });
    expect(asked[0]?.url).toBe('https://api.openai.com/v1/audio/transcriptions');
    const form = asked[0]?.body as FormData;
    expect(form.get('model')).toBe('gpt-4o-transcribe');
    expect(form.get('language')).toBeNull();
  });

  it('says before anyone records whether voice is on, and the longest note', async () => {
    const off = (await as(PERSON.babu).get('/voice/settings')).body as { on: boolean; why: string };
    expect(off).toMatchObject({ on: false, mostMinutes: 5 });
    expect(off.why).toMatch(/connects Gemini or OpenAI/);
    useCompany('gemini', () => ({}));
    const on = (await as(PERSON.babu).get('/voice/settings')).body as {
      on: boolean;
      languages: { code: string; name: string }[];
    };
    expect(on).toMatchObject({ on: true, provider: 'gemini', why: null });
    expect(on.languages.map((l) => l.code)).toEqual(
      expect.arrayContaining(['auto', 'te', 'hi', 'en']),
    );
    vi.unstubAllEnvs();
    useCompany('claude', claudeSays('{}'));
    expect(((await as(PERSON.babu).get('/voice/settings')).body as { why: string }).why).toMatch(
      /Claude cannot listen/,
    );
  });

  it('with Claude connected, voice is off, and says why', async () => {
    useCompany('claude', claudeSays('{}'));
    expect(
      no(await as(PERSON.babu).upload(`/voice/hear?for=ask&documentId=${lease}`, wav(1))).slice(
        0,
        2,
      ),
    ).toEqual([409, 'VOICE_NOT_WITH_CLAUDE']);
    expect(asked).toHaveLength(0);
  });

  it('refuses a file that is not a recording, one too short or too long, and a Confidential paper', async () => {
    useCompany('gemini', gemini);
    expect(
      no(await as(PERSON.babu).upload(`/voice/hear?for=note&documentId=${lease}`, 'not sound'))[1],
    ).toBe('NOT_A_RECORDING');
    expect(
      no(await as(PERSON.babu).upload(`/voice/hear?for=note&documentId=${lease}`, wav(0.2)))[1],
    ).toBe('TOO_SHORT');
    expect(
      no(
        await as(PERSON.babu).upload(`/voice/hear?for=note&documentId=${lease}`, wav(5 * 60 + 5)),
      )[1],
    ).toBe('TOO_LONG');
    expect(
      no(await as(PERSON.babu).upload(`/voice/hear?for=note&documentId=${secret}`, wav(2))).slice(
        0,
        2,
      ),
    ).toEqual([403, 'CONFIDENTIAL']);
    expect(asked).toHaveLength(0);
  });

  it('keeps a note with the words as the person checked them, plays it to who may read the paper, and only once', async () => {
    useCompany('gemini', gemini);
    const heard = (await as(PERSON.babu).upload(`/voice/hear?for=note&documentId=${lease}`, wav(4)))
      .body as { clipId: string };
    later();
    // Someone else cannot keep Babu's recording as their note.
    expect(
      no(
        await as(PERSON.anand).post(`/documents/${lease}/voice-notes`, {
          clipId: heard.clipId,
          text: 'x',
        }),
      )[0],
    ).toBe(404);
    const corrected = `${telugu.text} Friday లోపు.`;
    const kept = await as(PERSON.babu).post(`/documents/${lease}/voice-notes`, {
      clipId: heard.clipId,
      text: corrected,
      english: telugu.english,
    });
    expect(kept.status).toBe(201);
    later();
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${lease}/voice-notes`, {
          clipId: heard.clipId,
          text: corrected,
        }),
      )[1],
    ).toBe('ALREADY_KEPT');
    const list = (await as(PERSON.anand).get(`/documents/${lease}/voice-notes`)).body as {
      rows: {
        text: string;
        languageName: string;
        seconds: number;
        by: { name: string };
        clipId: string;
      }[];
    };
    expect(list.rows[0]).toMatchObject({
      text: corrected,
      languageName: 'Telugu',
      seconds: 4,
      by: { name: 'Babu' },
    });
    const sound = await asBytes(as(PERSON.anand).get(`/voice-clips/${heard.clipId}/audio`));
    expect(sound.status).toBe(200);
    expect((sound.body as Buffer).length).toBe(wav(4).length);
    expect(no(await as(PERSON.kiran).get(`/documents/${lease}/voice-notes`))[0]).toBe(403);
    const history = (await as(PERSON.babu).get(`/documents/${lease}/history`)).body as {
      rows: { what: string }[];
    };
    expect(history.rows.map((r) => r.what)).toContain('Left a voice note in Telugu');
  });

  it('a note on a Matter, too', async () => {
    useCompany('gemini', gemini);
    const heard = (
      await as(PERSON.babu).upload(`/voice/hear?for=note&matterId=${MATTER.hostelDpr.id}`, wav(2))
    ).body as { clipId: string };
    later();
    expect(
      (
        await as(PERSON.babu).post(`/matters/${MATTER.hostelDpr.id}/voice-notes`, {
          clipId: heard.clipId,
          text: telugu.text,
        })
      ).status,
    ).toBe(201);
    // A recording made for the Matter cannot be kept on a paper.
    expect(
      (
        (await as(PERSON.babu).get(`/matters/${MATTER.hostelDpr.id}/voice-notes`)).body as {
          total: number;
        }
      ).total,
    ).toBe(1);
  });
});
