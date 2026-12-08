import type { Knex } from 'knex';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { tidyByRules, wordParagraphsOf } from '../../src/text/layout';
import { readZip } from '../../src/text/zip';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, no, office, REASON } from '../support/office';
import { clockAt } from '../support/passes';

/** Batch 17: one-click layout, letterheads, a clean download, and sharing the app's own link. */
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
const later = () => clock.set(new Date(clock.now().getTime() + 60_000));
const binary = (res: { body: unknown }) => res.body as Buffer;
const asBytes = (call: request.Test) =>
  call.buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
  });

const LETTERHEAD = (() => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const base = makeDocx(['x']);
  const parts = readZip(base, () => true);
  const out: Record<string, Buffer | string> = {};
  for (const [name, content] of parts) out[name] = content;
  out['word/document.xml'] =
    `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>MADE-UP TRUST, GUNTUR</w:t></w:r></w:p><w:p><w:r><w:t>{{letter}}</w:t></w:r></w:p><w:p><w:r><w:t>Regd. office line</w:t></w:r></w:p><w:sectPr><w:pgMar w:top="2000" w:left="1440" w:right="1440" w:bottom="1440"/></w:sectPr></w:body></w:document>`;
  return out;
})();

let paperId: string;
let itemId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  const arrival = (
    await as(PERSON.babu).drop(
      'Lease.docx',
      makeDocx([
        'Renewal of lease',
        'the  trust agrees to renew the lease for',
        'five years .',
        'Rent is Rs 2,40,000 a month.',
      ]),
    )
  ).body as { id: string };
  paperId = (
    (
      await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
        matterId: MATTER.uniGeneral.id,
        room: 'working',
        docType: 'letter',
        title: 'Lease renewal',
      })
    ).body as { id: string }
  ).id;
  itemId = await inScope(
    db,
    scope,
    async (tx) =>
      (
        await tx
          .withSchema('office')
          .table('documents')
          .where('id', paperId)
          .first<{ vault_item_id: string }>('vault_item_id')
      ).vault_item_id,
  );
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('tidying by the office rules', () => {
  it('joins a line broken mid-sentence, mends spaces, finds the title, capitalises', () => {
    expect(
      tidyByRules([
        'Renewal of lease',
        'the  trust agrees to renew the lease for',
        'five years .',
        'Rent is Rs 2,40,000 a month.',
      ]),
    ).toEqual({
      title: 'Renewal of lease',
      paragraphs: [
        'The trust agrees to renew the lease for five years.',
        'Rent is Rs 2,40,000 a month.',
      ],
    });
  });
});

describe('improving the whole paper with one click', () => {
  it('without the AI, the rules suggest; nothing is saved until the person accepts', async () => {
    const res = await as(PERSON.babu).post(`/documents/${paperId}/improve`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ by: 'rules', after: { title: 'Renewal of lease' } });
    expect(wordParagraphsOf(await headOfficeVault().read(itemId))).toHaveLength(4);

    later();
    const { after, fingerprint } = res.body as {
      after: { title: string; paragraphs: string[] };
      fingerprint: string;
    };
    const saved = await as(PERSON.babu).post(`/documents/${paperId}/improve/accept`, {
      laid: after,
      fingerprint,
    });
    expect(saved.status).toBe(201);
    expect(wordParagraphsOf(await headOfficeVault().read(itemId))).toEqual([
      'Renewal of lease',
      'The trust agrees to renew the lease for five years.',
      'Rent is Rs 2,40,000 a month.',
    ]);
    const xml =
      readZip(await headOfficeVault().read(itemId), (n) => n === 'word/document.xml')
        .get('word/document.xml')
        ?.toString() ?? '';
    expect(xml).toContain('<w:jc w:val="center"/>');
    expect(xml).toContain('<w:jc w:val="both"/>');
    const lines = (await as(PERSON.babu).get(`/documents/${paperId}/history`)).body as {
      rows: { what: string }[];
    };
    expect(lines.rows[0]?.what).toBe('Tidied the layout');
  });

  it('refuses a suggestion made from an older file', async () => {
    const stale = await as(PERSON.babu).post(`/documents/${paperId}/improve/accept`, {
      laid: { title: null, paragraphs: ['x'] },
      fingerprint: '0'.repeat(64),
    });
    expect(no(stale).slice(0, 2)).toEqual([409, 'PAPER_CHANGED']);
  });

  it('with the AI on, it asks the model the person picked, and only one from the list', async () => {
    vi.stubEnv('AI_PROVIDER', 'claude');
    vi.stubEnv('AI_API_KEY', 'made-up-key');
    const models: string[] = [];
    vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
      models.push((JSON.parse(init.body) as { model: string }).model);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: '{"title":"Renewal of the lease","paragraphs":["The Trust agrees to renew the lease for five years.","The rent is Rs 2,40,000 a month."]}',
              },
            ],
          }),
          { status: 200 },
        ),
      );
    });
    try {
      expect(
        ((await as(PERSON.babu).get('/ai/models')).body as { models: { id: string }[] }).models.map(
          (m) => m.id,
        ),
      ).toContain('claude-sonnet-5-5');
      const res = await as(PERSON.babu).post(`/documents/${paperId}/improve`, {
        model: 'claude-sonnet-5-5',
      });
      expect(res.body).toMatchObject({ by: 'ai', after: { title: 'Renewal of the lease' } });
      expect(models).toEqual(['claude-sonnet-5-5']);
      expect(
        no(
          await as(PERSON.babu).post(`/documents/${paperId}/improve`, {
            model: 'someone-elses-model',
          }),
        ).slice(0, 2),
      ).toEqual([400, 'UNKNOWN_MODEL']);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

describe('letterheads and the download', () => {
  let headId: string;

  it('the records owner adds a Word letterhead; someone with no role may not', async () => {
    const { makeZip } = await import('../../src/text/zip');
    const file = makeZip(LETTERHEAD);
    expect(no(await as(PERSON.anil).upload('/letterheads?name=Trust&file=t.docx', file))[0]).toBe(
      403,
    );
    const res = await as(PERSON.anand).upload(
      '/letterheads?name=Made-up%20Trust&file=t.docx',
      file,
    );
    expect(res.status).toBe(201);
    headId = (res.body as { id: string }).id;
    expect(
      ((await as(PERSON.babu).get('/letterheads')).body as { rows: { name: string }[] }).rows.map(
        (r) => r.name,
      ),
    ).toEqual(['Made-up Trust']);
  });

  it('downloads the paper inside the letterhead as Word: its words in the marked place, the page kept', async () => {
    const res = await asBytes(
      as(PERSON.babu).post(`/documents/${paperId}/download`, {
        reason: REASON,
        letterheadId: headId,
        format: 'docx',
      }),
    );
    expect(res.status).toBe(201);
    expect(res.headers['content-disposition']).toContain('filename="Lease renewal.docx"');
    expect(wordParagraphsOf(binary(res))).toEqual([
      'MADE-UP TRUST, GUNTUR',
      'Renewal of lease',
      'The trust agrees to renew the lease for five years.',
      'Rent is Rs 2,40,000 a month.',
      'Regd. office line',
    ]);
    const xml =
      readZip(binary(res), (n) => n === 'word/document.xml')
        .get('word/document.xml')
        ?.toString() ?? '';
    expect(xml).toContain('w:top="2000"');
  });

  it('downloads it plain when no letterhead is picked, and writes each download in the history', async () => {
    const res = await asBytes(
      as(PERSON.babu).post(`/documents/${paperId}/download`, { reason: REASON, format: 'docx' }),
    );
    expect(res.status).toBe(201);
    expect(wordParagraphsOf(binary(res))[0]).toBe('Renewal of lease');
    const lines = (await as(PERSON.babu).get(`/documents/${paperId}/history`)).body as {
      rows: { what: string }[];
    };
    expect(lines.rows.slice(0, 2).map((r) => r.what)).toEqual([
      'Downloaded it, as Word — For our records: A copy for the office file',
      'Downloaded it on the letterhead “Made-up Trust”, as Word — For our records: A copy for the office file',
    ]);
  });
});

describe('sharing the app’s own link', () => {
  it('writes the share in the history and gives a QR code of the app’s link', async () => {
    expect(
      (
        await as(PERSON.drIyer).post(`/documents/${paperId}/shared`, {
          reason: REASON,
          how: 'whatsapp',
        })
      ).status,
    ).toBe(201);
    const qr = await asBytes(
      as(PERSON.drIyer).get(
        `/documents/${paperId}/qr?origin=${encodeURIComponent('https://office.smru.edu.in')}`,
      ),
    );
    expect(qr.status).toBe(200);
    expect(binary(qr).subarray(1, 4).toString()).toBe('PNG');
    expect(
      no(
        await as(PERSON.drIyer).get(
          `/documents/${paperId}/qr?origin=${encodeURIComponent('https://evil.example/x')}`,
        ),
      )[0],
    ).toBe(400);
    const lines = (await as(PERSON.babu).get(`/documents/${paperId}/history`)).body as {
      rows: { what: string; role: { label: string } }[];
    };
    expect(lines.rows[0]).toMatchObject({
      what: 'Shared its link on WhatsApp — For our records: A copy for the office file',
      role: { label: 'Chairman' },
    });
  });

  it('is refused to a role that may not share', async () => {
    expect(
      no(
        await as(PERSON.msFarah).post(`/documents/${paperId}/shared`, {
          reason: REASON,
          how: 'mail',
        }),
      )[0],
    ).toBe(403);
  });
});
