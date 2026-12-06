import { z } from 'zod';
import { checkedReason, reasonInput } from '../services/reasons';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { extractPrintCode, newPrintCode } from '../paper/code';
import { buildPrintablePdf } from '../paper/pdf';
import { cleanFile, cleanPdf, pdfOfFile } from '../text/clean';
import { readQrFromBytes } from '../paper/qr';
import { arrivals, inboxPlace } from '../services/arrivals';
import { enterBusiness, findBusiness } from '../services/businesses';
import {
  documents,
  findDocument,
  folderOf,
  maySee,
  noSuchDocument,
  showDocument,
  type DocumentRow,
} from '../services/documents';
import { typeOf } from '../services/kinds';
import { matters, type MatterRow } from '../services/matters';
import {
  indiaDateWords,
  outwardPdfName,
  prints,
  printScans,
  showPrint,
  showScan,
  signedScanName,
  type PrintRow,
  type PrintScanRow,
} from '../services/prints';
import { pageOf } from '../services/reach';
import {
  currentOf,
  indiaDay,
  revisions,
  revisionsOf,
  showRevision,
  type RevisionRow,
} from '../services/revisions';
import { extractText, READERS } from '../text/extract';
import { extensionOf, safeName } from '../vault';
import { optionalText, waitingArrival } from './inbox';
import { lockPaper, lockRevision, refuseIfReadOnly } from './working';

const noSuchPrint = () => new Refusal(404, 'NOT_FOUND', 'There is no print with this code.');

/**
 * Paper: printing any stamped copy with a code on it, looking up a code, and bringing a signed
 * or received scan back from the Inbox onto the exact stamped copy it belongs to (batch 7).
 */
export const PRINT_ROUTES: RouteDefinition[] = [
  route({
    method: 'post',
    path: '/revisions/:id/print',
    permission: 'office.print.make',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        refNo: optionalText(80, 'the reference number'),
        // Why it is printed (Batch 19): a reason from the office's list and a note.
        reason: reasonInput,
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault }) {
      const reason = await checkedReason(tx, user.campusId, now, body.reason);
      const { revision, paper, business, matter, place } = await lockRevision(
        tx,
        params.id,
        access,
      );
      if (revision.withdrawn_at !== null) {
        throw new Refusal(
          409,
          'WITHDRAWN',
          'This stamped copy was withdrawn. It cannot be printed.',
        );
      }

      // The print is the real paper as it leaves the office (Batch 17): cleaned, then turned into a PDF
      // as Word would print it. Only where this machine cannot make a PDF is it the paper's words alone.
      const sourceBytes = await cleanFile(await vault.read(revision.vault_item_id), paper.ext);
      const asPdf = await pdfOfFile(sourceBytes, paper.ext);
      const bodyText =
        asPdf === null && READERS.includes(paper.ext.toLowerCase())
          ? extractText(sourceBytes, paper.ext).text
          : undefined;
      const code = newPrintCode();
      const refNo = body.refNo ?? paper.ref_no;
      const built = await buildPrintablePdf({
        sourceBytes: asPdf === null ? sourceBytes : await cleanPdf(asPdf),
        ext: asPdf === null ? paper.ext : 'pdf',
        title: paper.title,
        party: paper.party,
        refNo,
        day: indiaDateWords(now),
        qrPayload: code,
        bodyText,
      });

      const vaultFile = await vault.put(
        {
          room: 'records',
          folder: `${folderOf(business, matter)}/Prints`,
          name: `${safeName(paper.title)}_${code}.pdf`,
        },
        built.bytes,
        now,
      );
      const fileName = outwardPdfName(paper);
      const [made] = await prints(tx)
        .insert({
          org_id: paper.org_id,
          campus_id: paper.campus_id,
          document_id: paper.id,
          revision_id: revision.id,
          code,
          page_count: built.pageCount,
          ref_no: refNo,
          vault_item_id: vaultFile.itemId,
          file_name: fileName,
          fingerprint: vaultFile.fingerprint,
          size: vaultFile.size,
          printed_by: user.userId,
          printed_at: now,
        })
        .returning<PrintRow[]>('*');
      if (made === undefined) throw new Error('The print was not written down.');

      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          printed: {
            printId: made.id,
            revisionId: revision.id,
            pageCount: built.pageCount,
            fileName,
            reason,
          },
        },
      });
      return {
        status: 201,
        body: {
          ...showPrint({ ...made, printed_by_name: null }),
          printedBy: { id: user.userId, name: null },
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/revisions/:id/prints',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      query: paged({}),
    },
    async work({ tx, params, query, access }) {
      const revision = await revisions(tx).where('id', params.id).first<RevisionRow | undefined>();
      if (revision === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such stamped copy.');
      }
      const paper = await findDocument(tx, revision.document_id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();

      const found = prints(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'prints.printed_by')
        .where('prints.revision_id', revision.id);
      const { total, rows } = await pageOf<PrintRow & { printed_by_name: string | null }>(
        found,
        query,
        [
          { column: 'prints.printed_at', order: 'desc' },
          { column: 'prints.id', order: 'asc' },
        ],
        ['prints.*', 'shadow_users.display_name as printed_by_name'],
      );
      const printIds = rows.map((each) => each.id);
      const scanRows =
        printIds.length === 0
          ? []
          : await printScans(tx)
              .leftJoin('shadow_users', 'shadow_users.id', 'print_scans.scanned_by')
              .whereIn('print_scans.print_id', printIds)
              .orderBy('print_scans.scanned_at', 'desc')
              .select<(PrintScanRow & { scanned_by_name: string | null })[]>(
                'print_scans.*',
                'shadow_users.display_name as scanned_by_name',
              );

      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((row) => ({
            ...showPrint(row),
            scans: scanRows.filter((scan) => scan.print_id === row.id).map(showScan),
          })),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/prints/lookup',
    permission: 'office.document.view',
    kind: 'read',
    input: {
      query: z.strictObject({
        code: z
          .string({ error: 'Send the code from the printed page.' })
          .min(1, { error: 'Send the code from the printed page.' })
          .max(200, { error: 'That print code is too long.' }),
      }),
    },
    async work({ tx, user, query, access }) {
      const code = extractPrintCode(query.code);
      if (code === null) throw noSuchPrint();

      const print = await prints(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'prints.printed_by')
        .where({ 'prints.campus_id': user.campusId, 'prints.code': code })
        .first<(PrintRow & { printed_by_name: string | null }) | undefined>(
          'prints.*',
          'shadow_users.display_name as printed_by_name',
        );
      if (print === undefined) throw noSuchPrint();

      const paper = await documents(tx)
        .where('id', print.document_id)
        .whereNull('removed_at')
        .first<DocumentRow | undefined>();
      if (paper === undefined) throw noSuchPrint();

      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchPrint();
      const matter = await matters(tx).where('id', paper.matter_id).first<MatterRow | undefined>();

      const stamped = await revisions(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'revisions.stamped_by')
        .leftJoin('versions', 'versions.id', 'revisions.from_version_id')
        .where('revisions.document_id', paper.id)
        .orderBy([
          { column: 'revisions.major', order: 'desc' },
          { column: 'revisions.minor', order: 'desc' },
        ])
        .select<(RevisionRow & { stamped_by_name: string | null; from_version: number | null })[]>(
          'revisions.*',
          'shadow_users.display_name as stamped_by_name',
          'versions.n as from_version',
        );
      const current = currentOf(stamped);
      const revision = stamped.find((each) => each.id === print.revision_id);
      if (revision === undefined) throw noSuchPrint();

      const scans = await printScans(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'print_scans.scanned_by')
        .where('print_scans.print_id', print.id)
        .orderBy('print_scans.scanned_at', 'desc')
        .select<(PrintScanRow & { scanned_by_name: string | null })[]>(
          'print_scans.*',
          'shadow_users.display_name as scanned_by_name',
        );

      return {
        status: 200,
        body: {
          print: showPrint(print),
          document: showDocument(paper),
          business: { id: business.id, code: business.code, name: business.name },
          matter: { id: matter?.id ?? paper.matter_id, title: matter?.title ?? null },
          revision: showRevision(revision, current),
          currentRevision: current === undefined ? null : showRevision(current, current),
          newerFinalExists: current !== undefined && current.id !== revision.id,
          scans: scans.map(showScan),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/prints/:id/content',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access, vault }) {
      const print = await prints(tx).where('id', params.id).first<PrintRow | undefined>();
      if (print === undefined) throw noSuchPrint();
      const paper = await findDocument(tx, print.document_id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchPrint();

      return {
        status: 200,
        body: null,
        file: {
          bytes: await vault.read(print.vault_item_id),
          name: print.file_name,
          type: 'application/pdf',
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/inbox/:id/attach-scan',
    permission: 'office.scan.attach',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        code: z
          .string({ error: 'Send the code from the printed page.' })
          .min(1, { error: 'Send the code from the printed page.' })
          .max(200, { error: 'That print code is too long.' })
          .optional(),
        handChanges: z
          .boolean({ error: 'Say whether anything was changed by hand.' })
          .default(false),
        note: optionalText(300, 'the note'),
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault, afterCommit }) {
      const { place: inbox, whole } = inboxPlace(access, user.campusId);
      access.requireAt(inbox);
      const arrival = await waitingArrival(tx, params.id, user.campusId, user.userId, whole);

      const arrivalBytes = await vault.read(arrival.vault_item_id);
      const detected = await readQrFromBytes(arrivalBytes, arrival.ext);
      let typed: string | null = null;
      if (body.code !== undefined) {
        typed = extractPrintCode(body.code);
        if (typed === null) {
          throw new Refusal(
            400,
            'INVALID_INPUT',
            'That print code cannot be read. Check the code on the printed page.',
          );
        }
        if (detected !== null && detected !== typed) {
          throw new Refusal(
            409,
            'CODE_MISMATCH',
            'The code typed does not match the code on this scanned page.',
          );
        }
      }
      const code = detected ?? typed;
      if (code === null) {
        throw new Refusal(
          400,
          'NO_CODE_FOUND',
          'No print code could be read from this scan. Type the code from the page, or file it as a new paper.',
        );
      }

      const print = await prints(tx)
        .where({ campus_id: user.campusId, code })
        .first<PrintRow | undefined>();
      if (print === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no print with this code in this office.');
      }

      const { paper, business, matter, place } = await lockPaper(tx, print.document_id, access);
      refuseIfReadOnly(business, matter);

      const stamped = await revisionsOf(tx, paper.id);
      const revision = stamped.find((each) => each.id === print.revision_id);
      if (revision === undefined) throw noSuchPrint();
      const current = currentOf(stamped);

      const already = await printScans(tx)
        .where({ campus_id: user.campusId, fingerprint: arrival.fingerprint })
        .first<PrintScanRow | undefined>();
      if (already !== undefined) {
        throw new Refusal(
          409,
          'ALREADY_ATTACHED',
          'This exact scan is already attached to a stamped copy.',
        );
      }

      const ext = arrival.ext === '' ? extensionOf(arrival.name) : arrival.ext;
      const scanName = signedScanName(
        business,
        paper,
        revision,
        ext,
        indiaDay(now),
        arrival.id.slice(0, 8),
      );
      const stored = await vault.copy(
        arrival.vault_item_id,
        { room: 'records', folder: folderOf(business, matter), name: scanName },
        { withHistory: false },
        now,
      );

      const [scan] = await printScans(tx)
        .insert({
          org_id: paper.org_id,
          campus_id: paper.campus_id,
          print_id: print.id,
          revision_id: revision.id,
          document_id: paper.id,
          arrival_id: arrival.id,
          hand_changes: body.handChanges,
          note: body.note,
          vault_item_id: stored.itemId,
          file_name: scanName,
          fingerprint: stored.fingerprint,
          size: stored.size,
          scanned_by: user.userId,
          scanned_at: now,
        })
        .returning<PrintScanRow[]>('*');
      if (scan === undefined) throw new Error('The signed scan was not written down.');

      await arrivals(tx).where('id', arrival.id).update({
        state: 'filed',
        document_id: paper.id,
        handled_at: now,
        handled_by: user.userId,
        updated_at: tx.fn.now(),
      });
      afterCommit(() => vault.remove(arrival.vault_item_id));

      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          scanAttached: {
            scanId: scan.id,
            printId: print.id,
            revisionId: revision.id,
            arrivalId: arrival.id,
            handChanges: body.handChanges,
            note: body.note,
          },
        },
      });

      return {
        status: 201,
        body: {
          scan: {
            ...showScan({ ...scan, scanned_by_name: null }),
            scannedBy: { id: user.userId, name: null },
          },
          print: showPrint(print),
          document: showDocument(paper),
          revision: showRevision(revision, current),
          newerFinalExists: current !== undefined && current.id !== revision.id,
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/print-scans/:id/content',
    permission: 'office.document.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access, vault }) {
      const scan = await printScans(tx).where('id', params.id).first<PrintScanRow | undefined>();
      if (scan === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such signed scan.');
      }
      const paper = await findDocument(tx, scan.document_id);
      const business = await findBusiness(tx, paper.business_id);
      enterBusiness(access, business);
      if (!maySee(access, paper, business)) throw noSuchDocument();

      return {
        status: 200,
        body: null,
        file: {
          bytes: await vault.read(scan.vault_item_id),
          name: scan.file_name,
          type: typeOf(extensionOf(scan.file_name)),
        },
      };
    },
  }),
];
