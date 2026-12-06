import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocxWithChanges } from '../../src/text/diff';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

let workingDocId: string;
let confidentialDocId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);

  // Confidential document containing unique secret phrase.
  const sec = await as(PERSON.babu).drop(
    'Secret merger.txt',
    Buffer.from('Project Eclipse confidential valuation 999 crore', 'utf8'),
  );
  const secFiled = await as(PERSON.babu).post(`/inbox/${(sec.body as { id: string }).id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room: 'confidential',
    docType: 'note',
    title: 'Eclipse valuation',
  });
  confidentialDocId = (secFiled.body as { id: string }).id;

  // Working .docx with two versions and tracked changes for summarise-changes + Q&A.
  const up = await as(PERSON.babu).drop(
    'Hostel DPR draft.docx',
    makeDocx(['SRU Hostel Block estimate is 12.5 crore.']),
  );
  const filed = await as(PERSON.babu).post(`/inbox/${(up.body as { id: string }).id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room: 'working',
    docType: 'dpr',
    title: 'Hostel Block DPR',
  });
  workingDocId = (filed.body as { id: string }).id;

  await as(PERSON.babu).upload(
    `/documents/${workingDocId}/versions?name=Hostel%20DPR%20draft.docx`,
    makeDocxWithChanges([
      {
        runs: [
          { kind: 'text', text: 'SRU Hostel Block estimate is ' },
          { kind: 'del', author: 'Babu', date: '2026-11-11T08:00:00Z', text: '12.5' },
          { kind: 'ins', author: 'Babu', date: '2026-11-11T08:00:00Z', text: '14.0' },
          { kind: 'text', text: ' crore.' },
        ],
      },
    ]),
  );
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('in-app AI: suggest-tags, ask, and summarise-changes', () => {
  it('suggests tags from Inbox file content and caches by fingerprint', async () => {
    const arr = await as(PERSON.babu).drop(
      'SRU_UGC_Order.txt',
      Buffer.from(
        'Ref: UGC/2026/884\nFrom: University Grants Commission\nDate: 2026-11-05\nSanction order for SRU Hostel construction.',
        'utf8',
      ),
    );
    const arrivalId = (arr.body as { id: string }).id;

    const first = await as(PERSON.babu).post('/ai/suggest-tags', { arrivalId });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      docType: 'order',
      businessId: MATTER.hostelDpr.businessId,
      docDate: '2026-11-05',
      refNo: 'UGC/2026/884',
      party: 'University Grants Commission',
      source: 'standin',
    });

    const second = await as(PERSON.babu).post('/ai/suggest-tags', { arrivalId });
    expect(second.status).toBe(200);
    expect((second.body as { source: string }).source).toBe('cache');
  });

  it('answers office questions with citations, excludes Confidential room, and says No source found when empty', async () => {
    const ans = await as(PERSON.babu).post('/ai/ask', { question: 'What is the Hostel estimate?' });
    expect(ans.status).toBe(200);
    expect(ans.body).toMatchObject({ confidentialExcluded: true });
    expect(
      (ans.body as { citations: { id: string }[] }).citations.some((c) => c.id === workingDocId),
    ).toBe(true);

    // Confidential room documents are never returned or cited in /ai/ask.
    const secretQ = await as(PERSON.babu).post('/ai/ask', {
      question: 'Project Eclipse valuation',
    });
    expect(secretQ.status).toBe(200);
    expect((secretQ.body as { citations: unknown[] }).citations).toEqual([]);
    expect((secretQ.body as { answer: string }).answer).toContain('No source found');

    // Cross-org isolation: Ravi cannot see Org A results.
    const raviQ = await as(PERSON.ravi).post('/ai/ask', { question: 'Hostel Block DPR' });
    expect(raviQ.status).toBe(200);
    expect((raviQ.body as { citations: unknown[] }).citations).toEqual([]);
  });

  it('drafts a Mark Final change note from version diffs and refuses Confidential or read-only roles', async () => {
    const draft = await as(PERSON.babu).post('/ai/summarise-changes', { documentId: workingDocId });
    expect(draft.status).toBe(200);
    expect((draft.body as { draftNote: string }).draftNote).toContain('Hostel Block DPR');
    expect((draft.body as { authors: string[] }).authors).toContain('Babu');

    // Confidential excluded; the admin, who may not stamp, is refused (the Chairman may, since 6 Dec).
    expect(
      no(await as(PERSON.babu).post('/ai/summarise-changes', { documentId: confidentialDocId }))[0],
    ).toBe(404);
    expect(
      no(await as(PERSON.msFarah).post('/ai/summarise-changes', { documentId: workingDocId }))[0],
    ).toBe(403);
  });
});
