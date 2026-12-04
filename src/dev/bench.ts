import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { benchClock, type BenchClock } from '../clock';

/**
 * What the bench itself remembers, for development only: where its clock stands, which neighbours are
 * switched off, and which messages each made-up neighbour has been handed. None of it is Office's own
 * data, so none of it is in the database. It is kept in a small file beside the code (`.bench/`, never
 * in Git), so that the practice server can restart without the clock jumping back to the real time.
 */
const stateShape = z.strictObject({
  clockAt: z.iso.datetime().nullable(),
  off: z.array(z.string()),
  delivered: z.record(z.string(), z.array(z.string())),
});
export type BenchState = z.infer<typeof stateShape>;

const fresh = (): BenchState => ({ clockAt: null, off: [], delivered: {} });

/** Where the bench keeps what it remembers. */
export interface BenchStore {
  /** What was kept, or nothing if there is none or it cannot be read. */
  read(): BenchState | undefined;
  write(state: BenchState): void;
}

/** Kept in a file. A file that is missing or damaged is treated as nothing kept: the bench starts fresh. */
export function fileStore(file: string): BenchStore {
  return {
    read() {
      try {
        const kept = stateShape.safeParse(JSON.parse(readFileSync(file, 'utf8')));
        return kept.success ? kept.data : undefined;
      } catch {
        return undefined;
      }
    },
    write(state) {
      mkdirSync(path.dirname(file), { recursive: true });
      // Written beside the file and then moved over it, so a reader never finds half a file.
      writeFileSync(`${file}.new`, `${JSON.stringify(state, null, 2)}\n`);
      renameSync(`${file}.new`, file);
    },
  };
}

/** Kept in memory only, for tests. */
export function memoryStore(): BenchStore {
  let kept: BenchState | undefined;
  return {
    read: () => (kept === undefined ? undefined : structuredClone(kept)),
    write: (state) => {
      kept = structuredClone(state);
    },
  };
}

export interface Bench {
  /** The clock the practice server runs by. */
  clock: BenchClock;
  /** Sets the clock to stand at a moment, or lets it go back to the real time. */
  setClock(at: Date | null): void;
  isOff(neighbour: string): boolean;
  setOff(neighbour: string, off: boolean): void;
  /** Hands a message to a made-up neighbour, which takes each reference once. */
  deliver(neighbour: string, reference: string): 'first' | 'repeat';
  /** Back to the start: the real time, every neighbour on, nothing handed over. */
  reset(): void;
}

export function openBench(store: BenchStore): Bench {
  let state = store.read() ?? fresh();
  const clock = benchClock(state.clockAt === null ? null : new Date(state.clockAt));
  const keep = () => store.write(state);

  return {
    clock,
    setClock(at) {
      if (at === null) clock.release();
      else clock.set(at);
      state.clockAt = at === null ? null : at.toISOString();
      keep();
    },
    isOff: (neighbour) => state.off.includes(neighbour),
    setOff(neighbour, off) {
      state.off = state.off.filter((name) => name !== neighbour).concat(off ? [neighbour] : []);
      keep();
    },
    deliver(neighbour, reference) {
      const had = state.delivered[neighbour] ?? [];
      if (had.includes(reference)) return 'repeat';
      state.delivered[neighbour] = [...had, reference];
      keep();
      return 'first';
    },
    reset() {
      state = fresh();
      clock.release();
      keep();
    },
  };
}
