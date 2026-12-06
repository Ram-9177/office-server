import { extractText } from './extract';
import { makeZip, readZip } from './zip';

export interface WordRunChange {
  kind: 'ins' | 'del';
  author: string;
  date: string | null;
  text: string;
}

export interface WordParagraph {
  index: number;
  acceptedText: string;
  originalText: string;
  changes: WordRunChange[];
}

export interface WordChangesSummary {
  supported: boolean;
  paragraphs: WordParagraph[];
  authors: { author: string; count: number }[];
  totalChanges: number;
}

export interface ParagraphDiff {
  kind: 'same' | 'added' | 'removed' | 'changed';
  index: number;
  before: string | null;
  after: string | null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (xml: string): string =>
  xml.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, code: string) => {
    if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16) || 32);
    if (code.startsWith('#')) return String.fromCodePoint(parseInt(code.slice(1), 10) || 32);
    return ENTITIES[code] ?? whole;
  });

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
  return m?.[1] !== undefined ? decodeXml(m[1]) : null;
};

const extractInnerText = (xml: string, tag: 'w:t' | 'w:delText'): string => {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>|<w:tab/>|<w:br/>`, 'g');
  let out = '';
  for (const m of xml.matchAll(re)) {
    out += m[1] !== undefined ? decodeXml(m[1]) : ' ';
  }
  return out;
};

const WORD_BODY = 'word/document.xml';

/**
 * Reads paragraph-level tracked changes (`w:ins` and `w:del`, with `w:author` and `w:date`)
 * directly from a Word `.docx` file. Never throws on unreadable files.
 */
export function readWordTrackedChanges(bytes: Buffer): WordChangesSummary {
  try {
    const parts = readZip(bytes, (name) => name === WORD_BODY);
    const body = parts.get(WORD_BODY);
    if (body === undefined) {
      return { supported: false, paragraphs: [], authors: [], totalChanges: 0 };
    }
    const xml = body.toString('utf8');
    const paragraphs: WordParagraph[] = [];
    const authorCounts = new Map<string, number>();
    let totalChanges = 0;

    // Split by paragraph elements cleanly.
    const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
    let index = 0;
    for (const pMatch of xml.matchAll(pRe)) {
      const inner = pMatch[1] ?? '';
      const changes: WordRunChange[] = [];
      let acceptedText = '';
      let originalText = '';

      // Walk sequential tokens: <w:ins ...>...</w:ins>, <w:del ...>...</w:del>, or plain <w:t>.
      const tokenRe =
        /<w:ins\b([^>]*)>([\s\S]*?)<\/w:ins>|<w:del\b([^>]*)>([\s\S]*?)<\/w:del>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g;
      for (const tok of inner.matchAll(tokenRe)) {
        if (tok[2] !== undefined) {
          const author = attr(tok[1] ?? '', 'w:author') ?? 'Not known';
          const date = attr(tok[1] ?? '', 'w:date');
          const text = extractInnerText(tok[2], 'w:t');
          if (text !== '') {
            changes.push({ kind: 'ins', author, date, text });
            authorCounts.set(author, (authorCounts.get(author) ?? 0) + 1);
            totalChanges += 1;
            acceptedText += text;
          }
        } else if (tok[4] !== undefined) {
          const author = attr(tok[3] ?? '', 'w:author') ?? 'Not known';
          const date = attr(tok[3] ?? '', 'w:date');
          const text = extractInnerText(tok[4], 'w:delText');
          if (text !== '') {
            changes.push({ kind: 'del', author, date, text });
            authorCounts.set(author, (authorCounts.get(author) ?? 0) + 1);
            totalChanges += 1;
            originalText += text;
          }
        } else if (tok[5] !== undefined) {
          const text = decodeXml(tok[5]);
          acceptedText += text;
          originalText += text;
        } else {
          acceptedText += ' ';
          originalText += ' ';
        }
      }

      const acc = acceptedText.replace(/\s+/g, ' ').trim();
      const orig = originalText.replace(/\s+/g, ' ').trim();
      if (acc !== '' || orig !== '' || changes.length > 0) {
        index += 1;
        paragraphs.push({ index, acceptedText: acc, originalText: orig, changes });
      }
    }

    const authors = [...authorCounts.entries()]
      .map(([author, count]) => ({ author, count }))
      .sort((a, b) => b.count - a.count || a.author.localeCompare(b.author));

    return { supported: true, paragraphs, authors, totalChanges };
  } catch {
    return { supported: false, paragraphs: [], authors: [], totalChanges: 0 };
  }
}

/** Extracts normalized non-empty paragraphs from a supported document buffer. */
export function paragraphsOf(bytes: Buffer, ext: string): string[] {
  const kind = ext.toLowerCase();
  if (kind === 'docx') {
    const tracked = readWordTrackedChanges(bytes);
    if (tracked.supported) {
      return tracked.paragraphs.map((p) => p.acceptedText).filter((line) => line !== '');
    }
  }
  const read = extractText(bytes, kind);
  if (read.state !== 'read') return [];
  return read.text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * Computes a clean paragraph-level diff between two versions using LCS,
 * pairing adjacent removals and additions into `changed` entries.
 */
export function diffParagraphs(
  before: readonly string[],
  after: readonly string[],
): ParagraphDiff[] {
  // Bound matrix size on extraordinarily huge documents so memory stays predictable.
  const a = before.slice(0, 800);
  const b = after.slice(0, 800);
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const next = dp[i + 1];
    if (row === undefined || next === undefined) continue;
    for (let j = n - 1; j >= 0; j -= 1) {
      row[j] = a[i] === b[j] ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
    }
  }

  const raw: { kind: 'same' | 'added' | 'removed'; before: string | null; after: string | null }[] =
    [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: 'same', before: a[i] ?? null, after: b[j] ?? null });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      raw.push({ kind: 'removed', before: a[i] ?? null, after: null });
      i += 1;
    } else {
      raw.push({ kind: 'added', before: null, after: b[j] ?? null });
      j += 1;
    }
  }
  while (i < m) {
    raw.push({ kind: 'removed', before: a[i] ?? null, after: null });
    i += 1;
  }
  while (j < n) {
    raw.push({ kind: 'added', before: null, after: b[j] ?? null });
    j += 1;
  }

  // Pair adjacent removed + added blocks into changed entries in order.
  const out: ParagraphDiff[] = [];
  let idx = 0;
  let k = 0;
  while (k < raw.length) {
    const cur = raw[k];
    if (cur === undefined) break;
    if (cur.kind === 'removed') {
      const removed: string[] = [];
      while (k < raw.length && raw[k]?.kind === 'removed') {
        const val = raw[k]?.before;
        if (val !== null && val !== undefined) removed.push(val);
        k += 1;
      }
      const added: string[] = [];
      while (k < raw.length && raw[k]?.kind === 'added') {
        const val = raw[k]?.after;
        if (val !== null && val !== undefined) added.push(val);
        k += 1;
      }
      const pairs = Math.min(removed.length, added.length);
      for (let p = 0; p < pairs; p += 1) {
        idx += 1;
        out.push({
          kind: 'changed',
          index: idx,
          before: removed[p] ?? null,
          after: added[p] ?? null,
        });
      }
      for (let p = pairs; p < removed.length; p += 1) {
        idx += 1;
        out.push({ kind: 'removed', index: idx, before: removed[p] ?? null, after: null });
      }
      for (let p = pairs; p < added.length; p += 1) {
        idx += 1;
        out.push({ kind: 'added', index: idx, before: null, after: added[p] ?? null });
      }
      continue;
    }
    idx += 1;
    out.push({ kind: cur.kind, index: idx, before: cur.before, after: cur.after });
    k += 1;
  }
  return out;
}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Builds a real `.docx` buffer containing `<w:ins>` and `<w:del>` marks for tests. */
export function makeDocxWithChanges(
  paragraphs: {
    runs: (
      | { kind: 'text'; text: string }
      | { kind: 'ins' | 'del'; author: string; date: string; text: string }
    )[];
  }[],
): Buffer {
  const body = paragraphs
    .map((p) => {
      const inner = p.runs
        .map((r) => {
          if (r.kind === 'text')
            return `<w:r><w:t xml:space="preserve">${escapeXml(r.text)}</w:t></w:r>`;
          const tag = r.kind === 'ins' ? 'w:t' : 'w:delText';
          return `<w:${r.kind} w:id="1" w:author="${escapeXml(r.author)}" w:date="${escapeXml(r.date)}"><w:r><${tag} xml:space="preserve">${escapeXml(r.text)}</${tag}></w:r></w:${r.kind}>`;
        })
        .join('');
      return `<w:p>${inner}</w:p>`;
    })
    .join('');

  return makeZip({
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  });
}

/**
 * How a Word paper reads three ways (Batch 17): inside the office (every suggestion shown as if
 * accepted), as it goes out (suggestions nobody accepted left out), and how many suggestions are open.
 * Another kind of file reads the same both ways, with none open.
 */
export function readingsOf(
  bytes: Buffer,
  ext: string,
): { inside: string[]; outside: string[]; open: number } {
  if (ext.toLowerCase() === 'docx') {
    const tracked = readWordTrackedChanges(bytes);
    if (tracked.supported) {
      return {
        inside: tracked.paragraphs.map((p) => p.acceptedText).filter((line) => line !== ''),
        outside: tracked.paragraphs.map((p) => p.originalText).filter((line) => line !== ''),
        open: tracked.totalChanges,
      };
    }
  }
  const words = paragraphsOf(bytes, ext);
  return { inside: words, outside: words, open: 0 };
}
