import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { benchClock } from '../../src/clock';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { fileStore, memoryStore, openBench, type Bench } from '../../src/dev/bench';
import { BENCH_DOORS, SAMPLES } from '../../src/dev/ping-door';
import { joinDoors, OFFICE_DOORS } from '../../src/doors';
import { adminOfTestDb, appOfTestDb, stateOf } from '../db/support';
import { realApp } from '../support/app';
import { passFor, platform } from '../support/passes';
import { sourceFilesWith } from '../support/source';
import { unguarded } from '../support/routes';

const WEDNESDAY = '2026-11-11T08:50:00+05:30';
const WEDNESDAY_UTC = '2026-11-11T03:20:00.000Z';

let admin: Knex;
let db: Knex;
let bench: Bench;
let pass: string;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});
beforeEach(() => {
  bench = openBench(memoryStore());
  pass = passFor(PERSON.anand, new Date());
});

const app = () =>
  realApp(db, {
    clock: bench.clock,
    dev: {
      privateKey: platform.privateKey,
      bench: { bench, admin, doors: joinDoors(OFFICE_DOORS, BENCH_DOORS) },
    },
  });
const get = (address: string, as = pass) =>
  request(app()).get(address).set('Authorization', `Bearer ${as}`);
const post = (address: string, body: unknown = {}, as = pass) =>
  request(app())
    .post(address)
    .set('Authorization', `Bearer ${as}`)
    .send(body as object);
const setClock = async (at: string | null) => {
  const answer = await post('/bench/clock', { at });
  pass = (answer.body as { pass: string }).pass;
  return answer;
};
const ping = (reference: string) => ({ ...SAMPLES.right, reference });
interface Seen {
  clock: { now: string; standsAt: string | null };
  neighbours: { name: string; off: boolean }[];
  inbox: { reference: string; received_at: string }[];
  outbox: { id: string; reference: string; queued_at: string; carried_at: string | null }[];
  log: { reference: string | null; outcome: string; reason: string }[];
  people: { id: string; name: string }[];
}
const look = async () => (await get('/bench')).body as Seen;

describe('the bench clock', () => {
  it('is the real time until it is set; then it stands, moves only when set again, and can be let go', () => {
    const clock = benchClock();
    expect(clock.stands()).toBe(false);
    expect(Math.abs(clock.now().getTime() - Date.now())).toBeLessThan(2000);

    clock.set(new Date(WEDNESDAY));
    expect([clock.stands(), clock.now().toISOString()]).toEqual([true, WEDNESDAY_UTC]);
    expect(clock.standsAt()?.toISOString()).toBe(WEDNESDAY_UTC);

    clock.set(new Date('2026-11-11T09:05:00+05:30'));
    expect(clock.now().toISOString()).toBe('2026-11-11T03:35:00.000Z');

    clock.release();
    expect([clock.stands(), clock.standsAt()]).toEqual([false, null]);
  });

  it('what it hands out cannot be used to move it', () => {
    const clock = benchClock(new Date(WEDNESDAY));
    clock.now().setFullYear(2030);
    clock.standsAt()?.setFullYear(2030);
    expect(clock.now().toISOString()).toBe(WEDNESDAY_UTC);
  });
});

describe('what the bench remembers outlives a restart of the practice server', () => {
  const file = () => path.join(mkdtempSync(path.join(tmpdir(), 'bench-')), 'kept', 'state.json');

  it('the clock, the neighbours that are off and what was handed over are there again', () => {
    const kept = file();
    const first = openBench(fileStore(kept));
    first.setClock(new Date(WEDNESDAY));
    first.setOff('bench', true);
    expect(first.deliver('bench', 'm-1')).toBe('first');

    const again = openBench(fileStore(kept));

    expect(again.clock.now().toISOString()).toBe(WEDNESDAY_UTC);
    expect(again.isOff('bench')).toBe(true);
    expect(again.deliver('bench', 'm-1')).toBe('repeat');
  });

  it('a reset is kept too', () => {
    const kept = file();
    const first = openBench(fileStore(kept));
    first.setClock(new Date(WEDNESDAY));
    first.setOff('bench', true);
    first.reset();

    const again = openBench(fileStore(kept));
    expect([again.clock.stands(), again.isOff('bench')]).toEqual([false, false]);
  });

  it('a file that is missing or damaged starts the bench fresh, and never stops the server', () => {
    const kept = file();
    expect(openBench(fileStore(kept)).clock.stands()).toBe(false);

    openBench(fileStore(kept)).setOff('bench', true);
    for (const damage of [
      '{ half a file',
      '{"clockAt":"yesterday","off":[],"delivered":{}}',
      '[]',
    ]) {
      writeFileSync(kept, damage);
      const opened = openBench(fileStore(kept));
      expect([opened.clock.stands(), opened.isOff('bench')], damage).toEqual([false, false]);
    }
  });
});

describe('the bench exists only in development', () => {
  it('without it, its addresses are like any that do not exist', async () => {
    for (const elsewhere of [
      realApp(db),
      realApp(db, { dev: { privateKey: platform.privateKey } }),
    ]) {
      const signedIn = `Bearer ${passFor(PERSON.anand)}`;
      expect((await request(elsewhere).get('/bench').set('Authorization', signedIn)).status).toBe(
        404,
      );
      expect(
        (await request(elsewhere).post('/bench/reset').set('Authorization', signedIn)).status,
      ).toBe(404);
    }
  });

  it('it sits behind the pass check: a stranger gets 401 from every one of its addresses', async () => {
    expect(unguarded(app()).filter((address) => address.includes('bench'))).toEqual([]);
    for (const address of ['/bench', '/bench/clock', '/bench/reset', '/bench/inbox']) {
      expect((await request(app()).post(address).send({})).status, address).toBe(401);
      expect((await request(app()).get(address)).status, address).toBe(401);
    }
  });

  it('nothing outside the dev folder reaches into it, but the app and the start of the server', () => {
    const reaching = sourceFilesWith(/from '[^']*\/dev\//).filter((file) => !file.includes('dev/'));
    expect(reaching.map((file) => path.basename(file)).sort()).toEqual(['app.ts', 'index.ts']);
  });
});

describe('the clock set to Wednesday 11 November 08:50 shows everywhere', () => {
  it('in the answer to who am I, in a pass that is made, and on a message that is taken and carried', async () => {
    const answer = await setClock(WEDNESDAY);
    expect(answer.status).toBe(200);
    expect((answer.body as Seen).clock).toEqual({ now: WEDNESDAY_UTC, standsAt: WEDNESDAY_UTC });

    const me = (await get('/me')).body as { time: { now: string; stands: boolean } };
    expect(me.time).toEqual({ now: WEDNESDAY_UTC, stands: true });

    const claims = JSON.parse(Buffer.from(pass.split('.')[1] ?? '', 'base64url').toString()) as {
      iat: number;
    };
    expect(new Date(claims.iat * 1000).toISOString()).toBe(WEDNESDAY_UTC);

    await post('/bench/inbox', ping('clock-1'));
    const seen = await look();
    expect(seen.inbox.find((row) => row.reference === 'clock-1')?.received_at).toBe(WEDNESDAY_UTC);
    expect(seen.outbox[0]).toMatchObject({ queued_at: WEDNESDAY_UTC, carried_at: WEDNESDAY_UTC });
  });

  it('moving the clock signs nobody out: the bench hands back a pass by the new time', async () => {
    const old = pass;
    // An hour past the real time, so the old pass has run out whatever the day the tests run.
    await setClock(new Date(Date.now() + 60 * 60_000).toISOString());

    expect((await get('/me', old)).status).toBe(401);
    expect((await get('/me')).status).toBe(200);
  });

  it('let go, it is the real time again', async () => {
    await setClock(WEDNESDAY);
    const answer = await setClock(null);

    const { clock } = answer.body as Seen;
    expect(clock.standsAt).toBeNull();
    expect(Math.abs(new Date(clock.now).getTime() - Date.now())).toBeLessThan(5000);
    expect(((await get('/me')).body as { time: { stands: boolean } }).time.stands).toBe(false);
  });

  it('a time that is not a time is refused, and the clock stays where it was', async () => {
    await setClock(WEDNESDAY);
    for (const at of ['tomorrow', '2026-11-11', 20261111, undefined]) {
      expect((await post('/bench/clock', { at })).status, String(at)).toBe(400);
    }
    expect(bench.clock.now().toISOString()).toBe(WEDNESDAY_UTC);
  });
});

describe('the three doors, as the bench plays them', () => {
  it('comes in: the test message is handled, and sent again it is handled once', async () => {
    expect((await post('/bench/inbox', ping('door-1'))).body).toEqual({
      outcome: 'handled',
      carried: 1,
    });
    expect((await post('/bench/inbox', ping('door-1'))).body).toEqual({
      outcome: 'repeat',
      carried: 0,
    });

    const seen = await look();
    expect(seen.inbox.filter((row) => row.reference === 'door-1')).toHaveLength(1);
    expect(seen.log[0]).toMatchObject({ reference: 'door-1', outcome: 'repeat' });
  });

  it('the wrong sample is refused, and shows in the door log (EC-X5-03)', async () => {
    const answer = await post('/bench/inbox', { ...SAMPLES.wrong, reference: 'door-wrong' });

    expect(answer.body).toEqual({
      outcome: 'refused',
      reason: 'Wrong or missing: note, nte.',
      carried: 0,
    });
    expect((await look()).log[0]).toMatchObject({ reference: 'door-wrong', outcome: 'refused' });
  });

  it('a neighbour switched off: the office keeps working, its messages wait, and each goes once when it is back (EC-X5-01)', async () => {
    expect((await post('/bench/neighbours/bench', { off: true })).body).toEqual({
      name: 'bench',
      off: true,
      carried: 0,
    });

    expect((await post('/bench/inbox', ping('off-1'))).body).toEqual({
      outcome: 'handled',
      carried: 0,
    });
    expect((await post('/bench/inbox', ping('off-2'))).body).toEqual({
      outcome: 'handled',
      carried: 0,
    });
    let seen = await look();
    expect(seen.neighbours).toEqual([{ name: 'bench', off: true }]);
    const waiting = seen.outbox.filter((row) => row.carried_at === null);
    expect(waiting).toHaveLength(2);
    const first = waiting[0]?.id ?? '';
    expect((await post(`/bench/outbox/${first}/again`)).body).toMatchObject({
      code: 'STILL_WAITING',
    });

    expect((await post('/bench/neighbours/bench', { off: false })).body).toMatchObject({
      carried: 2,
    });
    expect((await post('/bench/neighbours/bench', { off: false })).body).toMatchObject({
      carried: 0,
    });
    seen = await look();
    expect(seen.outbox.filter((row) => row.carried_at === null)).toHaveLength(0);

    // Sent again to the neighbour, it is taken once there too.
    expect((await post(`/bench/outbox/${first}/again`)).body).toEqual({ taken: 'repeat' });
  });

  it('a neighbour the bench does not play, a message that is not there, a switch that is not a switch', async () => {
    expect((await post('/bench/neighbours/store', { off: true })).status).toBe(404);
    expect((await post('/bench/neighbours/bench', { off: 'yes' })).status).toBe(400);
    expect((await post('/bench/outbox/not-an-id/again')).status).toBe(400);
    expect((await post('/bench/outbox/0c000000-0000-4000-8000-000000000001/again')).status).toBe(
      404,
    );
  });

  it('reads: a copy with no row shows as not received, never as a made-up value (EC-X5-02)', async () => {
    const babu = passFor(PERSON.babu, new Date());
    const put = (id: string, name: string | null) =>
      request(app())
        .put(`/bench/people/${id}`)
        .set('Authorization', `Bearer ${pass}`)
        .send({ name });
    const nameOfBabu = async () =>
      ((await get('/me', babu)).body as { person: { name: string | null } }).person.name;

    expect((await put(PERSON.babu.id, 'Babu Rao')).status).toBe(200);
    expect(await nameOfBabu()).toBe('Babu Rao');

    expect((await put(PERSON.babu.id, null)).status).toBe(200);
    expect(await nameOfBabu()).toBeNull();
    expect((await look()).people.map((person) => person.id)).not.toContain(PERSON.babu.id);

    // The bench works in the campus of the person signed in, and no further.
    expect((await put(PERSON.meena.id, 'Someone else')).status).toBe(404);
    expect((await put(PERSON.ravi.id, null)).status).toBe(404);
    expect((await put(PERSON.anand.id, '')).status).toBe(400);
  });
});

describe('one action puts everything back', () => {
  it('reset twice gives the same state, whatever was done in between', async () => {
    expect((await post('/bench/reset')).status).toBe(200);
    const first = await stateOf(admin);

    await setClock(WEDNESDAY);
    await post('/bench/neighbours/bench', { off: true });
    await post('/bench/inbox', ping('before-reset'));
    await post('/bench/inbox', { ...SAMPLES.wrong, reference: 'before-reset-wrong' });
    await request(app())
      .put(`/bench/people/${PERSON.babu.id}`)
      .set('Authorization', `Bearer ${pass}`)
      .send({ name: null });

    const answer = await post('/bench/reset');
    pass = (answer.body as { pass: string }).pass;

    expect(await stateOf(admin)).toEqual(first);
    expect([bench.clock.stands(), bench.isOff('bench')]).toEqual([false, false]);
    const seen = await look();
    expect([seen.inbox, seen.outbox, seen.log]).toEqual([[], [], []]);
    expect(seen.people.map((person) => person.id)).toContain(PERSON.babu.id);
    expect(seen.clock.standsAt).toBeNull();
  });
});
