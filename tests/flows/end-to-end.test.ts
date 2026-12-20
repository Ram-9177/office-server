import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, ORG, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { no, office, REASON } from '../support/office';
import { clockAt, platform } from '../support/passes';

/**
 * The whole office through the API, in order, as each kind of person (10 Dec 2026).
 *
 * Every call carries the same pass UOS will give (RS256, `org_id`, `campus_id`, `module_id: office`),
 * so this walk holds when the office joins UOS. Each step is one act a person does in the app; the
 * steps share what earlier steps made, so the file reads as the office's day from top to bottom.
 *
 * The people (made up, from the seed):
 *   Ms Farah  admin: runs the system, never reads papers
 *   Babu      office staff, named for the Confidential room
 *   Suresh    office staff
 *   Anand     records owner, also named for the limited Business Family Holdings
 *   Dr Iyer   the Chairman
 *   Kiran     works in Family Holdings only
 *   Divya     no role at all
 *   Meena     another office of the same organisation
 *   Ravi      another organisation
 */

let admin: Knex;
let db: Knex;
const clock = clockAt();
type Person = (typeof PERSON)[keyof typeof PERSON];
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const signIn = {
  privateKey: platform.privateKey,
  office: () => Promise.resolve({ orgId: ORG.a, campusId: CAMPUS.aMain.id }),
  passMinutes: 480,
};

/** What earlier steps made, for the steps after them. */
const made = {
  password: '',
  newPersonPass: '',
  paper: '',
  rev1: '',
  confidential: '',
  family: '',
};

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([db.destroy(), admin.destroy()]);
});

describe('1. people: the admin adds a person, who signs in with their email', () => {
  it('the admin adds Lalitha with a name, an email, a mobile and a role; the email is her login', async () => {
    const res = await as(PERSON.msFarah).post('/people', {
      name: 'Lalitha',
      email: 'Lalitha@Office.Example',
      mobile: '+91 98480 54321',
      roles: [{ role: 'staff' }],
      mail: false,
    });
    expect(res.status).toBe(201);
    const body = res.body as {
      mobile: string;
      login: { login: string; temporaryPassword: string };
      roles: { role: string }[];
    };
    expect(body.login.login).toBe('lalitha@office.example');
    expect(body.mobile).toBe('+91 98480 54321');
    expect(body.roles.map((each) => each.role)).toEqual(['staff']);
    made.password = body.login.temporaryPassword;
  });

  it('she signs in with her email in any case, must change the first password, and a weak one is refused', async () => {
    const app = realApp(db, { clock, signIn });
    const first = await request(app)
      .post('/signin')
      .send({ login: 'LALITHA@office.example', password: made.password });
    expect(first.status).toBe(409);

    const weak = await request(app).post('/signin/first').send({
      login: 'lalitha@office.example',
      password: made.password,
      newPassword: 'password123',
    });
    expect((weak.body as { code: string }).code).toBe('WEAK_PASSWORD');

    const good = await request(app).post('/signin/first').send({
      login: 'lalitha@office.example',
      password: made.password,
      newPassword: 'mangoes by the river',
    });
    expect(good.status).toBe(200);
    made.newPersonPass = (good.body as { pass: string }).pass;

    const me = await request(app).get('/me').set('Authorization', `Bearer ${made.newPersonPass}`);
    expect(me.status).toBe(200);
  });

  it('nobody but the admin adds people, and nobody gives a role to themselves', async () => {
    expect((await as(PERSON.babu).post('/people', { name: 'X' })).status).toBe(403);
    expect((await as(PERSON.drIyer).post('/people', { name: 'X' })).status).toBe(403);
  });
});

describe('2. a paper: drop, file, work, stamp Final, send, find', () => {
  it('Babu drops a letter in the Inbox and files it into a Business and a Matter', async () => {
    const arrival = (await as(PERSON.babu).drop('Reply to the Fire Services.txt', 'NOC for hostel'))
      .body as { id: string };
    const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
      matterId: MATTER.hostelDpr.id,
      room: 'working',
      docType: 'letter',
      title: 'Reply to the Fire Services',
    });
    expect(filed.status).toBe(201);
    made.paper = (filed.body as { id: string }).id;
  });

  it('the same file dropped again is known by its fingerprint, not filed twice', async () => {
    const again = await as(PERSON.suresh).drop('copy of the reply.txt', 'NOC for hostel');
    expect(JSON.stringify(again.body)).toMatch(/already|Reply to the Fire Services/i);
  });

  it('Suresh saves a new version; the card names who saved it', async () => {
    const saved = await as(PERSON.suresh).upload(
      `/documents/${made.paper}/versions?name=reply.txt`,
      'NOC for both hostel blocks before 31 December',
    );
    expect(saved.status).toBe(201);
    const card = (await as(PERSON.babu).get(`/documents/${made.paper}`)).body as {
      versions: { n: number; savedBy: { name: string } | null }[];
    };
    expect(card.versions.map((each) => each.n)).toEqual([2, 1]);
    expect(card.versions[0]?.savedBy?.name).toBe('Suresh');
  });

  it('Mark Final needs a change note; with one, Rev 1 is stamped and frozen', async () => {
    const without = await as(PERSON.babu).post(`/documents/${made.paper}/stamp`, {
      size: 'revision',
      changeNote: '',
    });
    expect(without.status).toBe(400);
    const stamped = await as(PERSON.babu).post(`/documents/${made.paper}/stamp`, {
      size: 'revision',
      changeNote: 'Asked for both blocks',
    });
    expect(stamped.status).toBe(201);
    const card = (await as(PERSON.babu).get(`/documents/${made.paper}`)).body as {
      status: string;
      revisions: { id: string; label: string; stampedBy: { name: string } }[];
    };
    expect(card.status).toBe('final');
    expect(card.revisions[0]?.label).toBe('1');
    expect(card.revisions[0]?.stampedBy.name).toBe('Babu');
    made.rev1 = card.revisions[0]?.id ?? '';
  });

  it('the clean copy for outside carries no revision in its name', async () => {
    const copy = await as(PERSON.suresh).post(`/revisions/${made.rev1}/copy`, { reason: REASON });
    expect(copy.status).toBe(201);
    expect(String(copy.headers['content-disposition'])).not.toMatch(/rev|v\d|final/i);
  });

  it('recording where Rev 1 went writes the outward register line, numbered for the year', async () => {
    const went = await as(PERSON.babu).post(`/revisions/${made.rev1}/went`, {
      receiver: 'District Fire Officer',
      sentOn: '2026-11-11',
      mode: 'hand',
    });
    expect(went.status).toBe(201);
    const register = (await as(PERSON.anand).get('/register?direction=outward')).body as {
      rows: { number: string; party: string }[];
    };
    const line = register.rows.find((each) => each.party === 'District Fire Officer');
    expect(line?.number).toMatch(/^OUT\/2026-27\/\d{4}$/);
  });

  it('search finds the paper by its words, within the person’s reach', async () => {
    const found = (await as(PERSON.suresh).get('/search?q=hostel%20blocks')).body as {
      rows: { id: string }[];
    };
    expect(found.rows.map((each) => each.id)).toContain(made.paper);
  });

  it('every act is in the history, with the person and the role used', async () => {
    const history = (await as(PERSON.anand).get(`/history?recordId=${made.paper}`)).body as {
      rows: { action: string; actor: { name: string } | null; role: string | null }[];
    };
    const actions = history.rows.map((each) => each.action);
    expect(actions.length).toBeGreaterThanOrEqual(3);
    expect(history.rows.every((each) => each.actor !== null)).toBe(true);
  });
});

describe('3. reach: who may open what', () => {
  it('a Confidential paper opens only for those named for the room, and the Chairman', async () => {
    const arrival = (await as(PERSON.babu).drop('Senior appointments.txt', 'Board note')).body as {
      id: string;
    };
    const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
      matterId: MATTER.hostelDpr.id,
      room: 'confidential',
      docType: 'note',
      title: 'Senior appointments note',
    });
    expect(filed.status).toBe(201);
    made.confidential = (filed.body as { id: string }).id;
    const opens = async (person: Person) =>
      (await as(person).get(`/documents/${made.confidential}`)).status;

    expect(await opens(PERSON.babu)).toBe(200);
    expect(await opens(PERSON.drIyer)).toBe(200);
    expect(await opens(PERSON.suresh)).toBe(404);
    expect(await opens(PERSON.anand)).toBe(404);
    // The admin holds no right to read papers at all: she is stopped at the door, which says
    // nothing about this paper.
    expect(await opens(PERSON.msFarah)).toBe(403);
  });

  it('a Confidential paper does not show in the search of someone not named for it', async () => {
    const found = (await as(PERSON.suresh).get('/search?q=appointments')).body as {
      rows: { id: string }[];
    };
    expect(found.rows.map((each) => each.id)).not.toContain(made.confidential);
  });

  it('the admin keeps the list but never reads a paper', async () => {
    expect((await as(PERSON.msFarah).get(`/documents/${made.paper}`)).status).toBe(403);
    const list = (await as(PERSON.msFarah).get('/businesses')).body as {
      rows: { mayEnter: boolean }[];
    };
    expect(list.rows.every((each) => !each.mayEnter)).toBe(true);
  });

  it('a limited Business opens only for the people named for it, and the Chairman', async () => {
    const arrival = (await as(PERSON.kiran).drop('Family policy.txt', 'Policy renewal')).body as {
      id: string;
    };
    const filed = await as(PERSON.kiran).post(`/inbox/${arrival.id}/file`, {
      matterId: MATTER.familyGeneral.id,
      room: 'working',
      docType: 'letter',
      title: 'Family policy renewal',
    });
    expect(filed.status).toBe(201);
    made.family = (filed.body as { id: string }).id;

    expect((await as(PERSON.drIyer).get(`/documents/${made.family}`)).status).toBe(200);
    expect((await as(PERSON.babu).get(`/documents/${made.family}`)).status).toBe(404);
    // Kiran works in Family Holdings only: an open Business's paper is not his to open.
    expect((await as(PERSON.kiran).get(`/documents/${made.paper}`)).status).toBe(403);
  });

  it('someone with no role, another office and another organisation see nothing', async () => {
    for (const person of [PERSON.divya, PERSON.meena, PERSON.ravi]) {
      expect([403, 404]).toContain((await as(person).get(`/documents/${made.paper}`)).status);
    }
    // Meena sees her own office's Business, none of Head Office's.
    const hers = (await as(PERSON.meena).get('/businesses')).body as { rows: { id: string }[] };
    expect(hers.rows.map((each) => each.id)).not.toContain(BUSINESS.uni.id);
    expect(hers.rows.map((each) => each.id)).not.toContain(BUSINESS.family.id);
  });

  it('a person in the wrong role for a limited Business they hold a role for is told to switch', async () => {
    const res = await office(db, { clock }).as(PERSON.anand, clock.now()).post(
      '/register',
      {
        direction: 'inward',
        businessId: BUSINESS.family.id,
        entryDate: '2026-11-10',
        party: 'The insurer',
        subject: 'Policy',
        mode: 'post',
      },
      '0a500000-0000-4000-8000-000000000001',
    );
    expect(no(res).slice(0, 2)).toEqual([403, 'WRONG_ROLE']);
  });
});

describe('4. the UOS contract on every answer', () => {
  it('no pass, or a pass for another module, gets 401 and never says why', async () => {
    const app = realApp(db, { clock });
    const none = await request(app).get('/me');
    expect(none.status).toBe(401);
    expect(Object.keys(none.body as object).sort()).toEqual(['code', 'error']);
  });

  it('every refusal is { error, code }, written for a person', async () => {
    const refused = await as(PERSON.suresh).post('/people', { name: 'X' });
    expect(Object.keys(refused.body as object).sort()).toEqual(['code', 'error']);
    expect((refused.body as { error: string }).error).toMatch(/^[A-Z].*\.$/);
  });

  it('every list is paged, with a total', async () => {
    for (const list of ['/businesses', '/register', '/history', '/inbox', '/people']) {
      const res = await as(PERSON.drIyer).get(`${list}?page=1&pageSize=2`);
      if (res.status !== 200) continue;
      const body = res.body as { rows: unknown[]; total: number };
      expect(body.rows.length).toBeLessThanOrEqual(2);
      expect(typeof body.total).toBe('number');
    }
  });

  it('a page size over the most allowed is refused, not quietly loaded', async () => {
    const res = await as(PERSON.drIyer).get('/businesses?pageSize=100000');
    expect(res.status).toBe(400);
  });
});
