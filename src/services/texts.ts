import type { Knex } from 'knex';
import { canRead, HEAVY, readWithTools } from '../text/tools';
import { extractText, MOST_BYTES, READERS, type TextState } from '../text/extract';
import { VaultError, type Vault } from '../vault';
import { documents, type DocumentRow } from './documents';

/**
 * The words of each paper, kept for search. They are read from the paper's file whenever the file
 * changes: when it is filed, when a version is saved, when Word saved it on the shared account.
 * Reading never stops the act it rides on: a file that cannot be read is written down as such.
 */
export interface TextRow {
  id: string;
  document_id: string;
  fingerprint: string;
  state: TextState;
  chars: number;
  read_at: Date;
}

export const documentTexts = (tx: Knex.Transaction) =>
  tx.withSchema('office').table('document_texts');

/** How the reading went, in words a person reads on the file card. */
export const TEXT_WORDS: Record<TextState, string> = {
  read: 'The words inside this file are searched.',
  ocr: 'The words of this scan were read by OCR and are searched. OCR can misread a word.',
  empty: 'This file holds no words to search. Its title and tags are searched.',
  no_reader:
    'The words inside this kind of file are not read yet. Its title and tags are searched.',
  too_big: 'This file is too large to read for search. Its title and tags are searched.',
  failed: 'The words inside this file could not be read. Its title and tags are searched.',
};

export const showText = (row: Pick<TextRow, 'state' | 'chars'> | undefined) =>
  row === undefined
    ? { state: 'waiting', chars: 0, says: 'The words inside this file have not been read yet.' }
    : { state: row.state, chars: row.chars, says: TEXT_WORDS[row.state] };

/**
 * Reads the words of a paper's file, if the file changed since they were last read. Gives the state.
 * The bytes may be handed in when the caller already holds them; otherwise they come from the vault.
 */
export async function readTextOf(
  tx: Knex.Transaction,
  vault: Vault,
  paper: Pick<
    DocumentRow,
    'id' | 'org_id' | 'campus_id' | 'ext' | 'fingerprint' | 'size' | 'vault_item_id'
  >,
  at: Date,
  bytes?: Buffer,
  heavy = false,
): Promise<TextState | 'waiting'> {
  const kept = await documentTexts(tx).where('document_id', paper.id).first<TextRow | undefined>();
  if (kept !== undefined && kept.fingerprint === paper.fingerprint) return kept.state;

  const kind = paper.ext.toLowerCase();
  // A PDF, a scan or an old Office file needs a program and can take a minute: inside an act it waits,
  // and the next look or sync reads it (`heavy` is true there).
  if (HEAVY.has(kind) && canRead(kind) && !heavy) return kept?.state ?? 'waiting';
  let read: { state: TextState; text: string };
  if (HEAVY.has(kind) && canRead(kind)) {
    try {
      const got = await readWithTools(bytes ?? (await vault.read(paper.vault_item_id)), kind);
      read = { state: got.ocr ? 'ocr' : got.state, text: got.text };
    } catch (err) {
      if (err instanceof VaultError) return kept?.state ?? 'failed';
      throw err;
    }
  } else if (!READERS.includes(kind)) read = { state: 'no_reader', text: '' };
  else if (Number(paper.size) > MOST_BYTES) read = { state: 'too_big', text: '' };
  else {
    try {
      read = extractText(bytes ?? (await vault.read(paper.vault_item_id)), paper.ext);
    } catch (err) {
      // The vault is away or the file is gone: the words wait for the next look.
      if (err instanceof VaultError) return kept?.state ?? 'failed';
      throw err;
    }
  }
  const row = {
    fingerprint: paper.fingerprint,
    state: read.state,
    body: read.text,
    chars: read.text.length,
    read_at: at,
  };
  if (kept === undefined) {
    await documentTexts(tx).insert({
      org_id: paper.org_id,
      campus_id: paper.campus_id,
      document_id: paper.id,
      ...row,
    });
  } else {
    await documentTexts(tx)
      .where('id', kept.id)
      .update({ ...row, updated_at: tx.fn.now() });
  }
  return read.state;
}

/**
 * Reads the words of the papers of an office whose file changed since its words were read, or was
 * never read: a few at a time, so that one look never takes long. Gives how many it read.
 */
/** How many heavy files one look or one sync reads. */
export const MOST_HEAVY_A_RUN = 3;

export async function readStaleTexts(
  tx: Knex.Transaction,
  vault: Vault,
  campusId: string,
  at: Date,
  most = 25,
  /**
   * The heartbeat's way (Batch 37): read until this moment (`performance.now()`), up to `most` papers and
   * any number of heavy ones. A look a person asks for keeps the old way: a few, quickly.
   */
  until?: number,
): Promise<number> {
  const stale = await documents(tx)
    .leftJoin('document_texts', 'document_texts.document_id', 'documents.id')
    .where('documents.campus_id', campusId)
    .whereNull('documents.removed_at')
    .andWhere((either) => {
      void either
        .whereNull('document_texts.id')
        .orWhereRaw('document_texts.fingerprint <> documents.fingerprint');
    })
    .orderBy('documents.updated_at', 'desc')
    .limit(most)
    .select<DocumentRow[]>('documents.*');
  // A heavy file (a PDF, a scan, an old Office file) takes a program and up to a minute: a few a run.
  let heavy = 0;
  let read = 0;
  for (const paper of stale) {
    if (until !== undefined && performance.now() >= until) break;
    const isHeavy = HEAVY.has(paper.ext.toLowerCase()) && canRead(paper.ext);
    if (until === undefined && isHeavy && heavy >= MOST_HEAVY_A_RUN) continue;
    if (isHeavy) heavy += 1;
    await readTextOf(tx, vault, paper, at, undefined, true);
    read += 1;
  }
  return read;
}
