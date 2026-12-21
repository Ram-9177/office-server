import express, { type Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDatabase } from '../../src/db/setup';
import { mintPass, requirePass } from '../../src/auth';
import { CAMPUS, PERSON, ORG } from '../../src/db/seeds/people-and-structure';
import { createErrorHandler, notFound, Refusal } from '../../src/http/errors';
import { transactional } from '../../src/http/transaction';
import { adminOfTestDb, appOfTestDb, makeNotesTable, rows, superuserOfTestDb } from '../db/support';
import { clockAt, MODULE_ID, NOW, passFor, platform } from '../support/passes';

let admin: Knex;
let db: Knex;
let root: Knex;
const reported: unknown[] = [];

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  root = superuserOfTestDb();
  // Counts below are the seed's people: start from the seed, whatever the file before left
  // (21 Dec 2026: on GitHub a file that adds a person ran just before this one).
  await resetDatabase(admin);
  await makeNotesTable(admin);
  await root.raw('truncate office.test_notes');
});
afterAll(async () => {
  await root.raw('drop table if exists office.test_notes');
  await Promise.all([admin.destroy(), db.destroy(), root.destroy()]);
});

/**
 * A small app wired the way the real one is: the pass check, then routes that do their work inside
 * the transaction of the request. The routes stand in for features that do not exist yet.
 */
function app(): Express {
  const server = express();
  server.use(express.json());
  server.use(requirePass({ publicKey: platform.publicKey, moduleId: MODULE_ID, clock: clockAt() }));

  server.get(
    '/people',
    transactional(db, async ({ tx }) => {
      const people = await tx
        .withSchema('office')
        .table('shadow_users')
        .select<{ display_name: string }[]>('display_name')
        .orderBy('id');
      return { status: 200, body: people.map((person) => person.display_name) };
    }),
  );
  server.get(
    '/notes/:id',
    transactional(db, async ({ tx, req }) => {
      const found = await tx
        .withSchema('office')
        .table('test_notes')
        .where('id', req.params.id)
        .first<{ note: string } | undefined>('note');
      if (found === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such note.');
      return { status: 200, body: found };
    }),
  );
  server.post(
    '/notes',
    transactional(db, async ({ tx, user, req }) => {
      const body = req.body as {
        note: string;
        then?: 'break' | 'refuse' | 'unsendable' | 'no-answer';
        orgId?: string;
      };
      const [made] = await tx
        .withSchema('office')
        .table('test_notes')
        .insert({ org_id: body.orgId ?? user.orgId, campus_id: user.campusId, note: body.note })
        .returning<{ id: string }[]>('id');
      if (body.then === 'break') throw new Error('the second half failed');
      if (body.then === 'refuse')
        throw new Refusal(409, 'ALREADY_DONE', 'This was already done by someone else.');
      // JSON has no way to write a number of this kind, so this answer cannot be sent.
      if (body.then === 'unsendable') return { status: 201, body: { id: made?.id, count: 10n } };
      if (body.then === 'no-answer') return { status: 201, body: undefined };
      return { status: 201, body: { id: made?.id } };
    }),
  );
  server.get(
    '/wrong-kind-of-answer',
    transactional(db, () =>
      Promise.resolve({ status: 409, body: { error: 'said no without throwing' } }),
    ),
  );

  server.use(notFound);
  server.use(createErrorHandler((err) => reported.push(err)));
  return server;
}

const as = (person: Parameters<typeof passFor>[0]) => ({
  Authorization: `Bearer ${passFor(person)}`,
});
/** A pass for more than one campus: every campus of the person's organisation, or the campuses named. */
const asWider = (
  person: { id: string; orgId: string; campusId: string },
  campusScope: 'PARTIAL' | 'ALL',
  allowedCampuses?: string[],
) => ({
  Authorization: `Bearer ${mintPass(
    platform.privateKey,
    {
      userId: person.id,
      orgId: person.orgId,
      campusId: person.campusId,
      campusScope,
      allowedCampuses,
    },
    { moduleId: MODULE_ID, now: NOW },
  )}`,
});
const notesLeft = async (text: string) =>
  (
    await rows<{ n: number }>(
      root,
      'select count(*)::int as n from office.test_notes where note = ?',
      [text],
    )
  )[0]?.n;

describe('a request works as its own person, in its own organisation and campus', () => {
  it('Anand sees the people of his campus; Ravi, of another organisation, sees only his', async () => {
    const anand = await request(app()).get('/people').set(as(PERSON.anand));
    const ravi = await request(app()).get('/people').set(as(PERSON.ravi));

    expect(anand.status).toBe(200);
    expect(anand.body).toHaveLength(13);
    expect(anand.body).toContain('Babu');
    expect(ravi.body).toEqual(['Ravi']);
  });

  it('every answer tells the browser and anything between to keep no copy (13 Dec)', async () => {
    const answer = await request(app()).get('/people').set(as(PERSON.anand));
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('private, no-store');
    expect(answer.headers.pragma).toBe('no-cache');
  });

  it('a link to a record, opened by someone of another organisation or campus, shows nothing (EC-X2-01)', async () => {
    const made = await request(app())
      .post('/notes')
      .set(as(PERSON.anand))
      .send({ note: 'requisition of the main mess' });
    const link = `/notes/${(made.body as { id: string }).id}`;

    expect((await request(app()).get(link).set(as(PERSON.anand))).body).toEqual({
      note: 'requisition of the main mess',
    });
    for (const stranger of [PERSON.ravi, PERSON.sunita, PERSON.meena]) {
      const res = await request(app()).get(link).set(as(stranger));

      expect([res.status, res.body]).toEqual([
        404,
        { error: 'There is no such note.', code: 'NOT_FOUND' },
      ]);
    }
  });

  it('an id changed in the address finds nothing of another organisation, and the answer is the same as for an id that does not exist (EC-X2-02, the part of step 0.4)', async () => {
    const made = await request(app())
      .post('/notes')
      .set(as(PERSON.ravi))
      .send({ note: 'count of the north mess' });
    const theirs = `/notes/${(made.body as { id: string }).id}`;
    const nobodys = '/notes/0c000000-0000-4000-8000-000000000001';
    // The widest pass his own organisation can give him.
    const anand = asWider(PERSON.anand, 'ALL');

    const reaching = await request(app()).get(theirs).set(anand);
    const missing = await request(app()).get(nobodys).set(anand);

    expect((await request(app()).get(theirs).set(as(PERSON.ravi))).status).toBe(200);
    expect([reaching.status, reaching.body]).toEqual([
      404,
      { error: 'There is no such note.', code: 'NOT_FOUND' },
    ]);
    // Nothing tells the two apart: he cannot learn that the record exists.
    expect([reaching.status, reaching.text]).toEqual([missing.status, missing.text]);
  });

  it('the kind of pass decides how far a request sees: one campus, the campuses named, or the whole organisation', async () => {
    const people = async (pass: { Authorization: string }) =>
      ((await request(app()).get('/people').set(pass)).body as string[]).length;

    expect(await people(as(PERSON.anand))).toBe(13);
    expect(await people(asWider(PERSON.anand, 'ALL'))).toBe(14);
    expect(await people(asWider(PERSON.anand, 'PARTIAL', [CAMPUS.aMain.id]))).toBe(13);
    expect(await people(asWider(PERSON.anand, 'PARTIAL', [CAMPUS.aMain.id, CAMPUS.aCity.id]))).toBe(
      14,
    );
    expect(await people(asWider(PERSON.ravi, 'ALL'))).toBe(2);
  });

  it('a person cannot write into another organisation by naming it in the request', async () => {
    reported.length = 0;

    const res = await request(app())
      .post('/notes')
      .set(as(PERSON.anand))
      .send({ note: 'reaching over', orgId: ORG.b });

    // The database itself said no. A route never takes the organisation from the request, so this is
    // a fault of the code, and it is reported as one.
    expect(res.status).toBe(500);
    expect(String(reported[0])).toMatch(/row-level security policy/);
    expect(await notesLeft('reaching over')).toBe(0);
  });

  it('twenty requests at once, from two organisations, never see each other', async () => {
    const calls = Array.from({ length: 20 }, (_unused, i) =>
      i % 2 === 0 ? PERSON.anand : PERSON.ravi,
    );

    const answers = await Promise.all(
      calls.map((person) => request(app()).get('/people').set(as(person))),
    );

    answers.forEach((res, i) => {
      expect(res.body).toHaveLength(i % 2 === 0 ? 13 : 1);
      expect(res.body).toContain(i % 2 === 0 ? 'Anand' : 'Ravi');
    });
  });
});

describe('a refusal', () => {
  it('is always a "no" to the caller: its status is between 400 and 499', () => {
    expect(() => new Refusal(200, 'FINE', 'All good.')).toThrow(/between 400 and 499/);
    expect(() => new Refusal(500, 'BROKEN', 'We broke.')).toThrow(/between 400 and 499/);
    expect(() => new Refusal(404.5, 'HALF', 'Half a status.')).toThrow(/between 400 and 499/);
    expect(new Refusal(404, 'NOT_FOUND', 'There is no such note.').status).toBe(404);
  });
});

describe('a request is one transaction', () => {
  it('what it wrote is there for everyone as soon as the answer arrives', async () => {
    const res = await request(app()).post('/notes').set(as(PERSON.anand)).send({ note: 'kept' });

    expect(res.status).toBe(201);
    expect(await notesLeft('kept')).toBe(1);
  });

  it('a request that fails half-way leaves nothing behind', async () => {
    reported.length = 0;

    const res = await request(app())
      .post('/notes')
      .set(as(PERSON.anand))
      .send({ note: 'half-way', then: 'break' });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Something went wrong on our side. Please try again.',
      code: 'INTERNAL_ERROR',
    });
    expect(await notesLeft('half-way')).toBe(0);
    expect(reported).toHaveLength(1);
  });

  it('a request that is refused after it began leaves nothing behind, and says why in plain words', async () => {
    reported.length = 0;

    const res = await request(app())
      .post('/notes')
      .set(as(PERSON.anand))
      .send({ note: 'refused', then: 'refuse' });

    expect([res.status, res.body]).toEqual([
      409,
      { error: 'This was already done by someone else.', code: 'ALREADY_DONE' },
    ]);
    expect(await notesLeft('refused')).toBe(0);
    // A refusal is an answer, not a failure of the server: nothing goes to the log.
    expect(reported).toEqual([]);
  });

  it('a route cannot say no and keep its work: an answer that is not a success is a fault of the code', async () => {
    const res = await request(app()).get('/wrong-kind-of-answer').set(as(PERSON.anand));

    expect(res.status).toBe(500);
  });

  it('an answer that cannot be sent is found out before anything is saved', async () => {
    reported.length = 0;

    const res = await request(app())
      .post('/notes')
      .set(as(PERSON.anand))
      .send({ note: 'unsendable', then: 'unsendable' });

    expect(res.status).toBe(500);
    expect(await notesLeft('unsendable')).toBe(0);
    expect(reported).toHaveLength(1);
  });

  it('a route that gives no answer at all saves nothing either', async () => {
    reported.length = 0;

    const res = await request(app())
      .post('/notes')
      .set(as(PERSON.anand))
      .send({ note: 'no answer', then: 'no-answer' });

    expect(res.status).toBe(500);
    expect(await notesLeft('no answer')).toBe(0);
    expect(String(reported[0])).toContain('cannot be sent as JSON');
  });

  it('the values set for one request are gone in the next', async () => {
    await request(app()).get('/people').set(as(PERSON.anand));

    const left = await rows<{ org: string; n: number }>(
      db,
      `select current_setting('app.org_id', true) as org, (select count(*)::int from office.shadow_users) as n`,
    );
    const next = await request(app()).get('/people').set(as(PERSON.meena));

    expect(left).toEqual([{ org: '', n: 0 }]);
    expect(next.body).toEqual(['Meena']);
    expect(CAMPUS.aCity.id).toBe(PERSON.meena.campusId);
  });

  it('a route wired up without the pass check fails loudly: it never runs as nobody', async () => {
    const unguarded = express();
    const seen: unknown[] = [];
    unguarded.get(
      '/people',
      transactional(db, () => Promise.resolve({ status: 200, body: 'reached' })),
    );
    unguarded.use(createErrorHandler((err) => seen.push(err)));

    const res = await request(unguarded).get('/people');

    expect(res.status).toBe(500);
    expect(res.text).not.toContain('reached');
    expect(String(seen[0])).toContain('without the pass check');
  });

  it('without a pass, a route behind the transaction is never reached', async () => {
    const res = await request(app()).get('/people');

    expect(res.status).toBe(401);
  });
});
