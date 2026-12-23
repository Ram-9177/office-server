import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Knex } from 'knex';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import type { EditorDoc } from '../../src/editor/shape';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * Batch 35 (Sri, 11 Dec 2026): the editor with two sides. While a paper is written, the other side shows
 * the page as it will print, made from what is typed, and the trace: what was changed and not saved yet,
 * who wrote each paragraph, and the paper's whole trail, version by version. None of it saves anything.
 */

let admin: Knex;
let db: Knex;
const clock = clockAt();
type Person = (typeof PERSON)[keyof typeof PERSON];
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

const say = (...lines: string[]): EditorDoc => ({
  type: 'doc',
  content: lines.map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
});

const asBytes = (call: request.Test) =>
  call.buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
  });

interface Tag {
  name: string | null;
  roleLabel: string | null;
  how: string | null;
  version: number;
}
interface Line {
  index: number | null;
  text: string;
  status: 'same' | 'added' | 'changed' | 'removed';
  runs: { text: string; change: string }[];
  by: Tag;
}
interface Trace {
  someoneSaved: boolean;
  newest: { version: number; by: Tag };
  unsaved: { added: number; changed: number; removed: number };
  paragraphs: Line[];
}
interface Trail {
  steps: number;
  step: { step: number; version: number; by: Tag; note: string | null };
  paragraphs: Line[];
}

const made = { paper: '', confidential: '', note: '' };

async function writeAndFile(person: Person, title: string, room: string, doc: EditorDoc) {
  const arrived = await as(person).post('/inbox/written', { title, doc });
  expect(arrived.status).toBe(201);
  const filed = await as(person).post(`/inbox/${(arrived.body as { id: string }).id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room,
    docType: 'letter',
    title,
  });
  expect(filed.status).toBe(201);
  return (filed.body as { id: string }).id;
}

const history = async (id: string) =>
  ((await as(PERSON.babu).get(`/documents/${id}/history`)).body as { rows: unknown[] }).rows.length;
const versionCount = async (id: string) =>
  ((await as(PERSON.babu).get(`/documents/${id}`)).body as { versions: unknown[] }).versions.length;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  // Version 1 by Babu; version 2 by Suresh, with a note.
  made.paper = await writeAndFile(
    PERSON.babu,
    'Letter to the Collector on hostel land',
    'working',
    say('To the Collector', 'Sub: hostel land', 'We ask for a meeting.'),
  );
  const saved = await as(PERSON.suresh).put(`/documents/${made.paper}/editable`, {
    baseVersion: 1,
    doc: say(
      'To the Collector',
      'Sub: hostel land at Chebrolu',
      'We ask for a meeting.',
      'Yours faithfully',
    ),
    note: 'Named the place',
  });
  expect(saved.status).toBe(201);
});
afterAll(async () => {
  await Promise.all([db.destroy(), admin.destroy()]);
});

describe('the trace: what you changed and have not saved, and who wrote the rest', () => {
  const live = say('To the Collector', 'Sub: hostel land at Chebrolu, Guntur', 'Yours faithfully');

  it('shows your unsaved changes word by word, marked as not saved yet', async () => {
    const res = await as(PERSON.babu).post(`/documents/${made.paper}/editable/trace`, {
      baseVersion: 2,
      doc: live,
    });
    expect(res.status).toBe(200);
    const trace = res.body as Trace;
    expect(trace.someoneSaved).toBe(false);
    expect(trace.unsaved).toEqual({ added: 0, changed: 1, removed: 1 });

    const sub = trace.paragraphs.find((p) => p.text.startsWith('Sub:'));
    expect(sub).toMatchObject({ status: 'changed', by: { how: 'unsaved', name: 'Babu' } });
    expect(sub?.runs.find((r) => r.change === 'added')?.text).toContain('Guntur');
    expect(sub?.runs.find((r) => r.change === 'same')?.text).toContain('Sub: hostel land');
    // Only what was typed is marked: a comma after a word does not make the word new.
    expect(sub?.runs.some((r) => r.change === 'removed')).toBe(false);
    expect(sub?.runs.find((r) => r.change === 'added')?.text.trim()).toBe(', Guntur');

    const gone = trace.paragraphs.find((p) => p.text === 'We ask for a meeting.');
    expect(gone).toMatchObject({ status: 'removed', index: null, by: { how: 'unsaved' } });
  });

  it('keeps who wrote each paragraph that was not touched: name, role and version', async () => {
    const trace = (
      await as(PERSON.babu).post(`/documents/${made.paper}/editable/trace`, {
        baseVersion: 2,
        doc: live,
      })
    ).body as Trace;
    const first = trace.paragraphs.find((p) => p.text === 'To the Collector');
    expect(first?.by).toMatchObject({ name: 'Babu', version: 1 });
    expect(first?.by.roleLabel).not.toBeNull();
    const close = trace.paragraphs.find((p) => p.text === 'Yours faithfully');
    expect(close).toMatchObject({
      status: 'added',
      by: { name: 'Suresh', version: 2, how: 'app' },
    });
    // The live paper's own order: removed lines have no place in it.
    expect(trace.paragraphs.filter((p) => p.index !== null).map((p) => p.index)).toEqual([0, 1, 2]);
  });

  it('with nothing typed since it opened, nothing is marked as not saved', async () => {
    const trace = (
      await as(PERSON.babu).post(`/documents/${made.paper}/editable/trace`, {
        baseVersion: 2,
        doc: say(
          'To the Collector',
          'Sub: hostel land at Chebrolu',
          'We ask for a meeting.',
          'Yours faithfully',
        ),
      })
    ).body as Trace;
    expect(trace.unsaved).toEqual({ added: 0, changed: 0, removed: 0 });
    expect(trace.paragraphs.some((p) => p.by.how === 'unsaved')).toBe(false);
  });

  it('says at once when someone saved after you opened it, and who', async () => {
    const trace = (
      await as(PERSON.babu).post(`/documents/${made.paper}/editable/trace`, {
        baseVersion: 1,
        doc: live,
      })
    ).body as Trace;
    expect(trace.someoneSaved).toBe(true);
    expect(trace.newest).toMatchObject({ version: 2, by: { name: 'Suresh' } });
    expect(trace.paragraphs).toEqual([]);
  });

  it('saves nothing and writes no history', async () => {
    const versions = await versionCount(made.paper);
    const lines = await history(made.paper);
    await as(PERSON.babu).post(`/documents/${made.paper}/editable/trace`, {
      baseVersion: 2,
      doc: live,
    });
    expect(await versionCount(made.paper)).toBe(versions);
    expect(await history(made.paper)).toBe(lines);
  });

  it('takes a paper with a large picture, as a save does', async () => {
    const noise = readFileSync(join(__dirname, '..', 'fixtures', 'noise.png'));
    const res = await as(PERSON.babu).post(`/documents/${made.paper}/editable/trace`, {
      baseVersion: 2,
      doc: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'To the Collector' }] },
          {
            type: 'image',
            attrs: { src: `data:image/png;base64,${noise.toString('base64')}`, width: 300 },
          },
        ],
      },
    });
    expect(res.status).toBe(200);
  });

  it('refuses a part that is not allowed, as a save would', async () => {
    const bad = await as(PERSON.babu).post(`/documents/${made.paper}/editable/trace`, {
      baseVersion: 2,
      doc: { type: 'doc', content: [{ type: 'html', text: '<script>alert(1)</script>' }] },
    });
    expect(bad.status).toBe(400);
  });
});

describe('the page as it will print, made from what is typed', () => {
  it('is a PDF of the unsaved words, and saves nothing', async (ctx) => {
    const { findTextTools, NO_TOOLS, useTextTools } = await import('../../src/text/tools');
    const tools = await findTextTools();
    // The PDF is made by LibreOffice: a machine without it (GitHub's) skips this, as the other tests do.
    if (tools.soffice === undefined) ctx.skip();
    useTextTools(tools);
    const versions = await versionCount(made.paper);
    const lines = await history(made.paper);
    const res = await asBytes(
      as(PERSON.babu).post(`/documents/${made.paper}/editable/pdf`, {
        doc: say('To the Collector', 'Sub: hostel land at Chebrolu, Guntur'),
        page: {
          size: 'A4',
          orientation: 'portrait',
          margins: 'normal',
          header: '',
          footer: 'Chairman’s Office',
          pageNumbers: true,
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const pdf = res.body as Buffer;
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    if (tools.pdftotext !== undefined) {
      const dir = mkdtempSync(join(tmpdir(), 'two-sides-'));
      writeFileSync(join(dir, 'out.pdf'), pdf);
      execFileSync(tools.pdftotext, [join(dir, 'out.pdf'), join(dir, 'out.txt')]);
      const words = readFileSync(join(dir, 'out.txt'), 'utf8');
      expect(words).toContain('Guntur');
      expect(words).toContain('Page 1 of 1');
    }
    expect(await versionCount(made.paper)).toBe(versions);
    expect(await history(made.paper)).toBe(lines);
    useTextTools(NO_TOOLS);
  }, 60_000);

  it('a new paper not yet saved has its print too', async (ctx) => {
    const { findTextTools, NO_TOOLS, useTextTools } = await import('../../src/text/tools');
    const tools = await findTextTools();
    if (tools.soffice === undefined) ctx.skip();
    useTextTools(tools);
    const res = await asBytes(
      as(PERSON.babu).post('/inbox/written/pdf', { doc: say('A fresh note to the Registrar') }),
    );
    expect(res.status).toBe(200);
    expect((res.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    useTextTools(NO_TOOLS);
  }, 60_000);

  it('a letterhead that is not in use is refused with a sentence', async () => {
    const res = await as(PERSON.babu).post(`/documents/${made.paper}/editable/pdf`, {
      doc: say('x'),
      letterheadId: '00000000-0000-4000-8000-000000000000',
    });
    expect(no(res).slice(0, 2)).toEqual([404, 'NOT_FOUND']);
  });

  it('without the tools to make a PDF, says so in words', async () => {
    const { NO_TOOLS, useTextTools } = await import('../../src/text/tools');
    useTextTools(NO_TOOLS);
    const res = await as(PERSON.babu).post(`/documents/${made.paper}/editable/pdf`, {
      doc: say('x'),
    });
    expect(no(res).slice(0, 2)).toEqual([409, 'NO_PDF_HERE']);
  });
});

describe('the history trail: every version in order, as a replay', () => {
  it('step 1 is the paper as first saved, by whom and when', async () => {
    const res = await as(PERSON.babu).get(`/documents/${made.paper}/trail?step=1`);
    expect(res.status).toBe(200);
    const trail = res.body as Trail;
    expect(trail.steps).toBe(2);
    expect(trail.step).toMatchObject({ step: 1, version: 1, by: { name: 'Babu' } });
    expect(trail.paragraphs.map((p) => p.text)).toEqual([
      'To the Collector',
      'Sub: hostel land',
      'We ask for a meeting.',
    ]);
    expect(trail.paragraphs.every((p) => p.status === 'same')).toBe(true);
  });

  it('each next step shows what that version changed, word by word, with its note', async () => {
    const trail = (await as(PERSON.babu).get(`/documents/${made.paper}/trail?step=2`))
      .body as Trail;
    expect(trail.step).toMatchObject({
      step: 2,
      version: 2,
      by: { name: 'Suresh' },
      note: 'Named the place',
    });
    const sub = trail.paragraphs.find((p) => p.text.startsWith('Sub:'));
    expect(sub?.status).toBe('changed');
    expect(sub?.runs.find((r) => r.change === 'added')?.text).toContain('Chebrolu');
    expect(trail.paragraphs.find((p) => p.text === 'Yours faithfully')?.status).toBe('added');
  });

  it('with no step named, it opens at the newest', async () => {
    const trail = (await as(PERSON.babu).get(`/documents/${made.paper}/trail`)).body as Trail;
    expect(trail.step.step).toBe(2);
  });

  it('a step past the last is refused in words', async () => {
    const res = await as(PERSON.babu).get(`/documents/${made.paper}/trail?step=9`);
    expect(no(res).slice(0, 2)).toEqual([404, 'NO_SUCH_STEP']);
  });

  it('a look at the trail writes no history', async () => {
    const lines = await history(made.paper);
    await as(PERSON.babu).get(`/documents/${made.paper}/trail?step=1`);
    expect(await history(made.paper)).toBe(lines);
  });
});

describe('who may use the two sides', () => {
  it('a Confidential paper is no such paper to someone not named for it, on every side', async () => {
    made.confidential = await writeAndFile(
      PERSON.babu,
      'Senior appointments note',
      'confidential',
      say('Board note'),
    );
    const paths = [
      ['post', `/documents/${made.confidential}/editable/trace`, { baseVersion: 1, doc: say('x') }],
      ['post', `/documents/${made.confidential}/editable/pdf`, { doc: say('x') }],
      ['get', `/documents/${made.confidential}/trail`, undefined],
    ] as const;
    for (const [method, path, body] of paths) {
      const res =
        method === 'get'
          ? await as(PERSON.suresh).get(path)
          : await as(PERSON.suresh).post(path, body);
      expect(res.status).toBe(404);
    }
    expect((await as(PERSON.drIyer).get(`/documents/${made.confidential}/trail`)).status).toBe(200);
  });

  it('the admin, someone with no role and another office cannot use them', async () => {
    for (const person of [PERSON.msFarah, PERSON.divya, PERSON.meena]) {
      expect([403, 404]).toContain(
        (
          await as(person).post(`/documents/${made.paper}/editable/trace`, {
            baseVersion: 2,
            doc: say('x'),
          })
        ).status,
      );
      expect([403, 404]).toContain(
        (await as(person).post(`/documents/${made.paper}/editable/pdf`, { doc: say('x') })).status,
      );
    }
    for (const person of [PERSON.divya, PERSON.meena]) {
      expect([403, 404]).toContain((await as(person).get(`/documents/${made.paper}/trail`)).status);
    }
  });

  it('a file that is not Word has no trace in the editor', async () => {
    const arrived = (await as(PERSON.babu).drop('note.txt', 'plain words')).body as { id: string };
    const filed = (
      await as(PERSON.babu).post(`/inbox/${arrived.id}/file`, {
        matterId: MATTER.hostelDpr.id,
        room: 'working',
        docType: 'note',
        title: 'Plain note for the trace',
      })
    ).body as { id: string };
    made.note = filed.id;
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${filed.id}/editable/trace`, {
          baseVersion: 1,
          doc: say('x'),
        }),
      ).slice(0, 2),
    ).toEqual([409, 'CHANGE_IN_ITS_PROGRAM']);
  });

  it('the trail of a plain-text paper still reads, version by version', async () => {
    const trail = (await as(PERSON.babu).get(`/documents/${made.note}/trail`)).body as Trail;
    expect(trail.steps).toBe(1);
    expect(trail.paragraphs.map((p) => p.text)).toEqual(['plain words']);
  });
});
