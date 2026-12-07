import { createPrivateKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadDbAdminSettings } from '../../src/config';
import { connectAsAdmin } from '../../src/db/knex';
import { setScope } from '../../src/db/scope';
import { ingestMailboxMessages, type MailboxRow } from '../../src/mail';
import { readZip, makeZip } from '../../src/text/zip';
import { standinVaults } from '../../src/vault/standin';
import { mintPass } from '../../src/auth/mint';
import { loadConfig } from '../../src/config';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { makeDocx } from '../../src/text/extract';
import { loadEnv, run } from '../db/lib/run';

/**
 * `npm run staging:story` (6 Dec, Sri: "load the heavy data across all the roles, end to end, so that I
 * test the module seriously").
 *
 * After `npm run staging:seed` (the made-up office and a year of 20,000 papers that are found and listed
 * but have no file), this plays a working fortnight THROUGH THE RUNNING SERVER, as each made-up person
 * and in the role they hold, so every screen has real work on it: real Word files dropped in the Inbox
 * and filed into Businesses and Matters, changed paragraph by paragraph by other people, stamped Final
 * (revisions, a correction, one withdrawn), sent out and written in the outward register, inward
 * letters with replies falling due, papers still waiting in the Inbox, a paper left open without a
 * closing note, the Confidential room and the Family Business.
 *
 * Staging only: it runs where the .env says OFFICE_STAGE=staging, or on a laptop in development. It
 * makes its passes with the office's own signing key, as the sign-in does, and never sends one outside
 * this machine. All names, parties and figures are made up.
 */

type Who = 'anand' | 'babu' | 'suresh' | 'kiran' | 'drIyer' | 'msFarah';
type Room = 'working' | 'records' | 'library' | 'confidential';

interface Paper {
  who: Who;
  /** The role to act as, when the person holds several. */
  as?: string;
  matter: string;
  room: Room;
  docType: string;
  title: string;
  party: string;
  refNo?: string;
  summary: string;
  lines: string[];
  /** Later changes, each by someone, to one paragraph. */
  changes?: { who: Who; index: number; text: string; note?: string }[];
  final?: { who: Who; note: string };
  /** After the first Final: one more change and a second stamp. */
  again?: {
    who: Who;
    index: number;
    text: string;
    size: 'revision' | 'correction';
    note: string;
    onWhoseWord?: string;
  };
  went?: { receiver: string; mode: string; takenBy?: string };
  withdraw?: string;
  /** Opened to work on and finished with a note; `left` leaves it open, for Today's "Left open". */
  worked?: { who: Who; note?: string; left?: boolean };
}

const india = (offsetDays = 0) => {
  const at = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);
};

const PAPERS: Paper[] = [
  {
    who: 'babu',
    matter: 'hostel',
    room: 'working',
    docType: 'letter',
    title: 'Renewal of the hostel block lease',
    party: 'Registrar, Sunrise University',
    refNo: 'SET/EST/2026/114',
    summary: 'The Trust renews the hostel block lease for five years from 1 April 2027.',
    lines: [
      'To the Registrar, Sunrise University, Guntur',
      'Sub: Renewal of the lease of the hostel block',
      "The Trust has considered the University's request of 18 November and agrees to renew the lease of the hostel block for five years from 1 April 2027, on the terms below.",
      'The rent is ₹2,20,000 a month, rising 5 % each year on 1 April.',
      'The University keeps the block insured and returns it in the condition it was received, fair wear excepted.',
      "The Trust may end the lease at three months' notice.",
      'For the Chairman,',
    ],
    changes: [
      {
        who: 'suresh',
        index: 3,
        text: 'The rent is ₹2,40,000 a month, rising 5 % each year on 1 April.',
        note: 'Rent as Accounts suggested',
      },
      {
        who: 'anand',
        index: 5,
        text: 'Repairs costing more than ₹50,000 at a time are shared equally, after both sides agree the estimate in writing.',
      },
    ],
    final: { who: 'anand', note: 'Rent ₹2,40,000; repairs shared; early-end clause taken out' },
    went: { receiver: 'Registrar, Sunrise University', mode: 'hand', takenBy: 'Ramesh (peon)' },
    worked: {
      who: 'anand',
      note: 'Changed the rent and the repairs clause as agreed with Accounts.',
    },
  },
  {
    who: 'suresh',
    matter: 'land',
    room: 'working',
    docType: 'letter',
    title: 'Reply to the Collector on the land survey',
    party: 'District Collector, Guntur',
    refNo: 'COL/LND/4471/2026',
    summary: 'Our reply on survey numbers 212 and 213 at Chebrolu, with the title deeds.',
    lines: [
      'To the District Collector, Guntur',
      'Sub: Survey numbers 212 and 213, Chebrolu village — your notice of 2 December 2026',
      'We enclose certified copies of the title deeds and the mutation orders for both survey numbers.',
      'The boundary stones were placed in 2009 in the presence of the Mandal Surveyor.',
      'We request a joint inspection on a date convenient to your office.',
      'For the Chairman,',
    ],
    changes: [
      {
        who: 'babu',
        index: 4,
        text: 'We request a joint inspection on or after 15 December 2026, on a date convenient to your office.',
      },
    ],
    final: { who: 'suresh', note: 'Reply with deeds and mutation orders' },
    went: { receiver: 'Collectorate inward section, Guntur', mode: 'post' },
  },
  {
    who: 'babu',
    matter: 'banking',
    room: 'working',
    docType: 'letter',
    title: 'Request to the bank: second instalment, academic block',
    party: 'Branch Manager, State Bank, Guntur Main',
    refNo: 'SRU/FIN/2026/88',
    summary: 'Asks the bank to release the second instalment of the academic block loan.',
    lines: [
      'To the Branch Manager, State Bank, Guntur Main Branch',
      'Sub: Release of the second instalment — term loan for the academic block',
      'The first floor slab was completed on 28 November 2026, as certified by the project architect.',
      'We request release of the second instalment of ₹3,50,00,000 to the contractor account.',
      'The utilisation certificate for the first instalment is enclosed.',
      'For the Chairman,',
    ],
    final: { who: 'babu', note: 'Request with architect certificate' },
    again: {
      who: 'babu',
      index: 3,
      text: 'We request release of the second instalment of ₹3,25,00,000 to the contractor account.',
      size: 'correction',
      note: 'Amount corrected to the sanctioned figure',
      onWhoseWord: 'Accounts officer',
    },
    went: { receiver: 'State Bank, Guntur Main Branch', mode: 'courier' },
  },
  {
    who: 'suresh',
    matter: 'naac',
    room: 'working',
    docType: 'report',
    title: 'Self-study report: criterion 4, infrastructure',
    party: 'NAAC',
    summary: 'Draft of criterion 4 of the self-study report: classrooms, labs, library, hostel.',
    lines: [
      'Criterion 4 — Infrastructure and learning resources',
      'The campus has 64 classrooms, of which 48 have ICT facilities.',
      'There are 22 laboratories across engineering, pharmacy and sciences.',
      'The central library holds 41,250 volumes and subscribes to 120 journals.',
      'Hostels house 1,180 students in two blocks.',
    ],
    changes: [
      {
        who: 'babu',
        index: 3,
        text: 'The central library holds 43,900 volumes and subscribes to 126 journals.',
        note: 'Figures from the librarian',
      },
    ],
    worked: { who: 'suresh', left: true },
  },
  {
    who: 'anand',
    matter: 'board',
    room: 'working',
    docType: 'minutes',
    title: 'Minutes of the Board of Trustees, 29 November 2026',
    party: 'Board of Trustees',
    summary: 'Board approved the hostel lease, the scholarship fund and the audit firm.',
    lines: [
      'Minutes of the 41st meeting of the Board of Trustees, held on 29 November 2026',
      'Present: the Chairman and six trustees.',
      'Item 1: The renewal of the hostel block lease to the University was approved.',
      'Item 2: A scholarship fund of ₹50,00,000 for students from rural schools was approved.',
      'Item 3: The appointment of the statutory auditors for 2026-27 was confirmed.',
    ],
    final: { who: 'anand', note: 'Minutes as read and confirmed' },
  },
  {
    who: 'anand',
    matter: 'board',
    room: 'working',
    docType: 'notice',
    title: 'Notice of the 42nd Board meeting',
    party: 'Trustees',
    summary: 'Calls the next Board meeting for 20 December 2026.',
    lines: [
      'Notice is given that the 42nd meeting of the Board of Trustees will be held on 20 December 2026 at 11 am.',
      'Agenda: the budget for 2027-28; the new academic block; any other matter with the Chair’s leave.',
    ],
    final: { who: 'anand', note: 'Notice as approved by the Chairman' },
    withdraw: 'Date moved to 22 December; a new notice follows',
  },
  {
    who: 'suresh',
    matter: 'scholarships',
    room: 'working',
    docType: 'note',
    title: 'Scholarship rules for rural students',
    party: 'Scholarship committee',
    summary: 'Draft rules for the ₹50,00,000 fund: who may apply, marks, income limit.',
    lines: [
      'Rules for the rural students scholarship fund',
      'Students from government schools in rural mandals may apply.',
      'They must have at least 75 % in the qualifying examination.',
      'The family income must be under ₹2,50,000 a year.',
      'Each award is up to ₹60,000 a year, renewed on 70 % in each year.',
    ],
    changes: [
      { who: 'anand', index: 3, text: 'The family income must be under ₹3,00,000 a year.' },
    ],
  },
  {
    who: 'babu',
    as: 'confidential_reader',
    matter: 'co',
    room: 'confidential',
    docType: 'note',
    title: 'Note for the Chairman: senior appointments',
    party: 'Chairman',
    summary: 'Confidential note on the shortlist for the Registrar and the Finance Officer.',
    lines: [
      'Confidential — for the Chairman only',
      'Three candidates are shortlisted for the post of Registrar.',
      'Two candidates are shortlisted for the post of Finance Officer.',
      'The selection committee meets on 16 December 2026.',
    ],
  },
  {
    who: 'babu',
    as: 'confidential_reader',
    matter: 'co',
    room: 'confidential',
    docType: 'report',
    title: 'Legal opinion on the land dispute',
    party: 'Senior counsel',
    summary: 'Counsel’s opinion on the Chebrolu land dispute: a strong case on the title.',
    lines: [
      'Privileged and confidential',
      'Counsel is of the view that the Trust holds clear title to survey numbers 212 and 213.',
      'The adverse claim rests on a sale deed of 1987 that was never registered.',
    ],
  },
  {
    who: 'kiran',
    matter: 'family',
    room: 'working',
    docType: 'agreement',
    title: 'Lease of the Guntur family house',
    party: 'Tenant, Brodipet house',
    summary: 'Eleven-month lease of the Brodipet house at ₹45,000 a month.',
    lines: [
      'Lease agreement for the house at Brodipet, Guntur',
      'The lease runs for eleven months from 1 January 2027.',
      'The rent is ₹45,000 a month; the deposit is ₹2,70,000.',
      'The tenant pays the electricity and water charges.',
    ],
    final: { who: 'kiran', note: 'Lease as agreed with the tenant' },
  },
  {
    who: 'kiran',
    matter: 'family',
    room: 'records',
    docType: 'certificate',
    title: 'Property tax receipt 2026-27, Brodipet house',
    party: 'Guntur Municipal Corporation',
    refNo: 'GMC/PT/2026/55821',
    summary: 'Property tax paid for 2026-27.',
    lines: [
      'Guntur Municipal Corporation — property tax receipt',
      'Paid ₹38,640 for 2026-27 on 12 October 2026.',
    ],
  },
  {
    who: 'suresh',
    matter: 'uni',
    room: 'library',
    docType: 'research',
    title: 'Note on hostel occupancy in nearby universities',
    party: 'Research',
    summary: 'Occupancy and rent of hostels at four nearby universities, for the lease talks.',
    lines: [
      'Hostel occupancy and rents at four nearby universities',
      'Occupancy ranges from 82 % to 96 %.',
      'Monthly rents for a block of similar size range from ₹2,10,000 to ₹2,65,000.',
    ],
  },
  {
    who: 'babu',
    matter: 'hostel',
    room: 'working',
    docType: 'dpr',
    title: 'DPR: girls’ hostel block, 400 beds',
    party: 'Project architect',
    summary: 'Detailed project report for a 400-bed girls’ hostel at Chebrolu.',
    lines: [
      'Detailed project report — girls’ hostel block, 400 beds',
      'Site: north side of the Chebrolu campus, 1.8 acres.',
      'Built-up area: 92,000 sq ft over ground and four floors.',
      'Estimated cost: ₹28,40,00,000, including furniture.',
      'Time to build: 18 months from the work order.',
    ],
    changes: [
      {
        who: 'suresh',
        index: 3,
        text: 'Estimated cost: ₹29,10,00,000, including furniture and solar water heaters.',
        note: 'Added solar heaters',
      },
      {
        who: 'anand',
        index: 4,
        text: 'Time to build: 16 months from the work order, in two phases.',
      },
    ],
    worked: { who: 'babu', note: 'Put in the architect’s revised cost and phases.' },
  },
];

/** Inward letters, each with a reply falling due, for Today's "Falls due". */
const INWARD = [
  {
    business: 'uni',
    party: 'District Collector, Guntur',
    subject: 'Notice on the land survey at Chebrolu',
    ref: 'COL/LND/4471/2026',
    since: 4,
    due: 3,
  },
  {
    business: 'uni',
    party: 'NAAC, Bengaluru',
    subject: 'Schedule of the peer team visit',
    ref: 'NAAC/PT/2026/912',
    since: 2,
    due: 9,
  },
  {
    business: 'trust',
    party: 'Income Tax Office, Guntur',
    subject: 'Notice under section 143(2) for 2024-25',
    ref: 'ITO/GNT/143/2209',
    since: 6,
    due: 12,
  },
  {
    business: 'uni',
    party: 'State Bank, Guntur Main',
    subject: 'Sanction letter, revised terms',
    ref: 'SBI/GNT/ADV/3381',
    since: 1,
    due: 20,
  },
  {
    business: 'co',
    party: 'Department of Higher Education',
    subject: 'Call for the annual return',
    ref: 'DHE/AR/2026/77',
    since: 3,
    due: 26,
  },
  {
    business: 'trust',
    party: 'Fire Services, Guntur',
    subject: 'Renewal of the fire NOC for the hostels',
    ref: 'FS/NOC/2026/118',
    since: 8,
    due: 6,
  },
];

/** Files dropped and not yet filed: what the Inbox shows. */
const WAITING: { who: Who; name: string; lines: string[]; private?: boolean }[] = [
  {
    who: 'babu',
    name: 'Electricity bill November.docx',
    lines: [
      'APSPDCL — electricity bill, November 2026',
      'Amount due ₹4,82,310 by 18 December 2026.',
    ],
  },
  {
    who: 'suresh',
    name: 'Quotation for CCTV.docx',
    lines: ['Quotation: 64 CCTV cameras for the hostels', 'Total ₹12,40,000 with installation.'],
  },
  {
    who: 'babu',
    name: 'Invitation - convocation.docx',
    lines: ['Invitation to the 12th convocation', 'Saturday 10 January 2027, 10 am.'],
  },
  {
    who: 'kiran',
    name: 'Family insurance renewal.docx',
    lines: ['Health insurance renewal notice', 'Premium ₹1,18,400 due 31 December 2026.'],
    private: true,
  },
  {
    who: 'suresh',
    name: 'Letter from the alumni association.docx',
    lines: ['From the alumni association', 'Request to name the new library reading hall.'],
  },
];

async function main(): Promise<void> {
  loadEnv();
  const env = process.env;
  const config = loadConfig(env);
  const onStaging = env.OFFICE_STAGE === 'staging';
  if (!onStaging && config.nodeEnv === 'production') {
    throw new Error('This plays made-up work. It runs only on staging (OFFICE_STAGE=staging).');
  }
  const keyPath = env.SIGNIN_PRIVATE_KEY_PATH ?? 'keys/dev-private.pem';
  const key: KeyObject = createPrivateKey(readFileSync(keyPath));
  const base = `http://127.0.0.1:${config.port}`;

  const people: Record<Who, string> = {
    anand: PERSON.anand.id,
    babu: PERSON.babu.id,
    suresh: PERSON.suresh.id,
    kiran: PERSON.kiran.id,
    drIyer: PERSON.drIyer.id,
    msFarah: PERSON.msFarah.id,
  };
  const roleOf = new Map<string, string>();
  const passOf = (who: Who) =>
    mintPass(
      key,
      {
        userId: people[who],
        orgId: CAMPUS.aMain.orgId,
        campusId: CAMPUS.aMain.id,
        campusScope: 'SINGLE',
      },
      { moduleId: config.auth.moduleId, now: new Date(), minutes: 30 },
    );

  async function call<T>(
    who: Who,
    method: string,
    path: string,
    body?: unknown,
    as?: string,
    raw?: Buffer,
  ): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${passOf(who)}` };
    const role = roleOf.get(`${who}:${as ?? ''}`);
    if (role !== undefined) headers['x-office-role'] = role;
    if (raw !== undefined) headers['Content-Type'] = 'application/octet-stream';
    else if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers,
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${who} ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
    return (text === '' ? null : JSON.parse(text)) as T;
  }

  // Before a stamp, the person who marks it Final accepts the suggestions they have read, as the paper
  // screen asks: a stamp with suggestions still open would carry the paper as it was before them.
  async function acceptAll(who: Who, id: string): Promise<void> {
    const look = await call<{ openChanges?: number }>(who, 'GET', `/documents/${id}/preview`);
    if ((look.openChanges ?? 0) > 0) {
      await call(who, 'POST', `/documents/${id}/accept-changes`, { seen: look.openChanges });
    }
  }

  // Each person's roles, so every act is stamped with the role it is done as.
  for (const who of Object.keys(people) as Who[]) {
    const me = await call<{
      roles: { assignmentId: string; role: string; businessId: string | null }[];
    }>(who, 'GET', '/me');
    const usual = me.roles.find((r) => r.businessId === null) ?? me.roles[0];
    if (usual !== undefined) roleOf.set(`${who}:`, usual.assignmentId);
    for (const r of me.roles) roleOf.set(`${who}:${r.role}`, r.assignmentId);
  }
  // Kiran works only in the Family Business.
  const kiranFamily = [...roleOf.entries()].find(([k]) => k.startsWith('kiran:'));
  if (kiranFamily !== undefined) roleOf.set('kiran:', kiranFamily[1]);

  // `npm run staging:more` (7 Dec): only the part that fills the rest, on a staging already filled.
  if (process.argv.includes('--rest-only')) {
    console.log(await fillTheRest(call, config, {}));
    return;
  }

  // The Matters the story needs, made by the records owner (or the Business's General Matter).
  const matters: Record<string, string> = {
    uni: MATTER.uniGeneral.id,
    hostel: MATTER.hostelDpr.id,
    banking: MATTER.banking.id,
    trust: MATTER.trustGeneral.id,
    co: MATTER.coGeneral.id,
    family: MATTER.familyGeneral.id,
  };
  for (const [key, business, title] of [
    ['land', BUSINESS.uni.id, 'Land survey — Chebrolu'],
    ['naac', BUSINESS.uni.id, 'NAAC accreditation 2027'],
    ['board', BUSINESS.trust.id, 'Board of Trustees'],
    ['scholarships', BUSINESS.trust.id, 'Rural scholarship fund'],
  ] as const) {
    try {
      const made = await call<{ id: string }>('anand', 'POST', `/businesses/${business}/matters`, {
        title,
        kind: 'project',
      });
      matters[key] = made.id;
    } catch (err) {
      console.log(
        `  (Matter "${title}" not made: ${(err as Error).message.slice(0, 80)}; its papers go to General)`,
      );
      matters[key] = business === BUSINESS.trust.id ? MATTER.trustGeneral.id : MATTER.uniGeneral.id;
    }
  }

  let papers = 0;
  let finals = 0;
  let sent = 0;
  for (const p of PAPERS) {
    const arrival = await call<{ id: string }>(
      p.who,
      'POST',
      `/inbox/files?name=${encodeURIComponent(`${p.title}.docx`)}`,
      undefined,
      undefined,
      makeDocx(p.lines),
    );
    const filing = {
      matterId: matters[p.matter],
      room: p.room,
      title: p.title,
      docType: p.docType,
      party: p.party,
      docDate: india(-3),
      refNo: p.refNo ?? null,
      summary: p.summary,
    };
    // Filed in the usual role; a room that needs another (the Confidential room) in that one.
    const doc = await call<{ id: string }>(
      p.who,
      'POST',
      `/inbox/${arrival.id}/file`,
      filing,
    ).catch((err: unknown) => {
      if (p.as === undefined) throw err;
      return call<{ id: string }>(p.who, 'POST', `/inbox/${arrival.id}/file`, filing, p.as);
    });
    papers += 1;
    const text = [...p.lines];
    if (p.worked !== undefined)
      await call(p.worked.who, 'POST', `/documents/${doc.id}/open-edit`, {});
    for (const change of p.changes ?? []) {
      await call(change.who, 'POST', `/documents/${doc.id}/paragraphs`, {
        op: 'replace',
        index: change.index,
        expected: text[change.index] ?? '',
        text: change.text,
        ...(change.note === undefined ? {} : { note: change.note }),
      });
      text[change.index] = change.text;
    }
    if (p.worked !== undefined && p.worked.left !== true) {
      await call(p.worked.who, 'POST', `/documents/${doc.id}/close-edit`, {
        note: p.worked.note ?? 'Worked on it.',
      });
    }
    if (p.final === undefined) continue;
    await acceptAll(p.final.who, doc.id);
    let stamped = await call<{ revision: { id: string } }>(
      p.final.who,
      'POST',
      `/documents/${doc.id}/stamp`,
      {
        size: 'revision',
        changeNote: p.final.note,
      },
    );
    finals += 1;
    if (p.withdraw !== undefined) {
      await call(p.final.who, 'POST', `/revisions/${stamped.revision.id}/withdraw`, {
        reason: p.withdraw,
      });
      continue;
    }
    if (p.again !== undefined) {
      await call(p.again.who, 'POST', `/documents/${doc.id}/paragraphs`, {
        op: 'replace',
        index: p.again.index,
        expected: text[p.again.index] ?? '',
        text: p.again.text,
      });
      await acceptAll(p.again.who, doc.id);
      stamped = await call(p.again.who, 'POST', `/documents/${doc.id}/stamp`, {
        size: p.again.size,
        changeNote: p.again.note,
        onWhoseWord: p.again.onWhoseWord ?? null,
      });
      finals += 1;
    }
    if (p.went !== undefined) {
      await call(p.final.who, 'POST', `/revisions/${stamped.revision.id}/went`, {
        receiver: p.went.receiver,
        sentOn: india(0),
        mode: p.went.mode,
        takenBy: p.went.takenBy ?? null,
      });
      sent += 1;
    }
  }

  // The everyday run of the office: 60 more papers with real files, spread over the Businesses and the
  // staff, each changed once by another person, and every second one stamped Final.
  const KINDS = [
    ['bill', 'Bill', 'Vendor'],
    ['letter', 'Reply', 'Department'],
    ['notice', 'Circular', 'Staff'],
    ['order', 'Office order', 'Staff'],
    ['report', 'Monthly report', 'Board'],
  ] as const;
  const PLACES = ['uni', 'banking', 'trust', 'co', 'naac', 'board', 'hostel', 'land'];
  const STAFF: Who[] = ['babu', 'suresh', 'anand'];
  for (let n = 1; n <= 60; n += 1) {
    const [docType, word, party] = KINDS[n % KINDS.length] ?? KINDS[0];
    const who = STAFF[n % STAFF.length] ?? 'babu';
    const next = STAFF[(n + 1) % STAFF.length] ?? 'suresh';
    const title = `${word} ${n} — ${['November', 'December'][n % 2]} 2026`;
    const lines = [
      `${word} no. ${n} of 2026-27`,
      `To the ${party.toLowerCase()} concerned`,
      `This concerns item ${n} of the office list for ${['November', 'December'][n % 2]}.`,
      `The amount involved is ₹${(12_500 * n).toLocaleString('en-IN')}.`,
      'Please acknowledge receipt.',
    ];
    const arrival = await call<{ id: string }>(
      who,
      'POST',
      `/inbox/files?name=${encodeURIComponent(`${title}.docx`)}`,
      undefined,
      undefined,
      makeDocx(lines),
    );
    const doc = await call<{ id: string }>(who, 'POST', `/inbox/${arrival.id}/file`, {
      matterId: matters[PLACES[n % PLACES.length] ?? 'uni'],
      room: 'working',
      title,
      docType,
      party: `${party} ${n}`,
      docDate: india(-(n % 14)),
      refNo: `OFF/${n}/2026`,
      summary: `${word} on item ${n}, ₹${(12_500 * n).toLocaleString('en-IN')}.`,
    });
    papers += 1;
    await call(next, 'POST', `/documents/${doc.id}/paragraphs`, {
      op: 'replace',
      index: 4,
      expected: 'Please acknowledge receipt.',
      text: 'Please acknowledge receipt within seven days.',
    });
    if (n % 2 === 0) {
      await acceptAll(next, doc.id);
      await call(next, 'POST', `/documents/${doc.id}/stamp`, {
        size: 'revision',
        changeNote: 'Ready to go',
      });
      finals += 1;
    }
  }

  const businessOf: Record<string, string> = {
    uni: BUSINESS.uni.id,
    trust: BUSINESS.trust.id,
    co: BUSINESS.co.id,
  };
  for (const line of INWARD) {
    await call('babu', 'POST', '/register', {
      direction: 'inward',
      businessId: businessOf[line.business],
      entryDate: india(-line.since),
      party: line.party,
      subject: line.subject,
      mode: 'post',
      theirRef: line.ref,
      dueDate: india(line.due),
    });
  }

  for (const file of WAITING) {
    await call(
      file.who,
      'POST',
      `/inbox/files?name=${encodeURIComponent(file.name)}&private=${file.private === true ? 'true' : 'false'}`,
      undefined,
      undefined,
      makeDocx(file.lines),
    );
  }

  // The Chairman reads two papers, so "who read it" has a line.
  const look = await call<{ rows: { id: string }[] }>(
    'drIyer',
    'GET',
    '/search?q=hostel%20lease&page=1',
  );
  for (const row of look.rows.slice(0, 2)) await call('drIyer', 'GET', `/documents/${row.id}`);

  const more = await fillTheRest(call, config, matters);

  console.log(
    `The working fortnight is played: ${papers} papers with real files (${finals} stamps, ${sent} sent out, one withdrawn), ` +
      `${INWARD.length} inward letters with replies falling due, ${WAITING.length} files waiting in the Inbox, ` +
      'Confidential and Family papers, and one paper left open without a closing note. ' +
      more,
  );
}

type Call = <T>(
  who: Who,
  method: string,
  path: string,
  body?: unknown,
  as?: string,
  raw?: Buffer,
) => Promise<T>;

/** A Word letterhead: the office's name at the top, the letter's place in the middle, a line at the foot. */
function letterhead(top: string, foot: string): Buffer {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const out: Record<string, Buffer | string> = {};
  for (const [name, content] of readZip(makeDocx(['x']), () => true)) out[name] = content;
  out['word/document.xml'] =
    `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>${top}</w:t></w:r></w:p>` +
    `<w:p><w:r><w:t>{{letter}}</w:t></w:r></w:p><w:p><w:r><w:t>${foot}</w:t></w:r></w:p>` +
    `<w:sectPr><w:pgMar w:top="2000" w:left="1440" w:right="1440" w:bottom="1440"/></w:sectPr></w:body></w:document>`;
  return makeZip(out);
}

/** Made-up mail for the practice mailbox: what came in and what went out over three weeks. */
const MAIL: {
  from: string;
  to: string;
  subject: string;
  body: string;
  days: number;
  sent?: true;
}[] = [
  {
    from: 'collector.guntur@example.gov.in',
    to: 'office.desk@example.org',
    subject: 'Land survey of Chebrolu: site visit on Thursday',
    body: 'The surveyor will visit the Chebrolu site on Thursday at 11. Please keep the 1998 sale deed ready.',
    days: 1,
  },
  {
    from: 'office.desk@example.org',
    to: 'collector.guntur@example.gov.in',
    subject: 'Re: Land survey of Chebrolu: site visit on Thursday',
    body: 'Thank you. Our records officer will meet the surveyor with the sale deed.',
    days: 1,
    sent: true,
  },
  {
    from: 'naac.coordinator@example.org',
    to: 'office.desk@example.org',
    subject: 'NAAC: self-study report, last date 20 December',
    body: 'The self-study report must be uploaded by 20 December. Criterion 3 is still incomplete.',
    days: 2,
  },
  {
    from: 'manager.tenali@example-bank.in',
    to: 'office.desk@example.org',
    subject: 'Loan file: two signatures missing on page 4',
    body: 'Two signatures are missing on page 4 of the hostel loan agreement. Please send the signed page.',
    days: 3,
  },
  {
    from: 'office.desk@example.org',
    to: 'manager.tenali@example-bank.in',
    subject: 'Re: Loan file: two signatures missing on page 4',
    body: 'The signed page goes to you by hand tomorrow with Ramesh.',
    days: 3,
    sent: true,
  },
  {
    from: 'fire.officer@example.gov.in',
    to: 'office.desk@example.org',
    subject: 'Fire NOC renewal for the hostels',
    body: 'Renewal of the fire NOC needs the inspection report and the refill receipts of the extinguishers.',
    days: 4,
  },
  {
    from: 'secretary@example-trust.org',
    to: 'office.desk@example.org',
    subject: 'Board of Trustees: date for the December meeting',
    body: 'The trustees propose 18 December at 4 pm. Please confirm the Chairman is free.',
    days: 5,
  },
  {
    from: 'office.desk@example.org',
    to: 'secretary@example-trust.org',
    subject: 'Re: Board of Trustees: date for the December meeting',
    body: 'The Chairman is free on 18 December at 4 pm. The agenda follows.',
    days: 5,
    sent: true,
  },
  {
    from: 'accounts@example-builders.in',
    to: 'office.desk@example.org',
    subject: 'Hostel block: running bill 7',
    body: 'Running bill 7 for the hostel block is attached for approval. Amount ₹18,40,000.',
    days: 6,
  },
  {
    from: 'principal@example-college.edu',
    to: 'office.desk@example.org',
    subject: 'Rural scholarship: 42 applications received',
    body: '42 applications came in for the rural scholarship. The committee meets on Monday.',
    days: 7,
  },
  {
    from: 'auditor@example-ca.in',
    to: 'office.desk@example.org',
    subject: 'Statutory audit: list of papers needed',
    body: 'Please keep the lease deeds, the loan sanction letters and the trust deed ready for the audit.',
    days: 8,
  },
  {
    from: 'office.desk@example.org',
    to: 'auditor@example-ca.in',
    subject: 'Re: Statutory audit: list of papers needed',
    body: 'The papers will be ready in the records room from Wednesday.',
    days: 8,
    sent: true,
  },
  {
    from: 'newsletter@example-edu-news.com',
    to: 'office.desk@example.org',
    subject: 'This week in higher education',
    body: 'Our weekly digest of higher education news.',
    days: 9,
  },
  {
    from: 'registrar@example-university.edu',
    to: 'office.desk@example.org',
    subject: 'Affiliation renewal: inspection team',
    body: 'The inspection team for affiliation renewal visits in the first week of January.',
    days: 10,
  },
  {
    from: 'municipal.office@example.gov.in',
    to: 'office.desk@example.org',
    subject: 'Property tax: second half-year notice',
    body: 'The second half-year property tax for the hostel land is due by 31 December.',
    days: 11,
  },
  {
    from: 'office.desk@example.org',
    to: 'municipal.office@example.gov.in',
    subject: 'Re: Property tax: second half-year notice',
    body: 'The tax will be paid this week. Please share the challan number.',
    days: 11,
    sent: true,
  },
  {
    from: 'insurance@example-insure.in',
    to: 'office.desk@example.org',
    subject: 'Family house insurance: renewal due',
    body: 'The insurance of the Guntur family house is due for renewal on 2 January.',
    days: 12,
  },
  {
    from: 'architect@example-design.in',
    to: 'office.desk@example.org',
    subject: 'Library extension: revised drawings',
    body: "The revised drawings of the library extension follow the trustees' comments.",
    days: 13,
  },
  {
    from: 'office.desk@example.org',
    to: 'architect@example-design.in',
    subject: 'Re: Library extension: revised drawings',
    body: 'The Chairman will see the drawings on Friday.',
    days: 13,
    sent: true,
  },
  {
    from: 'hr@example-college.edu',
    to: 'office.desk@example.org',
    subject: 'Staff selection committee: names',
    body: 'Please send the names for the staff selection committee by Friday.',
    days: 15,
  },
  {
    from: 'electricity@example-power.in',
    to: 'office.desk@example.org',
    subject: 'Hostel meter: load increase approved',
    body: 'The load increase for the hostel meter is approved from 1 January.',
    days: 17,
  },
  {
    from: 'office.desk@example.org',
    to: 'electricity@example-power.in',
    subject: 'Re: Hostel meter: load increase approved',
    body: 'Thank you. We will pay the additional deposit by the 20th.',
    days: 17,
    sent: true,
  },
  {
    from: 'collector.guntur@example.gov.in',
    to: 'office.desk@example.org',
    subject: 'Chebrolu land: survey number to be confirmed',
    body: 'Please confirm the survey number of the Chebrolu land as in your records.',
    days: 19,
  },
  {
    from: 'alumni@example-college.edu',
    to: 'office.desk@example.org',
    subject: 'Alumni meet: Chairman invited',
    body: 'The alumni association invites the Chairman to the meet on 28 December.',
    days: 21,
  },
];

/**
 * The screens the fortnight leaves empty, filled too (7 Dec, Sri: "seeded data across the project"):
 * people's made-up email addresses, two letterheads, an AI app the admin allows and Babu connects, a
 * practice mailbox with three weeks of made-up mail, old files waiting in Legacy, and recent Family work.
 */
async function fillTheRest(
  call: Call,
  config: ReturnType<typeof loadConfig>,
  matters: Record<string, string>,
): Promise<string> {
  // Made-up addresses, so People and roles shows how to reach each person.
  const people = await call<{ rows: { id: string; name: string; email: string | null }[] }>(
    'msFarah',
    'GET',
    '/people?pageSize=100',
  );
  for (const person of people.rows) {
    if (person.email !== null) continue;
    const local = person.name
      .toLowerCase()
      .replace(/^(dr|ms|mr|mrs) /, '')
      .replace(/[^a-z]+/g, '.');
    await call('msFarah', 'PATCH', `/people/${person.id}`, { email: `${local}@example.org` });
  }

  const heads = await call<{ rows: { name: string }[] }>('anand', 'GET', '/letterheads');
  if (heads.rows.length === 0) {
    await call(
      'anand',
      'POST',
      `/letterheads?name=${encodeURIComponent('Chairman’s Office')}&file=office.docx`,
      undefined,
      undefined,
      letterhead('MADE-UP CHAIRMAN’S OFFICE, GUNTUR', 'Made-up office road, Guntur 522001'),
    );
    await call(
      'anand',
      'POST',
      `/letterheads?name=${encodeURIComponent('Sunrise Educational Trust')}&file=trust.docx`,
      undefined,
      undefined,
      letterhead('MADE-UP SUNRISE EDUCATIONAL TRUST', 'Regd. office: made-up street, Tenali'),
    );
  }

  // Each part looks first, so running it again adds nothing twice.
  const apps = await call<{ apps?: { id: string; clientKey: string }[] }>(
    'msFarah',
    'GET',
    '/ai/apps',
  );
  const app =
    apps.apps?.find((each) => each.clientKey === 'claude-desktop') ??
    (await call<{ id: string }>('msFarah', 'POST', '/ai/apps', {
      clientKey: 'claude-desktop',
      name: 'Claude Desktop',
    }));
  await call('babu', 'POST', '/ai/connections', { appId: app.id });

  const boxes = await call<{ rows?: { id: string; address: string }[] }>(
    'babu',
    'GET',
    '/mailboxes',
  );
  const box =
    boxes.rows?.find((each) => each.address === 'office.desk@example.org') ??
    (await call<{ id: string }>('babu', 'POST', '/mailboxes', {
      address: 'office.desk@example.org',
      provider: 'standin',
      visibility: 'office',
      startDate: india(-30),
    }));
  const db = connectAsAdmin(loadDbAdminSettings(process.env));
  let mails = 0;
  try {
    await db.transaction(async (trx) => {
      await setScope(trx, {
        orgId: CAMPUS.aMain.orgId,
        campusId: CAMPUS.aMain.id,
        campusScope: 'SINGLE',
        allowedCampuses: [],
      });
      const row = await trx
        .withSchema('office')
        .table('mailboxes')
        .where('id', box.id)
        .first<MailboxRow>();
      const now = new Date();
      const got = await ingestMailboxMessages(
        trx,
        row,
        MAIL.map((m, at) => ({
          internetMessageId: `<staging-${at}@example.org>`,
          subject: m.subject,
          sender: m.from,
          recipients: m.to,
          folder: m.sent === true ? 'sent' : 'inbox',
          sentAt: new Date(now.getTime() - m.days * 86_400_000 - at * 600_000),
          bodyText: m.body,
        })),
        now,
      );
      mails = got.imported;
    });
  } finally {
    await db.destroy();
  }

  // Old folders copied into Legacy, the way the office brings in what it kept before the app.
  let old = 0;
  if (config.vault.kind === 'standin') {
    const vault = standinVaults(path.resolve(process.cwd(), config.vault.dir)).of({
      orgId: CAMPUS.aMain.orgId,
      campusId: CAMPUS.aMain.id,
    });
    const OLD: [string, string, string[]][] = [
      [
        'SRU/2019 Hostel',
        'Hostel tender notice 2019.docx',
        ['Tender notice for the hostel block, 2019.', 'Last date: 15 March 2019.'],
      ],
      [
        'SRU/2019 Hostel',
        'Hostel tender comparison.docx',
        ['Comparison of three tenders.', 'Lowest: made-up builders, ₹4.2 crore.'],
      ],
      [
        'SET/2020 Scholarships',
        'Scholarship rules 2020.docx',
        ['Rules of the rural scholarship, 2020 edition.'],
      ],
      [
        'SET/2020 Scholarships',
        'Selected students 2020.docx',
        ['List of 30 made-up students selected in 2020.'],
      ],
      [
        'CO/2018 Letters',
        'Letter to the Collector 2018.docx',
        ['To the District Collector, Guntur.', 'Sub: land records of Chebrolu.'],
      ],
      [
        'CO/2018 Letters',
        'Reply from the bank 2018.docx',
        ['From the made-up bank, Tenali.', 'Sub: hostel loan sanction.'],
      ],
      ['Old scans', 'Trust deed 1994 (typed copy).docx', ['Typed copy of the trust deed of 1994.']],
    ];
    for (const [folder, name, lines] of OLD) {
      if ((await vault.find({ room: 'legacy', folder, name })) !== undefined) continue;
      await vault.put({ room: 'legacy', folder, name }, makeDocx(lines), new Date());
      old += 1;
    }
    await call('anand', 'POST', '/legacy/look', { businessId: BUSINESS.co.id });
  }

  // Kiran's own week in the Family Business, so his Today has something on it.
  const family = [
    {
      party: 'Made-up Insurance Co',
      subject: 'Family house insurance renewal',
      ref: 'POL/77812',
      due: 4,
    },
    {
      party: 'Made-up Municipal Office',
      subject: 'Family house property tax',
      ref: 'PT/2026/551',
      due: 9,
    },
  ];
  for (const line of family) {
    const there = await call<{ total: number }>(
      'kiran',
      'GET',
      `/register?q=${encodeURIComponent(line.ref)}`,
    );
    if (there.total > 0) continue;
    await call('kiran', 'POST', '/register', {
      direction: 'inward',
      businessId: BUSINESS.family.id,
      entryDate: india(-1),
      party: line.party,
      subject: line.subject,
      mode: 'post',
      theirRef: line.ref,
      dueDate: india(line.due),
    });
  }
  void matters;
  return `Also, added where missing: email addresses, letterheads, the AI app, ${mails} new mails in the practice mailbox, ${old} new old files in Legacy, and Kiran's Family week.`;
}

run(main);
