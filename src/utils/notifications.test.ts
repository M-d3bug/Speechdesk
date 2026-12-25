import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCompletionNotification,
  formatElapsedCompact,
  formatStageTimings,
} from './notifications';

test('formatElapsedCompact formats seconds, minutes, and hours cleanly', () => {
  assert.equal(formatElapsedCompact(0), '0s');
  assert.equal(formatElapsedCompact(42400), '42s');
  assert.equal(formatElapsedCompact(65000), '1:05');
  assert.equal(formatElapsedCompact(444000), '7:24');
  assert.equal(formatElapsedCompact(3725000), '1:02:05');
});

test('formatStageTimings joins labeled stage durations', () => {
  const out = formatStageTimings([
    {mode: 'clear', ms: 65000},
    {mode: 'uhm', ms: 18000},
    {mode: 'who', ms: 54000},
    {mode: 'transcribe', ms: 90000},
  ]);
  assert.equal(out, 'Clean sound 1:05 · Remove ums 18s · Label speakers 54s · Transcribe 1:30');
});

test('buildCompletionNotification formats single, batch, and error payloads', () => {
  const single = buildCompletionNotification({
    ok: true,
    label: 'Transcribe',
    completedCount: 1,
    failedCount: 0,
    isBatch: false,
    elapsedMs: 52000,
  });
  assert.equal(single.title, 'Transcribe complete');
  assert.equal(single.body, 'Done in 52s');

  const batch = buildCompletionNotification({
    ok: true,
    label: 'Transcribe',
    completedCount: 2,
    failedCount: 0,
    isBatch: true,
    elapsedMs: 240000,
    stageTimings: [
      {mode: 'clear', ms: 90000},
      {mode: 'uhm', ms: 30000},
      {mode: 'who', ms: 60000},
      {mode: 'transcribe', ms: 60000},
    ],
  });
  assert.equal(batch.title, 'Transcribe finished (2 files)');
  assert.equal(batch.body, 'Completed in 4:00 · Clean sound 1:30 · Remove ums 30s · Label speakers 1:00 · Transcribe 1:00');

  const partial = buildCompletionNotification({
    ok: true,
    label: 'Transcribe',
    completedCount: 1,
    failedCount: 1,
    isBatch: true,
    elapsedMs: 80000,
  });
  assert.equal(partial.title, 'Transcribe finished (1 done, 1 failed)');

  const err = buildCompletionNotification({
    ok: false,
    label: 'Who',
    completedCount: 0,
    failedCount: 1,
    isBatch: false,
    elapsedMs: 12000,
    errorMessage: 'Network stalled',
  });
  assert.equal(err.title, 'Who failed');
  assert.equal(err.body, 'Network stalled');
});
