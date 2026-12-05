/**
 * Who is on a paper right now, and where (Batch 17, Sri: "Figma-like, so that others know where whom
 * is working"). Each screen that shows a paper says every few seconds which paragraph its person is on.
 * It is kept only in this server's memory, never in the database: it is a glance, not a record, and it
 * is gone a few seconds after the person leaves. One server process runs the office, so all see one map.
 */
export interface Here {
  userId: string;
  name: string;
  role: string | null;
  paragraph: number | null;
  mode: 'reading' | 'editing';
  at: number;
}

/** A person is shown while their screen has spoken within this many milliseconds. */
export const HERE_FOR_MS = 20_000;
const MOST_PAPERS = 5_000;

const papers = new Map<string, Map<string, Here>>();

export function sayHere(campusId: string, documentId: string, here: Here): void {
  const key = keyOf(campusId, documentId);
  let people = papers.get(key);
  if (people === undefined) {
    if (papers.size >= MOST_PAPERS) sweep(here.at);
    people = new Map();
    papers.set(key, people);
  }
  people.set(here.userId, here);
}

const keyOf = (campusId: string, documentId: string): string => `${campusId}/${documentId}`;

export function leave(campusId: string, documentId: string, userId: string): void {
  const key = keyOf(campusId, documentId);
  papers.get(key)?.delete(userId);
}

/** Everyone on the paper now, but the one asking, nearest to the top of the paper first. */
export function whoIsHere(
  campusId: string,
  documentId: string,
  butNot: string,
  now: number,
): Here[] {
  const key = keyOf(campusId, documentId);
  const people = papers.get(key);
  if (people === undefined) return [];
  const out: Here[] = [];
  for (const [userId, here] of people) {
    if (now - here.at > HERE_FOR_MS) people.delete(userId);
    else if (userId !== butNot) out.push(here);
  }
  if (people.size === 0) papers.delete(key);
  return out.sort(
    (a, b) => (a.paragraph ?? -1) - (b.paragraph ?? -1) || a.name.localeCompare(b.name),
  );
}

function sweep(now: number): void {
  for (const [key, people] of papers) {
    for (const [userId, here] of people) if (now - here.at > HERE_FOR_MS) people.delete(userId);
    if (people.size === 0) papers.delete(key);
  }
}

/** For the tests: an empty map. */
export function forgetEveryone(): void {
  papers.clear();
}
