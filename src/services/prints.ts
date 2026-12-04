import type { Knex } from 'knex';
import { readQrFromBytes } from '../paper/qr';
import { safeName } from '../vault';
import type { BusinessRow } from './businesses';
import type { DocumentRow } from './documents';
import { labelOf, type RevisionRow } from './revisions';

/**
 * Printed copies and signed scans brought back onto them (batch 7).
 *
 * A printed copy gets a random opaque code (holding only an id, never a revision or Business).
 * A signed scan coming back through the Inbox is matched to that print and attached onto the exact
 * stamped copy that was signed.
 */
export interface PrintRow {
  id: string;
  org_id: string;
  campus_id: string;
  document_id: string;
  revision_id: string;
  code: string;
  page_count: number;
  ref_no: string | null;
  vault_item_id: string;
  file_name: string;
  fingerprint: string;
  size: string;
  printed_by: string;
  printed_at: Date;
}

export interface PrintScanRow {
  id: string;
  org_id: string;
  campus_id: string;
  print_id: string;
  revision_id: string;
  document_id: string;
  arrival_id: string | null;
  hand_changes: boolean;
  note: string | null;
  vault_item_id: string;
  file_name: string;
  fingerprint: string;
  size: string;
  scanned_by: string;
  scanned_at: Date;
}

export const prints = (tx: Knex.Transaction) => tx.withSchema('office').table('prints');
export const printScans = (tx: Knex.Transaction) => tx.withSchema('office').table('print_scans');

/** Clean PDF name for a printed copy going outside: title only, no revision, no date stamp, no Final (law 7). */
export const outwardPdfName = (paper: Pick<DocumentRow, 'title'>): string =>
  `${safeName(paper.title)}.pdf`;

/** Date in India time formatted as "4 Dec 2026" for the printed footer. */
export const indiaDateWords = (at: Date): string =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(at);

/** Internal Records filename for an attached signed/received scan. */
export function signedScanName(
  business: Pick<BusinessRow, 'code'>,
  paper: Pick<DocumentRow, 'title'>,
  revision: Pick<RevisionRow, 'major' | 'minor'>,
  ext: string,
  day: string,
  suffix: string,
): string {
  const title = safeName(paper.title).replace(/\s+/g, '-');
  const rev = `Rev${String(revision.major).padStart(2, '0')}${revision.minor === 0 ? '' : `.${revision.minor}`}`;
  const base = `${business.code}_${title}_${rev}_Signed_${day}_${suffix}`;
  return ext === '' ? base : `${base}.${ext}`;
}

export function showPrint(row: PrintRow & { printed_by_name?: string | null }) {
  return {
    id: row.id,
    revisionId: row.revision_id,
    documentId: row.document_id,
    code: row.code,
    pageCount: row.page_count,
    refNo: row.ref_no,
    fileName: row.file_name,
    size: Number(row.size),
    fingerprint: row.fingerprint,
    printedBy: { id: row.printed_by, name: row.printed_by_name ?? null },
    printedAt: row.printed_at.toISOString(),
  };
}

export function showScan(row: PrintScanRow & { scanned_by_name?: string | null }) {
  return {
    id: row.id,
    printId: row.print_id,
    revisionId: row.revision_id,
    documentId: row.document_id,
    handChanges: row.hand_changes,
    note: row.note,
    fileName: row.file_name,
    size: Number(row.size),
    fingerprint: row.fingerprint,
    scannedBy: { id: row.scanned_by, name: row.scanned_by_name ?? null },
    scannedAt: row.scanned_at.toISOString(),
  };
}

/** Tries to read a QR code from file bytes and confirm it belongs to a print of this office. */
export async function detectPrintCode(
  tx: Knex.Transaction,
  campusId: string,
  bytes: Buffer,
  ext: string,
): Promise<string | undefined> {
  const code = await readQrFromBytes(bytes, ext);
  if (code === null) return undefined;
  const found = await prints(tx)
    .where({ campus_id: campusId, code })
    .first<{ code: string } | undefined>('code');
  return found?.code;
}

/** All prints and attached scans for a document, newest first. */
export async function printsAndScansOf(tx: Knex.Transaction, documentId: string) {
  const printRows = await prints(tx)
    .leftJoin('shadow_users', 'shadow_users.id', 'prints.printed_by')
    .where('prints.document_id', documentId)
    .orderBy('prints.printed_at', 'desc')
    .select<(PrintRow & { printed_by_name: string | null })[]>(
      'prints.*',
      'shadow_users.display_name as printed_by_name',
    );
  const scanRows = await printScans(tx)
    .leftJoin('shadow_users', 'shadow_users.id', 'print_scans.scanned_by')
    .where('print_scans.document_id', documentId)
    .orderBy('print_scans.scanned_at', 'desc')
    .select<(PrintScanRow & { scanned_by_name: string | null })[]>(
      'print_scans.*',
      'shadow_users.display_name as scanned_by_name',
    );
  return { printRows, scanRows };
}

export function revisionLabelText(revision: Pick<RevisionRow, 'major' | 'minor'>): string {
  return labelOf(revision);
}
