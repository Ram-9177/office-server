import type { Knex } from 'knex';
import { OFFICE_CATALOGUE } from '../access';
import { diffParagraphs, readingsOf } from '../text/diff';
import { READERS } from '../text/extract';
import { VaultError, type Vault } from '../vault';
import type { DocumentRow } from './documents';

/**
 * The paper as the office reads it (Batch 17): its words, each paragraph tagged with who brought it in,
 * as which role and when. A paragraph that changed shows its added and removed words; a paragraph taken
 * out since the last Final shows struck through, with who took it out. The tags come from the versions:
 * each version belongs to the person, role and time it was saved with (in the app, in the preview, or in
 * Word through the heartbeat). None of this ever leaves the office: a clean copy has no tags.
 */
export interface Tag {
  name: string | null;
  role: string | null;
  roleLabel: string | null;
  at: string;
  how: string | null;
  wordAccount: string | null;
  version: number;
}

export interface Run {
  text: string;
  change: 'same' | 'added' | 'removed';
}

export interface PreviewParagraph {
  /** Where it stands among the paper's paragraphs now; a removed one has none. */
  index: number | null;
  text: string;
  status: 'same' | 'added' | 'changed' | 'removed';
  runs: Run[];
  by: Tag;
}

export interface Preview {
  kind: 'tagged' | 'exact_only' | 'none';
  /** Removed paragraphs are shown from this version on: the one the current Final was made from. */
  sinceVersion: number | null;
  versions: number;
  /** The newest version as it goes out: suggestions nobody accepted left out (Batch 17). */
  outside: string[];
  /** How many suggestions in the newest version are still open; they do not go out until accepted. */
  openChanges: number;
  /** What each version says, newest first, where it has been summarised (Batch 17). */
  summaries: { version: number; summary: string; tag: Tag }[];
  paragraphs: PreviewParagraph[];
}

export interface VersionLine {
  n: number;
  vault_version_id: string;
  saved_at: Date;
  how: string | null;
  saved_role: string | null;
  word_account: string | null;
  saved_by_name: string | null;
  note: string | null;
  body: string | null;
  summary: string | null;
  /** Kept by the heartbeat (Batch 17): how the version reads inside, as it goes out, and its open suggestions. */
  paragraphs: string[] | null;
  outside: string[] | null;
  open_changes: number | null;
}

/** The most versions the preview walks: older ones count as the first. */
export const MOST_VERSIONS = 30;

export const tagOf = (v: VersionLine): Tag => ({
  name: v.saved_by_name,
  role: v.saved_role,
  roleLabel:
    v.saved_role === null ? null : (OFFICE_CATALOGUE.labelOf(v.saved_role) ?? v.saved_role),
  at: v.saved_at.toISOString(),
  how: v.how,
  wordAccount: v.word_account,
  version: v.n,
});

export async function previewOf(
  tx: Knex.Transaction,
  vault: Vault,
  paper: Pick<DocumentRow, 'id' | 'ext' | 'vault_item_id' | 'current_revision'>,
  /**
   * Batch 19: show what changed after this version only ("since you last looked", or a version the
   * person picks). Without it, changes are shown since the version the current Final was made from.
   */
  options: {
    since?: number;
    /**
     * Batch 35: the paper as it stands in the editor now, not saved yet, walked as one more version after
     * the newest. Its paragraphs carry this tag (`how: 'unsaved'`), so the trace shows what the person
     * changed and has not saved, beside who wrote everything else.
     */
    live?: { inside: string[]; tag: Tag };
    /** Batch 35, the trail: the paper as it stood at this version, as if no later one existed. */
    upTo?: number;
  } = {},
): Promise<Preview> {
  const kind = paper.ext.toLowerCase();
  if (!READERS.includes(kind)) {
    return {
      kind: kind === 'pdf' ? 'exact_only' : 'none',
      sinceVersion: null,
      versions: 0,
      outside: [],
      openChanges: 0,
      summaries: [],
      paragraphs: [],
    };
  }
  const upTo = versionLines(tx, paper.id);
  if (options.upTo !== undefined) void upTo.where('versions.n', '<=', options.upTo);
  const all: VersionLine[] = await upTo.orderBy('versions.n', 'desc').limit(MOST_VERSIONS);
  const lines = all.reverse();
  if (lines.length === 0)
    return {
      kind: 'none',
      sinceVersion: null,
      versions: 0,
      outside: [],
      openChanges: 0,
      summaries: [],
      paragraphs: [],
    };

  // Removed paragraphs are shown since the version the current Final was made from (else since the first).
  const since = await tx
    .withSchema('office')
    .table('revisions')
    .join('versions', 'versions.id', 'revisions.from_version_id')
    .where('revisions.document_id', paper.id)
    .whereNull('revisions.withdrawn_at')
    .orderBy([
      { column: 'revisions.major', order: 'desc' },
      { column: 'revisions.minor', order: 'desc' },
    ])
    .first<{ n: number } | undefined>('versions.n');
  const sinceVersion = options.since ?? since?.n ?? null;

  let entries: PreviewParagraph[] = [];
  // Every version's words at once: kept ones from the database, the rest read side by side.
  const readings = await Promise.all(
    lines.map((version) => readingsOfVersion(vault, paper, version)),
  );
  const walk = lines.map((version, i) => ({
    n: version.n,
    words: readings.at(i)?.inside ?? [],
    tag: tagOf(version),
  }));
  if (options.live !== undefined) {
    walk.push({ n: options.live.tag.version, words: options.live.inside, tag: options.live.tag });
  }
  for (const [i, version] of walk.entries()) {
    const { words, tag } = version;
    if (i === 0) {
      entries = words.map((text) => ({
        index: null,
        text,
        status: 'same',
        runs: [{ text, change: 'same' }],
        by: tag,
      }));
      continue;
    }
    const kept = entries.filter((each) => each.status !== 'removed');
    const before = kept.map((each) => each.text);
    const steps = diffParagraphs(before, words);
    const showRemoved = sinceVersion === null || version.n > sinceVersion;
    const next: PreviewParagraph[] = [];
    let k = 0;
    for (const step of steps) {
      if (step.kind === 'same') {
        const old = kept[k];
        k += 1;
        if (old !== undefined) next.push(old);
      } else if (step.kind === 'added') {
        const text = step.after ?? '';
        next.push({
          index: null,
          text,
          status: 'added',
          runs: [{ text, change: 'added' }],
          by: tag,
        });
      } else if (step.kind === 'changed') {
        k += 1;
        const text = step.after ?? '';
        next.push({
          index: null,
          text,
          status: 'changed',
          runs: wordDiff(step.before ?? '', text),
          by: tag,
        });
      } else {
        k += 1;
        const text = step.before ?? '';
        if (showRemoved)
          next.push({
            index: null,
            text,
            status: 'removed',
            runs: [{ text, change: 'removed' }],
            by: tag,
          });
      }
    }
    // Removed paragraphs shown earlier stay where they were, after the paragraph that stood before them.
    entries = carryRemoved(entries, next, showRemoved);
  }
  if (sinceVersion !== null) {
    // What was already there at the version picked, or in the current Final, reads as plain text: only
    // what came after is marked. The tags still say who brought each part in.
    for (const each of entries) {
      if (each.status !== 'removed' && each.by.version <= sinceVersion) {
        each.status = 'same';
        each.runs = [{ text: each.text, change: 'same' }];
      }
    }
  }
  let index = 0;
  for (const each of entries) {
    if (each.status !== 'removed') {
      each.index = index;
      index += 1;
    }
  }
  const summaries = [...lines]
    .reverse()
    .filter((v): v is VersionLine & { summary: string } => v.summary !== null && v.summary !== '')
    .map((v) => ({ version: v.n, summary: v.summary, tag: tagOf(v) }));
  const newest = readings.at(-1);
  return {
    kind: 'tagged',
    sinceVersion,
    versions: lines.length,
    outside: newest?.outside ?? [],
    openChanges: newest?.open ?? 0,
    summaries,
    paragraphs: entries,
  };
}

/** Every version of a paper with what the preview needs of it: who, as which role, when, its words. */
export function versionLines(tx: Knex.Transaction, documentId: string) {
  return tx
    .withSchema('office')
    .table('versions')
    .leftJoin('shadow_users', 'shadow_users.id', 'versions.saved_by')
    .leftJoin('version_texts', 'version_texts.version_id', 'versions.id')
    .where('versions.document_id', documentId)
    .select<VersionLine[]>(
      'versions.n',
      'versions.vault_version_id',
      'versions.saved_at',
      'versions.how',
      'versions.saved_role',
      'versions.word_account',
      'versions.note',
      'shadow_users.display_name as saved_by_name',
      'version_texts.body',
      'version_texts.summary',
      'version_texts.paragraphs',
      'version_texts.outside',
      'version_texts.open_changes',
    );
}

export async function readingsOfVersion(
  vault: Vault,
  paper: Pick<DocumentRow, 'ext' | 'vault_item_id'>,
  version: VersionLine,
): Promise<{ inside: string[]; outside: string[]; open: number }> {
  if (version.paragraphs !== null && version.outside !== null) {
    return {
      inside: version.paragraphs,
      outside: version.outside,
      open: version.open_changes ?? 0,
    };
  }
  const fromBody = () => {
    const words = (version.body ?? '')
      .split(/\n+/)
      .map((line) => line.trim())
      .filter((line) => line !== '');
    return { inside: words, outside: words, open: 0 };
  };
  if (paper.ext.toLowerCase() !== 'docx' && version.body !== null) return fromBody();
  try {
    return readingsOf(await vault.read(paper.vault_item_id, version.vault_version_id), paper.ext);
  } catch (err) {
    if (err instanceof VaultError) return fromBody();
    return { inside: [], outside: [], open: 0 };
  }
}

/** Keeps the removed paragraphs of earlier steps in place among the new list. */
function carryRemoved(
  old: PreviewParagraph[],
  next: PreviewParagraph[],
  showRemoved: boolean,
): PreviewParagraph[] {
  if (!showRemoved) return next.filter((each) => each.status !== 'removed');
  const out: PreviewParagraph[] = [];
  const pendingAfter = new Map<PreviewParagraph | null, PreviewParagraph[]>();
  let last: PreviewParagraph | null = null;
  for (const each of old) {
    if (each.status === 'removed') {
      const list = pendingAfter.get(last) ?? [];
      list.push(each);
      pendingAfter.set(last, list);
    } else last = each;
  }
  out.push(...(pendingAfter.get(null) ?? []));
  for (const each of next) {
    out.push(each);
    out.push(...(pendingAfter.get(each) ?? []));
  }
  return out;
}

// Punctuation breaks off only at a word's edge: "2,20,000" and "3.5" stay whole.
const WORD_BREAKS = /(\s+|[,.;:!?)"”](?=\s|$)|(?<=\s|^)[("“])/;

/** The words that changed inside one paragraph: kept, added and removed runs, in reading order. */
export function wordDiff(before: string, after: string): Run[] {
  // Spaces and punctuation are tokens of their own (Batch 35): a comma typed after a word marks the
  // comma, not the word.
  const a = before.split(WORD_BREAKS).filter((t) => t !== '');
  const b = after.split(WORD_BREAKS).filter((t) => t !== '');
  if (a.length * b.length > 250_000) {
    return [
      { text: before, change: 'removed' },
      { text: after, change: 'added' },
    ];
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  // The steps word by word, then grouped: between two kept words, all that was taken out reads first,
  // then all that came in, so a sentence rewritten reads as two sentences and not as a braid of words.
  const steps: { text: string; change: Run['change'] }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      steps.push({ text: a[i] ?? '', change: 'same' });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      steps.push({ text: a[i] ?? '', change: 'removed' });
      i += 1;
    } else {
      steps.push({ text: b[j] ?? '', change: 'added' });
      j += 1;
    }
  }
  while (i < a.length) steps.push({ text: a[i++] ?? '', change: 'removed' });
  while (j < b.length) steps.push({ text: b[j++] ?? '', change: 'added' });

  const runs: Run[] = [];
  const push = (text: string, change: Run['change']) => {
    if (text === '') return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.change === change) last.text += text;
    else runs.push({ text, change });
  };
  let removed = '';
  let added = '';
  const flush = () => {
    push(removed.trimEnd(), 'removed');
    if (removed !== '' && added !== '') push(' ', 'same');
    push(added.trimEnd(), 'added');
    const tail = /\s*$/.exec(added || removed)?.[0] ?? '';
    push(tail, 'same');
    removed = '';
    added = '';
  };
  for (const step of steps) {
    const blank = step.text.trim() === '';
    if (step.change === 'same' && !blank) {
      flush();
      push(step.text, 'same');
    } else if (step.change === 'same') {
      if (removed === '' && added === '') push(step.text, 'same');
      else {
        removed += removed === '' ? '' : step.text;
        added += added === '' ? '' : step.text;
      }
    } else if (step.change === 'removed') removed += step.text;
    else added += step.text;
  }
  flush();
  return runs;
}
