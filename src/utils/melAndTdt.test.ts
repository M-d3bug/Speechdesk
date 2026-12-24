import assert from 'node:assert/strict';
import test from 'node:test';
import {
  argmaxRange,
  computeMel128,
  createCenteredHann512,
  createSlaneyMelFilterbank,
  findTensorName,
  hzToMelSlaney,
  melToHzSlaney,
  piecesToWords,
  remapWordsToPackedSegments,
} from './melAndTdt';

test('hzToMelSlaney and melToHzSlaney round-trip accurately', () => {
  for (const hz of [200, 1000, 4000, 7500]) {
    const rt = melToHzSlaney(hzToMelSlaney(hz));
    assert.ok(Math.abs(rt - hz) < 1e-4);
  }
});

test('computeMel128 produces normalized [frames x 128] features', () => {
  const pcm = new Float32Array(16000);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin((2 * Math.PI * 440 * i) / 16000);
  const hann = createCenteredHann512();
  const bank = createSlaneyMelFilterbank(16000, 512, 128, 0, 8000);
  const {features, frames} = computeMel128(pcm, hann, bank);
  assert.equal(frames, 100);
  assert.equal(features.length, 100 * 128);
  assert.ok(Number.isFinite(features[0]));
});

test('piecesToWords merges SentencePiece subwords with timestamps', () => {
  const words = piecesToWords(
    [
      {piece: '▁Hel', step: 1},
      {piece: 'lo', step: 2},
      {piece: '<|en|>', step: 2},
      {piece: '▁world', step: 5},
    ],
    10,
    0.08,
  );
  assert.equal(words.length, 2);
  assert.equal(words[0].text, 'Hello');
  assert.ok(Math.abs(words[0].start - 10.08) < 1e-6);
  assert.equal(words[1].text, 'world');
});

test('remapWordsToPackedSegments restores original timestamps across gaps', () => {
  const segments = [
    {packedStart: 0, packedEnd: 2.0, origStart: 1.0, origEnd: 3.0},
    {packedStart: 2.2, packedEnd: 5.2, origStart: 10.0, origEnd: 13.0},
  ];
  const remapped = remapWordsToPackedSegments(
    [
      {text: 'first', start: 0.5, end: 1.0},
      {text: 'second', start: 2.7, end: 3.1},
    ],
    segments,
  );
  assert.equal(remapped.length, 2);
  assert.ok(Math.abs(remapped[0].start - 1.5) < 1e-6);
  assert.ok(Math.abs(remapped[0].end - 2.0) < 1e-6);
  assert.ok(Math.abs(remapped[1].start - 10.5) < 1e-6);
  assert.ok(Math.abs(remapped[1].end - 10.9) < 1e-6);
});

test('findTensorName and argmaxRange resolve tensor metadata safely', () => {
  assert.equal(findTensorName(['encoder_outputs', 'targets'], ['token', 'targets'], 1), 'targets');
  const logits = new Float32Array([0.1, 0.9, 0.2, 0.3, 0.8]);
  assert.equal(argmaxRange(logits, 0, 3), 1);
  assert.equal(argmaxRange(logits, 3, 5), 1);
});
