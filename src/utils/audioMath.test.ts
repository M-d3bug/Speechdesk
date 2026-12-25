import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createStreamResampler,
  cutFillersFromPCM,
  downsampleTo16k,
  encodeWavBytes,
  exportTranscript,
  formatClockPrecise,
  formatClockShort,
  formatTime,
  generateSampleSpeechWav,
  getActiveFillers,
  groupWordsIntoLines,
  mixDownChannels,
  packSpeechWindows,
  remapFillersToPackedSegments,
  remapPackedTime,
  resampleLinear,
  slicePCM,
  splitSegmentToWords,
  splitSpeechChunks,
  wrapSubtitleText,
} from './audioMath';
import type {PipelineResult} from '../types';

test('mixDownChannels averages multi-channel buffers', () => {
  const left = new Float32Array([1, 0, -1]);
  const right = new Float32Array([0, 1, 1]);
  const mono = mixDownChannels([left, right]);
  assert.deepEqual(Array.from(mono), [0.5, 0.5, 0]);
});

test('resampleLinear halves length when downsampling 48k -> 24k', () => {
  const src = new Float32Array(480).fill(0.25);
  const out = resampleLinear(src, 48000, 24000);
  assert.equal(out.length, 240);
  assert.ok(Math.abs(out[0] - 0.25) < 1e-6);
});

test('downsampleTo16k decimates 48k -> 16k with unit DC gain and attenuates high frequencies', () => {
  const dc = new Float32Array(480).fill(0.5);
  const dcOut = downsampleTo16k(dc, 48000);
  assert.equal(dcOut.length, 160);
  assert.ok(Math.abs(dcOut[80] - 0.5) < 1e-5);

  // 16 kHz sine at 48 kHz sample rate would alias to DC without low-pass filtering
  const hf = new Float32Array(480);
  for (let i = 0; i < hf.length; i++) {
    hf[i] = Math.sin((2 * Math.PI * 16000 * i) / 48000);
  }
  const hfOut = downsampleTo16k(hf, 48000);
  const peak = hfOut.slice(10, -10).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak < 0.08, `expected strong high-frequency attenuation, got peak=${peak}`);
});

test('cutFillersFromPCM removes filler intervals cleanly', () => {
  const pcm = new Float32Array(100);
  pcm.fill(1);
  const cut = cutFillersFromPCM(pcm, 10, [{start: 2, end: 5, confidence: 0.9}]);
  assert.equal(cut.length, 70);
});

test('getActiveFillers excludes restored filler indices without mutating source list', () => {
  const fillers = [
    {start: 0.5, end: 0.9, confidence: 0.8},
    {start: 2.0, end: 2.5, confidence: 0.9},
    {start: 4.0, end: 4.3, confidence: 0.7},
  ];
  assert.deepEqual(getActiveFillers(fillers, []), fillers);
  assert.deepEqual(getActiveFillers(fillers, [1]), [fillers[0], fillers[2]]);
  assert.equal(fillers.length, 3);
});

test('slicePCM extracts time range', () => {
  const pcm = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const seg = slicePCM(pcm, 2, 1, 3);
  assert.deepEqual(Array.from(seg), [2, 3, 4, 5]);
});

test('encodeWavBytes writes valid RIFF/WAVE header', () => {
  const buf = encodeWavBytes(new Float32Array([0, 0.5, -0.5]), 16000);
  assert.equal(buf.byteLength, 44 + 6);
  const bytes = new Uint8Array(buf);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
});

test('generateSampleSpeechWav creates valid 2s 16kHz mono WAV', () => {
  const wav = generateSampleSpeechWav(2, 16000);
  assert.equal(wav.byteLength, 44 + 32000 * 2);
});

test('formatTime and formatClockShort format timestamps accurately', () => {
  assert.equal(formatTime(65.5, ','), '00:01:05,500');
  assert.equal(formatClockShort(65.5), '01:05');
  assert.equal(formatClockShort(3661), '01:01:01');
});

test('groupWordsIntoLines splits on speaker change and gaps, and exports SRT/VTT/TXT', () => {
  const words = [
    {text: 'مرحبا', start: 0.1, end: 0.5, speaker: 0},
    {text: 'بكم', start: 0.6, end: 1.0, speaker: 0},
    {text: 'أهلا', start: 1.2, end: 1.6, speaker: 1},
  ];
  const lines = groupWordsIntoLines(words);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, 'مرحبا بكم');
  assert.equal(lines[1].speaker, 1);

  const res: PipelineResult = {
    id: 'test',
    fileName: 'clip.mp4',
    createdAt: 0,
    mode: 'transcribe',
    durationSec: 2,
    words,
    turns: [],
    fillers: [],
  };
  assert.ok(exportTranscript(res, 'txt').includes('[Speaker 0] مرحبا بكم'));
  assert.ok(exportTranscript(res, 'srt').includes('00:00:00,100 --> 00:00:01,000'));
  assert.ok(exportTranscript(res, 'vtt').startsWith('WEBVTT'));
});

test('splitSegmentToWords distributes timestamps linearly across segment words', () => {
  const spans = splitSegmentToWords('مرحبا بكم هنا', 1.0, 4.0);
  assert.equal(spans.length, 3);
  assert.equal(spans[0].text, 'مرحبا');
  assert.equal(spans[0].start, 1.0);
  assert.equal(spans[2].end, 4.0);
});

test('groupWordsIntoLines balances phrases on punctuation, pauses, and maxWords', () => {
  const words = [
    {text: 'First', start: 0.0, end: 0.3},
    {text: 'sentence.', start: 0.35, end: 0.7},
    {text: 'Second', start: 0.9, end: 1.2},
    {text: 'line', start: 1.25, end: 1.5},
    {text: 'continues', start: 1.55, end: 1.8},
    {text: 'here', start: 1.85, end: 2.1},
    {text: 'with', start: 2.15, end: 2.3},
    {text: 'a', start: 2.35, end: 2.45},
    {text: 'comma,', start: 2.5, end: 2.8},
    {text: 'then', start: 2.9, end: 3.1},
    {text: 'more', start: 3.15, end: 3.35},
    {text: 'words', start: 3.4, end: 3.6},
    {text: 'after', start: 3.65, end: 3.85},
    {text: 'pause', start: 4.9, end: 5.2},
  ];
  const lines = groupWordsIntoLines(words);
  assert.equal(lines.length, 4);
  assert.equal(lines[0].text, 'First sentence.');
  assert.equal(lines[0].words.length, 2);
  assert.equal(lines[1].text, 'Second line continues here with a comma,');
  assert.equal(lines[2].text, 'then more words after');
  assert.equal(lines[3].text, 'pause');
  assert.ok(lines.every((l) => l.words.length <= 10));
});

test('formatClockPrecise and all 8 export formats preserve balanced phrases and word timing in JSON', () => {
  assert.equal(formatClockPrecise(65.42), '01:05.42');
  const wordRes: PipelineResult = {
    id: 'word-test',
    fileName: 'clip.mp4',
    createdAt: 0,
    mode: 'transcribe',
    durationSec: 2,
    language: 'en',
    engineUsed: 'whisper',
    timestampGranularity: 'word',
    words: [
      {text: 'Hello,', start: 0.12, end: 0.48, speaker: 0},
      {text: 'world.', start: 0.52, end: 0.96, speaker: 0},
    ],
    turns: [],
    fillers: [],
  };

  const srt = exportTranscript(wordRes, 'srt');
  assert.ok(srt.includes('00:00:00,120 --> 00:00:00,960\n[Speaker 0] Hello, world.'));

  const ass = exportTranscript(wordRes, 'ass');
  assert.ok(ass.includes('[Script Info]'));
  assert.ok(ass.includes('Dialogue: 0,0:00:00.12,0:00:00.96,Default,Speaker 0,0,0,0,,Hello, world.'));

  const lrc = exportTranscript(wordRes, 'lrc');
  assert.ok(lrc.includes('[ti:clip.mp4]'));
  assert.ok(lrc.includes('[la:en]'));
  assert.ok(lrc.includes('[00:00.12][Speaker 0] Hello, world.'));

  const csv = exportTranscript(wordRes, 'csv');
  assert.ok(csv.startsWith('index,start,end,duration,speaker,text\n'));
  assert.ok(csv.includes('"Hello, world."'));

  const md = exportTranscript(wordRes, 'md');
  assert.ok(md.includes('# clip.mp4'));
  assert.ok(md.includes('`00:00.12` **Speaker 0:** Hello, world.'));

  const json = JSON.parse(exportTranscript(wordRes, 'json'));
  assert.equal(json.segments.length, 1);
  assert.equal(json.segments[0].text, 'Hello, world.');
  assert.equal(json.words.length, 2);
  assert.equal(json.words[0].start, 0.12);
  assert.equal(json.words[1].end, 0.96);
});

test('splitSpeechChunks skips silence and keeps speech segments with padding', () => {
  const sr = 16000;
  // 2s silence + 1s tone + 2s silence + 1s tone + 2s silence = 8s
  const pcm = new Float32Array(sr * 8);
  for (let i = sr * 2; i < sr * 3; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 300 * i) / sr);
  }
  for (let i = sr * 5; i < sr * 6; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 300 * i) / sr);
  }
  const chunks = splitSpeechChunks(pcm, sr, {minSilenceSec: 0.7, padSec: 0.15});
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].startSec > 1.7 && chunks[0].startSec < 2.0);
  assert.ok(chunks[1].startSec > 4.7 && chunks[1].startSec < 5.0);

  // Pure silence returns empty array
  assert.deepEqual(splitSpeechChunks(new Float32Array(sr * 2), sr), []);
});

test('wrapSubtitleText and exportTranscript honor SubtitleWrapOptions across SRT/VTT/ASS', () => {
  const wrapped = wrapSubtitleText('one two three four five six seven eight nine', {
    maxCharsPerLine: 18,
    maxLines: 2,
  });
  assert.ok(wrapped.includes('\n'));
  const lines = wrapped.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].length <= 18);

  const res: PipelineResult = {
    id: 'wrap-test',
    fileName: 'clip.mp4',
    createdAt: 0,
    mode: 'transcribe',
    durationSec: 4,
    words: [
      {text: 'This', start: 0.0, end: 0.4},
      {text: 'is', start: 0.4, end: 0.7},
      {text: 'a', start: 0.7, end: 0.9},
      {text: 'subtitle', start: 0.9, end: 1.4},
      {text: 'line', start: 1.4, end: 1.8},
      {text: 'wrapping', start: 1.8, end: 2.3},
      {text: 'check.', start: 2.3, end: 2.8},
    ],
    turns: [],
    fillers: [],
  };
  const wrap = {maxCharsPerLine: 20, maxLines: 2};
  assert.ok(exportTranscript(res, 'srt', wrap).includes('This is a subtitle\nline wrapping check.'));
  assert.ok(exportTranscript(res, 'vtt', wrap).includes('This is a subtitle\nline wrapping check.'));
  assert.ok(exportTranscript(res, 'ass', wrap).includes('This is a subtitle\\Nline wrapping check.'));
});

test('packSpeechWindows packs distant speech phrases into one <=28s window and remaps timestamps accurately', () => {
  const sr = 16000;
  // 2s silence + 2s tone + 5s silence + 2s tone + 2s silence = 13s
  const pcm = new Float32Array(sr * 13);
  for (let i = sr * 2; i < sr * 4; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 300 * i) / sr);
  }
  for (let i = sr * 9; i < sr * 11; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 300 * i) / sr);
  }

  const windows = packSpeechWindows(pcm, sr, {
    maxWindowSec: 28,
    bridgeSec: 0.2,
    minSilenceSec: 0.7,
    padSec: 0.1,
  });

  assert.equal(windows.length, 1);
  assert.equal(windows[0].segments.length, 2);
  assert.ok(windows[0].durationSec < 5.5);

  const [seg0, seg1] = windows[0].segments;
  assert.ok(Math.abs(remapPackedTime(seg0.packedStart, windows[0].segments) - seg0.origStart) < 1e-6);
  assert.ok(Math.abs(remapPackedTime(seg1.packedStart + 0.5, windows[0].segments) - (seg1.origStart + 0.5)) < 1e-6);
  // Bridge gap clamps to previous segment end
  const bridgeMid = (seg0.packedEnd + seg1.packedStart) / 2;
  assert.ok(Math.abs(remapPackedTime(bridgeMid, windows[0].segments) - seg0.origEnd) < 1e-6);

  // Pure silence returns empty array
  assert.deepEqual(packSpeechWindows(new Float32Array(sr * 2), sr), []);
});

test('packSpeechWindows splits into multiple windows when packed length exceeds maxWindowSec', () => {
  const sr = 16000;
  // Two 6s tones separated by 2s silence; cap at 8s forces 2 windows
  const pcm = new Float32Array(sr * 16);
  for (let i = sr * 1; i < sr * 7; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 260 * i) / sr);
  }
  for (let i = sr * 9; i < sr * 15; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 260 * i) / sr);
  }

  const windows = packSpeechWindows(pcm, sr, {
    maxWindowSec: 8,
    bridgeSec: 0.2,
    minSilenceSec: 0.7,
    padSec: 0.1,
  });
  assert.equal(windows.length, 2);
  assert.equal(windows[0].segments.length, 1);
  assert.equal(windows[1].segments.length, 1);
  assert.ok(windows[1].segments[0].origStart > 8.5);
});

test('remapFillersToPackedSegments maps fillers accurately and drops bridge-only spans', () => {
  const segments = [
    {packedStart: 0, packedEnd: 3, origStart: 2, origEnd: 5},
    {packedStart: 3.4, packedEnd: 6.4, origStart: 10, origEnd: 13},
  ];
  const fillers = [
    {start: 0.5, end: 0.9, confidence: 0.8},
    {start: 3.05, end: 3.35, confidence: 0.7}, // strictly inside synthetic 0.4s silence bridge
    {start: 4.0, end: 4.5, confidence: 0.9},
  ];
  const mapped = remapFillersToPackedSegments(fillers, segments);
  assert.equal(mapped.length, 2);
  assert.ok(Math.abs(mapped[0].start - 2.5) < 1e-6);
  assert.ok(Math.abs(mapped[0].end - 2.9) < 1e-6);
  assert.ok(Math.abs(mapped[1].start - 10.6) < 1e-6);
  assert.ok(Math.abs(mapped[1].end - 11.1) < 1e-6);
});


test('createStreamResampler keeps exact timing across small chunks and removes aliasing', () => {
  const run = (fromRate: number, toRate: number, hz: number, seconds: number) => {
    const input = Float32Array.from({length: fromRate * seconds}, (_, i) =>
      Math.sin((2 * Math.PI * hz * i) / fromRate),
    );
    const rs = createStreamResampler(fromRate, toRate);
    const out: number[] = [];
    for (let i = 0; i < input.length; i += 1024) out.push(...rs.push(input.subarray(i, i + 1024)));
    out.push(...rs.flush());
    return out;
  };
  for (const rate of [44100, 48000, 22050]) {
    const out = run(rate, 16000, 440, 3);
    assert.equal(out.length, 48000);
    for (let i = 200; i < out.length - 200; i++) {
      assert.ok(Math.abs(out[i] - Math.sin((2 * Math.PI * 440 * i) / 16000)) < 0.01);
    }
  }
  const aliased = run(48000, 16000, 12000, 1).slice(200, -200);
  assert.ok(Math.max(...aliased.map(Math.abs)) < 0.02);
});

test('splitSpeechChunks keeps the speech of a quiet recording and still drops its pauses', () => {
  const sr = 16000;
  const pcm = new Float32Array(sr * 6);
  for (const [from, to] of [[1, 2], [4, 5]]) {
    for (let i = from * sr; i < to * sr; i++) pcm[i] = Math.sin(i * 0.1) * 0.002;
  }
  const chunks = splitSpeechChunks(pcm, sr);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].startSec <= 1 && chunks[1].startSec > 3.5);
});
