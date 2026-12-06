import type { Knex } from 'knex';
import { runtimeAi } from '../routes/ai';
import { canRead, HEAVY, readWithTools } from '../text/tools';
import { extractText, MOST_BYTES, READERS } from '../text/extract';
import { readingsOf } from '../text/diff';
import { syncMailboxes } from '../mail/sync';
import { VaultError, type Vault } from '../vault';
import { OFFICE_SETTINGS, SETTING_DEFAULTS, readSetting } from './settings';

/**
 * The heartbeat's own jobs (Batch 17), a few at a time so a small server stays quick for people:
 * 1. read the words of every version that has none yet, so a word only in an old version is found;
 * 2. when an AI is connected and on, write a summary of each version that has words and no summary.
 *    A Confidential paper is never sent to the AI unless the admin set `ai.confidential`.
 */
export const VERSIONS_A_BEAT = 10;
export const SUMMARIES_A_BEAT = 5;

export const versionTexts = (tx: Knex.Transaction) =>
  tx.withSchema('office').table('version_texts');

interface WaitingVersion {
  id: string;
  org_id: string;
  campus_id: string;
  document_id: string;
  vault_version_id: string;
  size: string;
  ext: string;
  vault_item_id: string;
}

export async function readVersionTexts(
  tx: Knex.Transaction,
  vault: Vault,
  campusId: string,
  at: Date,
  most = VERSIONS_A_BEAT,
): Promise<number> {
  const waiting = await tx
    .withSchema('office')
    .table('versions')
    .join('documents', 'documents.id', 'versions.document_id')
    .leftJoin('version_texts', 'version_texts.version_id', 'versions.id')
    .where('versions.campus_id', campusId)
    .whereNull('documents.removed_at')
    .whereNull('version_texts.id')
    .orderBy('versions.saved_at', 'desc')
    .limit(most)
    .select<WaitingVersion[]>(
      'versions.id',
      'versions.org_id',
      'versions.campus_id',
      'versions.document_id',
      'versions.vault_version_id',
      'versions.size',
      'documents.ext',
      'documents.vault_item_id',
    );
  let done = 0;
  for (const version of waiting) {
    const kind = version.ext.toLowerCase();
    let state: 'read' | 'unreadable' | 'too_big' = 'unreadable';
    let body: string | null = null;
    let readings: ReturnType<typeof readingsOf> | null = null;
    try {
      if (Number(version.size) > MOST_BYTES) state = 'too_big';
      else if (READERS.includes(kind) || (HEAVY.has(kind) && canRead(kind))) {
        const bytes = await vault.read(version.vault_item_id, version.vault_version_id);
        const got = HEAVY.has(kind) ? await readWithTools(bytes, kind) : extractText(bytes, kind);
        if (got.text.trim() !== '') {
          state = 'read';
          body = got.text;
        }
        if (kind === 'docx') readings = readingsOf(bytes, kind);
      }
    } catch (err) {
      // The vault is away: this version waits for the next beat.
      if (err instanceof VaultError) continue;
      state = 'unreadable';
    }
    await versionTexts(tx)
      .insert({
        org_id: version.org_id,
        campus_id: version.campus_id,
        document_id: version.document_id,
        version_id: version.id,
        state,
        body,
        ...keptReadings(readings),
        read_at: at,
      })
      .onConflict(['org_id', 'version_id'])
      .ignore();
    done += 1;
  }
  return done;
}

const keptReadings = (readings: ReturnType<typeof readingsOf> | null) =>
  readings === null
    ? {}
    : {
        paragraphs: JSON.stringify(readings.inside),
        outside: JSON.stringify(readings.outside),
        open_changes: readings.open,
      };

/**
 * Keeps the paragraphs of the Word versions read before they were kept (Batch 17), newest first, a few
 * a beat, so that opening a paper reads them from here and never waits on OneDrive.
 */
export async function keepParagraphs(
  tx: Knex.Transaction,
  vault: Vault,
  campusId: string,
  most = VERSIONS_A_BEAT,
): Promise<number> {
  const waiting = await versionTexts(tx)
    .join('versions', 'versions.id', 'version_texts.version_id')
    .join('documents', 'documents.id', 'version_texts.document_id')
    .where('version_texts.campus_id', campusId)
    .whereNull('version_texts.paragraphs')
    .whereNull('documents.removed_at')
    .whereRaw("lower(documents.ext) = 'docx'")
    .whereNot('version_texts.state', 'too_big')
    .orderBy('versions.saved_at', 'desc')
    .limit(most)
    .select<{ id: string; vault_item_id: string; vault_version_id: string }[]>(
      'version_texts.id',
      'documents.vault_item_id',
      'versions.vault_version_id',
    );
  let done = 0;
  for (const each of waiting) {
    let readings: ReturnType<typeof readingsOf>;
    try {
      readings = readingsOf(await vault.read(each.vault_item_id, each.vault_version_id), 'docx');
    } catch (err) {
      if (err instanceof VaultError) continue;
      readings = { inside: [], outside: [], open: 0 };
    }
    await versionTexts(tx)
      .where('id', each.id)
      .update({ ...keptReadings(readings), updated_at: tx.fn.now() });
    done += 1;
  }
  return done;
}

interface WaitingSummary {
  id: string;
  body: string;
  title: string;
  room: string;
  business_id: string;
}

export async function summariseVersions(
  tx: Knex.Transaction,
  campusId: string,
  at: Date,
  most = SUMMARIES_A_BEAT,
): Promise<number> {
  const ai = await runtimeAi(tx, campusId);
  if (!ai.on) return 0;
  const allowConfidential =
    (await readSetting(
      tx,
      OFFICE_SETTINGS,
      'ai.confidential',
      { campusId, businessId: null },
      at,
    )) ?? SETTING_DEFAULTS['ai.confidential'];
  const waiting = await versionTexts(tx)
    .join('documents', 'documents.id', 'version_texts.document_id')
    .where('version_texts.campus_id', campusId)
    .where('version_texts.state', 'read')
    .whereNull('version_texts.summary')
    .whereNull('documents.removed_at')
    .modify((q) => {
      if (!allowConfidential) void q.whereNot('documents.room', 'confidential');
    })
    .orderBy('version_texts.read_at', 'desc')
    .limit(most)
    .select<WaitingSummary[]>(
      'version_texts.id',
      'version_texts.body',
      'documents.title',
      'documents.room',
      'documents.business_id',
    );
  let done = 0;
  for (const each of waiting) {
    try {
      const summary = await ai.client.summarise({ title: each.title, text: each.body });
      if (summary.trim() === '') continue;
      await versionTexts(tx)
        .where('id', each.id)
        .update({ summary: summary.trim(), summary_by: 'ai', updated_at: tx.fn.now() });
      done += 1;
    } catch {
      // The AI is away or refused: the summary waits for a later beat. Nothing about the paper is logged.
      break;
    }
  }
  return done;
}

/** What each heartbeat does after the sync. */
export async function afterEachBeat(
  tx: Knex.Transaction,
  office: { orgId: string; campusId: string },
  at: Date,
  vault?: Vault,
): Promise<void> {
  if (vault !== undefined) {
    await readVersionTexts(tx, vault, office.campusId, at);
    await keepParagraphs(tx, vault, office.campusId);
  }
  await summariseVersions(tx, office.campusId, at);
  // Batch 18: the office's mailboxes, from Microsoft.
  await syncMailboxes(tx, office.campusId, at);
}
