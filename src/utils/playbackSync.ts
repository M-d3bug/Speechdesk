export interface TimedSpan {
  start: number;
  end: number;
}

/**
 * Find the active phrase or word index matching `currentTimeSec`.
 * Returns -1 when playback is before the first item, after the last item,
 * or inside a silent gap between items.
 */
export function findActivePlaybackIndex(
  items: ReadonlyArray<TimedSpan>,
  currentTimeSec: number,
  minSpanSec = 0.1,
): number {
  if (!items.length || !Number.isFinite(currentTimeSec) || currentTimeSec < 0) {
    return -1;
  }

  let lo = 0;
  let hi = items.length - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].start <= currentTimeSec) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate === -1) return -1;
  const item = items[candidate];
  if (currentTimeSec < Math.max(item.start + minSpanSec, item.end)) {
    return candidate;
  }
  return -1;
}

/**
 * Compute the target `scrollTop` inside a fixed-height transcript window so the
 * active subtitle stays comfortably readable near `anchorRatio` from the top.
 * Returns null when the row is already comfortably inside the visible band so
 * scrolling does not jitter on adjacent short rows.
 */
export function computeFollowScrollTop(
  itemTop: number,
  itemHeight: number,
  containerHeight: number,
  currentScrollTop: number,
  scrollHeight: number,
  anchorRatio = 0.32,
): number | null {
  if (containerHeight <= 0 || scrollHeight <= containerHeight) return null;

  const viewTop = currentScrollTop;
  const viewBottom = currentScrollTop + containerHeight;
  const safeTopPad = Math.min(containerHeight * 0.14, 56);
  const safeBottomPad = Math.min(containerHeight * 0.28, 128);

  const comfortablyVisible =
    itemTop >= viewTop + safeTopPad && itemTop + itemHeight <= viewBottom - safeBottomPad;
  if (comfortablyVisible) return null;

  const maxScroll = Math.max(0, scrollHeight - containerHeight);
  const desired = itemTop - containerHeight * anchorRatio;
  return Math.max(0, Math.min(maxScroll, Math.round(desired)));
}
