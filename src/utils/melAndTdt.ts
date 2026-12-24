import type {WordSpan} from '../types';
import {type PackedSegmentMap, remapPackedTime} from './audioMath';

export const PHONON_BLANK_ID = 8192;
export const PHONON_STEP_SEC = 0.08;

export function findTensorName(
  names: readonly string[],
  candidates: string[],
  fallbackIdx: number,
): string {
  for (const cand of candidates) {
    const exact = names.find((n) => n.toLowerCase() === cand);
    if (exact) return exact;
  }
  for (const cand of candidates) {
    const partial = names.find((n) => n.toLowerCase().includes(cand));
    if (partial) return partial;
  }
  return names[fallbackIdx];
}

export function argmaxRange(arr: Float32Array, start: number, end: number): number {
  let bestIdx = 0;
  let bestVal = -Infinity;
  for (let i = start; i < end; i++) {
    if (arr[i] > bestVal) {
      bestVal = arr[i];
      bestIdx = i - start;
    }
  }
  return bestIdx;
}

export function piecesToWords(
  rawPieces: Array<{piece: string; step: number}>,
  baseTime = 0,
  stepSec = PHONON_STEP_SEC,
): WordSpan[] {
  const words: WordSpan[] = [];
  let curText = '';
  let curStart = 0;
  let curEnd = 0;

  for (const {piece, step} of rawPieces) {
    if (!piece || piece === '<unk>' || piece === '<pad>' || piece.startsWith('<|')) continue;
    const time = baseTime + step * stepSec;

    if (piece.startsWith('▁')) {
      if (curText) words.push({text: curText, start: curStart, end: curEnd});
      curText = piece.slice(1);
      curStart = time;
      curEnd = time + stepSec;
    } else {
      if (!curText) curStart = time;
      curText += piece;
      curEnd = time + stepSec;
    }
  }
  if (curText) words.push({text: curText, start: curStart, end: curEnd});
  return words;
}

export function remapWordsToPackedSegments(
  words: WordSpan[],
  segments: PackedSegmentMap[],
): WordSpan[] {
  if (!words.length || !segments.length) return words;
  return words.map((w) => {
    const start = remapPackedTime(w.start, segments);
    const end = Math.max(start + 0.04, remapPackedTime(w.end, segments));
    return {
      ...w,
      start,
      end,
    };
  });
}

export function createCenteredHann512(): Float32Array {
  const win = new Float32Array(512);
  const pad = 56;
  for (let i = 0; i < 400; i++) {
    win[pad + i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / 399));
  }
  return win;
}

export function hzToMelSlaney(hz: number): number {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logstep = Math.log(6.4) / 27;
  return hz >= minLogHz ? minLogMel + Math.log(hz / minLogHz) / logstep : hz / fSp;
}

export function melToHzSlaney(mel: number): number {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logstep = Math.log(6.4) / 27;
  return mel >= minLogMel ? minLogHz * Math.exp(logstep * (mel - minLogMel)) : fSp * mel;
}

export function createSlaneyMelFilterbank(
  sr: number,
  nFft: number,
  nMels: number,
  fMin: number,
  fMax: number,
): Float32Array[] {
  const bins = nFft / 2 + 1;
  const melMin = hzToMelSlaney(fMin);
  const melMax = hzToMelSlaney(fMax);
  const freqs = Array.from({length: nMels + 2}, (_, i) =>
    melToHzSlaney(melMin + ((melMax - melMin) * i) / (nMels + 1)),
  );
  const fftFreqs = Array.from({length: bins}, (_, i) => (sr * i) / nFft);

  return Array.from({length: nMels}, (_, m) => {
    const row = new Float32Array(bins);
    const fL = freqs[m];
    const fC = freqs[m + 1];
    const fR = freqs[m + 2];
    const enorm = 2 / (fR - fL);
    for (let k = 0; k < bins; k++) {
      const f = fftFreqs[k];
      if (f >= fL && f <= fC) row[k] = ((f - fL) / (fC - fL)) * enorm;
      else if (f > fC && f <= fR) row[k] = ((fR - f) / (fR - fC)) * enorm;
    }
    return row;
  });
}

const FFT_SIZE = 512;
const FFT_BITS = new Uint16Array(FFT_SIZE);
const FFT_TWIDDLE_RE: Float32Array[] = [];
const FFT_TWIDDLE_IM: Float32Array[] = [];

(() => {
  for (let i = 0; i < FFT_SIZE; i++) {
    let rev = 0;
    let x = i;
    for (let b = 0; b < 9; b++) {
      rev = (rev << 1) | (x & 1);
      x >>= 1;
    }
    FFT_BITS[i] = rev;
  }
  for (let len = 2; len <= FFT_SIZE; len <<= 1) {
    const half = len >> 1;
    const reArr = new Float32Array(half);
    const imArr = new Float32Array(half);
    const angStep = (-2 * Math.PI) / len;
    for (let j = 0; j < half; j++) {
      const ang = angStep * j;
      reArr[j] = Math.cos(ang);
      imArr[j] = Math.sin(ang);
    }
    FFT_TWIDDLE_RE.push(reArr);
    FFT_TWIDDLE_IM.push(imArr);
  }
})();

interface SparseMelRow {
  start: number;
  weights: Float32Array;
}

const sparseMelCache = new WeakMap<Float32Array[], SparseMelRow[]>();

function getSparseMelBank(melBank: Float32Array[]): SparseMelRow[] {
  const hit = sparseMelCache.get(melBank);
  if (hit) return hit;
  const rows: SparseMelRow[] = melBank.map((row) => {
    let first = -1;
    let last = -1;
    for (let k = 0; k < row.length; k++) {
      if (row[k] !== 0) {
        if (first === -1) first = k;
        last = k;
      }
    }
    if (first === -1) return {start: 0, weights: new Float32Array(0)};
    return {start: first, weights: row.slice(first, last + 1)};
  });
  sparseMelCache.set(melBank, rows);
  return rows;
}

export function fft512InPlace(re: Float32Array, im: Float32Array): void {
  for (let i = 0; i < FFT_SIZE; i++) {
    const j = FFT_BITS[i];
    if (i < j) {
      const tmpRe = re[i];
      re[i] = re[j];
      re[j] = tmpRe;
      const tmpIm = im[i];
      im[i] = im[j];
      im[j] = tmpIm;
    }
  }
  let stage = 0;
  for (let len = 2; len <= FFT_SIZE; len <<= 1, stage++) {
    const half = len >> 1;
    const twRe = FFT_TWIDDLE_RE[stage];
    const twIm = FFT_TWIDDLE_IM[stage];
    for (let i = 0; i < FFT_SIZE; i += len) {
      for (let j = 0; j < half; j++) {
        const idxA = i + j;
        const idxB = idxA + half;
        const cRe = twRe[j];
        const cIm = twIm[j];
        const uRe = re[idxA];
        const uIm = im[idxA];
        const bRe = re[idxB];
        const bIm = im[idxB];
        const vRe = bRe * cRe - bIm * cIm;
        const vIm = bRe * cIm + bIm * cRe;
        re[idxA] = uRe + vRe;
        im[idxA] = uIm + vIm;
        re[idxB] = uRe - vRe;
        im[idxB] = uIm - vIm;
      }
    }
  }
}

export function computeMel128(
  audio: Float32Array,
  hann512: Float32Array,
  melBank: Float32Array[],
): {features: Float32Array; frames: number} {
  const frames = Math.floor(audio.length / 160);
  if (frames === 0) return {features: new Float32Array(0), frames: 0};

  const pre = new Float32Array(audio.length);
  pre[0] = audio[0];
  for (let i = 1; i < audio.length; i++) pre[i] = audio[i] - 0.97 * audio[i - 1];

  const sparseMel = getSparseMelBank(melBank);
  const features = new Float32Array(frames * 128);
  const re = new Float32Array(512);
  const im = new Float32Array(512);
  const pow = new Float32Array(257);
  const eps = 2 ** -24;
  const preLen = pre.length;

  for (let f = 0; f < frames; f++) {
    const center = f * 160;
    const base = center - 256;
    if (base >= 0 && base + 512 <= preLen) {
      for (let n = 0; n < 512; n++) {
        re[n] = pre[base + n] * hann512[n];
        im[n] = 0;
      }
    } else {
      for (let n = 0; n < 512; n++) {
        const idx = base + n;
        re[n] = idx >= 0 && idx < preLen ? pre[idx] * hann512[n] : 0;
        im[n] = 0;
      }
    }
    fft512InPlace(re, im);
    for (let k = 0; k < 257; k++) {
      const r = re[k];
      const ii = im[k];
      pow[k] = r * r + ii * ii;
    }

    const rowOffset = f * 128;
    for (let m = 0; m < 128; m++) {
      const row = sparseMel[m];
      const start = row.start;
      const w = row.weights;
      let sum = 0;
      for (let j = 0; j < w.length; j++) sum += pow[start + j] * w[j];
      features[rowOffset + m] = Math.log(sum + eps);
    }
  }

  for (let m = 0; m < 128; m++) {
    let mean = 0;
    for (let f = 0; f < frames; f++) mean += features[f * 128 + m];
    mean /= frames;

    let varSum = 0;
    for (let f = 0; f < frames; f++) {
      const d = features[f * 128 + m] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(frames > 1 ? varSum / (frames - 1) : 0) + 1e-5;
    const invStd = 1 / std;
    for (let f = 0; f < frames; f++) {
      const idx = f * 128 + m;
      features[idx] = (features[idx] - mean) * invStd;
    }
  }

  return {features, frames};
}
