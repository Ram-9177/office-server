import { Refusal } from '../http/errors';
import { extensionOf } from '../vault';

/**
 * The names of papers (law 1, and the plan's "What happens to the name").
 *
 * A title says what the paper is, and nothing about its state: no "final", no "v3", no "(2)". Final is a
 * stamp, the app keeps every version itself, and the same file is never filed twice. So a title that
 * carries one of those marks is refused, with the reason, and the name a file arrives with is cleaned of
 * them before it is offered as a title.
 */
const FINAL = /^(final|finalised|finalized)$/i;
const VERSION = /^(v\.?\d+(\.\d+)*|ver\.?\d+|version\.?\d+|rev\.?\d+(\.\d+)*)$/i;
const COPY_NUMBER = /^\(\d+\)$/;
/** Dropped from a suggestion only: a person may still type them, where they are part of what the paper is. */
const LOOSE_STATE =
  /^(draft|copy|latest|updated|revised|edited|new|old|clean|signed|scan|scanned)$/i;
/** A name that says nothing: the app cannot guess a title from it. */
const SAYS_NOTHING =
  /^(document|doc|book|sheet|presentation|untitled|scan|img|image|file|new|pdf)?\s*\d*$/i;

const words = (text: string): string[] => text.split(/\s+/).filter((each) => each !== '');
/** A word without the commas, full stops and brackets around it. */
const bare = (word: string): string => word.replace(/^[[({,;]+|[\])},;.]+$/g, '');
/** A word as "(2)" is written: only what follows it is taken off. */
const asWritten = (word: string): string => word.replace(/[,;.]+$/g, '');

/** Refuses a title that carries a mark of state, naming the mark and saying why it is not needed. */
export function refuseStateMarks(title: string): void {
  for (const written of words(title)) {
    const word = bare(written);
    if (FINAL.test(word)) {
      throw new Refusal(
        400,
        'TITLE_HAS_STATE',
        `Leave "${word}" out of the title. Final is a stamp, not part of the name.`,
      );
    }
    const mark = COPY_NUMBER.test(asWritten(written)) ? asWritten(written) : word;
    if (VERSION.test(word) || mark !== word) {
      throw new Refusal(
        400,
        'TITLE_HAS_STATE',
        `Leave "${mark}" out of the title. The app keeps every version itself.`,
      );
    }
  }
}

/** A date written in a file name, the way the office writes one: day first. Gives it as year-month-day. */
function dateIn(word: string): string | undefined {
  const dayFirst = /^(\d{1,2})[-./](\d{1,2})[-./](\d{2}|\d{4})$/.exec(word);
  const yearFirst = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(word);
  let year: number, month: number, day: number;
  if (dayFirst !== null) {
    day = Number(dayFirst[1]);
    month = Number(dayFirst[2]);
    year = Number(dayFirst[3]);
    if (year < 100) year += 2000;
  } else if (yearFirst !== null) {
    year = Number(yearFirst[1]);
    month = Number(yearFirst[2]);
    day = Number(yearFirst[3]);
  } else {
    return undefined;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!real || year < 1950 || year > 2100) return undefined;
  return date.toISOString().slice(0, 10);
}

export interface SuggestedName {
  /** A title made from the name the file came with. Empty when the name says nothing. */
  title: string;
  /** The short code of a Business, when the name starts with one. */
  businessCode?: string;
  /** A date found in the name, as year-month-day. */
  docDate?: string;
}

/**
 * What the app offers for a file's title from the name it arrived with: the marks of state taken out,
 * a date kept apart as a tag, and a Business's short code at the front read as the Business.
 * It only offers. A person confirms or types their own.
 *
 * @param codes the short codes of the Businesses the person may file under
 */
export function suggestFromName(fileName: string, codes: readonly string[]): SuggestedName {
  const ext = extensionOf(fileName);
  const stem = ext === '' ? fileName : fileName.slice(0, -(ext.length + 1));
  const suggested: SuggestedName = { title: '' };
  // A date is read before dashes and dots become spaces, so that 12-11-26 stays one word.
  const kept: string[] = [];
  for (const word of words(stem.replace(/[_]+/g, ' '))) {
    const date = dateIn(bare(word));
    if (date !== undefined) {
      suggested.docDate ??= date;
      continue;
    }
    kept.push(...words(word.replace(/[-.]+/g, ' ')));
  }

  const first = kept[0];
  if (first !== undefined) {
    const code = codes.find((each) => each.toLowerCase() === first.toLowerCase());
    if (code !== undefined && kept.length > 1) {
      suggested.businessCode = code;
      kept.shift();
    }
  }
  const title = kept
    .filter((word) => {
      const plain = bare(word);
      return !(
        FINAL.test(plain) ||
        VERSION.test(plain) ||
        COPY_NUMBER.test(asWritten(word)) ||
        LOOSE_STATE.test(plain)
      );
    })
    .join(' ')
    .trim();
  if (!SAYS_NOTHING.test(title)) {
    suggested.title = title.charAt(0).toUpperCase() + title.slice(1);
  }
  return suggested;
}
