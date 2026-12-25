/** Above this size, read a few short snippets per bar instead of decoding the whole file into memory. */
export const SAMPLED_PEAKS_MIN_BYTES = 4 * 1024 * 1024;
const SNIPPETS_PER_BAR = 4;

export async function computeSampledPeaks(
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

    const total = barCount * SNIPPETS_PER_BAR;
    const times = Array.from({length: total}, (_, i) => ((i + 0.5) / total) * durationSec);
    const peaks = new Array<number>(barCount).fill(0);
    let i = 0;
    for await (const hit of new AudioBufferSink(track).buffersAtTimestamps(times)) {
      if (isCancelled()) break;
      const bar = Math.floor(i++ / SNIPPETS_PER_BAR);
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
