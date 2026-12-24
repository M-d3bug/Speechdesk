import {mixDownChannels, resampleLinear} from '../utils/audioMath';

const STREAM_FIRST_EXTS = /\.(mkv|avi|flv|ts|m2ts|mts)$/i;
const MAX_DIRECT_DECODE_BYTES = 120 * 1024 * 1024;

async function decodeWithMediabunny(
  file: File,
  targetRate: 16000 | 48000,
): Promise<{samples: Float32Array; durationSec: number}> {
  const {Input, ALL_FORMATS, BlobSource, AudioBufferSink} = await import('mediabunny');
  const input = new Input({formats: ALL_FORMATS, source: new BlobSource(file)});
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new Error('No audio stream found in this file.');

  const sink = new AudioBufferSink(track);
  const chunks: Float32Array[] = [];
  let totalSamples = 0;

  for await (const {buffer} of sink.buffers()) {
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      channels.push(buffer.getChannelData(ch));
    }
    const mono = mixDownChannels(channels);
    const resampled = resampleLinear(mono, buffer.sampleRate, targetRate);
    chunks.push(resampled);
    totalSamples += resampled.length;
  }

  if (totalSamples === 0) {
    throw new Error('Decoded audio stream is empty.');
  }

  const merged = new Float32Array(totalSamples);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  return {samples: merged, durationSec: totalSamples / targetRate};
}

export async function decodeMediaToMono(
  file: File,
  targetRate: 16000 | 48000 = 16000,
): Promise<{samples: Float32Array; durationSec: number}> {
  if (file.size > MAX_DIRECT_DECODE_BYTES || STREAM_FIRST_EXTS.test(file.name)) {
    return decodeWithMediabunny(file, targetRate);
  }

  try {
    const arrayBuf = await file.arrayBuffer();
    const decodeCtx = new OfflineAudioContext(1, 1, targetRate);
    const decoded = await decodeCtx.decodeAudioData(arrayBuf);

    const durationSec = decoded.duration;
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      throw new Error('Audio track has zero duration.');
    }

    // Fast path: already mono at target sample rate
    if (decoded.numberOfChannels === 1 && decoded.sampleRate === targetRate) {
      const samples = decoded.getChannelData(0);
      if (!samples.length) throw new Error('Decoded audio stream is empty.');
      return {samples, durationSec};
    }

    // Fast JS mixdown when sample rate already matches targetRate (avoids OfflineAudioContext render pass)
    if (decoded.sampleRate === targetRate) {
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        channels.push(decoded.getChannelData(ch));
      }
      const samples = mixDownChannels(channels);
      if (!samples.length) throw new Error('Decoded audio stream is empty.');
      return {samples, durationSec};
    }

    // Native C++ resample fallback if browser ignored context sampleRate
    const targetLen = Math.max(1, Math.ceil(durationSec * targetRate));
    const offline = new OfflineAudioContext(1, targetLen, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const samples = rendered.getChannelData(0);
    if (!samples.length) throw new Error('Decoded audio stream is empty.');
    return {samples, durationSec};
  } catch {
    return decodeWithMediabunny(file, targetRate);
  }
}
