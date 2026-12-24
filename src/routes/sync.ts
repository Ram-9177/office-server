import { route, type RouteDefinition } from '../http/route';
import { officeAsAWhole } from '../services/businesses';
import { readSyncStatus, runSyncTick } from '../services/sync';

/** Vault synchronization tick and status routes (batch 10). */
export const SYNC_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/sync/status',
    permission: 'office.inbox.view',
    kind: 'read',
    async work({ tx, user, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const status = await readSyncStatus(tx, user.campusId);
      return { status: 200, body: status };
    },
  }),

  route({
    method: 'get',
    path: '/files/reading',
    permission: 'office.connection.manage',
    kind: 'read',
    /**
     * Batch 37 (Sri: 300 GB to bring in): how far the server is in reading the words of the files, so
     * they can be searched, how fast it goes, about how long is left, and how full the OneDrive is.
     */
    async work({ tx, user, now, access, vault }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const office = (table: string) => tx.withSchema('office').from(table);
      const papers = await office('documents')
        .leftJoin('document_texts', function sameFile() {
          this.on('document_texts.document_id', '=', 'documents.id').andOn(
            'document_texts.fingerprint',
            '=',
            'documents.fingerprint',
          );
        })
        .where('documents.campus_id', user.campusId)
        .whereNull('documents.removed_at')
        .select<{ state: string | null; n: string }[]>(
          'document_texts.state',
          tx.raw('count(*) as n'),
        )
        .groupBy('document_texts.state');
      const count = (state: string | null) =>
        Number(papers.find((row) => row.state === state)?.n ?? 0);
      const waiting = count(null);
      const lastHour = Number(
        (
          await office('document_texts')
            .where('campus_id', user.campusId)
            .where('read_at', '>', new Date(now.getTime() - 3_600_000))
            .count<{ n: string }[]>('* as n')
        )[0]?.n ?? 0,
      );
      const space = vault.space === undefined ? null : await vault.space().catch(() => null);
      return {
        status: 200,
        body: {
          papers: {
            total: papers.reduce((sum, row) => sum + Number(row.n), 0),
            // Read, or read from a scan by OCR.
            read: count('read') + count('ocr'),
            // Opened, with no words in it, or no program here to read its kind.
            noWords: count('empty') + count('no_reader') + count('failed'),
            tooBig: count('too_big'),
            waiting,
          },
          readLastHour: lastHour,
          // At the pace of the last hour; nothing when nothing was read in it.
          minutesLeft:
            waiting === 0 ? 0 : lastHour === 0 ? null : Math.ceil(waiting / (lastHour / 60)),
          space,
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/sync/tick',
    permission: 'office.inbox.add',
    kind: 'act',
    async work({ tx, user, now, access, unchanged, vault }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const result = await runSyncTick(
        tx,
        vault,
        { orgId: user.orgId, campusId: user.campusId },
        now,
        access,
      );
      unchanged();
      return { status: 200, body: result };
    },
  }),
];
