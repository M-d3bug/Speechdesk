import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attachSpeakersToWords,
  buildFileCacheKey,
  chooseDirectEngine,
  computeWorkerThreads,
  deriveDeviceProfile,
  formatComputeModeLabel,
  getLanguageDisplayName,
  normalizeWhisperLanguage,
  resolveWhisperConfig,
  resolveWhisperFallbackDtype,
} from './routing';

test('computeWorkerThreads matches ant-web cores-1 scaling and respects maxThreads caps', () => {
  assert.equal(computeWorkerThreads(8, false), 1);
  assert.equal(computeWorkerThreads(2, true), 1);
  assert.equal(computeWorkerThreads(4, true), 3);
  assert.equal(computeWorkerThreads(8, true), 7);
  assert.equal(computeWorkerThreads(16, true), 8);
  assert.equal(computeWorkerThreads(16, true, 16), 15);
  assert.equal(computeWorkerThreads(24, true, 16), 16);
});

test('deriveDeviceProfile captures RAM, WebGPU, mobile, and avoids false lowMemory on Brave desktops', () => {
  const desktop4 = deriveDeviceProfile(4, true, true);
  assert.equal(desktop4.lowMemory, false);
  assert.equal(desktop4.hasWebGPUFp16, true);

  const lowRam = deriveDeviceProfile(2, true, false);
  assert.equal(lowRam.lowMemory, true);

  const desktopNoGpu = deriveDeviceProfile(8, false, false);
  assert.equal(desktopNoGpu.lowMemory, false);
  assert.equal(desktopNoGpu.hasWebGPU, false);
  assert.equal(desktopNoGpu.threads, 1);
  assert.equal(desktopNoGpu.crossOriginIsolated, false);

  const phone = deriveDeviceProfile(8, true, true, 7, true, true);
  assert.deepEqual([phone.hasWebGPU, phone.hasWebGPUFp16, phone.threads], [false, false, 4]);
  const computer = deriveDeviceProfile(8, true, true, 7, true);
  assert.deepEqual([computer.hasWebGPU, computer.hasWebGPUFp16, computer.threads], [true, true, 7]);

  const mobile = deriveDeviceProfile(8, false, false, 4, true, true);
  assert.equal(mobile.lowMemory, true);
});

test('formatComputeModeLabel reports WebGPU with thread count, multi-thread CPU, and single-thread CPU', () => {
  assert.equal(formatComputeModeLabel(deriveDeviceProfile(8, true, true, 7, true)), 'WebGPU FP16 · 7t');
  assert.equal(formatComputeModeLabel(deriveDeviceProfile(8, true, false, 1, false)), 'WebGPU · 1t');
  assert.equal(formatComputeModeLabel(deriveDeviceProfile(8, false, false, 7, true)), 'CPU · 7 threads');
  assert.equal(formatComputeModeLabel(deriveDeviceProfile(8, false, false, 1, false)), 'CPU · 1 thread');
});

test('resolveWhisperConfig selects fast q4/q4f16 on WebGPU and q8/q4 on CPU WASM', () => {
  const cpuTiny = resolveWhisperConfig('tiny', false, false);
  assert.equal(cpuTiny.model, 'onnx-community/whisper-tiny_timestamped');
  assert.equal(cpuTiny.dtype, 'q8');

  const cpuBase = resolveWhisperConfig('base', false, false);
  assert.equal(cpuBase.model, 'onnx-community/whisper-base_timestamped');
  assert.equal(cpuBase.dtype, 'q8');

  const gpuNoFp16 = resolveWhisperConfig('base', true, false);
  assert.deepEqual(gpuNoFp16.dtype, {encoder_model: 'q4', decoder_model_merged: 'q4'});

  const gpuFp16 = resolveWhisperConfig('small', true, true);
  assert.equal(gpuFp16.model, 'onnx-community/whisper-small_timestamped');
  assert.deepEqual(gpuFp16.dtype, {encoder_model: 'fp16', decoder_model_merged: 'q4f16'});

  const turboFp16 = resolveWhisperConfig('turbo', true, true);
  assert.equal(turboFp16.model, 'onnx-community/whisper-large-v3-turbo_timestamped');
  assert.deepEqual(turboFp16.dtype, {encoder_model: 'q4f16', decoder_model_merged: 'q4f16'});

  const turboCpu = resolveWhisperConfig('turbo', false, false);
  assert.equal(turboCpu.dtype, 'q4');
  assert.equal(resolveWhisperFallbackDtype(turboCpu.model), 'q4');
  assert.equal(resolveWhisperFallbackDtype(cpuBase.model), 'q8');
});

test('normalizeWhisperLanguage validates direct user language choice', () => {
  assert.equal(normalizeWhisperLanguage('ar'), 'ar');
  assert.equal(normalizeWhisperLanguage('en-US'), 'en');
  assert.equal(normalizeWhisperLanguage('auto'), undefined);
  assert.equal(normalizeWhisperLanguage('invalid-xx'), undefined);
});

test('getLanguageDisplayName formats codes and full names cleanly', () => {
  assert.equal(getLanguageDisplayName('ar'), 'Arabic');
  assert.equal(getLanguageDisplayName('en-US'), 'English');
  assert.equal(getLanguageDisplayName('french'), 'French');
  assert.equal(getLanguageDisplayName(null), 'Unknown');
});

test('chooseDirectEngine maps user choice directly without Ear routing', () => {
  assert.equal(chooseDirectEngine('voz'), 'voz');
  assert.equal(chooseDirectEngine('phonon'), 'phonon-2.5');
  assert.equal(chooseDirectEngine('whisper'), 'whisper');
});

test('attachSpeakersToWords gives words between two turns to the nearest speaker', () => {
  const merged = attachSpeakersToWords(
    [
      {text: 'near first', start: 2.1, end: 2.3},
      {text: 'near second', start: 3.6, end: 3.8},
    ],
    [
      {start: 0, end: 2, speaker: 0},
      {start: 4, end: 6, speaker: 1},
    ],
  );
  assert.deepEqual(
    merged.map((w) => w.speaker),
    [0, 1],
  );
});

test('attachSpeakersToWords maps speaker turns onto words by midpoint', () => {
  const merged = attachSpeakersToWords(
    [
      {text: 'Hello', start: 0.2, end: 0.5},
      {text: 'there', start: 2.1, end: 2.5},
    ],
    [
      {speaker: 0, start: 0, end: 1.5},
      {speaker: 1, start: 1.8, end: 3.0},
    ],
  );
  assert.equal(merged[0].speaker, 0);
  assert.equal(merged[1].speaker, 1);
});

test('buildFileCacheKey produces stable fingerprint', () => {
  assert.equal(buildFileCacheKey('demo.wav', 1024, 999), 'demo.wav::1024::999');
});
