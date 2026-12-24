import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyCachedUrl, formatBytesCompact, groupCachedItems} from './cacheInfo';

test('classifyCachedUrl identifies Whisper variants, Phonon, and audio utility models', () => {
  assert.equal(classifyCachedUrl('https://hf.co/onnx-community/whisper-tiny_timestamped/model.onnx').id, 'whisper-tiny');
  assert.equal(classifyCachedUrl('https://hf.co/onnx-community/whisper-base_timestamped/model.onnx').id, 'whisper-base');
  assert.equal(classifyCachedUrl('https://hf.co/onnx-community/whisper-small_timestamped/model.onnx').id, 'whisper-small');
  assert.equal(classifyCachedUrl('https://hf.co/onnx-community/whisper-large-v3-turbo_timestamped/model.onnx').id, 'whisper-turbo');
  assert.equal(classifyCachedUrl('https://hf.co/desert-ant-labs/voz/resolve/v0.7.0/ant/encoder.antk').id, 'ant-voz');
  assert.equal(classifyCachedUrl('https://cdn.example/phonon-2.5/encoder.onnx').id, 'phonon-2.5');
  assert.equal(classifyCachedUrl('https://example.com/ant-web/clear-v1.bin').id, 'ant-clear');
  assert.equal(classifyCachedUrl('https://example.com/ant-web/uhm-v1.bin').id, 'ant-uhm');
  assert.equal(classifyCachedUrl('https://example.com/ant-web/who-v1.bin').id, 'ant-who');
  assert.equal(classifyCachedUrl('https://example.com/ant-web/ear-v1.bin').id, 'ant-ear');
  assert.equal(classifyCachedUrl('https://example.com/misc/file.bin').id, 'other');
});

test('groupCachedItems aggregates byte sizes per model and sorts largest first', () => {
  const entries = groupCachedItems([
    {cacheName: 'c1', url: 'https://hf.co/whisper-tiny/a.onnx', bytes: 1024 * 1024 * 10},
    {cacheName: 'c1', url: 'https://hf.co/whisper-tiny/b.onnx', bytes: 1024 * 1024 * 5},
    {cacheName: 'c2', url: 'https://hf.co/whisper-base/a.onnx', bytes: 1024 * 1024 * 40},
  ]);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].id, 'whisper-base');
  assert.equal(entries[0].items.length, 1);
  assert.equal(entries[1].id, 'whisper-tiny');
  assert.equal(entries[1].items.length, 2);
  assert.equal(entries[1].bytes, 1024 * 1024 * 15);
});

test('formatBytesCompact formats KB, fractional MB, and rounded MB cleanly', () => {
  assert.equal(formatBytesCompact(0), '0 MB');
  assert.equal(formatBytesCompact(512 * 1024), '512 KB');
  assert.equal(formatBytesCompact(2.4 * 1024 * 1024), '2.4 MB');
  assert.equal(formatBytesCompact(75.6 * 1024 * 1024), '76 MB');
});
