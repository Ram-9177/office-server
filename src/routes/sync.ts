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
