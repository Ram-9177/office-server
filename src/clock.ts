/**
 * The one source of "now".
 *
 * Every rule that depends on the time asks a clock for it and never the computer directly, so that a test
 * can move the time instead of waiting for it.
 */
export interface Clock {
  now(): Date;
  /** True while the time stands at a moment someone set. Only the bench clock can; the real clock never does. */
  stands?(): boolean;
}

/** The real time of the machine. What production always uses. */
export const systemClock: Clock = {
  now: () => new Date(),
};

/**
 * The bench clock, for development and tests only.
 *
 * It is the real time until someone sets it. Then it stands at that moment and moves only when it is set
 * again, so that an act is stamped with exactly the minute the BRD's example names, and nothing waits for
 * real time. Let go, it is the real time again.
 */
export interface BenchClock extends Clock {
  stands(): boolean;
  /** The moment it stands at, or nothing while it is the real time. */
  standsAt(): Date | null;
  set(moment: Date): void;
  release(): void;
}

export function benchClock(start: Date | null = null): BenchClock {
  let at = start === null ? null : new Date(start);
  return {
    now: () => (at === null ? new Date() : new Date(at)),
    stands: () => at !== null,
    standsAt: () => (at === null ? null : new Date(at)),
    set: (moment) => {
      at = new Date(moment);
    },
    release: () => {
      at = null;
    },
  };
}
