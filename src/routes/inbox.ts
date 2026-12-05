import { readStaleTexts, readTextOf } from '../services/texts';
import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import {
  alreadyFiledRefusal,
  arrivals,
  inboxPlace,
  lookInInbox,
  noSuchArrival,
  showArrival,
  takeIn,
  withinSight,
  type ArrivalRow,
} from '../services/arrivals';
import { enterBusiness, officeAsAWhole, tidy } from '../services/businesses';
import {
  addVersion,
  alreadyFiled,
  carry,
  documents,
  FILING_ROOMS,
  showDocument,
  statusIn,
  titleTaken,
  twinInMatter,
  whereOf,
  type DocumentRow,
} from '../services/documents';
import { DOC_TYPE_KEYS, typeOf } from '../services/kinds';
import { findMatter, refuseIfClosed } from '../services/matters';
import { pageOf } from '../services/reach';
import { lookInWorking } from '../services/revisions';
import { refuseStateMarks } from '../services/titles';
import { VaultError } from '../vault';

/**
 * The Inbox (the plan, "Where files live" and "Filing and indexing").
 *
 * Everything new lands here first: a file dropped in the app, or one saved into the Inbox folder of the
 * shared Microsoft account. It belongs to no Business yet, so the whole office sees what is waiting.
 * Filing is one act: a person confirms the tags, and the file goes to its room and its Matter.
 */
export const optionalText = (most: number, what: string) =>
  z
    .string({ error: `Type ${what} as plain words.` })
    .transform(tidy)
    .pipe(z.string().max(most, { error: `Keep ${what} under ${most} letters.` }))
    .nullable()
    .optional()
    .transform((typed) => (typed === undefined || typed === '' ? null : typed));

export const paperTitle = z
  .string({ error: 'Give the paper a title.' })
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(1, { error: 'Give the paper a title.' })
      .max(120, { error: 'Keep the title of the paper under 120 letters.' }),
  );
export const paperTags = {
  docType: z.enum(DOC_TYPE_KEYS, { error: 'Pick what kind of paper it is from the list.' }),
  party: optionalText(120, 'the party'),
  docDate: z.iso
    .date({ error: 'Give the date of the paper as year-month-day.' })
    .nullable()
    .optional()
    .transform((typed) => typed ?? null),
  refNo: optionalText(80, 'the reference number'),
  summary: optionalText(500, 'the summary'),
};

export const waitingArrival = async (
  tx: Parameters<typeof arrivals>[0],
  id: string,
  campusId: string,
  userId: string,
  whole: boolean,
): Promise<ArrivalRow> => {
  const found = await arrivals(tx)
    .where({ id, campus_id: campusId })
    .forUpdate()
    .first<ArrivalRow | undefined>();
  if (found === undefined || !withinSight(found, userId, whole)) throw noSuchArrival();
  if (found.state !== 'waiting') {
    throw new Refusal(
      409,
      'ALREADY_DONE',
      found.state === 'filed'
        ? 'This file has already been filed.'
        : 'This file has already been removed from the Inbox.',
    );
  }
  return found;
};

export const INBOX_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/inbox',
    permission: 'office.inbox.view',
    kind: 'read',
    input: {
      query: paged({
        state: z
          .enum(['waiting', 'filed', 'removed'], { error: 'Pick waiting, filed or removed.' })
          .default('waiting'),
      }),
    },
    async work({ tx, user, query, access }) {
      const { place, whole } = inboxPlace(access, user.campusId);
      access.requireAt(place);
      const found = arrivals(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'arrivals.arrived_by')
        .where('arrivals.campus_id', user.campusId)
        .where('arrivals.state', query.state)
        // What someone keeps to themselves shows only to them.
        .andWhere((mine) => {
          void mine.where('arrivals.private_to', user.userId);
          if (whole) void mine.orWhereNull('arrivals.private_to');
        });
      const { total, rows } = await pageOf<ArrivalRow & { arrived_by_name: string | null }>(
        found,
        query,
        [
          { column: 'arrivals.arrived_at', order: 'desc' },
          // Two files of the same moment: the one written down last comes first.
          { column: 'arrivals.created_at', order: 'desc' },
          { column: 'arrivals.id', order: 'asc' },
        ],
        ['arrivals.*', 'shadow_users.display_name as arrived_by_name'],
      );
      return {
        status: 200,
        body: { page: query.page, pageSize: query.pageSize, total, rows: rows.map(showArrival) },
      };
    },
  }),

  route({
    method: 'post',
    path: '/inbox/files',
    permission: 'office.inbox.add',
    kind: 'act',
    input: {
      query: z.strictObject({
        name: z
          .string({ error: 'Give the file its name, as it is on your computer.' })
          .min(1, { error: 'Give the file its name, as it is on your computer.' })
          .max(400, { error: 'The name of the file is too long.' }),
        // Keep it to yourself until it is filed: for a paper that must not pass before the whole office.
        private: z
          .enum(['true', 'false'], { error: 'Say true or false for keeping the file to yourself.' })
          .default('false'),
      }),
      // The bytes of the file, sent as they are.
      body: z.custom<Buffer>((sent) => Buffer.isBuffer(sent), {
        error: 'Attach a file. It is sent as it is, not as text.',
      }),
    },
    async work({ tx, user, now, query, body, access, record, vault }) {
      const { place: office, whole } = inboxPlace(access, user.campusId);
      access.requireAt(office);

      const made = await takeIn(
        tx,
        vault,
        {
          orgId: user.orgId,
          campusId: user.campusId,
          name: query.name,
          bytes: body,
          by: user.userId,
          at: now,
          // Someone who uses the Inbox through one Business keeps what they drop: nobody else could file it.
          keepPrivate: query.private === 'true' || !whole,
        },
        access,
      );
      await record({
        place: office,
        recordType: 'arrival',
        recordId: made.id,
        change: {
          after: { name: made.name, size: Number(made.size), fingerprint: made.fingerprint },
        },
      });
      return { status: 201, body: showArrival(made) };
    },
  }),

  route({
    method: 'post',
    path: '/inbox/look',
    permission: 'office.inbox.add',
    kind: 'act',
    async work({ tx, user, now, access, unchanged, vault }) {
      access.requireAt(officeAsAWhole(user.campusId));
      // Looking is not an act of the person on a paper: what it finds was done by whoever saved the file.
      const office = { orgId: user.orgId, campusId: user.campusId };
      const seen = await lookInInbox(tx, vault, office, now, access);
      // The same look reads the Working room: what Word saved there is the next version of its paper.
      const worked = await lookInWorking(tx, vault, office, now);
      // And the words of any paper whose file changed are read again, a few at a time.
      const read = await readStaleTexts(tx, vault, user.campusId, now);
      unchanged();
      return { status: 200, body: { ...seen, ...worked, read } };
    },
  }),

  route({
    method: 'get',
    path: '/inbox/:id/content',
    permission: 'office.inbox.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, params, access, vault }) {
      const { place, whole } = inboxPlace(access, user.campusId);
      access.requireAt(place);
      const found = await arrivals(tx)
        .where({ id: params.id, campus_id: user.campusId, state: 'waiting' })
        .first<ArrivalRow | undefined>();
      if (found === undefined || !withinSight(found, user.userId, whole)) throw noSuchArrival();
      return {
        status: 200,
        body: null,
        file: {
          bytes: await vault.read(found.vault_item_id),
          name: found.name,
          type: typeOf(found.ext),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/inbox/:id/file',
    permission: 'office.inbox.file',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        matterId: input.id('Pick the Matter this paper belongs to.'),
        room: z.enum(FILING_ROOMS, { error: 'Pick the room this paper goes to.' }),
        title: paperTitle,
        ...paperTags,
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault, afterCommit, actingAt }) {
      const { matter, business } = await findMatter(tx, body.matterId);
      const place = enterBusiness(access, business);
      if (body.room === 'confidential' && !access.may('office.confidential.open', place)) {
        throw new Refusal(
          403,
          'NOT_NAMED',
          'You are not named for the Confidential room, so you cannot file a paper there.',
        );
      }
      const arrival = await waitingArrival(
        tx,
        params.id,
        user.campusId,
        user.userId,
        access.may('office.inbox.view', officeAsAWhole(user.campusId)),
      );
      if (arrival.source === 'ai' && body.room !== 'library') {
        throw new Refusal(
          400,
          'AI_GOES_TO_LIBRARY',
          'What an AI saved is research. It is filed in the Library, and a person checks it there.',
        );
      }
      refuseIfClosed(business);
      if (matter.state !== 'open') {
        throw new Refusal(
          409,
          'MATTER_NOT_OPEN',
          `"${matter.title}" is not open. Pick an open Matter, or ask the records owner to reopen it.`,
        );
      }
      refuseStateMarks(body.title);
      if ((await twinInMatter(tx, matter.id, body.title, arrival.ext)) !== undefined) {
        throw titleTaken(body.title);
      }

      // What is in the vault now is what is filed: a file saved again in Word since it arrived is taken as it is.
      const inVault = await vault.stat(arrival.vault_item_id);
      if (inVault === undefined) {
        throw new Refusal(
          409,
          'FILE_MISSING',
          'This file is no longer in the Inbox folder. Remove it from the list, or put the file back.',
        );
      }
      const same = await alreadyFiled(tx, user.campusId, inVault.fingerprint);
      if (same !== undefined) throw await alreadyFiledRefusal(tx, same, access);

      let moved: { itemId: string; versionId: string };
      try {
        moved = await carry(
          vault,
          { itemId: inVault.itemId, room: 'inbox', fingerprint: inVault.fingerprint },
          whereOf(body.room, business, matter, body.title, arrival.ext),
          now,
          afterCommit,
        );
      } catch (err) {
        if (err instanceof VaultError && err.code === 'NAME_TAKEN') throw titleTaken(body.title);
        throw err;
      }

      const [paper] = await documents(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          business_id: business.id,
          matter_id: matter.id,
          room: body.room,
          title: body.title,
          ext: arrival.ext,
          doc_type: body.docType,
          status: statusIn(body.room),
          party: body.party,
          doc_date: body.docDate,
          ref_no: body.refNo,
          summary: body.summary,
          origin: arrival.source,
          // What an AI saved is not checked until a person says so.
          checked: arrival.source !== 'ai',
          vault_item_id: moved.itemId,
          fingerprint: inVault.fingerprint,
          size: inVault.size,
          created_by: user.userId,
        })
        .returning<DocumentRow[]>('*');
      if (paper === undefined) throw new Error('The paper was not written.');
      await addVersion(
        tx,
        paper,
        {
          versionId: moved.versionId,
          fingerprint: inVault.fingerprint,
          size: inVault.size,
          savedAt: arrival.arrived_at,
        },
        arrival.arrived_by,
        'As it arrived',
        // The role of whoever dropped it, when the same person files it now; else none is guessed.
        arrival.arrived_by === user.userId
          ? { how: 'inbox', role: actingAt(place).role, assignmentId: actingAt(place).assignmentId }
          : { how: 'inbox' },
      );
      await arrivals(tx).where('id', arrival.id).update({
        state: 'filed',
        document_id: paper.id,
        handled_at: now,
        handled_by: user.userId,
        updated_at: tx.fn.now(),
      });
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          filedFrom: { arrivalId: arrival.id, name: arrival.name },
          after: {
            matterId: matter.id,
            room: paper.room,
            title: paper.title,
            docType: paper.doc_type,
            status: paper.status,
            fingerprint: paper.fingerprint,
          },
        },
      });
      // Its words are read for search in the same act: found from the first minute.
      await readTextOf(tx, vault, paper, now);
      return { status: 201, body: showDocument(paper) };
    },
  }),

  route({
    method: 'post',
    path: '/inbox/:id/remove',
    permission: 'office.inbox.file',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        reason: z
          .string({ error: 'Say in a few words why this file is not being filed.' })
          .transform(tidy)
          .pipe(
            z
              .string()
              .min(3, { error: 'Say in a few words why this file is not being filed.' })
              .max(300, { error: 'Keep the reason under 300 letters.' }),
          ),
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault, afterCommit }) {
      const { place: office, whole } = inboxPlace(access, user.campusId);
      access.requireAt(office);
      const arrival = await waitingArrival(tx, params.id, user.campusId, user.userId, whole);

      await arrivals(tx).where('id', arrival.id).update({
        state: 'removed',
        handled_at: now,
        handled_by: user.userId,
        removed_reason: body.reason,
        updated_at: tx.fn.now(),
      });
      // The file leaves the vault only once its line is written as removed for good.
      afterCommit(() => vault.remove(arrival.vault_item_id));
      await record({
        place: office,
        recordType: 'arrival',
        recordId: arrival.id,
        change: {
          before: { state: 'waiting', name: arrival.name, fingerprint: arrival.fingerprint },
          after: { state: 'removed', reason: body.reason },
        },
      });
      return { status: 200, body: { id: arrival.id, state: 'removed' } };
    },
  }),
];
