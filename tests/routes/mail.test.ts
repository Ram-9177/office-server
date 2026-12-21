import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { office } from '../support/office';
import { clockAt } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

let babuBoxId: string;
let anandBoxId: string;
let chairmanBoxId: string;
let firstMailId: string;
let chairmanMailId: string;
let stampedDocId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('mailboxes and ingested office mail', () => {
  it('connects own mailbox and refuses chairman visibility for non-chairman staff', async () => {
    const refused = await as(PERSON.babu).post('/mailboxes', {
      address: 'secret-chairman@example.edu',
      provider: 'standin',
      visibility: 'chairman',
      startDate: '2026-11-01',
    });
    expect(refused.status).toBe(403);

    const babu = await as(PERSON.babu).post('/mailboxes', {
      address: 'babu@chairmansoffice.edu',
      provider: 'standin',
      visibility: 'office',
      startDate: '2026-11-01',
    });
    expect(babu.status).toBe(201);
    babuBoxId = (babu.body as { id: string }).id;

    const anand = await as(PERSON.anand).post('/mailboxes', {
      address: 'anand@chairmansoffice.edu',
      provider: 'standin',
      visibility: 'office',
      startDate: '2026-11-01',
    });
    expect(anand.status).toBe(201);
    anandBoxId = (anand.body as { id: string }).id;

    const chair = await as(PERSON.drIyer).post('/mailboxes', {
      address: 'chairman@chairmansoffice.edu',
      provider: 'standin',
      visibility: 'chairman',
      startDate: '2026-11-01',
    });
    expect(chair.status).toBe(201);
    chairmanBoxId = (chair.body as { id: string }).id;
  });

  it('skips Personal folder, pre-startDate, newsletters, and deduplicates by internetMessageId', async () => {
    const syncBabu = await as(PERSON.babu).post(`/mailboxes/${babuBoxId}/sync`, {
      messages: [
        {
          internetMessageId: '<personal-1@example.com>',
          subject: 'Private family leave',
          sender: 'home@example.com',
          recipients: 'babu@chairmansoffice.edu',
          folder: 'Personal',
          sentAt: '2026-11-05T10:00:00Z',
          bodyText: 'Strictly private message.',
        },
        {
          internetMessageId: '<old-1@example.com>',
          subject: 'Old message before start date',
          sender: 'old@example.com',
          recipients: 'babu@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-10-15T10:00:00Z',
          bodyText: 'Before the start date.',
        },
        {
          internetMessageId: '<news-1@example.com>',
          subject: 'Weekly Newsletter',
          sender: 'noreply@digest.example.com',
          recipients: 'babu@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-11-05T10:00:00Z',
          bodyText: 'Click here to Unsubscribe from this mailing list.',
        },
        {
          internetMessageId: '<ugc-notice@example.edu>',
          subject: 'UGC hostel grant approval letter',
          sender: 'grants@ugc.example.edu',
          recipients: 'babu@chairmansoffice.edu, anand@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-11-06T09:00:00Z',
          bodyText: 'Please find approved hostel grant schedule enclosed.',
          attachments: [
            {
              name: 'grant-note.txt',
              ext: 'txt',
              contentBase64: Buffer.from('UGC sanction memo').toString('base64'),
            },
          ],
        },
      ],
    });
    expect(syncBabu.status).toBe(200);
    expect(syncBabu.body).toMatchObject({
      imported: 1,
      deduplicated: 0,
    });

    // Anand syncs the same email thread -> deduplicated into mailboxCount = 2.
    const syncAnand = await as(PERSON.anand).post(`/mailboxes/${anandBoxId}/sync`, {
      messages: [
        {
          internetMessageId: '<ugc-notice@example.edu>',
          subject: 'UGC hostel grant approval letter',
          sender: 'grants@ugc.example.edu',
          recipients: 'babu@chairmansoffice.edu, anand@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-11-06T09:00:00Z',
          bodyText: 'Please find approved hostel grant schedule enclosed.',
        },
      ],
    });
    expect(syncAnand.status).toBe(200);
    expect(syncAnand.body).toMatchObject({
      imported: 0,
      deduplicated: 1,
    });

    const list = await as(PERSON.babu).get('/mail');
    expect(list.status).toBe(200);
    const body = list.body as {
      total: number;
      rows: { id: string; subject: string; mailboxCount: number }[];
    };
    expect(body.total).toBe(1);
    expect(body.rows[0]!.subject).toBe('UGC hostel grant approval letter');
    expect(body.rows[0]!.mailboxCount).toBe(2);
    firstMailId = body.rows[0]!.id;

    // Cross-org isolation (Ravi in Organisation B sees zero mailboxes and zero emails).
    const raviMail = await as(PERSON.ravi).get('/mail');
    expect(raviMail.status).toBe(200);
    expect((raviMail.body as { total: number }).total).toBe(0);
  });

  it("hides Chairman's mailbox emails from ordinary staff while keeping them visible to Chairman", async () => {
    const syncChair = await as(PERSON.drIyer).post(`/mailboxes/${chairmanBoxId}/sync`, {
      messages: [
        {
          internetMessageId: '<chair-board@example.edu>',
          subject: 'Board remuneration review',
          sender: 'trustee@board.example.edu',
          recipients: 'chairman@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-11-07T11:00:00Z',
          bodyText: 'Confidential board briefing for Chairman eyes.',
        },
      ],
    });
    expect(syncChair.status).toBe(200);
    expect(syncChair.body).toMatchObject({ imported: 1 });

    const staffList = await as(PERSON.babu).get('/mail');
    expect(staffList.status).toBe(200);
    expect((staffList.body as { total: number }).total).toBe(1);

    const chairList = await as(PERSON.drIyer).get('/mail');
    expect(chairList.status).toBe(200);
    const chairRows = (chairList.body as { rows: { id: string; visibility: string }[] }).rows;
    expect(chairRows.length).toBe(2);
    const chMail = chairRows.find((r) => r.visibility === 'chairman');
    expect(chMail).toBeDefined();
    chairmanMailId = chMail!.id;
  });

  it('allows only an owner to hide an email and excludes hidden mails from lists', async () => {
    const notOwnerPerm = await as(PERSON.msFarah).post(`/mail/${firstMailId}/hide`);
    expect(notOwnerPerm.status).toBe(403);

    // Sync an email into Anand's mailbox only and verify Babu (who also has office.mail.hide) gets 403 NOT_YOURS.
    await as(PERSON.anand).post(`/mailboxes/${anandBoxId}/sync`, {
      messages: [
        {
          internetMessageId: '<anand-private-sync@example.edu>',
          subject: 'Anand supplier quote follow-up',
          sender: 'vendor@example.com',
          recipients: 'anand@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-11-08T10:00:00Z',
          bodyText: 'Quote enclosed.',
        },
      ],
    });
    const listBefore = await as(PERSON.anand).get('/mail?q=supplier%20quote');
    const anandOnlyId = (listBefore.body as { rows: { id: string }[] }).rows[0]!.id;
    const babuHide = await as(PERSON.babu).post(`/mail/${anandOnlyId}/hide`);
    expect(babuHide.status).toBe(403);
    expect((babuHide.body as { code: string }).code).toBe('NOT_YOURS');

    // Confirm chairman mail cannot be filed by ordinary staff.
    const fileChairRefused = await as(PERSON.babu).post(`/mail/${chairmanMailId}/file`, {
      matterId: MATTER.hostelDpr.id,
      room: 'working',
      docType: 'letter',
      title: 'Board briefing',
    });
    expect(fileChairRefused.status).toBe(404);

    // Search sees office mail before hiding.
    const found = await as(PERSON.babu).get('/search?q=hostel%20grant');
    expect(found.status).toBe(200);
    expect((found.body as { mail: { total: number } }).mail.total).toBe(1);

    // File the office email into a Matter.
    const filed = await as(PERSON.babu).post(`/mail/${firstMailId}/file`, {
      matterId: MATTER.hostelDpr.id,
      room: 'records',
      docType: 'letter',
      title: 'UGC hostel grant approval mail',
    });
    expect(filed.status).toBe(201);
    expect((filed.body as { origin: string }).origin).toBe('mail');

    // Duplicate file is refused cleanly.
    const refield = await as(PERSON.babu).post(`/mail/${firstMailId}/file`, {
      matterId: MATTER.hostelDpr.id,
      room: 'working',
      docType: 'letter',
      title: 'Another copy',
    });
    expect(refield.status).toBe(409);

    // Owner Anand can hide the email.
    const hidden = await as(PERSON.anand).post(`/mail/${firstMailId}/hide`);
    expect(hidden.status).toBe(200);
    expect(hidden.body).toEqual({ id: firstMailId, hidden: true });

    const afterHide = await as(PERSON.babu).get('/mail');
    expect((afterHide.body as { total: number }).total).toBe(1);

    // Hidden email is also hidden from search results.
    const searchAfter = await as(PERSON.babu).get('/search?q=hostel%20grant');
    expect((searchAfter.body as { mail: { total: number } }).mail.total).toBe(0);
  });

  it('auto-fills the outward register when a stamped Final paper is emailed, and notices unstamped drafts sent outside', async () => {
    // 1. Stamped Final paper in Working (stamped into Records).
    const stampedBytes = Buffer.from('FINAL STAMPED OUTWARD SANCTION ORDER 2026-12', 'utf8');
    const upFinal = await as(PERSON.babu).drop('Sanction Order.txt', stampedBytes);
    const filedFinal = await as(PERSON.babu).post(
      `/inbox/${(upFinal.body as { id: string }).id}/file`,
      {
        matterId: MATTER.hostelDpr.id,
        room: 'working',
        docType: 'order',
        title: 'Hostel sanction order',
      },
    );
    expect(filedFinal.status).toBe(201);
    stampedDocId = (filedFinal.body as { id: string }).id;
    const stamped = await as(PERSON.anand).post(`/documents/${stampedDocId}/stamp`, {
      size: 'revision',
      changeNote: 'Approved sanction order',
    });
    expect(stamped.status).toBe(201);

    // 2. Unstamped Working draft.
    const draftBytes = Buffer.from('INTERNAL WORKING DRAFT OF AFFILIATION LETTER V1', 'utf8');
    const upDraft = await as(PERSON.babu).drop('Working Draft.txt', draftBytes);
    const filedDraft = await as(PERSON.babu).post(
      `/inbox/${(upDraft.body as { id: string }).id}/file`,
      {
        matterId: MATTER.hostelDpr.id,
        room: 'working',
        docType: 'letter',
        title: 'Affiliation request memo',
      },
    );
    expect(filedDraft.status).toBe(201);
    const draftDocId = (filedDraft.body as { id: string }).id;

    // 3. Sent-folder sync attaches both files.
    const sentSync = await as(PERSON.babu).post(`/mailboxes/${babuBoxId}/sync`, {
      messages: [
        {
          internetMessageId: '<sent-outward-1@example.edu>',
          subject: 'Sanction Order & Draft',
          sender: 'babu@chairmansoffice.edu',
          recipients: 'director@ministry.gov.in',
          folder: 'Sent Items',
          sentAt: '2026-11-10T12:00:00Z',
          bodyText: 'Sending final order and working attachment.',
          attachments: [
            {
              name: 'Sanction Order.txt',
              ext: 'txt',
              contentBase64: stampedBytes.toString('base64'),
            },
            {
              name: 'Working Draft.txt',
              ext: 'txt',
              contentBase64: draftBytes.toString('base64'),
            },
          ],
        },
      ],
    });
    expect(sentSync.status).toBe(200);
    expect(sentSync.body).toMatchObject({
      imported: 1,
      outwardAdded: 1,
      draftNotices: 1,
    });

    // Check outward register auto-entry and draft_sent_outside notice.
    const outward = await as(PERSON.babu).get('/register?direction=outward');
    expect(outward.status).toBe(200);
    const outRows = (outward.body as { rows: { documentId: string | null; subject: string }[] })
      .rows;
    expect(outRows.some((r) => r.documentId === stampedDocId)).toBe(true);

    const notices = await as(PERSON.babu).get('/mail/notices');
    expect(notices.status).toBe(200);
    const nRows = (notices.body as { rows: { documentId: string; kind: string }[] }).rows;
    expect(nRows.some((n) => n.documentId === draftDocId && n.kind === 'draft_sent_outside')).toBe(
      true,
    );

    // Unauthenticated access is refused.
    const guest = await request(office(db).app).get('/mail');
    expect(guest.status).toBe(401);
  });

  it('a mail is dated by India’s day: one at 00:30 on the start day is taken, and filed with that day (21 Dec)', async () => {
    // 31 Oct 19:00 in UTC is 1 Nov 00:30 in India: inside a mailbox that starts on 1 Nov.
    const synced = await as(PERSON.babu).post(`/mailboxes/${babuBoxId}/sync`, {
      messages: [
        {
          internetMessageId: '<after-midnight@example.edu>',
          subject: 'Night circular from the Registrar',
          sender: 'registrar@example.edu',
          recipients: 'babu@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-10-31T19:00:00Z',
          bodyText: 'Sent just after midnight, India time.',
        },
        {
          // 31 Oct at noon in India: the day before the mailbox starts, so it is left out.
          internetMessageId: '<day-before@example.edu>',
          subject: 'Afternoon note the day before',
          sender: 'registrar@example.edu',
          recipients: 'babu@chairmansoffice.edu',
          folder: 'Inbox',
          sentAt: '2026-10-31T06:30:00Z',
          bodyText: 'Sent the day before the start, India time.',
        },
      ],
    });
    expect(synced.body).toMatchObject({ imported: 1 });
    const found = (await as(PERSON.babu).get('/mail?q=Night%20circular')).body as {
      rows: { id: string }[];
    };
    const filed = await as(PERSON.babu).post(`/mail/${found.rows[0]!.id}/file`, {
      matterId: MATTER.hostelDpr.id,
      room: 'records',
      docType: 'letter',
      title: 'Night circular from the Registrar',
    });
    expect(filed.status).toBe(201);
    expect((filed.body as { docDate: string }).docDate).toBe('2026-11-01');
  });
});
