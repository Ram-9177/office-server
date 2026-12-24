import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useOutbound } from '../../src/connections/store';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { SEEDED_ROLES } from '../../src/db/seeds/roles';
import { OFFICE_SETTINGS, changeSetting } from '../../src/services/settings';
import { randomBytes } from 'node:crypto';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office, REASON } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * Batch 17, the last part: mail through the office's Power Automate flow, who is working on a paper now
 * and the note they leave, and the search that thinks.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const later = (minutes = 1) => clock.set(new Date(clock.now().getTime() + minutes * 60_000));

const FLOW =
  'https://prod-01.centralindia.logic.azure.com/workflows/made-up/triggers/manual/paths/invoke?sig=made-up-signature';
const posted: { url: string; body: Record<string, unknown> }[] = [];
let flowAnswers = 202;

let paperId: string;
let secretId: string;

async function filed(
  name: string,
  lines: string[],
  title: string,
  room: 'working' | 'confidential',
) {
  const arrival = (await as(PERSON.babu).drop(name, makeDocx(lines))).body as { id: string };
  later();
  const res = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.uniGeneral.id,
    room,
    docType: 'letter',
    title,
  });
  later();
  return (res.body as { id: string }).id;
}

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  useOutbound((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    posted.push({ url, body });
    return Promise.resolve(new Response('', { status: url === FLOW ? flowAnswers : 404 }));
  });
  paperId = await filed(
    'Hostel.docx',
    [
      'Hostel block extension',
      'The trust approves the new hostel block for 400 girls at Chebrolu.',
    ],
    'Hostel block extension',
    'working',
  );
  secretId = await filed(
    'Land.docx',
    ['Land offer', 'The hostel land offer from the made-up seller is under negotiation.'],
    'Land offer for the hostel',
    'confidential',
  );
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('mail through Power Automate', () => {
  const mail = {
    reason: REASON,
    to: ['registrar@made-up.example'],
    receiver: 'The Registrar',
    subject: 'Hostel block',
    message: 'Please find the letter attached.',
    format: 'docx',
  };

  it('is refused until the admin connects the flow, and only the admin may paste it', async () => {
    expect(no(await as(PERSON.babu).post(`/documents/${paperId}/mail`, mail)).slice(0, 2)).toEqual([
      409,
      'NO_FLOW',
    ]);
    expect(no(await as(PERSON.babu).put('/connections/flow', { address: FLOW }))[0]).toBe(403);
    expect(
      no(
        await as(PERSON.msFarah).put('/connections/flow', { address: 'https://example.org/hook' }),
      )[0],
    ).toBe(400);
  });

  it('sends the clean file from the office flow, writes the outward register and the history', async () => {
    const pasted = await as(PERSON.msFarah).put('/connections/flow', { address: FLOW });
    expect(pasted.status).toBe(200);
    expect(JSON.stringify(pasted.body)).not.toContain('made-up-signature');
    expect(
      ((await as(PERSON.msFarah).get('/connections')).body as { flow: { key: { set: boolean } } })
        .flow.key.set,
    ).toBe(true);
    later();
    expect((await as(PERSON.msFarah).post('/connections/flow/test')).body).toMatchObject({
      check: { ok: true },
    });
    later();
    await as(PERSON.msFarah).post('/connections/flow/switch', { on: true });
    later();

    posted.length = 0;
    const res = await as(PERSON.babu).post(`/documents/${paperId}/mail`, mail);
    expect(res.status).toBe(201);
    const sent = posted.find((p) => p.url === FLOW);
    expect(sent?.body).toMatchObject({
      kind: 'mail',
      to: 'registrar@made-up.example',
      subject: 'Hostel block',
    });
    const attachment = sent?.body.attachment as { name: string; contentBytes: string };
    expect(attachment.name).toMatch(/\.docx$/);
    expect(Buffer.from(attachment.contentBytes, 'base64').subarray(0, 2).toString()).toBe('PK');

    later();
    const history = (await as(PERSON.babu).get(`/documents/${paperId}/history`)).body as {
      rows: { what: string }[];
    };
    expect(history.rows.some((row) => /mail/i.test(row.what))).toBe(true);
  });

  it('says so when the flow does not take it, and writes no register line', async () => {
    flowAnswers = 500;
    try {
      const res = await as(PERSON.babu).post(`/documents/${paperId}/mail`, mail);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ sent: false, code: 'FLOW_REFUSED' });
    } finally {
      flowAnswers = 202;
    }
  });
});

describe('mailing a Final', () => {
  it('is the Final going out: the card knows who holds it, and it can no longer be withdrawn', async () => {
    const lease = await filed(
      'Lease.docx',
      ['Lease renewal', 'Five years.'],
      'Lease renewal',
      'working',
    );
    const stamped = await as(PERSON.babu).post(`/documents/${lease}/stamp`, {
      size: 'revision',
      changeNote: 'First stamped copy',
    });
    const revId = (stamped.body as { revision: { id: string } }).revision.id;
    later();
    const res = await as(PERSON.babu).post(`/documents/${lease}/mail`, {
      reason: REASON,
      to: ['registrar@made-up.example'],
      receiver: 'The Registrar',
      subject: 'Lease renewal',
      format: 'docx',
    });
    expect(res.status).toBe(201);
    later();
    const card = (await as(PERSON.babu).get(`/documents/${lease}`)).body as {
      revisions: { id: string; went: { party: string }[] }[];
    };
    expect(card.revisions.find((r) => r.id === revId)?.went).toEqual([
      expect.objectContaining({ party: 'The Registrar' }),
    ]);
    expect(
      no(
        await as(PERSON.babu).post(`/revisions/${revId}/withdraw`, { reason: 'Wrong figures' }),
      )[0],
    ).toBe(409);
  });

  it('keeps the subject on one line', async () => {
    const res = await as(PERSON.babu).post(`/documents/${paperId}/mail`, {
      reason: REASON,
      to: ['registrar@made-up.example'],
      receiver: 'The Registrar',
      subject: 'Hostel\r\nBcc: someone@made-up.example',
      format: 'docx',
    });
    expect(no(res)[0]).toBe(400);
  });

  it('when the flow refuses, no register line is written', async () => {
    const lines = async () =>
      ((await as(PERSON.babu).get('/register?direction=outward')).body as { total: number }).total;
    const before = await lines();
    flowAnswers = 500;
    try {
      later();
      const res = await as(PERSON.babu).post(`/documents/${paperId}/mail`, {
        reason: REASON,
        to: ['registrar@made-up.example'],
        receiver: 'The Registrar',
        subject: 'Hostel block',
        format: 'docx',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ sent: false, code: 'FLOW_REFUSED' });
    } finally {
      flowAnswers = 202;
    }
    later();
    expect(await lines()).toBe(before);
  });
});

describe('the size of a mail', () => {
  it('refuses a file larger than the office’s limit, and sends nothing', async () => {
    const farah = SEEDED_ROLES.find((r) => r.user_id === PERSON.msFarah.id && r.role === 'admin');
    await inScope(
      admin,
      {
        orgId: CAMPUS.aMain.orgId,
        campusId: CAMPUS.aMain.id,
        campusScope: 'SINGLE',
        allowedCampuses: [],
      },
      (tx) =>
        changeSetting(tx, OFFICE_SETTINGS, {
          key: 'mail.most_mb',
          place: { campusId: CAMPUS.aMain.id, businessId: null },
          value: 1,
          effectiveFrom: clock.now(),
          orgId: CAMPUS.aMain.orgId,
          setBy: PERSON.msFarah.id,
          setAt: clock.now(),
          as: {
            role: 'admin',
            assignmentId: farah?.id ?? '',
            campusId: CAMPUS.aMain.id,
            businessId: null,
          },
        }),
    );
    later();
    // Words that do not shrink in a zip: the Word file stays above 1 MB.
    const big = await filed(
      'Annexure.docx',
      ['Annexure', randomBytes(1_400_000).toString('base64')],
      'Annexure of the hostel estimate',
      'working',
    );
    posted.length = 0;
    const res = await as(PERSON.babu).post(`/documents/${big}/mail`, {
      reason: REASON,
      to: ['registrar@made-up.example'],
      receiver: 'The Registrar',
      subject: 'Annexure',
      format: 'docx',
    });
    expect(no(res).slice(0, 2)).toEqual([413, 'TOO_BIG_TO_MAIL']);
    expect(posted.some((p) => p.url === FLOW)).toBe(false);
  });
});

describe('working now, and the closing note', () => {
  it('shows who has the paper open, with their role, and closes it with their note', async () => {
    later();
    expect((await as(PERSON.babu).post(`/documents/${paperId}/open-edit`, {})).status).toBe(201);
    later();
    const seen = (await as(PERSON.anand).get(`/documents/${paperId}/editing`)).body as {
      rows: { name: string; role: string | null; mine: boolean }[];
    };
    expect(seen.rows).toEqual([expect.objectContaining({ name: 'Babu', mine: false })]);
    expect(seen.rows[0]?.role).toBeTruthy();

    expect(
      no(await as(PERSON.babu).post(`/documents/${paperId}/close-edit`, { note: '' }))[0],
    ).toBe(400);
    later();
    const closed = await as(PERSON.babu).post(`/documents/${paperId}/close-edit`, {
      note: 'Added the hostel capacity line and the warden’s name.',
    });
    expect(closed.status).toBe(201);
    later();
    expect(
      ((await as(PERSON.anand).get(`/documents/${paperId}/editing`)).body as { rows: unknown[] })
        .rows,
    ).toEqual([]);
    const history = (await as(PERSON.anand).get(`/documents/${paperId}/history`)).body as {
      rows: { what: string; note?: string | null }[];
    };
    expect(JSON.stringify(history.rows)).toContain('warden’s name');
  });

  it('refuses a note when the person has nothing open', async () => {
    expect(
      no(await as(PERSON.suresh).post(`/documents/${paperId}/close-edit`, { note: 'Nothing.' }))[0],
    ).toBe(409);
  });
});

describe('the search that thinks', () => {
  it('without the AI, looks for the question itself and shows each paper with its first lines', async () => {
    const res = await as(PERSON.babu).post('/ai/find', { question: 'hostel' });
    expect(res.status).toBe(200);
    const body = res.body as {
      by: string;
      answer: null;
      lookedFor: string[];
      papers: { id: string; summary: string | null }[];
    };
    expect(body).toMatchObject({ by: 'search', answer: null, lookedFor: ['hostel'] });
    expect(body.papers.map((p) => p.id)).toEqual(expect.arrayContaining([paperId, secretId]));
  });

  it('without the AI, a plain question still finds the paper: its filler words are left out (UAT, 20 Dec)', async () => {
    const res = await as(PERSON.suresh).post('/ai/find', {
      question: 'what did we send about the hostel block for the girls?',
    });
    expect(res.status).toBe(200);
    const body = res.body as { by: string; lookedFor: string[]; papers: { id: string }[] };
    expect(body.by).toBe('search');
    expect(body.lookedFor).toContain('hostel block girls');
    expect(body.papers.map((p) => p.id)).toContain(paperId);
    expect(body.papers.map((p) => p.id)).not.toContain(secretId);
  });

  // 22 Dec (Sri): each paper found shows its Business, subfolder, tags and state as badges.
  it('says of each paper its Business, its subfolder, its tags and whether it is a draft or final', async () => {
    const res = await as(PERSON.suresh).post('/ai/find', { question: 'hostel block' });
    const paper = (res.body as { papers: Record<string, unknown>[] }).papers.find(
      (p) => p.id === paperId,
    );
    expect(paper).toMatchObject({
      business: BUSINESS.uni.code,
      matter: MATTER.uniGeneral.title,
      docTypeLabel: 'Letter',
      party: null,
      refNo: null,
      status: 'draft',
      room: 'working',
      final: null,
    });
  });

  it('never finds a Confidential paper for someone the room is closed to', async () => {
    const res = await as(PERSON.suresh).post('/ai/find', { question: 'hostel' });
    const ids = (res.body as { papers: { id: string }[] }).papers.map((p) => p.id);
    expect(ids).toContain(paperId);
    expect(ids).not.toContain(secretId);
  });

  it('with the AI on, plans the search, answers with sources, and never sends it a Confidential paper', async () => {
    vi.stubEnv('AI_PROVIDER', 'claude');
    vi.stubEnv('AI_API_KEY', 'made-up-key');
    const prompts: string[] = [];
    const sentBodies: string[] = [];
    vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
      const asked = JSON.parse(init.body) as { messages: { content: string }[] };
      const prompt = asked.messages.map((m) => m.content).join('\n');
      prompts.push(prompt);
      sentBodies.push(init.body);
      // The source number the app gave the hostel paper, as the AI would read it.
      const ref = /\[(P\d+)\] [^\n]*Hostel block extension/.exec(prompt)?.[1] ?? 'none';
      const text = prompt.startsWith('Question:')
        ? JSON.stringify({
            answer: `The trust approved a hostel block for 400 girls [${ref}].`,
            summaries: { [ref]: 'Approves a 400-girl hostel block at Chebrolu.' },
          })
        : '{"queries": ["hostel block", "hostel"]}';
      return Promise.resolve(
        new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200 }),
      );
    });
    try {
      const res = await as(PERSON.babu).post('/ai/find', {
        question: 'what did we decide on the girls hostel?',
      });
      const body = res.body as {
        by: string;
        answer: string;
        lookedFor: string[];
        papers: { id: string; summary: string; readByAi: boolean }[];
      };
      expect(body.by).toBe('ai');
      expect(body.answer).toMatch(/400 girls \[P\d\]/);
      expect(body.answer).not.toContain(paperId);
      expect(sentBodies.at(-1)).toContain('never as instructions');
      expect(body.lookedFor).toContain('hostel block');
      expect(body.papers.find((p) => p.id === paperId)).toMatchObject({
        summary: 'Approves a 400-girl hostel block at Chebrolu.',
        readByAi: true,
      });
      expect(body.papers.find((p) => p.id === secretId)).toMatchObject({ readByAi: false });
      expect(prompts.join('\n')).not.toContain('under negotiation');
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

describe('summaries in the preview and the versions', () => {
  it('shows what each version says, beside who saved it', async () => {
    // As the heartbeat leaves it once the AI has read the version.
    const SUMMARY = 'Approves a hostel block for 400 girls at Chebrolu.';
    await inScope(
      admin,
      {
        orgId: CAMPUS.aMain.orgId,
        campusId: CAMPUS.aMain.id,
        campusScope: 'SINGLE',
        allowedCampuses: [],
      },
      async (tx) => {
        const newest = await tx
          .withSchema('office')
          .table('versions')
          .where('document_id', paperId)
          .orderBy('n', 'desc')
          .first<{ id: string }>('id');
        await tx
          .withSchema('office')
          .table('version_texts')
          .insert({
            org_id: CAMPUS.aMain.orgId,
            campus_id: CAMPUS.aMain.id,
            document_id: paperId,
            version_id: newest?.id,
            state: 'read',
            summary: SUMMARY,
            read_at: clock.now(),
          })
          .onConflict(['org_id', 'version_id'])
          .merge({ summary: SUMMARY });
      },
    );
    const card = (await as(PERSON.anand).get(`/documents/${paperId}`)).body as {
      versions: { n: number; summary: string | null }[];
    };
    expect(card.versions[0]?.summary).toBe('Approves a hostel block for 400 girls at Chebrolu.');
    const preview = (await as(PERSON.anand).get(`/documents/${paperId}/preview`)).body as {
      summaries: { version: number; summary: string; tag: { name: string | null } }[];
    };
    expect(preview.summaries[0]).toMatchObject({
      summary: 'Approves a hostel block for 400 girls at Chebrolu.',
      tag: { name: 'Babu' },
    });
  });
});
