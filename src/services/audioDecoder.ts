import {createStreamResampler, mixDownChannels} from '../utils/audioMath';
import {isMobileDevice} from './device';

const STREAM_FIRST_EXTS = /\.(mkv|avi|flv|ts|m2ts|mts)$/i;
const MAX_DIRECT_DECODE_BYTES = 120 * 1024 * 1024;
// Decoding in one go holds the file and every channel in memory, which can crash a phone's browser tab.
const MAX_DIRECT_DECODE_BYTES_MOBILE = 16 * 1024 * 1024;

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
  let resampler: ReturnType<typeof createStreamResampler> | null = null;
  let resamplerRate = 0;
  const append = (samples: Float32Array) => {
    chunks.push(samples);
    totalSamples += samples.length;
  };

  for await (const {buffer} of sink.buffers()) {
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      channels.push(buffer.getChannelData(ch));
    }
    const mono = mixDownChannels(channels);
    if (!resampler || resamplerRate !== buffer.sampleRate) {
      if (resampler) append(resampler.flush());
      resampler = createStreamResampler(buffer.sampleRate, targetRate);
      resamplerRate = buffer.sampleRate;
    }
    append(resampler.push(mono));
  }
  if (resampler) append(resampler.flush());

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
  const maxDirectBytes = isMobileDevice() ? MAX_DIRECT_DECODE_BYTES_MOBILE : MAX_DIRECT_DECODE_BYTES;
  if (file.size > maxDirectBytes || STREAM_FIRST_EXTS.test(file.name)) {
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
