import type {
  FillerSpan,
  PipelineResult,
  SubtitleWrapOptions,
  TranscriptFormat,
  WordSpan,
} from '../types';

export interface TranscriptLine {
  start: number;
  end: number;
  speaker?: number;
  text: string;
  words: WordSpan[];
}

export const TRANSCRIPT_FORMAT_META: Array<{
  id: TranscriptFormat;
  label: string;
  description: string;
  mime: string;
}> = [
  {id: 'txt', label: '.TXT', description: 'Plain text', mime: 'text/plain;charset=utf-8'},
  {id: 'srt', label: '.SRT', description: 'SubRip subtitles', mime: 'application/x-subrip;charset=utf-8'},
  {id: 'vtt', label: '.VTT', description: 'WebVTT subtitles', mime: 'text/vtt;charset=utf-8'},
  {id: 'json', label: '.JSON', description: 'Segments + word timing', mime: 'application/json;charset=utf-8'},
  {id: 'csv', label: '.CSV', description: 'Spreadsheet table', mime: 'text/csv;charset=utf-8'},
  {id: 'md', label: '.MD', description: 'Markdown notes', mime: 'text/markdown;charset=utf-8'},
  {id: 'ass', label: '.ASS', description: 'SubStation subtitles', mime: 'text/plain;charset=utf-8'},
  {id: 'lrc', label: '.LRC', description: 'Synced timestamps', mime: 'text/plain;charset=utf-8'},
];

export function mixDownChannels(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const len = channels[0].length;
  const out = new Float32Array(len);
  const scale = 1 / channels.length;
  for (let ch = 0; ch < channels.length; ch++) {
    const data = channels[ch];
    for (let i = 0; i < len; i++) {
      out[i] += data[i] * scale;
    }
  }
  return out;
}

export function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[idx + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Windowed-sinc resampler for audio that arrives in pieces. Carries its position and filter history between
 * pieces, so timestamps do not drift however small they are.
 */
export function createStreamResampler(
  fromRate: number,
  toRate: number,
): {push: (chunk: Float32Array) => Float32Array; flush: () => Float32Array} {
  if (fromRate === toRate) return {push: (chunk) => chunk, flush: () => new Float32Array(0)};

  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(fromRate, toRate);
  const step = fromRate / divisor;
  const phases = toRate / divisor;
  const cutoff = Math.min(1, toRate / fromRate) * 0.9;
  const half = Math.ceil(8 / cutoff);
  const taps = half * 2;
  const kernel = new Float32Array(phases * taps);
  for (let p = 0; p < phases; p++) {
    let sum = 0;
    for (let k = 0; k < taps; k++) {
      const x = k - half + 1 - p / phases;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
      const v = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / half));
      kernel[p * taps + k] = v;
      sum += v;
    }
    for (let k = 0; k < taps; k++) kernel[p * taps + k] /= sum;
  }

  let tail = new Float32Array(half - 1);
  let tailStart = -(half - 1);
  let pos = 0;
  let phase = 0;

  const push = (chunk: Float32Array): Float32Array => {
    const buf = new Float32Array(tail.length + chunk.length);
    buf.set(tail);
    buf.set(chunk, tail.length);
    const out = new Float32Array(Math.ceil((chunk.length * phases) / step) + 1);
    let n = 0;
    while (pos + half < tailStart + buf.length) {
      const first = pos - half + 1 - tailStart;
      let acc = 0;
      for (let k = 0; k < taps; k++) acc += buf[first + k] * kernel[phase * taps + k];
      out[n++] = acc;
      phase += step;
      pos += Math.floor(phase / phases);
      phase %= phases;
    }
    const drop = Math.min(buf.length, pos - half + 1 - tailStart);
    tail = buf.slice(drop);
    tailStart += drop;
    return out.slice(0, n);
  };

  return {push, flush: () => push(new Float32Array(half))};
}

// 15-tap symmetric low-pass Hamming-windowed sinc FIR (fc ≈ 7.2 kHz at 48 kHz), normalized to unit DC gain
const LP_48K_TO_16K_RAW = [
  -0.00405, -0.00791, -0.00285, 0.02581, 0.07524, 0.13019, 0.17148, 0.18618,
  0.17148, 0.13019, 0.07524, 0.02581, -0.00285, -0.00791, -0.00405,
];
const LP_48K_TO_16K_SUM = LP_48K_TO_16K_RAW.reduce((acc, v) => acc + v, 0);
const LP_48K_TO_16K = new Float32Array(LP_48K_TO_16K_RAW.map((v) => v / LP_48K_TO_16K_SUM));

/** Fast anti-aliased decimation from 48 kHz mono PCM to 16 kHz (falls back to resampleLinear for other rates). */
export function downsampleTo16k(input: Float32Array, fromRate: number): Float32Array {
  if (fromRate === 16000 || input.length === 0) return input;
  if (fromRate !== 48000) return resampleLinear(input, fromRate, 16000);
  const outLen = Math.floor(input.length / 3);
  if (outLen <= 0) return new Float32Array(0);
  const out = new Float32Array(outLen);
  const half = 7;
  const maxIdx = input.length - 1;
  for (let i = 0; i < outLen; i++) {
    const center = i * 3;
    let acc = 0;
    if (center >= half && center + half <= maxIdx) {
      for (let k = -half; k <= half; k++) {
        acc += input[center + k] * LP_48K_TO_16K[k + half];
      }
    } else {
      for (let k = -half; k <= half; k++) {
        const idx = center + k;
        const clamped = idx < 0 ? 0 : idx > maxIdx ? maxIdx : idx;
        acc += input[clamped] * LP_48K_TO_16K[k + half];
      }
    }
    out[i] = acc;
  }
  return out;
}

export function getActiveFillers(
  fillers: FillerSpan[],
  excludedIndices?: number[],
): FillerSpan[] {
  if (!excludedIndices?.length) return fillers;
  const excluded = new Set(excludedIndices);
  return fillers.filter((_, idx) => !excluded.has(idx));
}

export function cutFillersFromPCM(
  samples: Float32Array,
  sampleRate: number,
  fillers: FillerSpan[],
): Float32Array {
  if (!fillers.length) return samples;
  const sorted = [...fillers].sort((a, b) => a.start - b.start);
  const keepSegments: Float32Array[] = [];
  let cursor = 0;

  for (const f of sorted) {
    const startIdx = Math.max(cursor, Math.floor(f.start * sampleRate));
    const endIdx = Math.min(samples.length, Math.ceil(f.end * sampleRate));
    if (startIdx > cursor) {
      keepSegments.push(samples.subarray(cursor, startIdx));
    }
    cursor = Math.max(cursor, endIdx);
  }
  if (cursor < samples.length) {
    keepSegments.push(samples.subarray(cursor));
  }

  const total = keepSegments.reduce((acc, s) => acc + s.length, 0);
  const out = new Float32Array(total);
  let pos = 0;
  for (const seg of keepSegments) {
    out.set(seg, pos);
    pos += seg.length;
  }
  return out;
}

export function slicePCM(
  samples: Float32Array,
  sampleRate: number,
  startSec: number,
  endSec: number,
): Float32Array {
  const s = Math.max(0, Math.floor(startSec * sampleRate));
  const e = Math.min(samples.length, Math.ceil(endSec * sampleRate));
  if (e <= s) return new Float32Array(0);
  return samples.slice(s, e);
}

export interface SpeechChunk {
  startSample: number;
  endSample: number;
  startSec: number;
}

/** Nothing under this is audible, however quiet the recording. */
const MIN_SILENCE_RMS = 0.0001;

/**
 * Split mono PCM into speech-bearing chunks up to maxChunkSec:
 * - skips leading/trailing silence and silent regions >= minSilenceSec
 * - prefers splitting at the quietest valley near the chunk cap
 */
export function splitSpeechChunks(
  samples: Float32Array,
  sampleRate: number,
  opts: {
    maxChunkSec?: number;
    frameMs?: number;
    silenceRms?: number;
    minSilenceSec?: number;
    padSec?: number;
  } = {},
): SpeechChunk[] {
  if (!samples.length || sampleRate <= 0) return [];
  const maxChunkSec = opts.maxChunkSec ?? 28;
  const frameMs = opts.frameMs ?? 100;
  const silenceRms = opts.silenceRms ?? 0.004;
  const minSilenceSec = opts.minSilenceSec ?? 0.7;
  const padSec = opts.padSec ?? 0.15;

  const frameSize = Math.max(160, Math.floor((sampleRate * frameMs) / 1000));
  const totalFrames = Math.ceil(samples.length / frameSize);
  const rmsValues = new Float32Array(totalFrames);

  for (let f = 0; f < totalFrames; f++) {
    const start = f * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sumSq = 0;
    const step = Math.max(1, Math.floor((end - start) / 128));
    let count = 0;
    for (let i = start; i < end; i += step) {
      const v = samples[i];
      sumSq += v * v;
      count++;
    }
    rmsValues[f] = count > 0 ? Math.sqrt(sumSq / count) : 0;
  }

  // In a quiet recording even the speech can be under the usual limit, so the limit follows its loudest parts.
  const loud = Float32Array.from(rmsValues).sort()[Math.floor((totalFrames - 1) * 0.95)];
  const threshold = Math.max(MIN_SILENCE_RMS, Math.min(silenceRms, loud * 0.05));

  // Merge active speech regions bridged by gaps shorter than minSilenceSec
  const minSilenceFrames = Math.max(2, Math.round((minSilenceSec * 1000) / frameMs));
  const padFrames = Math.max(0, Math.round((padSec * 1000) / frameMs));

  const regions: Array<{startFrame: number; endFrame: number}> = [];
  let inSpeech = false;
  let regionStart = 0;
  let silenceRun = 0;

  for (let f = 0; f < totalFrames; f++) {
    const active = rmsValues[f] >= threshold;
    if (active) {
      if (!inSpeech) {
        inSpeech = true;
        regionStart = f;
      }
      silenceRun = 0;
    } else if (inSpeech) {
      silenceRun++;
      if (silenceRun >= minSilenceFrames) {
        const rawEnd = f - silenceRun + 1;
        regions.push({
          startFrame: Math.max(0, regionStart - padFrames),
          endFrame: Math.min(totalFrames, rawEnd + padFrames),
        });
        inSpeech = false;
        silenceRun = 0;
      }
    }
  }
  if (inSpeech) {
    regions.push({
      startFrame: Math.max(0, regionStart - padFrames),
      endFrame: totalFrames,
    });
  }

  if (!regions.length) return [];

  // Coalesce overlapping padded regions and split any region longer than maxChunkSec
  const maxFrames = Math.max(10, Math.round((maxChunkSec * 1000) / frameMs));
  const searchBackFrames = Math.min(Math.floor(maxFrames * 0.25), Math.round((6 * 1000) / frameMs));
  const chunks: SpeechChunk[] = [];

  for (const reg of regions) {
    let cursor = reg.startFrame;
    while (cursor < reg.endFrame) {
      let end = Math.min(reg.endFrame, cursor + maxFrames);
      if (end < reg.endFrame && searchBackFrames > 2) {
        let bestFrame = end;
        let bestRms = Infinity;
        const searchStart = Math.max(cursor + Math.floor(maxFrames * 0.5), end - searchBackFrames);
        for (let f = searchStart; f < end; f++) {
          if (rmsValues[f] < bestRms) {
            bestRms = rmsValues[f];
            bestFrame = f;
          }
        }
        end = Math.max(cursor + 1, bestFrame + 1);
      }

      const startSample = cursor * frameSize;
      const endSample = Math.min(samples.length, end * frameSize);
      if (endSample - startSample >= Math.floor(sampleRate * 0.1)) {
        chunks.push({
          startSample,
          endSample,
          startSec: startSample / sampleRate,
        });
      }
      cursor = end;
    }
  }

  return chunks;
}

export interface PackedSegmentMap {
  /** Start time inside the packed window buffer (seconds). */
  packedStart: number;
  /** End time inside the packed window buffer (seconds). */
  packedEnd: number;
  /** Start time in the original source audio (seconds). */
  origStart: number;
  /** End time in the original source audio (seconds). */
  origEnd: number;
}

export interface PackedWindow {
  samples: Float32Array;
  durationSec: number;
  segments: PackedSegmentMap[];
}

/**
 * Pack active speech chunks into full <= maxWindowSec buffers separated by short silence bridges.
 * Because Whisper's encoder always runs a fixed 30s spectrogram, packing cuts encoder passes by 3x-5x
 * on speech with pauses while preserving accurate original timestamps via `remapPackedTime`.
 */
export function packSpeechWindows(
  samples: Float32Array,
  sampleRate: number,
  opts: {
    maxWindowSec?: number;
    bridgeSec?: number;
    minSilenceSec?: number;
    padSec?: number;
    silenceRms?: number;
  } = {},
): PackedWindow[] {
  const maxWindowSec = opts.maxWindowSec ?? 28;
  const bridgeSec = opts.bridgeSec ?? 0.2;
  const rawChunks = splitSpeechChunks(samples, sampleRate, {
    maxChunkSec: maxWindowSec,
    minSilenceSec: opts.minSilenceSec ?? 0.7,
    padSec: opts.padSec ?? 0.15,
    silenceRms: opts.silenceRms ?? 0.004,
  });
  if (!rawChunks.length) return [];

  const maxSamples = Math.floor(maxWindowSec * sampleRate);
  const bridgeSamples = Math.floor(bridgeSec * sampleRate);
  const groups: Array<{chunks: SpeechChunk[]; totalSamples: number}> = [];

  for (const ch of rawChunks) {
    const len = ch.endSample - ch.startSample;
    const current = groups[groups.length - 1];
    if (current) {
      const nextTotal = current.totalSamples + bridgeSamples + len;
      if (nextTotal <= maxSamples) {
        current.chunks.push(ch);
        current.totalSamples = nextTotal;
        continue;
      }
    }
    groups.push({chunks: [ch], totalSamples: len});
  }

  return groups.map((g) => {
    // Fast zero-copy path when a window holds just one contiguous chunk
    if (g.chunks.length === 1) {
      const ch = g.chunks[0];
      const slice = samples.subarray(ch.startSample, ch.endSample);
      const dur = slice.length / sampleRate;
      return {
        samples: slice,
        durationSec: dur,
        segments: [
          {
            packedStart: 0,
            packedEnd: dur,
            origStart: ch.startSec,
            origEnd: ch.startSec + dur,
          },
        ],
      };
    }

    const buf = new Float32Array(g.totalSamples);
    const segments: PackedSegmentMap[] = [];
    let cursor = 0;

    for (let i = 0; i < g.chunks.length; i++) {
      if (i > 0) cursor += bridgeSamples;
      const ch = g.chunks[i];
      const slice = samples.subarray(ch.startSample, ch.endSample);
      buf.set(slice, cursor);
      const segDur = slice.length / sampleRate;
      segments.push({
        packedStart: cursor / sampleRate,
        packedEnd: (cursor + slice.length) / sampleRate,
        origStart: ch.startSec,
        origEnd: ch.startSec + segDur,
      });
      cursor += slice.length;
    }

    return {
      samples: buf,
      durationSec: g.totalSamples / sampleRate,
      segments,
    };
  });
}

/** Map a timestamp from a packed window back to the original audio timeline. */
export function remapPackedTime(packedSec: number, segments: PackedSegmentMap[]): number {
  if (!segments.length) return Math.max(0, packedSec);
  const t = Math.max(0, packedSec);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (t <= seg.packedEnd || i === segments.length - 1) {
      const local = Math.max(0, Math.min(seg.packedEnd - seg.packedStart, t - seg.packedStart));
      return seg.origStart + local;
    }
    const nextSeg = segments[i + 1];
    if (t < nextSeg.packedStart) {
      return seg.origEnd;
    }
  }
  const last = segments[segments.length - 1];
  return last.origEnd;
}

/**
 * Map filler spans detected inside a packed speech window back to the original audio timeline.
 * Drops detections that fall entirely inside synthetic silence bridges between speech segments.
 */
export function remapFillersToPackedSegments(
  fillers: FillerSpan[],
  segments: PackedSegmentMap[],
): FillerSpan[] {
  if (!fillers.length || !segments.length) return fillers;
  const out: FillerSpan[] = [];
  for (const f of fillers) {
    for (const seg of segments) {
      const ovStart = Math.max(f.start, seg.packedStart);
      const ovEnd = Math.min(f.end, seg.packedEnd);
      if (ovEnd - ovStart >= 0.04) {
        const offset = seg.origStart - seg.packedStart;
        out.push({
          ...f,
          start: ovStart + offset,
          end: ovEnd + offset,
        });
      }
    }
  }
  return out;
}

export function encodeWavBytes(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return buf;
}

export function encodeWavBlob(samples: Float32Array, sampleRate: number): Blob {
  return new Blob([encodeWavBytes(samples, sampleRate)], {type: 'audio/wav'});
}

/** Generate a tiny deterministic 2-second speech-like WAV buffer for quick UI verification */
export function generateSampleSpeechWav(durationSec = 2, sampleRate = 16000): ArrayBuffer {
  const count = Math.floor(durationSec * sampleRate);
  const pcm = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    const envelope = Math.sin(Math.PI * (t / durationSec)) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3.5 * t));
    pcm[i] = 0.25 * envelope * (Math.sin(2 * Math.PI * 190 * t) + 0.5 * Math.sin(2 * Math.PI * 380 * t));
  }
  return encodeWavBytes(pcm, sampleRate);
}

export function formatTime(sec: number, sep = '.'): string {
  const totalMs = Math.round(Math.max(0, sec) * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms, 3)}`;
}

export function formatClockShort(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatClockPrecise(sec: number): string {
  const totalCs = Math.round(Math.max(0, sec) * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0
    ? `${pad(h)}:${pad(m)}:${pad(s)}.${pad(cs)}`
    : `${pad(m)}:${pad(s)}.${pad(cs)}`;
}

const STRONG_PUNCT_RE = /[.!?؟。！？]+["'»”)]*$/;
const SOFT_PUNCT_RE = /[,،;:؛—–]+["'»”)]*$/;

export interface GroupLinesOptions {
  maxWords?: number;
  maxChars?: number;
  softGapSec?: number;
  hardGapSec?: number;
  minWordsBeforeStrongBreak?: number;
  minWordsBeforeSoftBreak?: number;
  softBreakMinChars?: number;
}

export function groupWordsIntoLines(
  words: WordSpan[],
  opts: GroupLinesOptions = {},
): TranscriptLine[] {
  const maxWords = opts.maxWords ?? 10;
  const maxChars = opts.maxChars ?? 64;
  const softGapSec = opts.softGapSec ?? 0.55;
  const hardGapSec = opts.hardGapSec ?? 1.0;
  const minWordsBeforeStrongBreak = opts.minWordsBeforeStrongBreak ?? 2;
  const minWordsBeforeSoftBreak = opts.minWordsBeforeSoftBreak ?? 5;
  const softBreakMinChars = opts.softBreakMinChars ?? 34;

  const lines: TranscriptLine[] = [];
  let cur: {
    start: number;
    end: number;
    speaker?: number;
    items: WordSpan[];
    charLen: number;
  } | null = null;

  const flush = () => {
    if (!cur || cur.items.length === 0) return;
    lines.push({
      start: cur.start,
      end: Math.max(cur.start, cur.end),
      speaker: cur.speaker,
      text: cur.items.map((w) => w.text).join(' '),
      words: cur.items,
    });
    cur = null;
  };

  for (const w of words) {
    const cleanText = w.text.trim();
    if (!cleanText) continue;

    if (!cur) {
      cur = {
        start: w.start,
        end: w.end,
        speaker: w.speaker,
        items: [w],
        charLen: cleanText.length,
      };
      continue;
    }

    const prevText = cur.items[cur.items.length - 1].text;
    const gap = w.start - cur.end;
    const speakerChanged = w.speaker !== undefined && cur.speaker !== w.speaker;
    const nextCharLen = cur.charLen + 1 + cleanText.length;

    const hitHardGap = gap > hardGapSec;
    const hitSoftGap = cur.items.length >= 2 && gap > softGapSec;
    const hitStrongPunct =
      STRONG_PUNCT_RE.test(prevText) &&
      (cur.items.length >= minWordsBeforeStrongBreak || gap > 0.25);
    const hitSoftPunct =
      SOFT_PUNCT_RE.test(prevText) &&
      (cur.items.length >= minWordsBeforeSoftBreak || cur.charLen >= softBreakMinChars);
    const hitCap = cur.items.length >= maxWords || nextCharLen > maxChars;

    if (speakerChanged || hitHardGap || hitSoftGap || hitStrongPunct || hitSoftPunct || hitCap) {
      flush();
      cur = {
        start: w.start,
        end: w.end,
        speaker: w.speaker,
        items: [w],
        charLen: cleanText.length,
      };
    } else {
      cur.end = Math.max(cur.end, w.end);
      cur.items.push(w);
      cur.charLen = nextCharLen;
    }
  }

  flush();
  return lines;
}

function formatAssTime(sec: number): string {
  const totalCs = Math.round(Math.max(0, sec) * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

function formatLrcTime(sec: number): string {
  const totalCs = Math.round(Math.max(0, sec) * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(m)}:${pad(s)}.${pad(cs)}`;
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function wrapSubtitleText(text: string, wrap?: SubtitleWrapOptions): string {
  const clean = text.trim();
  if (!wrap || wrap.maxCharsPerLine <= 0 || wrap.maxLines <= 0) return clean;
  const maxChars = Math.max(16, Math.round(wrap.maxCharsPerLine));
  const maxLines = Math.max(1, Math.round(wrap.maxLines));
  if (clean.length <= maxChars || maxLines === 1) return clean;

  const words = clean.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars || lines.length >= maxLines - 1) {
      current = `${current} ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

export function exportTranscript(
  result: PipelineResult,
  fmt: TranscriptFormat,
  wrap?: SubtitleWrapOptions,
): string {
  const maxCueChars =
    wrap && (fmt === 'srt' || fmt === 'vtt' || fmt === 'ass')
      ? Math.max(20, wrap.maxCharsPerLine * wrap.maxLines)
      : undefined;
  const lines = groupWordsIntoLines(
    result.words,
    maxCueChars ? {maxChars: maxCueChars, maxWords: Math.max(8, Math.round(maxCueChars / 5))} : {},
  );
  const labelOf = (speaker: number): string => {
    const custom = result.speakerNames?.[speaker]?.trim();
    return custom ? custom : `Speaker ${speaker}`;
  };

  if (fmt === 'txt') {
    return lines
      .map((l) => (l.speaker !== undefined ? `[${labelOf(l.speaker)}] ${l.text}` : l.text))
      .join('\n');
  }

  if (fmt === 'srt') {
    return lines
      .map((l, i) => {
        const prefix = l.speaker !== undefined ? `[${labelOf(l.speaker)}] ` : '';
        const body = wrapSubtitleText(`${prefix}${l.text}`, wrap);
        return `${i + 1}\n${formatTime(l.start, ',')} --> ${formatTime(Math.max(l.start + 0.05, l.end), ',')}\n${body}\n`;
      })
      .join('\n');
  }

  if (fmt === 'vtt') {
    return (
      'WEBVTT\n\n' +
      lines
        .map((l) => {
          const prefix = l.speaker !== undefined ? `<v ${labelOf(l.speaker)}>` : '';
          const body = `${prefix}${wrapSubtitleText(l.text, wrap)}`;
          return `${formatTime(l.start, '.')} --> ${formatTime(Math.max(l.start + 0.05, l.end), '.')}\n${body}\n`;
        })
        .join('\n')
    );
  }

  if (fmt === 'ass') {
    const header = [
      '[Script Info]',
      `Title: ${result.fileName}`,
      'ScriptType: v4.00+',
      'PlayResX: 1920',
      'PlayResY: 1080',
      'WrapStyle: 0',
      'ScaledBorderAndShadow: yes',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: Default,Arial,52,&H00FFFFFF,&H000088EF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2.5,1,2,48,48,54,1',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ];
    const events = lines.map((l) => {
      const name = l.speaker !== undefined ? labelOf(l.speaker) : '';
      const wrapped = wrapSubtitleText(l.text, wrap);
      const safeText = wrapped.replace(/\r?\n/g, '\\N');
      return `Dialogue: 0,${formatAssTime(l.start)},${formatAssTime(Math.max(l.start + 0.05, l.end))},Default,${name},0,0,0,,${safeText}`;
    });
    return [...header, ...events].join('\n') + '\n';
  }

  if (fmt === 'lrc') {
    const meta = [`[ti:${result.fileName}]`];
    if (result.language) meta.push(`[la:${result.language}]`);
    const body = lines.map((l) => {
      const prefix = l.speaker !== undefined ? `[${labelOf(l.speaker)}] ` : '';
      return `[${formatLrcTime(l.start)}]${prefix}${l.text}`;
    });
    return [...meta, ...body].join('\n') + '\n';
  }

  if (fmt === 'csv') {
    const header = 'index,start,end,duration,speaker,text';
    const rows = lines.map((l, i) => {
      const dur = Math.max(0, l.end - l.start).toFixed(2);
      const speaker = l.speaker !== undefined ? labelOf(l.speaker) : '';
      return [
        i + 1,
        l.start.toFixed(3),
        l.end.toFixed(3),
        dur,
        escapeCsvCell(speaker),
        escapeCsvCell(l.text),
      ].join(',');
    });
    return [header, ...rows].join('\n') + '\n';
  }

  if (fmt === 'md') {
    const metaParts = [
      result.engineUsed ?? result.mode,
      result.language ? result.language.toUpperCase() : null,
      result.durationSec > 0 ? formatClockShort(result.durationSec) : null,
    ].filter(Boolean);
    const body = lines.map((l) => {
      const speaker = l.speaker !== undefined ? `**${labelOf(l.speaker)}:** ` : '';
      return `- \`${formatClockPrecise(l.start)}\` ${speaker}${l.text}`;
    });
    return [`# ${result.fileName}`, '', `_${metaParts.join(' · ')}_`, '', ...body].join('\n') + '\n';
  }

  // json
  return JSON.stringify(
    {
      fileName: result.fileName,
      engine: result.engineUsed ?? result.mode,
      backend: result.backendUsed ?? null,
      language: result.language ?? null,
      durationSec: Number(result.durationSec.toFixed(3)),
      timestampGranularity: result.timestampGranularity ?? 'segment',
      speakerNames: result.speakerNames ?? null,
      segments: lines.map((l, index) => ({
        index: index + 1,
        start: Number(l.start.toFixed(3)),
        end: Number(l.end.toFixed(3)),
        speaker: l.speaker !== undefined ? labelOf(l.speaker) : null,
        text: l.text,
      })),
      words: result.words.map((w) => ({
        text: w.text,
        start: Number(w.start.toFixed(3)),
        end: Number(w.end.toFixed(3)),
        speaker: w.speaker !== undefined ? labelOf(w.speaker) : null,
      })),
    },
    null,
    2,
  );
}

export function splitSegmentToWords(text: string, startSec: number, endSec: number): WordSpan[] {
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return [];
  const safeStart = Math.max(0, startSec);
  const safeEnd = Math.max(safeStart + 0.1 * tokens.length, endSec);
  const step = (safeEnd - safeStart) / tokens.length;
  return tokens.map((token, idx) => ({
    text: token,
    start: safeStart + idx * step,
    end: safeStart + (idx + 1) * step,
  }));
}

