/** Above this size, read one short snippet per bar instead of decoding the whole file into memory. */
const SAMPLED_PEAKS_MIN_BYTES = 4 * 1024 * 1024;

async function computeSampledPeaks(
  blob: Blob,
  barCount: number,
  isCancelled: () => boolean,
): Promise<{peaks: number[]; durationSec: number}> {
  const {Input, ALL_FORMATS, BlobSource, AudioBufferSink} = await import('mediabunny');
  const input = new Input({formats: ALL_FORMATS, source: new BlobSource(blob)});
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) throw new Error('Audio track cannot be sampled.');
    const durationSec = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
    if (!(durationSec > 0)) throw new Error('Unknown duration.');

    const times = Array.from({length: barCount}, (_, i) => ((i + 0.5) / barCount) * durationSec);
    const peaks = new Array<number>(barCount).fill(0);
    let i = 0;
    for await (const hit of new AudioBufferSink(track).buffersAtTimestamps(times)) {
      if (isCancelled()) break;
      const bar = i++;
      if (!hit) continue;
      for (const v of hit.buffer.getChannelData(0)) {
        const amp = Math.abs(v);
        if (amp > peaks[bar]) peaks[bar] = amp;
      }
    }
    return {peaks, durationSec};
  } finally {
    input.dispose();
  }
}

const PEAK_COUNT = 256;
const MAX_DECODE_BYTES = 80 * 1024 * 1024;
const cache = new WeakMap<Blob, number[]>();

/**
 * Loudness of a recording as 256 values between 0 and 1. Small files are decoded whole; larger ones are
 * sampled so a long recording never sits decoded in memory. Null when the browser cannot read the file.
 */
export async function loadPeaks(blob: Blob, isCancelled: () => boolean): Promise<number[] | null> {
  const known = cache.get(blob);
  if (known) return known;
  let peaks: number[] | null = null;
  if (blob.size > SAMPLED_PEAKS_MIN_BYTES) {
    peaks = await computeSampledPeaks(blob, PEAK_COUNT, isCancelled)
      .then((r) => r.peaks)
      .catch(() => null);
  }
  if (!peaks && !isCancelled() && blob.size <= MAX_DECODE_BYTES) {
    peaks = await decodePeaks(blob).catch(() => null);
  }
  if (!peaks || isCancelled()) return null;
  const loudest = Math.max(0.001, ...peaks);
  const normalized = peaks.map((p) => p / loudest);
  cache.set(blob, normalized);
  return normalized;
}

async function decodePeaks(blob: Blob): Promise<number[]> {
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as {webkitOfflineAudioContext: typeof OfflineAudioContext})
      .webkitOfflineAudioContext;
  const decoded = await new OfflineCtx(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
  const channel = decoded.getChannelData(0);
  const block = channel.length / PEAK_COUNT;
  return Array.from({length: PEAK_COUNT}, (_, bar) => {
    const end = (bar + 1) * block;
    const step = Math.max(1, Math.floor(block / 64));
    let peak = 0;
    for (let i = Math.floor(bar * block); i < end; i += step) {
      const amp = Math.abs(channel[i] ?? 0);
      if (amp > peak) peak = amp;
    }
    return peak;
  });
}
