import type { Knex } from 'knex';
import { OFFICE_CATALOGUE } from '../access';
import { READERS } from '../text/extract';
import { Refusal } from '../http/errors';
import type { Vault } from '../vault';
import type { DocumentRow } from './documents';
import {
  previewOf,
  tagOf,
  versionLines,
  type PreviewParagraph,
  type VersionLine,
  type Tag,
} from './preview';

/**
 * The trace beside the editor (Batch 35, Sri, 11 Dec 2026: "with the trace have option").
 *
 * Two readings of a paper, neither of which saves anything:
 * - the live trace: the paper as it stands in the editor now, walked as one more step after the newest
 *   version, so what was typed and not saved shows word by word beside who wrote everything else;
 * - the trail: the paper's versions one at a time, in order, each with what it changed, who saved it,
 *   as which role, when, and the note they left.
 * The words of the editor are read the same way as a saved Word file (written, then read), so a paragraph
 * the person did not touch is never shown as changed.
 */

export interface LiveTrace {
  /** Someone saved after this person opened the paper: their save would be refused. */
  someoneSaved: boolean;
  newest: { version: number; by: Tag };
  /** Changes made in the editor and not saved yet. */
  unsaved: { added: number; changed: number; removed: number };
  sinceVersion: number | null;
  openChanges: number;
  paragraphs: PreviewParagraph[];
}

export async function liveTrace(
  tx: Knex.Transaction,
  vault: Vault,
  paper: Pick<DocumentRow, 'id' | 'ext' | 'vault_item_id' | 'current_revision'>,
  ask: {
    baseVersion: number;
    inside: string[];
    who: { name: string; role: string | null; at: Date };
  },
): Promise<LiveTrace> {
  const newestLine: VersionLine | undefined = await versionLines(tx, paper.id)
    .orderBy('versions.n', 'desc')
    .first();
  if (newestLine === undefined) {
    throw new Refusal(404, 'NOT_FOUND', 'This paper has no version to trace yet.');
  }
  const newest = { version: newestLine.n, by: tagOf(newestLine) };
  if (newestLine.n !== ask.baseVersion) {
    return {
      someoneSaved: true,
      newest,
      unsaved: { added: 0, changed: 0, removed: 0 },
      sinceVersion: null,
      openChanges: 0,
      paragraphs: [],
    };
  }
  const acting = ask.who.role;
  const tag: Tag = {
    name: ask.who.name,
    role: ask.who.role,
    roleLabel: acting === null ? null : (OFFICE_CATALOGUE.labelOf(acting) ?? acting),
    at: ask.who.at.toISOString(),
    how: 'unsaved',
    wordAccount: null,
    version: newestLine.n + 1,
  };
  const preview = await previewOf(tx, vault, paper, { live: { inside: ask.inside, tag } });
  const unsaved = { added: 0, changed: 0, removed: 0 };
  for (const each of preview.paragraphs) {
    if (each.by.how === 'unsaved' && each.status !== 'same') unsaved[each.status] += 1;
  }
  return {
    someoneSaved: false,
    newest,
    unsaved,
    sinceVersion: preview.sinceVersion,
    openChanges: preview.openChanges,
    paragraphs: preview.paragraphs,
  };
}

export interface TrailStep {
  kind: 'tagged' | 'none';
  steps: number;
  step: { step: number; version: number; by: Tag; note: string | null; summary: string | null };
  paragraphs: PreviewParagraph[];
}

/** One step of the trail: version `step` (1 is the first), with what it changed from the one before. */
export async function trailStep(
  tx: Knex.Transaction,
  vault: Vault,
  paper: Pick<DocumentRow, 'id' | 'ext' | 'vault_item_id'>,
  step: number | undefined,
): Promise<TrailStep> {
  const counted = await tx
    .withSchema('office')
    .table('versions')
    .where('document_id', paper.id)
    .count<{ total: string }[]>('* as total');
  const steps = Number(counted[0]?.total ?? 0);
  const at = step ?? steps;
  if (steps === 0 || at < 1 || at > steps) {
    throw new Refusal(
      404,
      'NO_SUCH_STEP',
      steps === 0
        ? 'This paper has no versions yet.'
        : `This paper has ${steps} version${steps === 1 ? '' : 's'}. Pick a step from 1 to ${steps}.`,
    );
  }
  const here: VersionLine | undefined = await versionLines(tx, paper.id)
    .orderBy('versions.n', 'asc')
    .offset(at - 1)
    .first();
  if (here === undefined) throw new Refusal(404, 'NO_SUCH_STEP', 'There is no such step.');
  const show = {
    step: at,
    version: here.n,
    by: tagOf(here),
    note: here.note,
    summary: here.summary,
  };
  if (!READERS.includes(paper.ext.toLowerCase())) {
    return { kind: 'none', steps, step: show, paragraphs: [] };
  }
  // The paper as it stood at this version, with only what this version did marked: kept paragraphs keep
  // the name of whoever wrote them, however long ago.
  const preview = await previewOf(
    tx,
    vault,
    { ...paper, current_revision: null },
    {
      upTo: here.n,
      since: here.n - 1,
    },
  );
  return { kind: 'tagged', steps, step: show, paragraphs: preview.paragraphs };
}
