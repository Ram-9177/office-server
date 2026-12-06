import type { Knex } from 'knex';
import { externalApiHeaders } from '../auth/external';
import { outboundFetch } from '../connections/store';
import { GRAPH } from '../connections/vault';
import { ingestMailboxMessages, mailboxes, type IncomingMail, type MailboxRow } from './index';
import { NotConnected, tokenForAccount } from './accounts';

/**
 * Reads the office's mailboxes from Microsoft, each minute (Batch 18). Before this, mail came in only
 * when something posted it to the app.
 *
 * Only two folders are read: Inbox and Sent Items. A Personal folder, or any folder a person made, is
 * never read: the rule "the Personal folder is never read" holds by what is asked, not by a name.
 * Each folder is read from where it was left (Microsoft's own change mark), a few pages a beat, so a
 * full mailbox comes in over several minutes and never holds the beat long. An attachment over the
 * limit is left in the mailbox. A mailbox that fails says why on its card; the others go on.
 */
const FOLDERS = [
  { graph: 'inbox', name: 'inbox' },
  { graph: 'sentitems', name: 'sent' },
] as const;
const PAGES_A_BEAT = 4;
const MOST_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MOST_BODY_CHARS = 200_000;
const FIELDS =
  'internetMessageId,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,body,hasAttachments';

interface GraphMessage {
  id?: string;
  internetMessageId?: string;
  subject?: string;
  from?: { emailAddress?: { address?: string } };
  toRecipients?: { emailAddress?: { address?: string } }[];
  ccRecipients?: { emailAddress?: { address?: string } }[];
  receivedDateTime?: string;
  sentDateTime?: string;
  body?: { content?: string };
  hasAttachments?: boolean;
  '@removed'?: unknown;
}

const addresses = (list: GraphMessage['toRecipients']) =>
  (list ?? [])
    .map((r) => r.emailAddress?.address ?? '')
    .filter((a) => a !== '')
    .join(', ');

async function read<T>(token: () => Promise<string>, url: string): Promise<T> {
  const res = await outboundFetch(url, {
    headers: externalApiHeaders(await token(), { Prefer: 'outlook.body-content-type="text"' }),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      'Microsoft refused to read this mailbox: the app needs the Mail.Read permission, given by the admin.',
    );
  }
  if (res.status === 404) throw new Error('Microsoft does not know this mailbox address.');
  if (!res.ok)
    throw new Error(
      `Microsoft answered ${res.status} while reading mail; it is tried again next minute.`,
    );
  return (await res.json()) as T;
}

async function attachmentsOf(token: () => Promise<string>, address: string, id: string) {
  const got = await read<{
    value?: { '@odata.type'?: string; name?: string; size?: number; contentBytes?: string }[];
  }>(
    token,
    `${GRAPH}/users/${encodeURIComponent(address)}/messages/${encodeURIComponent(id)}/attachments`,
  );
  return (got.value ?? [])
    .filter(
      (a) =>
        a['@odata.type'] === '#microsoft.graph.fileAttachment' &&
        typeof a.contentBytes === 'string' &&
        (a.size ?? 0) <= MOST_ATTACHMENT_BYTES,
    )
    .map((a) => {
      const name = a.name ?? 'attachment';
      const dot = name.lastIndexOf('.');
      return {
        name,
        ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
        bytes: Buffer.from(a.contentBytes ?? '', 'base64'),
      };
    });
}

/** One mailbox, one beat: each folder from where it was left. Returns how many mails came in. */
export async function syncMailbox(
  tx: Knex.Transaction,
  box: MailboxRow,
  at: Date,
): Promise<number> {
  const token = await tokenForAccount(tx, box.campus_id, box.account_id);
  const cursors: Record<string, string> = { ...(box.cursors ?? {}) };
  let imported = 0;
  for (const folder of FOLDERS) {
    let url =
      cursors[folder.name] ??
      `${GRAPH}/users/${encodeURIComponent(box.address)}/mailFolders/${folder.graph}/messages/delta?$select=${FIELDS}&$top=50`;
    for (let page = 0; page < PAGES_A_BEAT; page += 1) {
      const got = await read<{
        value?: GraphMessage[];
        '@odata.nextLink'?: string;
        '@odata.deltaLink'?: string;
      }>(token, url);
      const incoming: IncomingMail[] = [];
      for (const m of got.value ?? []) {
        if (m['@removed'] !== undefined || !m.internetMessageId) continue;
        incoming.push({
          internetMessageId: m.internetMessageId,
          subject: m.subject ?? '(No subject)',
          sender: m.from?.emailAddress?.address ?? '',
          recipients: [addresses(m.toRecipients), addresses(m.ccRecipients)]
            .filter((x) => x !== '')
            .join(', '),
          folder: folder.name,
          sentAt: new Date(m.sentDateTime ?? m.receivedDateTime ?? at.toISOString()),
          bodyText: (m.body?.content ?? '').slice(0, MOST_BODY_CHARS),
          attachments:
            m.hasAttachments === true && m.id !== undefined
              ? await attachmentsOf(token, box.address, m.id)
              : [],
        });
      }
      if (incoming.length > 0) {
        imported += (await ingestMailboxMessages(tx, box, incoming, at)).imported;
      }
      const next = got['@odata.nextLink'];
      const done = got['@odata.deltaLink'];
      if (next !== undefined) {
        url = next;
        cursors[folder.name] = next;
        continue;
      }
      if (done !== undefined) cursors[folder.name] = done;
      break;
    }
  }
  await mailboxes(tx)
    .where('id', box.id)
    .update({
      cursors: JSON.stringify(cursors),
      last_synced_at: at,
      last_error: null,
      updated_at: tx.fn.now(),
    });
  return imported;
}

/** Every active Microsoft mailbox of the office, each in its own savepoint: one failing never stops the rest. */
export async function syncMailboxes(
  tx: Knex.Transaction,
  campusId: string,
  at: Date,
): Promise<{ mailboxes: number; imported: number; failed: number }> {
  const boxes = await mailboxes(tx)
    .where({ campus_id: campusId, active: true, provider: 'microsoft' })
    .orderBy('last_synced_at', 'asc', 'first')
    .select<MailboxRow[]>('*');
  let imported = 0;
  let failed = 0;
  for (const box of boxes) {
    try {
      imported += await tx.transaction((sp) => syncMailbox(sp, box, at));
    } catch (err) {
      failed += 1;
      const said =
        err instanceof NotConnected || err instanceof Error
          ? err.message.slice(0, 300)
          : 'The mailbox could not be read.';
      await mailboxes(tx).where('id', box.id).update({ last_error: said, updated_at: tx.fn.now() });
    }
  }
  return { mailboxes: boxes.length, imported, failed };
}
