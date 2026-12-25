import assert from 'node:assert/strict';
import test from 'node:test';
import {displayName, formatClock, formatDay, formatLength, plural} from './format';

test('displayName drops the extension and any clean-up suffixes', () => {
  assert.equal(displayName('Interview with Lena.m4a'), 'Interview with Lena');
  assert.equal(displayName('call.clear.uhm.wav'), 'call');
  assert.equal(displayName('v1.2 notes.mp3'), 'v1.2 notes');
  assert.equal(displayName('no extension'), 'no extension');
  assert.equal(displayName('.wav'), '.wav');
});

test('formatClock and formatLength cover seconds, minutes and hours', () => {
  assert.equal(formatClock(6.9), '0:06');
  assert.equal(formatClock(4325), '1:12:05');
  assert.equal(formatLength(2), '2 s');
  assert.equal(formatLength(1450), '24 min 10 s');
  assert.equal(formatLength(120), '2 min');
  assert.equal(formatLength(8760), '2 h 26 min');
  assert.equal(formatLength(3599.6), '1 h');
});

test('formatDay names today and yesterday by calendar day', () => {
  const now = new Date(2026, 11, 25, 0, 30).getTime();
  assert.equal(formatDay(new Date(2026, 11, 25, 0, 5).getTime(), now), 'today');
  assert.equal(formatDay(new Date(2026, 11, 24, 23, 50).getTime(), now), 'yesterday');
  assert.equal(formatDay(new Date(2026, 11, 21, 9).getTime(), now), '21 December');
  assert.equal(formatDay(new Date(2025, 0, 2, 9).getTime(), now), '2 January 2025');
});

test('plural', () => {
  assert.equal(plural(1, 'recording'), '1 recording');
  assert.equal(plural(3912, 'word'), '3,912 words');
});
