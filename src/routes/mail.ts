import type { Knex } from 'knex';
import { indiaDay } from '../services/revisions';
import { z } from 'zod';
import { mailReaderOf } from '../services/mail-reach';
import { mailAccounts, type MailAccountRow } from '../mail/accounts';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteAccess, type RouteDefinition } from '../http/route';
import type { Permission, Place } from '../access';
import {
  ingestMailboxMessages,
  mayReadMail,
  visibleMail,
  mailboxes,
  mailMessages,
  mailNotices,
  showMail,
  showMailbox,
  type MailboxRow,
  type MailMessageRow,
  type MailNoticeRow,
} from '../mail';
import {
  enterBusiness,
  findBusiness,
  officeAsAWhole,
  placeOfBusiness,
  tidy,
} from '../services/businesses';
import {
  documents,
  FILING_ROOMS,
  showDocument,
  titleTaken,
  twinInMatter,
  whereOf,
  type DocumentRow,
} from '../services/documents';
import { findMatter, refuseIfClosed } from '../services/matters';
import { pageOf } from '../services/reach';
import { readTextOf } from '../services/texts';
import { refuseStateMarks } from '../services/titles';
import { paperTags, paperTitle } from './inbox';

/**
 * Where a mail act happens (Batch 18): the office, for someone whose role holds the whole office; else
 * the mailbox's or the mail's Business, for someone whose role is in that Business only.
 */
async function mailPlace(
  tx: Knex.Transaction,
  user: { campusId: string },
  access: Pick<RouteAccess, 'may'>,
  permission: Permission,
  businessId: string | null,
): Promise<Place> {
  const office = officeAsAWhole(user.campusId);
  if (businessId === null || access.may(permission, office)) return office;
  return placeOfBusiness(await findBusiness(tx, businessId));
}

const noSuchMailbox = () => new Refusal(404, 'NOT_FOUND', 'There is no such mailbox.');
const noSuchMail = () => new Refusal(404, 'NOT_FOUND', 'There is no such email message.');

const mailItemInput = z.strictObject({
  internetMessageId: z.string().min(1).max(300),
  subject: z.string().max(400).default('(No subject)'),
  sender: z.string().max(300).default(''),
  recipients: z.string().max(600).default(''),
  folder: z.string().min(1).max(100).default('inbox'),
  sentAt: z.iso.datetime({ error: 'Give the sent date as an ISO timestamp.' }),
  bodyText: z.string().max(200_000).default(''),
  attachments: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(200),
        ext: z.string().max(10),
        contentBase64: z.string().max(2_000_000),
      }),
    )
    .max(20)
    .default([]),
});

/**
 * Mail: each person connects their own mailbox, Personal folders stay private,
 * owners can hide individual emails, and mails can be searched or filed into Matters (batch 9).
 */
export const MAIL_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/mailboxes',
    permission: 'office.mail.view',
    kind: 'read',
    input: { query: paged({}) },
    async work({ tx, user, query, access }) {
      // The whole office's mailboxes for an office-wide role; one's own for a role in a Business only.
      const wholeOffice = access.may('office.mail.view', officeAsAWhole(user.campusId));
      if (wholeOffice) access.requireAt(officeAsAWhole(user.campusId));
      else if ((await mailReaderOf(tx, user, access)).businessIds.length === 0) {
        throw new Refusal(403, 'NOT_ALLOWED', 'You may not read the office’s mail.');
      }
      const found = mailboxes(tx)
        .leftJoin('shadow_users', 'shadow_users.id', 'mailboxes.owner_user_id')
        .where('mailboxes.campus_id', user.campusId)
        .modify((q) => {
          if (!wholeOffice) void q.where('mailboxes.owner_user_id', user.userId);
        });
      const { total, rows } = await pageOf<MailboxRow & { owner_name: string | null }>(
        found,
        query,
        [
          { column: 'mailboxes.created_at', order: 'desc' },
          { column: 'mailboxes.id', order: 'asc' },
        ],
        ['mailboxes.*', 'shadow_users.display_name as owner_name'],
      );
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map(showMailbox),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/mailboxes',
    permission: 'office.mail.connect',
    kind: 'act',
    input: {
      body: z.strictObject({
        address: z
          .string({ error: 'Type the email address of your mailbox.' })
          .transform((s) => tidy(s).toLowerCase())
          .pipe(z.string().email({ error: 'Type a valid email address.' }).max(200)),
        provider: z.enum(['standin', 'microsoft', 'gmail', 'imap'], {
          error: 'Pick standin, microsoft, gmail, or imap.',
        }),
        visibility: z
          .enum(['office', 'chairman', 'owner'], {
            error: 'Pick office, chairman, or owner.',
          })
          .default('office'),
        startDate: z.iso.date({ error: 'Give the start date as year-month-day.' }),
        // Batch 18: the Microsoft account it lives in (none = the office's primary one), and its Business.
        accountId: input.id().nullable().optional(),
        businessId: input.id().nullable().optional(),
      }),
    },
    async work({ tx, user, body, access, record }) {
      const place = await mailPlace(
        tx,
        user,
        access,
        'office.mail.connect',
        body.businessId ?? null,
      );
      access.requireAt(place);

      if (body.provider === 'gmail' || body.provider === 'imap') {
        // Sri, 6 Dec: Gmail is mostly personal. Google lets no outside app read a personal Gmail
        // without its own long review, and the office keeps no Google password: forwarding it is.
        throw new Refusal(
          400,
          'FORWARD_GMAIL',
          'The app reads Microsoft mailboxes only. In Gmail, forward this mail to a mailbox in the office’s Microsoft account (Settings → Forwarding, with a filter if only some mail should come), then connect that mailbox here.',
        );
      }
      const accountId = body.accountId ?? null;
      if (accountId !== null) {
        const account = await mailAccounts(tx)
          .where({ id: accountId, campus_id: user.campusId })
          .first<MailAccountRow | undefined>();
        if (account === undefined || !account.enabled) {
          throw new Refusal(
            400,
            'NO_SUCH_ACCOUNT',
            'Pick one of the office’s Microsoft accounts that is switched on.',
          );
        }
      }
      const businessId = body.businessId ?? null;
      if (businessId !== null) {
        const reader = await mailReaderOf(tx, user, access);
        if (!reader.businessIds.includes(businessId)) {
          throw new Refusal(400, 'NO_SUCH_BUSINESS', 'Pick a Business you work in.');
        }
      }

      if (
        body.visibility === 'chairman' &&
        !access.may('office.mail.chairman', officeAsAWhole(user.campusId))
      ) {
        throw new Refusal(
          403,
          'NOT_ALLOWED',
          "Only the Chairman or someone trusted with the Chairman's mailbox can mark a mailbox as Chairman's mail.",
        );
      }
      const existing = await mailboxes(tx)
        .where({ campus_id: user.campusId })
        .whereRaw('lower(address) = ?', [body.address])
        .first<MailboxRow | undefined>();
      if (existing !== undefined) {
        throw new Refusal(
          409,
          'ALREADY_CONNECTED',
          `The mailbox "${body.address}" is already connected.`,
        );
      }

      const [made] = await mailboxes(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          owner_user_id: user.userId,
          address: body.address,
          provider: body.provider,
          visibility: body.visibility,
          start_date: body.startDate,
          account_id: accountId,
          business_id: businessId,
        })
        .returning<MailboxRow[]>('*');
      if (made === undefined) throw new Error('The mailbox was not saved.');

      await record({
        place,
        recordType: 'mailbox',
        recordId: made.id,
        change: {
          connected: {
            address: made.address,
            provider: made.provider,
            visibility: made.visibility,
            account: accountId,
            business: businessId,
          },
        },
      });

      return { status: 201, body: showMailbox(made) };
    },
  }),

  route({
    method: 'post',
    path: '/mailboxes/:id/disconnect',
    permission: 'office.mail.connect',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, params, access, record, unchanged }) {
      const box = await mailboxes(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .forUpdate()
        .first<MailboxRow | undefined>();
      if (box === undefined) throw noSuchMailbox();
      const place = await mailPlace(tx, user, access, 'office.mail.connect', box.business_id);
      access.requireAt(place);
      if (box.owner_user_id !== user.userId) {
        throw new Refusal(
          403,
          'NOT_YOURS',
          'Only the person who owns this mailbox can disconnect it.',
        );
      }
      if (!box.active) {
        unchanged();
        return { status: 200, body: showMailbox(box) };
      }
      const [done] = await mailboxes(tx)
        .where('id', box.id)
        .update({ active: false, updated_at: tx.fn.now() })
        .returning<MailboxRow[]>('*');
      if (done === undefined) throw noSuchMailbox();

      await record({
        place,
        recordType: 'mailbox',
        recordId: box.id,
        change: { disconnected: { address: box.address } },
      });
      return { status: 200, body: showMailbox(done) };
    },
  }),

  route({
    method: 'post',
    path: '/mailboxes/:id/sync',
    permission: 'office.mail.connect',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z
        .strictObject({
          messages: z.array(mailItemInput).max(50).default([]),
        })
        .default({ messages: [] }),
    },
    async work({ tx, user, now, params, body, access, record }) {
      const box = await mailboxes(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .forUpdate()
        .first<MailboxRow | undefined>();
      if (box === undefined) throw noSuchMailbox();
      const place = await mailPlace(tx, user, access, 'office.mail.connect', box.business_id);
      access.requireAt(place);
      if (box.owner_user_id !== user.userId) {
        throw new Refusal(403, 'NOT_YOURS', 'Only the mailbox owner can sync their mailbox.');
      }
      if (!box.active) {
        throw new Refusal(409, 'DISCONNECTED', 'This mailbox is disconnected.');
      }

      const incoming = body.messages.map((m) => ({
        internetMessageId: m.internetMessageId,
        subject: m.subject,
        sender: m.sender,
        recipients: m.recipients,
        folder: m.folder,
        sentAt: new Date(m.sentAt),
        bodyText: m.bodyText,
        attachments: m.attachments.map((a) => ({
          name: a.name,
          ext: a.ext,
          bytes: Buffer.from(a.contentBase64, 'base64'),
        })),
      }));

      const counts = await ingestMailboxMessages(tx, box, incoming, now);
      await record({
        place,
        recordType: 'mailbox',
        recordId: box.id,
        change: { synced: counts },
      });
      return { status: 200, body: { mailboxId: box.id, ...counts } };
    },
  }),

  route({
    method: 'get',
    path: '/mail',
    permission: 'office.mail.view',
    kind: 'read',
    input: {
      query: paged({
        q: z.string().trim().max(120).optional(),
      }),
    },
    async work({ tx, user, query, access }) {
      const who = await mailReaderOf(tx, user, access);
      if (!who.office && who.businessIds.length === 0) {
        throw new Refusal(403, 'NOT_ALLOWED', 'You may not read the office’s mail.');
      }

      const found = visibleMail(
        mailMessages(tx).where('campus_id', user.campusId).whereNull('hidden_at'),
        who,
      ).modify((qb) => {
        const term = query.q;
        if (term !== undefined && term !== '') {
          const like = `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
          void qb.andWhere((any) => {
            void any
              .whereRaw("tsv @@ websearch_to_tsquery('english', ?)", [term])
              .orWhereILike('subject', like)
              .orWhereILike('sender', like);
          });
        }
      });

      const { total, rows } = await pageOf<MailMessageRow>(found, query, [
        { column: 'sent_at', order: 'desc' },
        { column: 'id', order: 'asc' },
      ]);
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map(showMail),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/mail/notices',
    permission: 'office.register.view',
    kind: 'read',
    input: { query: paged({}) },
    async work({ tx, user, query, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const found = mailNotices(tx).where('campus_id', user.campusId);
      const { total, rows } = await pageOf<MailNoticeRow>(found, query, [
        { column: 'created_at', order: 'desc' },
        { column: 'id', order: 'asc' },
      ]);
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((r) => ({
            id: r.id,
            mailId: r.mail_id,
            documentId: r.document_id,
            kind: r.kind,
            details: r.details,
            createdAt: r.created_at.toISOString(),
          })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/mail/:id/hide',
    permission: 'office.mail.hide',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access, record, unchanged }) {
      const row = await mailMessages(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .forUpdate()
        .first<MailMessageRow | undefined>();
      if (row === undefined) throw noSuchMail();
      const place = await mailPlace(tx, user, access, 'office.mail.hide', row.business_id);
      access.requireAt(place);
      if (!row.owner_ids.includes(user.userId)) {
        throw new Refusal(
          403,
          'NOT_YOURS',
          'Only an owner of a mailbox holding this email can hide it.',
        );
      }
      if (row.hidden_at !== null) {
        unchanged();
        return { status: 200, body: { id: row.id, hidden: true } };
      }
      await mailMessages(tx)
        .where('id', row.id)
        .update({ hidden_by: user.userId, hidden_at: now, updated_at: tx.fn.now() });

      await record({
        place,
        recordType: 'mail',
        recordId: row.id,
        change: { hidden: true },
      });
      return { status: 200, body: { id: row.id, hidden: true } };
    },
  }),

  route({
    method: 'post',
    path: '/mail/:id/file',
    permission: 'office.inbox.file',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        matterId: input.id('Pick the Matter this email belongs to.'),
        room: z.enum(FILING_ROOMS, { error: 'Pick the room this email goes to.' }),
        title: paperTitle,
        ...paperTags,
      }),
    },
    async work({ tx, user, now, params, body, access, record, vault }) {
      const { matter, business } = await findMatter(tx, body.matterId);
      const place = enterBusiness(access, business);
      if (body.room === 'confidential' && !access.may('office.confidential.open', place)) {
        throw new Refusal(
          403,
          'NOT_NAMED',
          'You are not named for the Confidential room, so you cannot file a paper there.',
        );
      }
      refuseIfClosed(business);
      if (matter.state !== 'open') {
        throw new Refusal(
          409,
          'CLOSED',
          'This Matter is closed or merged, so nothing can be filed into it.',
        );
      }
      refuseStateMarks(body.title);

      const mail = await mailMessages(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .whereNull('hidden_at')
        .forUpdate()
        .first<MailMessageRow | undefined>();
      if (mail === undefined) throw noSuchMail();
      if (!mayReadMail(mail, await mailReaderOf(tx, user, access))) throw noSuchMail();
      if (mail.filed_document_id !== null) {
        throw new Refusal(409, 'ALREADY_FILED', 'This email has already been filed.');
      }
      if ((await twinInMatter(tx, matter.id, body.title, 'txt')) !== undefined) {
        throw titleTaken(body.title);
      }

      const content = Buffer.from(
        `Subject: ${mail.subject}\nFrom: ${mail.sender}\nTo: ${mail.recipients}\nDate: ${mail.sent_at.toISOString()}\n\n${mail.body_text}`,
        'utf8',
      );
      const stored = await vault.put(
        whereOf(body.room, business, matter, body.title, 'txt'),
        content,
        now,
      );

      const [paper] = await documents(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          business_id: business.id,
          matter_id: matter.id,
          room: body.room,
          title: body.title,
          ext: 'txt',
          doc_type: body.docType,
          status:
            body.room === 'records' ? 'record' : body.room === 'library' ? 'reference' : 'draft',
          party: body.party ?? (mail.sender || null),
          // India's day the mail came on, not the UTC one (21 Dec 2026).
          doc_date: body.docDate ?? indiaDay(mail.sent_at),
          ref_no: body.refNo,
          summary: body.summary,
          origin: 'mail',
          checked: true,
          vault_item_id: stored.itemId,
          fingerprint: stored.fingerprint,
          size: stored.size,
          created_by: user.userId,
        })
        .returning<DocumentRow[]>('*');
      if (paper === undefined) throw new Error('The email paper was not saved.');

      await mailMessages(tx)
        .where('id', mail.id)
        .update({ filed_document_id: paper.id, updated_at: tx.fn.now() });
      await readTextOf(tx, vault, paper, now, content);

      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: { filedFromMail: { mailId: mail.id, title: paper.title, room: paper.room } },
      });
      return { status: 201, body: showDocument(paper) };
    },
  }),
];
