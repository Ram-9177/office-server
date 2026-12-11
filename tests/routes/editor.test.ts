import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import type { EditorDoc } from '../../src/editor/shape';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/** The office's own editor through the API (Batch 32): write, file, open, save, and every refusal. */

let admin: Knex;
let db: Knex;
const clock = clockAt();
type Person = (typeof PERSON)[keyof typeof PERSON];
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

const say = (...lines: string[]): EditorDoc => ({
  type: 'doc',
  content: lines.map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
});
const made = { paper: '', confidential: '' };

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

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([db.destroy(), admin.destroy()]);
});

describe('writing a paper in the app, with no Word anywhere', () => {
  it('a new paper written in the editor arrives in the Inbox as a .docx and is filed like any other', async () => {
    made.paper = await writeAndFile(
      PERSON.babu,
      'Letter to the Collector',
      'working',
      say('To the Collector', 'Sub: hostel land'),
    );
    const card = (await as(PERSON.babu).get(`/documents/${made.paper}`)).body as { ext: string };
    expect(card.ext).toBe('docx');
  });

  it('opens in the editor as it was written, at version 1', async () => {
    const opened = await as(PERSON.suresh).get(`/documents/${made.paper}/editable`);
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ version: 1, canSave: true, warnings: [] });
    expect(JSON.stringify((opened.body as { doc: unknown }).doc)).toContain('Sub: hostel land');
  });

  it('a save makes version 2 in the name of who saved it, and the preview and search read it', async () => {
    const saved = await as(PERSON.suresh).put(`/documents/${made.paper}/editable`, {
      baseVersion: 1,
      doc: say('To the Collector', 'Sub: hostel land at Chebrolu'),
    });
    expect(saved.status).toBe(201);
    expect(saved.body).toEqual({ version: 2 });
    const card = (await as(PERSON.babu).get(`/documents/${made.paper}`)).body as {
      versions: { n: number; savedBy: { name: string } | null }[];
    };
    expect(card.versions[0]).toMatchObject({ n: 2, savedBy: { name: 'Suresh' } });
    const preview = await as(PERSON.babu).get(`/documents/${made.paper}/preview`);
    expect(JSON.stringify(preview.body)).toContain('hostel land at Chebrolu');
  });

  it('a save over a newer version someone else made is refused, never overwritten', async () => {
    const late = await as(PERSON.babu).put(`/documents/${made.paper}/editable`, {
      baseVersion: 1,
      doc: say('Something else'),
    });
    expect(no(late).slice(0, 2)).toEqual([409, 'SOMEONE_SAVED']);
  });

  it('saving the same words again saves nothing', async () => {
    const same = await as(PERSON.babu).put(`/documents/${made.paper}/editable`, {
      baseVersion: 2,
      doc: say('To the Collector', 'Sub: hostel land at Chebrolu'),
    });
    expect(no(same).slice(0, 2)).toEqual([409, 'NOTHING_CHANGED']);
  });
});

describe('what the editor refuses', () => {
  it('the page alone is a change: size, way up, margins, top and bottom lines and page numbers are kept', async () => {
    const page = {
      size: 'A4',
      orientation: 'landscape',
      margins: 'wide',
      header: 'Confidential',
      footer: 'Chairman’s Office',
      pageNumbers: true,
    };
    const saved = await as(PERSON.babu).put(`/documents/${made.paper}/editable`, {
      baseVersion: 2,
      doc: say('To the Collector', 'Sub: hostel land at Chebrolu'),
      page,
    });
    expect(saved.status).toBe(201);
    const opened = (await as(PERSON.babu).get(`/documents/${made.paper}/editable`)) as {
      body: { page: unknown; version: number };
    };
    expect(opened.body.page).toEqual(page);
    expect(opened.body.version).toBe(3);
  });

  it('a top line with a link or control letters is refused', async () => {
    const bad = await as(PERSON.babu).put(`/documents/${made.paper}/editable`, {
      baseVersion: 3,
      doc: say('x'),
      page: {
        size: 'A4',
        orientation: 'portrait',
        margins: 'normal',
        header: 'a\u0001',
        footer: '',
        pageNumbers: false,
      },
    });
    expect(bad.status).toBe(400);
  });

  it('a paper with pictures bigger than an ordinary request saves, and opens with them', async () => {
    const noise = readFileSync(join(__dirname, '..', 'fixtures', 'noise.png'));
    const src = `data:image/png;base64,${noise.toString('base64')}`;
    const opened = (await as(PERSON.babu).get(`/documents/${made.paper}/editable`)) as {
      body: { version: number };
    };
    const saved = await as(PERSON.babu).put(`/documents/${made.paper}/editable`, {
      baseVersion: opened.body.version,
      doc: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'With the site photo' }] },
          { type: 'image', attrs: { src, width: 300 } },
        ],
      },
    });
    expect(saved.status).toBe(201);
    const again = (await as(PERSON.babu).get(`/documents/${made.paper}/editable`)) as {
      body: { doc: { content: { type: string; attrs?: { src?: string } }[] } };
    };
    const image = again.body.doc.content.find((n) => n.type === 'image');
    expect(image?.attrs?.src).toBe(src);
  });

  it('a GIF passed off as a PNG is refused with a sentence, and nothing is saved', async () => {
    const gif = readFileSync(join(__dirname, '..', 'fixtures', 'dot.gif'));
    const bad = await as(PERSON.babu).put(`/documents/${made.paper}/editable`, {
      baseVersion: 1,
      doc: {
        type: 'doc',
        content: [
          {
            type: 'image',
            attrs: { src: `data:image/png;base64,${gif.toString('base64')}`, width: 100 },
          },
        ],
      },
    });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain('not really');
  });

  it('other routes still take only a small request', async () => {
    const big = await as(PERSON.babu).post('/inbox/notes', { words: 'x'.repeat(200_000) });
    expect(big.status).toBe(413);
  });

  it('a part that is not allowed (a script, raw HTML, an unknown mark) is refused before anything is written', async () => {
    const count = async () =>
      ((await as(PERSON.babu).get(`/documents/${made.paper}`)).body as { versions: unknown[] })
        .versions.length;
    const before = await count();
    const bad = await as(PERSON.babu).put(`/documents/${made.paper}/editable`, {
      baseVersion: 3,
      doc: { type: 'doc', content: [{ type: 'html', text: '<script>alert(1)</script>' }] },
    });
    expect(bad.status).toBe(400);
    expect(await count()).toBe(before);
  });

  it('a Confidential paper does not open in the editor for someone not named for it', async () => {
    made.confidential = await writeAndFile(
      PERSON.babu,
      'Senior appointments note',
      'confidential',
      say('Board note'),
    );
    expect((await as(PERSON.suresh).get(`/documents/${made.confidential}/editable`)).status).toBe(
      404,
    );
    expect((await as(PERSON.drIyer).get(`/documents/${made.confidential}/editable`)).status).toBe(
      200,
    );
  });

  it('the admin, someone with no role and another office cannot open or save it', async () => {
    for (const person of [PERSON.msFarah, PERSON.divya, PERSON.meena]) {
      expect([403, 404]).toContain(
        (await as(person).get(`/documents/${made.paper}/editable`)).status,
      );
      expect([403, 404]).toContain(
        (
          await as(person).put(`/documents/${made.paper}/editable`, {
            baseVersion: 2,
            doc: say('x'),
          })
        ).status,
      );
    }
  });

  it('a file that is not Word is sent to its own program', async () => {
    const arrived = (await as(PERSON.babu).drop('note.txt', 'plain words')).body as { id: string };
    const filed = (
      await as(PERSON.babu).post(`/inbox/${arrived.id}/file`, {
        matterId: MATTER.hostelDpr.id,
        room: 'working',
        docType: 'note',
        title: 'Plain note',
      })
    ).body as { id: string };
    expect(no(await as(PERSON.babu).get(`/documents/${filed.id}/editable`)).slice(0, 2)).toEqual([
      409,
      'CHANGE_IN_ITS_PROGRAM',
    ]);
  });

  it('a title with characters a file name cannot hold is refused', async () => {
    const res = await as(PERSON.babu).post('/inbox/written', {
      title: 'Plan: phase 1/2',
      doc: say('x'),
    });
    expect(res.status).toBe(400);
  });
});
