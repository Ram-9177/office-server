import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import {
  appBehindThePassCheck,
  claims,
  claimsWithout,
  clockAt,
  MODULE_ID,
  NOW,
  passFor,
  platform,
  sign,
  stranger,
  type Watch,
} from '../support/passes';

const NOT_SIGNED_IN = { error: 'Please sign in again.', code: 'NOT_SIGNED_IN' };
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

/** Splits a pass into its three parts, changes its claims, and puts it together again with the old signature. */
function edited(pass: string, change: (payload: Record<string, unknown>) => void): string {
  const [header, body, signature] = pass.split('.');
  const payload = JSON.parse(Buffer.from(body ?? '', 'base64url').toString()) as Record<
    string,
    unknown
  >;
  change(payload);
  return [header, Buffer.from(JSON.stringify(payload)).toString('base64url'), signature].join('.');
}

/** A pass that says it needs no signature at all. */
function unsigned(): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none', typ: 'JWT' })}.${part(claims())}.`;
}

describe('a good pass', () => {
  it('lets the call through and tells the code who is calling', async () => {
    const res = await request(appBehindThePassCheck())
      .get('/who')
      .set('Authorization', `Bearer ${passFor()}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      userId: PERSON.anand.id,
      orgId: PERSON.anand.orgId,
      campusId: PERSON.anand.campusId,
      campusScope: 'SINGLE',
      allowedCampuses: [],
      // Batch 21: when the pass was made, so a pass made before a sign-out is refused.
      issuedAt: expect.any(Number) as number,
    });
  });

  it('for several campuses carries their list', async () => {
    const pass = sign({
      ...claims(),
      campus_scope: 'PARTIAL',
      allowed_campuses: [CAMPUS.aMain.id, CAMPUS.aCity.id],
    });

    const res = await request(appBehindThePassCheck())
      .get('/who')
      .set('Authorization', `Bearer ${pass}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      campusScope: 'PARTIAL',
      allowedCampuses: [CAMPUS.aMain.id, CAMPUS.aCity.id],
    });
  });

  it('for every campus of the organisation carries no list, even if one was sent', async () => {
    const pass = sign({ ...claims(), campus_scope: 'ALL', allowed_campuses: [CAMPUS.aCity.id] });

    const res = await request(appBehindThePassCheck())
      .get('/who')
      .set('Authorization', `Bearer ${pass}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ campusScope: 'ALL', allowedCampuses: [] });
  });

  it.each(['Bearer', 'bearer', 'BEARER'])(
    'is read whether the word before it is written %s',
    async (word) => {
      const res = await request(appBehindThePassCheck())
        .get('/who')
        .set('Authorization', `${word} ${passFor()}`);

      expect(res.status).toBe(200);
    },
  );

  it('is good until the second it runs out, by the clock and not by waiting', async () => {
    const clock = clockAt(NOW);
    const app = appBehindThePassCheck(clock);
    const pass = passFor(PERSON.anand, NOW);

    clock.set(new Date(minutes(15).getTime() - 1000));
    expect((await request(app).get('/who').set('Authorization', `Bearer ${pass}`)).status).toBe(
      200,
    );
    clock.set(minutes(15));
    expect((await request(app).get('/who').set('Authorization', `Bearer ${pass}`)).status).toBe(
      401,
    );
  });

  it('gives the code only the checked fields, never the pass and never an extra claim', async () => {
    const pass = sign({ ...claims(), name: 'Anand', is_admin: true });

    const res = await request(appBehindThePassCheck())
      .get('/who')
      .set('Authorization', `Bearer ${pass}`);

    expect(Object.keys(res.body as object).sort()).toEqual(
      ['allowedCampuses', 'campusId', 'campusScope', 'issuedAt', 'orgId', 'userId'].sort(),
    );
  });
});

/** Every way a pass can be wrong: what is sent, and what the watch is told. The caller is told nothing. */
const REFUSED: [string, () => string | undefined, string][] = [
  ['no pass at all', () => undefined, 'missing'],
  ['an empty Authorization line', () => '', 'missing'],
  ['the word Bearer with nothing after it', () => 'Bearer ', 'missing'],
  ['another kind of sign-in (Basic)', () => 'Basic YW5hbmQ6aHVudGVyMg==', 'missing'],
  ['a pass with no word Bearer before it', () => passFor(), 'missing'],
  ['something that is not a pass', () => 'Bearer hello-there', 'malformed'],
  ['two passes in one line', () => `Bearer ${passFor()} ${passFor()}`, 'malformed'],
  [
    'a pass far too long to be one, even though it is signed correctly',
    () => `Bearer ${sign({ ...claims(), filler: 'x'.repeat(9000) })}`,
    'malformed',
  ],
  ['an expired pass', () => `Bearer ${passFor(PERSON.anand, minutes(-16))}`, 'expired'],
  [
    'a pass signed with another key',
    () => `Bearer ${sign(claims(), stranger.privateKey)}`,
    'signature',
  ],
  [
    'a pass edited after it was signed',
    () => `Bearer ${edited(passFor(), (payload) => (payload.sub = PERSON.kiran.id))}`,
    'signature',
  ],
  ['a pass that says it needs no signature (alg: none)', () => `Bearer ${unsigned()}`, 'algorithm'],
  [
    'a pass signed with the public key used as a shared secret (HS256)',
    () => `Bearer ${jwt.sign(claims(), platform.publicPem, { algorithm: 'HS256' })}`,
    'algorithm',
  ],
  [
    'a pass signed with the right key but another algorithm (RS512)',
    () => `Bearer ${jwt.sign(claims(), platform.privateKey, { algorithm: 'RS512' })}`,
    'algorithm',
  ],
  [
    'a pass for another module',
    () => `Bearer ${sign({ ...claims(), module_id: 'hostel' })}`,
    'module',
  ],
  [
    'a pass of another kind (not scoped)',
    () => `Bearer ${sign({ ...claims(), token_type: 'refresh' })}`,
    'token-type',
  ],
  [
    'a pass that is not valid yet',
    () => `Bearer ${sign({ ...claims(), nbf: Math.floor(minutes(5).getTime() / 1000) })}`,
    'not-yet-valid',
  ],
  ['a pass with no module on it', () => `Bearer ${sign(claimsWithout('module_id'))}`, 'claims'],
  ['a pass with no organisation on it', () => `Bearer ${sign(claimsWithout('org_id'))}`, 'claims'],
  [
    'a pass whose person is not an id',
    () => `Bearer ${sign({ ...claims(), sub: 'anand' })}`,
    'claims',
  ],
  [
    'a pass with a scope that does not exist',
    () => `Bearer ${sign({ ...claims(), campus_scope: 'EVERYWHERE' })}`,
    'claims',
  ],
  [
    'a pass for several campuses that lists none',
    () => `Bearer ${sign({ ...claims(), campus_scope: 'PARTIAL' })}`,
    'claims',
  ],
  [
    'a pass for several campuses that leaves out the one it is working in',
    () =>
      `Bearer ${sign({ ...claims(), campus_scope: 'PARTIAL', allowed_campuses: [CAMPUS.aCity.id] })}`,
    'claims',
  ],
  ['a pass that never runs out', () => `Bearer ${sign(claimsWithout('exp'))}`, 'claims'],
  [
    'a pass that does not say when it was issued',
    () => `Bearer ${sign(claimsWithout('iat'))}`,
    'claims',
  ],
];

describe('a pass that must be refused', () => {
  it.each(REFUSED)('%s', async (_what, line, because) => {
    const watch: Watch = { reasons: [] };
    const call = request(appBehindThePassCheck(clockAt(), watch)).get('/who');
    const sent = line();

    const res = await (sent === undefined ? call : call.set('Authorization', sent));

    expect(res.status).toBe(401);
    expect(res.body).toEqual(NOT_SIGNED_IN);
    expect(watch.reasons).toEqual([because]);
  });

  it('a pass in the address is never read', async () => {
    const watch: Watch = { reasons: [] };

    const res = await request(appBehindThePassCheck(clockAt(), watch)).get(
      `/who?token=${passFor()}&access_token=${passFor()}`,
    );

    expect(res.status).toBe(401);
    expect(watch.reasons).toEqual(['missing']);
  });
});

describe('the answer to a refused pass', () => {
  it('is the same in every case: the same status, the same words, the same headers', async () => {
    const answers = new Set<string>();
    for (const [, line] of REFUSED) {
      const call = request(appBehindThePassCheck()).get('/who');
      const sent = line();
      const res = await (sent === undefined ? call : call.set('Authorization', sent));
      answers.add(
        JSON.stringify([
          res.status,
          res.text,
          res.headers['content-type'],
          res.headers['www-authenticate'],
        ]),
      );
    }

    expect([...answers]).toEqual([
      JSON.stringify([
        401,
        JSON.stringify(NOT_SIGNED_IN),
        'application/json; charset=utf-8',
        'Bearer',
      ]),
    ]);
  });

  it('never repeats the pass, in the body or in a header', async () => {
    const pass = passFor(PERSON.anand, minutes(-16));

    const res = await request(appBehindThePassCheck())
      .get('/who')
      .set('Authorization', `Bearer ${pass}`);

    expect(res.text).not.toContain(pass.slice(0, 20));
    expect(JSON.stringify(res.headers)).not.toContain(pass.slice(0, 20));
  });

  it('the one who keeps watch is told why, and never the pass', async () => {
    const heard: unknown[][] = [];
    const watch: Watch = {
      reasons: new Proxy([], {
        get(target, property, receiver) {
          if (property === 'push') return (...args: unknown[]) => heard.push(args);
          return Reflect.get(target, property, receiver) as unknown;
        },
      }),
    };
    const pass = sign({ ...claims(), module_id: 'hostel' });

    await request(appBehindThePassCheck(clockAt(), watch))
      .get('/who')
      .set('Authorization', `Bearer ${pass}`);

    expect(heard).toEqual([['module']]);
    expect(MODULE_ID).toBe('office');
  });
});
