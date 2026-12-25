export interface JobStatus {
  text: string;
  /** 'load' fetches the model, 'prepare' is a short wait of unknown length, 'run' works through the recording. */
  phase: 'load' | 'prepare' | 'run';
  /** How much of the loading or of the recording is done, from 0 to 1. */
  fraction?: number;
}

const LOAD_SHARE = 40;
const PREPARE_SHARE = 5;
const PREPARE_MS = 6000;
/** Reading a saved model takes less than this, and should not use up the share of a real download. */
const FULL_LOAD_MS = 8000;
const END = 99;

/** Follows the expected time, then slows down without ever stopping when the work takes longer. */
function ease(elapsedMs: number, expectedMs: number): number {
  const x = elapsedMs / Math.max(1, expectedMs);
  return x < 0.8 ? x : 0.8 + 0.2 * (1 - Math.exp((0.8 - x) / 0.2));
}

/** Turns the rare reports of a model into a percentage that keeps moving and never goes back. */
export function createProgressMeter(startedAt: number) {
  let percent = 0;
  let phase: JobStatus['phase'] = 'prepare';
  let fraction = 0;
  let reportedAt = startedAt;
  let base = 0;
  let loadStartedAt: number | null = null;
  let runStartedAt: number | null = null;
  let expectedRunMs = 10000;

  const percentAt = (now: number) => {
    let next: number;
    if (phase === 'load') {
      next = LOAD_SHARE * fraction * Math.min(1, (now - (loadStartedAt ?? now)) / FULL_LOAD_MS);
    } else if (phase === 'prepare') {
      next = base + PREPARE_SHARE * ease(now - reportedAt, PREPARE_MS);
    } else {
      const spent = reportedAt - (runStartedAt ?? reportedAt);
      const remainingMs = fraction > 0 && spent > 0 ? (spent / fraction) * (1 - fraction) : expectedRunMs;
      next = base + (END - base) * (fraction + (1 - fraction) * ease(now - reportedAt, remainingMs));
    }
    percent = Math.min(END, Math.max(percent, next));
    return Math.round(percent);
  };

  return {
    percentAt,
    expectRunMs(ms: number) {
      expectedRunMs = ms;
    },
    report(status: JobStatus, now: number) {
      percentAt(now);
      if (status.phase === 'load') loadStartedAt ??= now;
      if (status.phase === 'prepare' || (status.phase === 'run' && runStartedAt === null)) base = percent;
      if (status.phase === 'run') runStartedAt ??= now;
      phase = status.phase;
      fraction = Math.max(0, Math.min(1, status.fraction ?? 0));
      reportedAt = now;
      return percentAt(now);
    },
    runMs: (now: number) => (runStartedAt === null ? null : now - runStartedAt),
  };
}
