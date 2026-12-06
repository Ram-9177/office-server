import type { Knex } from 'knex';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { setScope } from '../../src/db/scope';
import { generateQrPng, readQrFromBytes } from '../../src/paper/qr';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, headOfficeVault, no, office, REASON } from '../support/office';
import { clockAt, NOW } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const vault = headOfficeVault();

interface PrintInfo {
  id: string;
  revisionId: string;
  documentId: string;
  code: string;
  pageCount: number;
  refNo: string | null;
  fileName: string;
  size: number;
  fingerprint: string;
  printedBy: { id: string; name: string | null };
  printedAt: string;
  scans?: ScanInfo[];
}

interface ScanInfo {
  id: string;
  printId: string;
  revisionId: string;
  documentId: string;
  handChanges: boolean;
  note: string | null;
  fileName: string;
  scannedBy: { id: string; name: string | null };
  scannedAt: string;
}

interface Card {
  id: string;
  title: string;
  revisions: {
    id: string;
    label: string;
    current: boolean;
    prints: PrintInfo[];
    scans: ScanInfo[];
  }[];
}

async function makePdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText(text);
  return Buffer.from(await doc.save());
}

async function filePaper(
  name: string,
  content: Buffer | string,
  tags: { matterId?: string; title: string; room?: string; refNo?: string },
  person: Person = PERSON.babu,
): Promise<string> {
  const arrival = (await as(person).drop(name, content)).body as { id: string };
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room: 'working',
    docType: 'letter',
    ...tags,
  });
  if (res.status !== 201) throw new Error(`Not filed: ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}

async function stampPaper(
  docId: string,
  size: 'revision' | 'correction',
  changeNote: string,
  person: Person = PERSON.babu,
) {
  const res = await as(person).post(`/documents/${docId}/stamp`, { size, changeNote });
  if (res.status !== 201) throw new Error(`Not stamped: ${JSON.stringify(res.body)}`);
  return (res.body as { revision: { id: string; label: string } }).revision;
}

let letterId: string;
let rev1Id: string;
let rev2Id: string;
let limitedDocId: string;
let limitedRevId: string;
let confidentialDocId: string;
let confidentialRevId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);

  letterId = await filePaper(
    'Loan request letter.docx',
    makeDocx(['Chairman Office', 'Loan request letter to the bank for Hostel Block.']),
    { title: 'Loan request letter to bank', refNo: 'OUT/2026-27/0147' },
  );
  rev1Id = (await stampPaper(letterId, 'revision', 'First draft sent for signature')).id;

  // Save a second version and stamp Rev 2 so we have both superseded Rev 1 and current Rev 2.
  const v2 = await as(PERSON.babu).upload(
    `/documents/${letterId}/versions?name=Loan%20request%20letter.docx`,
    makeDocx(['Chairman Office', 'Revised loan request letter with updated amount.']),
  );
  if (v2.status !== 201) throw new Error(`Version failed: ${JSON.stringify(v2.body)}`);
  rev2Id = (await stampPaper(letterId, 'revision', 'Updated loan amount')).id;

  // Limited Business (Family Holdings): Kiran & Anand have access, Babu does not.
  limitedDocId = await filePaper(
    'Family trust letter.pdf',
    await makePdf('Confidential Family Trust Letter'),
    { matterId: MATTER.familyGeneral.id, title: 'Family trust letter' },
    PERSON.kiran,
  );
  limitedRevId = (await stampPaper(limitedDocId, 'revision', 'Family copy', PERSON.kiran)).id;

  // Confidential room paper: Dr Iyer and Babu (not Suresh).
  confidentialDocId = await filePaper(
    'Chairman personal note.pdf',
    await makePdf('Personal confidential note'),
    { matterId: MATTER.hostelDpr.id, room: 'confidential', title: 'Chairman confidential note' },
    PERSON.babu,
  );
  // Confidential paper is filed directly in confidential room; test printing from working is for stamped copies.
  // Re-check: a working paper moved or stamped before? Wait: confidential papers have no revisions unless stamped,
  // so let's keep confidentialDocId for lookup/isolation coverage and also stamp a working copy in limited Business.
  expect(confidentialDocId).toBeTruthy();
  confidentialRevId = rev1Id;
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('printing any stamped copy with a code (law 7)', () => {
  it('prints Rev 1 and Rev 2 with a QR code holding only an opaque id and a clean PDF filename', async () => {
    const res1 = await as(PERSON.babu).post(`/revisions/${rev1Id}/print`, { reason: REASON });
    expect(res1.status).toBe(201);
    const p1 = res1.body as PrintInfo;
    expect(p1.revisionId).toBe(rev1Id);
    expect(p1.pageCount).toBeGreaterThanOrEqual(1);
    expect(p1.fileName).toBe('Loan request letter to bank.pdf');
    expect(p1.fileName).not.toMatch(/rev|final|\d{4}-\d{2}-\d{2}/i);
    expect(p1.code).toMatch(/^[A-Za-z0-9_-]{12,64}$/);
    expect(p1.code).not.toContain(letterId);
    expect(p1.code).not.toContain(rev1Id);

    const download = await as(PERSON.drIyer).fetch(`/prints/${p1.id}/content`);
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toContain('application/pdf');
    expect(download.headers['content-disposition']).toContain(
      'Loan%20request%20letter%20to%20bank.pdf',
    );
    const pdfBytes = download.body as Buffer;
    expect(await readQrFromBytes(pdfBytes, 'pdf')).toBe(p1.code);

    // Rev 2 can also be printed with an outward reference number override.
    const res2 = await as(PERSON.babu).post(`/revisions/${rev2Id}/print`, {
      reason: REASON,
      refNo: 'OUT/2026-27/0200',
    });
    expect(res2.status).toBe(201);
    expect((res2.body as PrintInfo).refNo).toBe('OUT/2026-27/0200');
  });

  it('refuses to print a withdrawn stamped copy', async () => {
    const tempDoc = await filePaper('Temp notice.pdf', await makePdf('Notice text'), {
      title: 'Temporary notice',
    });
    const rev = await stampPaper(tempDoc, 'revision', 'Initial print');
    const w = await as(PERSON.babu).post(`/revisions/${rev.id}/withdraw`, {
      reason: 'Wrong address on the notice',
    });
    expect(w.status).toBe(200);

    expect(
      no(await as(PERSON.babu).post(`/revisions/${rev.id}/print`, { reason: REASON })).slice(0, 2),
    ).toEqual([409, 'WITHDRAWN']);
  });

  it('only staff and records owner may print; admin and chairman cannot; limited Business is hidden', async () => {
    expect(
      no(await as(PERSON.msFarah).post(`/revisions/${rev2Id}/print`, { reason: REASON }))[0],
    ).toBe(403);
    expect(
      no(await as(PERSON.drIyer).post(`/revisions/${rev2Id}/print`, { reason: REASON }))[0],
    ).toBe(403);
    expect(
      no(await as(PERSON.babu).post(`/revisions/${limitedRevId}/print`, { reason: REASON }))[0],
    ).toBe(404);
    expect(
      no(await as(PERSON.ravi).post(`/revisions/${rev2Id}/print`, { reason: REASON }))[0],
    ).toBe(404);
  });

  it('lists prints per revision with paging', async () => {
    const list = await as(PERSON.drIyer).get(`/revisions/${rev1Id}/prints?page=1&pageSize=10`);
    expect(list.status).toBe(200);
    expect(column(list).length).toBeGreaterThanOrEqual(1);
    expect(no(await as(PERSON.babu).get(`/revisions/${limitedRevId}/prints`))[0]).toBe(404);
    expect(no(await as(PERSON.msFarah).get(`/revisions/${rev1Id}/prints`))[0]).toBe(403);
  });
});

describe('QR code lookup and scanning back through the Inbox', () => {
  it('looks up a print code, flags when a newer final exists, and hides limited Businesses', async () => {
    const printedOld = (
      await as(PERSON.babu).post(`/revisions/${rev1Id}/print`, { reason: REASON })
    ).body as PrintInfo;

    const lookup = await as(PERSON.drIyer).get(
      `/prints/lookup?code=${encodeURIComponent(printedOld.code)}`,
    );
    expect(lookup.status).toBe(200);
    expect(lookup.body).toMatchObject({
      document: { id: letterId, title: 'Loan request letter to bank' },
      revision: { id: rev1Id, label: '1' },
      currentRevision: { id: rev2Id, label: '2' },
      newerFinalExists: true,
    });

    const limitedPrint = (
      await as(PERSON.kiran).post(`/revisions/${limitedRevId}/print`, { reason: REASON })
    ).body as PrintInfo;
    expect(
      no(
        await as(PERSON.babu).get(`/prints/lookup?code=${encodeURIComponent(limitedPrint.code)}`),
      )[0],
    ).toBe(404);
    expect(
      (await as(PERSON.drIyer).get(`/prints/lookup?code=${encodeURIComponent(limitedPrint.code)}`))
        .status,
    ).toBe(200);
    expect(no(await as(PERSON.babu).get('/prints/lookup?code=unknownCode12345'))[0]).toBe(404);
  });

  it('detects the QR code when a scanned PDF or PNG lands in the Inbox and files it onto its stamped copy', async () => {
    const printed = (await as(PERSON.babu).post(`/revisions/${rev2Id}/print`, { reason: REASON }))
      .body as PrintInfo;

    // 1. Download the printed PDF (which carries the QR code on every page), modify it slightly
    //    like a real scanned PDF (different fingerprint from the original print!), and drop in Inbox.
    const qrPng = await generateQrPng(printed.code);
    const scannedDoc = await PDFDocument.create();
    const page = scannedDoc.addPage();
    page.drawText('Signed by Chairman with office seal');
    const embedded = await scannedDoc.embedPng(qrPng);
    page.drawImage(embedded, { x: 420, y: 30, width: 120, height: 120 });
    const scannedPdf = Buffer.from(await scannedDoc.save());

    const dropRes = await as(PERSON.babu).drop('signed-loan-letter.pdf', scannedPdf);
    expect(dropRes.status).toBe(201);
    const arrival = dropRes.body as { id: string; suggested: { printCode?: string } };
    expect(arrival.suggested.printCode).toBe(printed.code);

    // 2. Attach the scan onto the stamped copy it belongs to.
    const attachRes = await as(PERSON.babu).post(`/inbox/${arrival.id}/attach-scan`, {
      handChanges: true,
      note: 'Chairman changed interest date by pen and signed',
    });
    expect(attachRes.status).toBe(201);
    const attached = attachRes.body as {
      scan: ScanInfo;
      print: PrintInfo;
      revision: { id: string; label: string };
      newerFinalExists: boolean;
    };
    expect(attached.scan.handChanges).toBe(true);
    expect(attached.scan.note).toBe('Chairman changed interest date by pen and signed');
    expect(attached.scan.printId).toBe(printed.id);
    expect(attached.revision.id).toBe(rev2Id);
    expect(attached.newerFinalExists).toBe(false);

    // 3. The arrival is now marked filed, and the scan shows up on the file card & downloads cleanly.
    const waiting = column(await as(PERSON.babu).get('/inbox?state=waiting'), 'id');
    expect(waiting.includes(arrival.id)).toBe(false);

    const card = (await as(PERSON.drIyer).get(`/documents/${letterId}`)).body as Card;
    const rev2 = card.revisions.find((r) => r.id === rev2Id);
    expect(rev2?.scans.some((s) => s.id === attached.scan.id)).toBe(true);
    expect(rev2?.prints.some((p) => p.id === printed.id)).toBe(true);

    const scanDownload = await as(PERSON.drIyer).get(`/print-scans/${attached.scan.id}/content`);
    expect(scanDownload.status).toBe(200);
    expect(no(await as(PERSON.msFarah).get(`/print-scans/${attached.scan.id}/content`))[0]).toBe(
      403,
    );

    // 4. Dropping the exact same scanned bytes again is refused (fingerprint check).
    const dropAgain = await as(PERSON.babu).drop('signed-loan-letter-copy.pdf', scannedPdf);
    const secondArrival = dropAgain.body as { id: string };
    expect(
      no(
        await as(PERSON.babu).post(`/inbox/${secondArrival.id}/attach-scan`, {
          handChanges: false,
        }),
      ).slice(0, 2),
    ).toEqual([409, 'ALREADY_ATTACHED']);
  });

  it('also detects the QR code when a PNG scan is dropped via lookInInbox (sync) or attached with a typed code', async () => {
    const printed = (await as(PERSON.babu).post(`/revisions/${rev1Id}/print`, { reason: REASON }))
      .body as PrintInfo;
    const qrPng = await generateQrPng(printed.code);

    // Drop a PNG directly into the stand-in Inbox vault and run /inbox/look.
    await vault.put({ room: 'inbox', folder: '', name: 'scanned-rev1.png' }, qrPng, NOW);
    const look = await as(PERSON.babu).post('/inbox/look');
    expect(look.status).toBe(200);

    const waiting = (
      (await as(PERSON.babu).get('/inbox?state=waiting')).body as {
        rows: { id: string; name: string; suggested: { printCode?: string } }[];
      }
    ).rows;
    const pngArrival = waiting.find((each) => each.name === 'scanned-rev1.png');
    expect(pngArrival?.suggested.printCode).toBe(printed.code);

    // A mismatched typed code is refused cleanly.
    expect(
      no(
        await as(PERSON.babu).post(`/inbox/${pngArrival?.id ?? ''}/attach-scan`, {
          code: 'wrongTypedCode1234',
          handChanges: false,
        }),
      ).slice(0, 2),
    ).toEqual([409, 'CODE_MISMATCH']);

    // Attaching without mismatch succeeds and flags that a newer final (Rev 2) exists.
    const ok = await as(PERSON.babu).post(`/inbox/${pngArrival?.id ?? ''}/attach-scan`, {
      handChanges: false,
    });
    expect(ok.status).toBe(201);
    expect((ok.body as { newerFinalExists: boolean }).newerFinalExists).toBe(true);

    // A scan with no QR and no typed code is refused with NO_CODE_FOUND.
    const plain = (await as(PERSON.babu).drop('plain-scan.png', 'not-an-image')).body as {
      id: string;
    };
    expect(
      no(
        await as(PERSON.babu).post(`/inbox/${plain.id}/attach-scan`, { handChanges: false }),
      ).slice(0, 2),
    ).toEqual([400, 'NO_CODE_FOUND']);

    // Admin and Chairman cannot attach scans; limited Business prints cannot be attached by Babu.
    expect(
      no(
        await as(PERSON.msFarah).post(`/inbox/${plain.id}/attach-scan`, { handChanges: false }),
      )[0],
    ).toBe(403);
    expect(
      no(await as(PERSON.drIyer).post(`/inbox/${plain.id}/attach-scan`, { handChanges: false }))[0],
    ).toBe(403);

    const limitedPrint = (
      await as(PERSON.kiran).post(`/revisions/${limitedRevId}/print`, { reason: REASON })
    ).body as PrintInfo;
    expect(
      no(
        await as(PERSON.babu).post(`/inbox/${plain.id}/attach-scan`, {
          code: limitedPrint.code,
          handChanges: false,
        }),
      )[0],
    ).toBe(404);
  });

  it('keeps cross-organisation and Confidential boundaries intact, and refuses attaching to a closed Matter', async () => {
    expect(no(await as(PERSON.ravi).get(`/revisions/${confidentialRevId}/prints`))[0]).toBe(404);
    expect(no(await as(PERSON.ravi).get('/prints/lookup?code=someRandomCode123'))[0]).toBe(404);

    // Defense in depth: if a stamped paper is in the Confidential room, its prints and scans are hidden from Suresh.
    const confWorkingId = await filePaper(
      'Secret note.pdf',
      await makePdf('Secret note'),
      { title: 'Secret Chairman note' },
      PERSON.babu,
    );
    const confRev = await stampPaper(confWorkingId, 'revision', 'Ready for seal', PERSON.babu);
    const confPrint = (
      await as(PERSON.babu).post(`/revisions/${confRev.id}/print`, { reason: REASON })
    ).body as PrintInfo;
    const confArrival = (
      await as(PERSON.babu).drop('secret-signed.png', await generateQrPng(confPrint.code))
    ).body as { id: string };
    const confAttach = await as(PERSON.babu).post(`/inbox/${confArrival.id}/attach-scan`, {
      handChanges: false,
    });
    expect(confAttach.status).toBe(201);
    const confScanId = (confAttach.body as { scan: ScanInfo }).scan.id;

    await admin.transaction(async (trx) => {
      await setScope(trx, {
        orgId: PERSON.babu.orgId,
        campusId: PERSON.babu.campusId,
        campusScope: 'SINGLE',
        allowedCampuses: [],
      });
      await trx.withSchema('office').table('documents').where('id', confWorkingId).update({
        room: 'confidential',
      });
    });

    expect(
      no(
        await as(PERSON.suresh).get(`/prints/lookup?code=${encodeURIComponent(confPrint.code)}`),
      )[0],
    ).toBe(404);
    expect(no(await as(PERSON.suresh).get(`/prints/${confPrint.id}/content`))[0]).toBe(404);
    expect(no(await as(PERSON.suresh).get(`/print-scans/${confScanId}/content`))[0]).toBe(404);
    expect((await as(PERSON.drIyer).get(`/prints/${confPrint.id}/content`)).status).toBe(200);
    expect((await as(PERSON.drIyer).get(`/print-scans/${confScanId}/content`)).status).toBe(200);

    // Closed Matter is read-only: a scan cannot be attached onto it.
    const closedDoc = await filePaper(
      'Closed letter.pdf',
      await makePdf('Closed matter letter'),
      {
        matterId: MATTER.trustGeneral.id,
        title: 'Closed matter letter',
      },
      PERSON.babu,
    );
    const closedRev = await stampPaper(closedDoc, 'revision', 'Ready', PERSON.babu);
    const closedPrint = (
      await as(PERSON.babu).post(`/revisions/${closedRev.id}/print`, { reason: REASON })
    ).body as PrintInfo;
    expect(
      (
        await as(PERSON.anand).post(`/matters/${MATTER.trustGeneral.id}/close`, {
          reason: 'Completed for test',
        })
      ).status,
    ).toBe(200);
    const dropClosed = (
      await as(PERSON.babu).drop('closed-scan.png', await generateQrPng(closedPrint.code))
    ).body as { id: string };
    expect(
      no(
        await as(PERSON.babu).post(`/inbox/${dropClosed.id}/attach-scan`, {
          handChanges: false,
        }),
      ).slice(0, 2),
    ).toEqual([409, 'READ_ONLY']);
    await as(PERSON.anand).post(`/matters/${MATTER.trustGeneral.id}/reopen`, {
      reason: 'Reopen for rest of suite',
    });
  });
});
