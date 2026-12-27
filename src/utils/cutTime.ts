/** A part that was cut out, in the times of the recording it was cut from. */
export interface Cut {
  start: number;
  end: number;
}

function inOrder(cuts: Cut[]): Cut[] {
  const merged: Cut[] = [];
  for (const {start, end} of [...cuts].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else merged.push({start, end});
  }
  return merged;
}

/** Where a moment of the shortened sound is in the original. */
export function toOriginalTime(sec: number, cuts: Cut[] = []): number {
  let time = sec;
  for (const {start, end} of inOrder(cuts)) {
    if (start > time) break;
    time += end - start;
  }
  return time;
}

/** Where a moment of the original is in the shortened sound. Inside a cut, that is the moment of the cut. */
export function toCleanTime(sec: number, cuts: Cut[] = []): number {
  let removed = 0;
  for (const {start, end} of inOrder(cuts)) {
    if (start >= sec) break;
    removed += Math.min(sec, end) - start;
  }
  return sec - removed;
}

/** Cuts made one after the other, all in the times of the original. */
export function addCuts(earlier: Cut[] = [], next: Cut[]): Cut[] {
  return [
    ...earlier,
    ...next.map(({start, end}) => ({start: toOriginalTime(start, earlier), end: toOriginalTime(end, earlier)})),
  ];
}
