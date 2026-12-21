import type { Knex } from 'knex';
import { dayOnly } from '../services/documents';
import { externalApiHeaders } from '../auth/external';
import { addEntry, registerEntries } from '../services/registers';
import { documents, type DocumentRow } from '../services/documents';
import { indiaDay, revisions, type RevisionRow } from '../services/revisions';
import { fingerprintOf } from '../vault';

export type MailProviderKind = 'standin' | 'microsoft' | 'gmail' | 'imap';
export type MailVisibility = 'office' | 'chairman' | 'owner';

export interface MailboxRow {
  id: string;
  org_id: string;
  campus_id: string;
  owner_user_id: string;
  address: string;
  provider: MailProviderKind;
  visibility: MailVisibility;
  start_date: Date | string;
  delta_cursor: string | null;
  active: boolean;
  last_synced_at: Date | null;
  /** Batch 18: the Microsoft account it lives in (null = the primary one), its Business, its folders' read marks, its last error. */
  account_id: string | null;
  business_id: string | null;
  cursors: Record<string, string>;
  last_error: string | null;
}

export interface MailAttachment {
  name: string;
  ext: string;
  size: number;
  fingerprint: string;
  /** Optional raw bytes kept in memory during sync/filing when provided. */
  contentBase64?: string;
}

export interface MailMessageRow {
  id: string;
  org_id: string;
  campus_id: string;
  internet_message_id: string;
  subject: string;
  sender: string;
  recipients: string;
  folder: string;
  sent_at: Date;
  body_text: string;
  attachments: MailAttachment[];
  mailbox_ids: string[];
  owner_ids: string[];
  visibility: MailVisibility;
  hidden_by: string | null;
  hidden_at: Date | null;
  filed_document_id: string | null;
  /** The Business whose mail it is (Batch 18); null = the office's. */
  business_id: string | null;
}

export interface MailNoticeRow {
  id: string;
  org_id: string;
  campus_id: string;
  mail_id: string;
  document_id: string;
  kind: 'draft_sent_outside';
  details: string;
  created_at: Date;
}

export interface IncomingMail {
  internetMessageId: string;
  subject: string;
  sender: string;
  recipients: string;
  folder: string;
  sentAt: Date;
  bodyText: string;
  attachments?: { name: string; ext: string; bytes: Buffer }[];
}

export interface MailProvider {
  fetchDelta(options: {
    address: string;
    cursor: string | null;
    accessToken: string;
  }): Promise<{ messages: IncomingMail[]; cursor: string }>;
}

/** Microsoft Graph mail delta client (uses caller-supplied OAuth token on server). */
export const microsoftMailProvider: MailProvider = {
  async fetchDelta({ address, cursor, accessToken }) {
    const url =
      cursor ??
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(address)}/messages/delta?$top=50`;
    const res = await fetch(url, {
      headers: externalApiHeaders(accessToken),
    });
    if (!res.ok) {
      throw new Error(`Microsoft mail sync failed with status ${res.status}.`);
    }
    const data = (await res.json()) as {
      value?: {
        internetMessageId?: string;
        subject?: string;
        from?: { emailAddress?: { address?: string } };
        toRecipients?: { emailAddress?: { address?: string } }[];
        receivedDateTime?: string;
        bodyPreview?: string;
        parentFolderId?: string;
      }[];
      '@odata.deltaLink'?: string;
      '@odata.nextLink'?: string;
    };
    const messages: IncomingMail[] = (data.value ?? [])
      .filter((m) => m.internetMessageId !== undefined)
      .map((m) => ({
        internetMessageId: m.internetMessageId ?? '',
        subject: m.subject ?? '(No subject)',
        sender: m.from?.emailAddress?.address ?? '',
        recipients: (m.toRecipients ?? [])
          .map((r) => r.emailAddress?.address ?? '')
          .filter(Boolean)
          .join(', '),
        folder: 'inbox',
        sentAt: new Date(m.receivedDateTime ?? Date.now()),
        bodyText: m.bodyPreview ?? '',
      }));
    return {
      messages,
      cursor: data['@odata.deltaLink'] ?? data['@odata.nextLink'] ?? cursor ?? '',
    };
  },
};

export const mailboxes = (tx: Knex.Transaction) => tx.withSchema('office').table('mailboxes');
export const mailMessages = (tx: Knex.Transaction) =>
  tx.withSchema('office').table('mail_messages');
export const mailNotices = (tx: Knex.Transaction) => tx.withSchema('office').table('mail_notices');

const NEWSLETTER_HINT = /\b(unsubscribe|newsletter|list-unsubscribe)\b/i;

export function showMailbox(row: MailboxRow & { owner_name?: string | null }) {
  // A date column comes back as midnight on this machine's calendar: read it the same way (21 Dec 2026).
  const startDate = dayOnly(row.start_date) ?? '';
  return {
    id: row.id,
    address: row.address,
    provider: row.provider,
    visibility: row.visibility,
    startDate,
    active: row.active,
    owner: { id: row.owner_user_id, name: row.owner_name ?? null },
    lastSyncedAt: row.last_synced_at?.toISOString() ?? null,
    accountId: row.account_id ?? null,
    businessId: row.business_id ?? null,
    lastError: row.last_error ?? null,
  };
}

export function showMail(row: MailMessageRow) {
  return {
    id: row.id,
    internetMessageId: row.internet_message_id,
    subject: row.subject,
    sender: row.sender,
    recipients: row.recipients,
    folder: row.folder,
    sentAt: row.sent_at.toISOString(),
    bodyPreview: row.body_text.slice(0, 260),
    bodyText: row.body_text,
    attachments: row.attachments.map((a) => ({
      name: a.name,
      ext: a.ext,
      size: a.size,
      fingerprint: a.fingerprint,
    })),
    mailboxCount: row.mailbox_ids.length,
    visibility: row.visibility,
    hidden: row.hidden_at !== null,
    filedDocumentId: row.filed_document_id,
  };
}

/** Most strict visibility wins if a mail appears in multiple mailboxes? Office > Chairman > Owner. */
function mergeVisibility(a: MailVisibility, b: MailVisibility): MailVisibility {
  if (a === 'office' || b === 'office') return 'office';
  if (a === 'chairman' || b === 'chairman') return 'chairman';
  return 'owner';
}

/**
 * Ingests synced messages for a mailbox:
 * - Never reads a `Personal` folder.
 * - Ignores messages earlier than `mailbox.start_date` and newsletters.
 * - Deduplicates by `internet_message_id` across connected mailboxes.
 * - Matches `sent` attachments against `outward_copies` (auto-filling the outward register)
 *   or working drafts (raising a `draft_sent_outside` notice for the records owner).
 */
export async function ingestMailboxMessages(
  tx: Knex.Transaction,
  mailbox: MailboxRow,
  incoming: readonly IncomingMail[],
  at: Date,
): Promise<{ imported: number; deduplicated: number; outwardAdded: number; draftNotices: number }> {
  // The start day is India's: from midnight in India, read off the date column as this machine's
  // calendar holds it (21 Dec 2026: on a UTC server the first 5½ hours of the day were left out, on an
  // India-time machine the day before came in).
  const startDay = dayOnly(mailbox.start_date) ?? '1970-01-01';
  const startCutoff = new Date(`${startDay}T00:00:00.000+05:30`);

  let imported = 0;
  let deduplicated = 0;
  let outwardAdded = 0;
  let draftNotices = 0;

  for (const msg of incoming) {
    const folder = msg.folder.trim();
    if (folder.toLowerCase() === 'personal') continue;
    if (msg.sentAt < startCutoff) continue;
    if (NEWSLETTER_HINT.test(msg.bodyText)) continue;

    const attachments: MailAttachment[] = (msg.attachments ?? []).map((att) => ({
      name: att.name,
      ext: att.ext.toLowerCase(),
      size: att.bytes.length,
      fingerprint: fingerprintOf(att.bytes),
      contentBase64: att.bytes.toString('base64'),
    }));

    const existing = await mailMessages(tx)
      .where({ campus_id: mailbox.campus_id, internet_message_id: msg.internetMessageId })
      .forUpdate()
      .first<MailMessageRow | undefined>();

    let mailRow: MailMessageRow;
    if (existing !== undefined) {
      const mIds = existing.mailbox_ids.includes(mailbox.id)
        ? existing.mailbox_ids
        : [...existing.mailbox_ids, mailbox.id];
      const oIds = existing.owner_ids.includes(mailbox.owner_user_id)
        ? existing.owner_ids
        : [...existing.owner_ids, mailbox.owner_user_id];
      const [updated] = await mailMessages(tx)
        .where('id', existing.id)
        .update({
          mailbox_ids: JSON.stringify(mIds),
          owner_ids: JSON.stringify(oIds),
          visibility: mergeVisibility(existing.visibility, mailbox.visibility),
          updated_at: tx.fn.now(),
        })
        .returning<MailMessageRow[]>('*');
      if (updated === undefined) throw new Error('Mail update failed.');
      mailRow = updated;
      deduplicated += 1;
    } else {
      const [inserted] = await mailMessages(tx)
        .insert({
          org_id: mailbox.org_id,
          campus_id: mailbox.campus_id,
          business_id: mailbox.business_id ?? null,
          internet_message_id: msg.internetMessageId,
          subject: msg.subject.trim() || '(No subject)',
          sender: msg.sender.trim(),
          recipients: msg.recipients.trim(),
          folder,
          sent_at: msg.sentAt,
          body_text: msg.bodyText,
          attachments: JSON.stringify(attachments),
          mailbox_ids: JSON.stringify([mailbox.id]),
          owner_ids: JSON.stringify([mailbox.owner_user_id]),
          visibility: mailbox.visibility,
        })
        .returning<MailMessageRow[]>('*');
      if (inserted === undefined) throw new Error('Mail insert failed.');
      mailRow = inserted;
      imported += 1;
    }

    if (folder.toLowerCase().startsWith('sent')) {
      const sentDay = indiaDay(msg.sentAt);
      const today = indiaDay(at);
      for (const att of attachments) {
        const outward = await tx
          .withSchema('office')
          .table('outward_copies')
          .where({ campus_id: mailbox.campus_id, fingerprint: att.fingerprint })
          .first<{ id: string; revision_id: string } | undefined>();
        const rev =
          outward !== undefined
            ? await revisions(tx).where('id', outward.revision_id).first<RevisionRow | undefined>()
            : await revisions(tx)
                .where({ campus_id: mailbox.campus_id, fingerprint: att.fingerprint })
                .whereNull('withdrawn_at')
                .orderBy('stamped_at', 'desc')
                .first<RevisionRow | undefined>();
        if (rev !== undefined) {
          const doc = await documents(tx)
            .where('id', rev.document_id)
            .first<DocumentRow | undefined>();
          if (doc !== undefined) {
            const dup = await registerEntries(tx)
              .where({
                campus_id: mailbox.campus_id,
                direction: 'outward',
                revision_id: rev.id,
                entry_date: sentDay,
                party: msg.recipients || msg.sender,
              })
              .first<{ id: string } | undefined>();
            if (dup === undefined) {
              await addEntry(tx, {
                orgId: mailbox.org_id,
                campusId: mailbox.campus_id,
                businessId: doc.business_id,
                direction: 'outward',
                entryDate: sentDay,
                party: msg.recipients || 'Email recipient',
                subject: doc.title,
                mode: 'email',
                theirRef: null,
                takenBy: null,
                proof: `Sent mail: ${msg.internetMessageId}`,
                dueDate: null,
                keptAt: null,
                documentId: doc.id,
                revisionId: rev.id,
                confidential: doc.room === 'confidential',
                by: mailbox.owner_user_id,
                at,
                today,
              });
              outwardAdded += 1;
            }
          }
        } else {
          // Check if a working paper (draft) was emailed outside without a stamped copy.
          const working = await documents(tx)
            .where({ campus_id: mailbox.campus_id, fingerprint: att.fingerprint, room: 'working' })
            .whereNull('removed_at')
            .first<DocumentRow | undefined>();
          if (working !== undefined) {
            const existsNotice = await mailNotices(tx)
              .where({ mail_id: mailRow.id, document_id: working.id })
              .first<{ id: string } | undefined>();
            if (existsNotice === undefined) {
              await mailNotices(tx).insert({
                org_id: mailbox.org_id,
                campus_id: mailbox.campus_id,
                mail_id: mailRow.id,
                document_id: working.id,
                kind: 'draft_sent_outside',
                details: `Working file "${working.title}" was sent by email to ${msg.recipients || 'outside'} without being marked Final.`,
              });
              draftNotices += 1;
            }
          }
        }
      }
    }
  }

  await mailboxes(tx)
    .where('id', mailbox.id)
    .update({ last_synced_at: at, updated_at: tx.fn.now() });

  return { imported, deduplicated, outwardAdded, draftNotices };
}

/**
 * Who may read a mail (one rule for every list and every single mail, Batch 18): office mail, the
 * Chairman's mail for those trusted with it, a person's own mailbox's mail; and a mail of a Business
 * only for people whose roles reach that Business (the Chairman reaches every one). A mailbox's own
 * owner always reads its mail.
 */
export interface MailReader {
  userId: string;
  seesChairman: boolean;
  /** Whether the person reads the office's own mail (a role for the whole office). */
  office: boolean;
  /** The Businesses this person reaches. */
  businessIds: readonly string[];
}

export function visibleMail<Q extends Knex.QueryBuilder>(query: Q, who: MailReader): Q {
  const own = JSON.stringify([who.userId]);
  void query.andWhere((vis) => {
    void vis.where('mail_messages.visibility', 'office');
    if (who.seesChairman) void vis.orWhere('mail_messages.visibility', 'chairman');
    void vis.orWhereRaw('mail_messages.owner_ids @> ?::jsonb', [own]);
  });
  void query.andWhere((biz) => {
    if (who.office) void biz.whereNull('mail_messages.business_id');
    void biz
      .orWhereIn('mail_messages.business_id', [...who.businessIds])
      .orWhereRaw('mail_messages.owner_ids @> ?::jsonb', [own]);
  });
  return query;
}

export function mayReadMail(mail: MailMessageRow, who: MailReader): boolean {
  const owner = mail.owner_ids.includes(who.userId);
  if (owner) return true;
  if (mail.visibility === 'owner') return false;
  if (mail.visibility === 'chairman' && !who.seesChairman) return false;
  return mail.business_id === null ? who.office : who.businessIds.includes(mail.business_id);
}
