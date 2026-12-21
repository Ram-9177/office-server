import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { OFFICE_ROUTES } from '../../src/routes';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { office, REASON } from '../support/office';

/**
 * The sweep (21 Dec 2026, after the UAT found History showing a Confidential paper's title): every
 * reading route the server has, called as each person who must not see a Confidential paper or a
 * paper in a limited Business, with every id that belongs to those papers. Nothing of theirs may come
 * back: no 2xx for their ids, and none of their words anywhere. A new route is swept by itself.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const as = (person: Person) => office(db).as(person);

const SEALED = 'quokkasealed';
const LIMITED = 'wombatlimited';
const closedIds = new Set<string>();
/** Which paper each closed id belongs to, by its marker word. */
const idsOf: Record<string, Set<string>> = {};
const keep = (word: string, id: string) => {
  closedIds.add(id);
  (idsOf[word] ??= new Set()).add(id);
};
const printCodes: string[] = [];

async function paperFor(
  person: Person,
  name: string,
  title: string,
  word: string,
  matterId: string,
  room: string,
) {
  const arrival = (await as(person).drop(name, makeDocx([title, `The word ${word} is inside.`])))
    .body as { id: string };
  keep(word, arrival.id);
  const filed = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId,
    room,
    docType: 'letter',
    title,
  });
  expect(filed.status).toBe(201);
  const paper = (filed.body as { id: string }).id;
  keep(word, paper);
  if (room === 'working') {
    const stamped = await as(person).post(`/documents/${paper}/stamp`, {
      size: 'revision',
      changeNote: `First final of the ${word} paper`,
    });
    expect([stamped.status, JSON.stringify(stamped.body)]).toEqual([201, expect.anything()]);
  }
  const card = (await as(person).get(`/documents/${paper}`)).body as {
    matter: { id: string };
    revisions: { id: string }[];
    versions?: { id: string }[];
  };
  for (const r of card.revisions) keep(word, r.id);
  for (const v of card.versions ?? []) keep(word, v.id);
  if (card.revisions.length === 0) return paper;
  const rev = card.revisions[0]!.id;
  const printed = await as(person).post(`/revisions/${rev}/print`, { reason: REASON });
  if (printed.status === 201) {
    const p = printed.body as { id: string; code: string };
    keep(word, p.id);
    printCodes.push(p.code);
  }
  const went = await as(person).post(`/revisions/${rev}/went`, {
    receiver: `The ${word} receiver`,
    sentOn: '2026-12-01',
    mode: 'hand',
  });
  if (went.status === 201) keep(word, (went.body as { id: string }).id);
  return paper;
}

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  await paperFor(
    PERSON.babu,
    'Sealed.docx',
    `Sealed note ${SEALED}`,
    SEALED,
    MATTER.uniGeneral.id,
    'confidential',
  );
  await paperFor(
    PERSON.kiran,
    'Limited.docx',
    `Family note ${LIMITED}`,
    LIMITED,
    MATTER.familyGeneral.id,
    'working',
  );
  keep(LIMITED, MATTER.familyGeneral.id);
  keep(LIMITED, BUSINESS.family.id);
  const line = await as(PERSON.babu).post('/register', {
    direction: 'inward',
    businessId: BUSINESS.uni.id,
    entryDate: '2026-12-02',
    party: `Sender ${SEALED}`,
    subject: `Subject ${SEALED}`,
    mode: 'post',
    confidential: true,
  });
  if (line.status === 201) keep(SEALED, (line.body as { id: string }).id);
}, 120_000);
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const READS = OFFICE_ROUTES.filter((r) => r.method === 'get').map((r) => r.path);

/**
 * Every address to try: each route as it is called plainly, the search-like ones with each marker as
 * the question, and every closed id in each of its holes. (Routes refuse a query they do not take, so
 * a query is added only to those that take one; a 400 would hide what the route shows.)
 */
const ASKS: Record<string, string[]> = {
  '/search': [`q=${SEALED}`, `q=${LIMITED}`, 'q=note'],
  '/prints/lookup': [], // filled with the print codes below
  '/register': ['', `q=${SEALED}`, `q=${LIMITED}`],
  '/history': ['', 'pageSize=100'],
  '/mail': [''],
};
function addresses(): string[] {
  const out: string[] = [];
  for (const path of READS) {
    if (!path.includes(':')) {
      const asks =
        path === '/prints/lookup' ? printCodes.map((code) => `code=${code}`) : (ASKS[path] ?? ['']);
      for (const ask of asks) out.push(ask === '' ? path : `${path}?${ask}`);
      continue;
    }
    const ask =
      path === '/documents/:id/compare'
        ? '?from=v1&to=working'
        : path === '/documents/:id/qr'
          ? '?origin=https://office.example'
          : '';
    for (const id of closedIds) out.push(path.replace(/:[a-zA-Z]+/g, id) + ask);
  }
  return out;
}

const text = (res: { text?: string; body?: unknown }) =>
  `${res.text ?? ''} ${Buffer.isBuffer(res.body) ? res.body.toString('latin1') : JSON.stringify(res.body ?? '')}`.toLowerCase();

describe('the privacy sweep: every reading route', () => {
  const who: [string, Person, string[]][] = [
    ['Suresh, office staff', PERSON.suresh, [SEALED, LIMITED]],
    ['Meena, office staff', PERSON.meena, [SEALED, LIMITED]],
    ['Anand, records owner (named for the limited Business)', PERSON.anand, [SEALED]],
    ['Kiran, staff of the limited Business only', PERSON.kiran, [SEALED]],
    ['Ms Farah, the admin', PERSON.msFarah, [SEALED, LIMITED]],
  ];
  for (const [name, person, forbidden] of who) {
    it(`${name}: nothing of a paper closed to them`, async () => {
      const leaks: string[] = [];
      const refusedAsWrong: string[] = [];
      for (const address of addresses()) {
        const res = await as(person).get(address);
        if (res.status === 400) refusedAsWrong.push(`${address} → 400 ${JSON.stringify(res.body)}`);
        const body = text(res);
        // The words may come back only as the question itself (`"q":"…"`), never inside an answer.
        const answer = body.replace(/"(q|question|looked ?for|lookedfor)":"[^"]*"/g, '');
        for (const word of forbidden)
          if (answer.includes(word)) leaks.push(`${address} → shows ${word}`);
        const closedToThem = forbidden.flatMap((word) => [...(idsOf[word] ?? [])]);
        const usesId = closedToThem.some((id) => address.split('?')[0]!.includes(id));
        if (usesId && res.status >= 200 && res.status < 300)
          leaks.push(`${address.split('?')[0]} → ${res.status}`);
      }
      expect(leaks).toEqual([]);
      expect(refusedAsWrong).toEqual([]);
    }, 300_000);
  }

  it('the people named still see them, so the sweep is real', async () => {
    const babu = text(await as(PERSON.babu).get(`/search?q=${SEALED}`));
    expect(babu).toContain(SEALED);
    const kiran = text(await as(PERSON.kiran).get(`/search?q=${LIMITED}`));
    expect(kiran).toContain(LIMITED);
    expect(closedIds.size).toBeGreaterThan(8);
    expect(printCodes.length).toBe(1);
  });
});

/**
 * The same sweep for every action route: with every closed id, an empty body, and for the actions on a
 * paper a body they accept, so the route reaches its own check. No action may succeed on a paper closed
 * to the person, and none may fail with a 500.
 */
const BODIES: Record<string, Record<string, unknown>> = {
  '/documents/:id/ask': { question: `What is ${SEALED}?`, research: 'paper' },
  '/documents/:id/seen': { version: 1 },
  '/documents/:id/shared': { how: 'link', reason: REASON },
  '/documents/:id/download': { reason: REASON, format: 'pdf' },
  '/documents/:id/here': { paragraph: null, mode: 'reading' },
  '/documents/:id/open-edit': {},
  '/documents/:id/check': {},
  '/documents/:id/stamp': { size: 'revision', changeNote: 'A stamp that must not happen' },
  '/documents/:id/remove': { reason: 'A removal that must not happen' },
  '/documents/:id/refile': { matterId: MATTER.uniGeneral.id },
  '/documents/:id/compare/ask': { from: 'v1', to: 'working', question: 'What changed?' },
  '/documents/:id/improve': { ask: 'Make it shorter' },
  '/documents/:id/voice-notes': { text: 'A note that must not be kept' },
  '/revisions/:id/withdraw': { reason: 'A withdrawal that must not happen' },
  '/revisions/:id/copy': { reason: REASON },
  '/revisions/:id/print': { reason: REASON },
  '/revisions/:id/went': { receiver: 'Someone', sentOn: '2026-12-03', mode: 'hand' },
  '/register/:id/strike': { reason: 'A strike that must not happen' },
  '/matters/:id/voice-notes': { text: 'A note that must not be kept' },
};
const ACTS = OFFICE_ROUTES.filter((r) => r.method !== 'get' && r.path.includes(':'));

describe('the privacy sweep: every action route', () => {
  const who: [string, Person, string[]][] = [
    ['Suresh, office staff', PERSON.suresh, [SEALED, LIMITED]],
    ['Kiran, staff of the limited Business only', PERSON.kiran, [SEALED]],
    ['Ms Farah, the admin', PERSON.msFarah, [SEALED, LIMITED]],
  ];
  for (const [name, person, forbidden] of who) {
    it(`${name}: no action succeeds on a paper closed to them, and none breaks`, async () => {
      const wrong: string[] = [];
      // The admin keeps the list of Businesses and Matters (and opens or limits them), never their
      // papers: the Business and Matter ids are hers to act on.
      const listIds = new Set<string>([BUSINESS.family.id, MATTER.familyGeneral.id]);
      const closed = forbidden
        .flatMap((word) => [...(idsOf[word] ?? [])])
        .filter((id) => person !== PERSON.msFarah || !listIds.has(id));
      for (const route of ACTS) {
        for (const id of closed) {
          const address = route.path.replace(/:[a-zA-Z]+/g, id);
          for (const body of [{}, BODIES[route.path]].filter((b) => b !== undefined)) {
            const call = as(person);
            const res =
              route.method === 'put'
                ? await call.put(address, body)
                : route.method === 'patch'
                  ? await call.patch(address, body)
                  : route.method === 'delete'
                    ? await call.delete(address)
                    : await call.post(address, body);
            if (res.status >= 500) wrong.push(`${route.method} ${route.path} → ${res.status}`);
            if (res.status >= 200 && res.status < 300)
              wrong.push(
                `${route.method} ${route.path} → ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`,
              );
            const said = text(res);
            for (const word of forbidden)
              if (said.replace(/"(q|question|ask)":"[^"]*"/g, '').includes(word))
                wrong.push(`${route.method} ${route.path} → shows ${word}`);
          }
        }
      }
      expect([...new Set(wrong)]).toEqual([]);
    }, 600_000);
  }

  it('the read-like actions with no id: the AI search and the outside AI door', async () => {
    for (const person of [PERSON.suresh, PERSON.msFarah]) {
      for (const word of [SEALED, LIMITED]) {
        const found = await as(person).post('/ai/find', { question: word });
        expect(text(found).replace(/"(question|lookedfor)":[^\]]*\]?/g, '')).not.toContain(word);
      }
    }
  });
});
