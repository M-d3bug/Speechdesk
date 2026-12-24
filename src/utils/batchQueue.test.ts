import assert from 'node:assert/strict';
import test from 'node:test';
import type {PipelineResult} from '../types.ts';
import {
  appendFilesToQueue,
  buildBatchZipEntries,
  buildCombinedTranscript,
  markRemainingQueuedAsCancelled,
  prepareQueueForRun,
  removeQueueItem,
  resetFailedAndCancelledToQueued,
  summarizeBatch,
} from './batchQueue.ts';

function fakeFile(name: string, size = 128, lastModified = 1000): File {
  return new File([new Uint8Array(size)], name, {type: 'audio/wav', lastModified});
}

function makeTranscriptResult(fileName: string, text: string): PipelineResult {
  return {
    id: `${fileName}::1`,
    fileName,
    createdAt: 1,
    mode: 'transcribe',
    durationSec: 2,
    engineUsed: 'whisper',
    words: text.split(' ').map((word, idx) => ({text: word, start: idx, end: idx + 0.5})),
    turns: [],
    fillers: [],
  };
}

test('appendFilesToQueue deduplicates identical file identity keys', () => {
  const f1 = fakeFile('one.wav', 100, 1);
  const f2 = fakeFile('two.wav', 200, 2);
  const f1Dup = fakeFile('one.wav', 100, 1);

  const q1 = appendFilesToQueue([], [f1, f2]);
  assert.equal(q1.length, 2);
  const q2 = appendFilesToQueue(q1, [f1Dup]);
  assert.equal(q2.length, 2);
});

test('removeQueueItem refuses to remove a currently running item', () => {
  const q = appendFilesToQueue([], [fakeFile('a.wav'), fakeFile('b.wav')]);
  q[0] = {...q[0], status: 'running'};

  const afterTryRunning = removeQueueItem(q, q[0].id);
  assert.equal(afterTryRunning.length, 2);

  const afterRemoveQueued = removeQueueItem(q, q[1].id);
  assert.equal(afterRemoveQueued.length, 1);
});

test('prepareQueueForRun preserves done items matching mode unless forceRerunAll is true', () => {
  const q = appendFilesToQueue([], [fakeFile('a.wav'), fakeFile('b.wav')]);
  q[0] = {...q[0], status: 'done', result: makeTranscriptResult('a.wav', 'hello world')};
  q[1] = {...q[1], status: 'error', error: 'Decode failed'};

  const resumed = prepareQueueForRun(q, 'transcribe', false);
  assert.equal(resumed[0].status, 'done');
  assert.equal(resumed[1].status, 'queued');
  assert.equal(resumed[1].error, undefined);

  const switchedMode = prepareQueueForRun(q, 'clear', false);
  assert.equal(switchedMode[0].status, 'queued');
  assert.equal(switchedMode[0].result, undefined);

  const forced = prepareQueueForRun(q, 'transcribe', true);
  assert.equal(forced[0].status, 'queued');
});

test('markRemainingQueuedAsCancelled keeps completed items and marks running/queued cancelled', () => {
  const q = appendFilesToQueue([], [fakeFile('a.wav'), fakeFile('b.wav'), fakeFile('c.wav')]);
  q[0] = {...q[0], status: 'done', result: makeTranscriptResult('a.wav', 'done')};
  q[1] = {...q[1], status: 'running'};
  q[2] = {...q[2], status: 'queued'};

  const cancelled = markRemainingQueuedAsCancelled(q);
  assert.equal(cancelled[0].status, 'done');
  assert.equal(cancelled[1].status, 'cancelled');
  assert.equal(cancelled[2].status, 'cancelled');
});

test('resetFailedAndCancelledToQueued leaves done and queued items untouched', () => {
  const q = appendFilesToQueue([], [fakeFile('a.wav'), fakeFile('b.wav')]);
  q[0] = {...q[0], status: 'done', result: makeTranscriptResult('a.wav', 'ok')};
  q[1] = {...q[1], status: 'error', error: 'boom'};

  const retried = resetFailedAndCancelledToQueued(q);
  assert.equal(retried[0].status, 'done');
  assert.equal(retried[1].status, 'queued');
  assert.equal(retried[1].error, undefined);
});

test('summarizeBatch counts totals and pending items accurately', () => {
  const q = appendFilesToQueue([], [fakeFile('a.wav'), fakeFile('b.wav'), fakeFile('c.wav')]);
  q[0] = {...q[0], status: 'done', result: makeTranscriptResult('a.wav', 'ok')};
  q[1] = {...q[1], status: 'error', error: 'fail'};

  const summary = summarizeBatch(q, 'transcribe');
  assert.deepEqual(summary, {
    total: 3,
    queued: 1,
    running: 0,
    done: 1,
    doneForMode: 1,
    error: 1,
    cancelled: 0,
    pendingForMode: 2,
  });
});

test('buildCombinedTranscript and buildBatchZipEntries format transcripts cleanly', async () => {
  const results = [
    makeTranscriptResult('a.wav', 'hello world'),
    makeTranscriptResult('b.wav', 'second clip'),
  ];
  const combined = buildCombinedTranscript(results);
  assert.ok(combined.includes('=== a.wav ===\nhello world'));
  assert.ok(combined.includes('=== b.wav ===\nsecond clip'));

  const zipEntries = await buildBatchZipEntries(results);
  assert.equal(zipEntries.length, 16);
  assert.deepEqual(
    zipEntries.map((e) => e.name),
    [
      'a.wav.txt',
      'a.wav.srt',
      'a.wav.vtt',
      'a.wav.json',
      'a.wav.csv',
      'a.wav.md',
      'a.wav.ass',
      'a.wav.lrc',
      'b.wav.txt',
      'b.wav.srt',
      'b.wav.vtt',
      'b.wav.json',
      'b.wav.csv',
      'b.wav.md',
      'b.wav.ass',
      'b.wav.lrc',
    ],
  );
});

test('deriveChainedFileName, chainQueueToNextStep, and resetQueueToOriginals preserve provenance', async () => {
  const {chainQueueToNextStep, deriveChainedFileName, resetQueueToOriginals} = await import(
    './batchQueue.ts'
  );
  assert.equal(deriveChainedFileName('interview.mp4', 'clear'), 'interview.clear.wav');
  assert.equal(deriveChainedFileName('interview.clear.wav', 'uhm'), 'interview.clear.uhm.wav');
  assert.equal(deriveChainedFileName('interview.clear.wav', 'clear'), 'interview.clear.wav');

  const orig = fakeFile('interview.mp4', 256, 10);
  const wavBlob = new Blob([new Uint8Array(64)], {type: 'audio/wav'});
  const q = appendFilesToQueue([], [orig]);
  q[0] = {
    ...q[0],
    status: 'done',
    result: {
      id: 'r1',
      fileName: 'interview.mp4',
      createdAt: 1,
      mode: 'clear',
      durationSec: 2,
      words: [],
      turns: [],
      fillers: [],
      outputWavBlob: wavBlob,
    },
  };

  const afterClear = chainQueueToNextStep(q, 'clear');
  assert.equal(afterClear[0].file.name, 'interview.clear.wav');
  assert.equal(afterClear[0].originalFile, orig);
  assert.deepEqual(afterClear[0].chainSteps, ['clear']);
  assert.equal(afterClear[0].status, 'queued');

  afterClear[0] = {
    ...afterClear[0],
    status: 'done',
    result: {
      id: 'r2',
      fileName: 'interview.clear.wav',
      createdAt: 2,
      mode: 'who',
      durationSec: 2,
      words: [],
      turns: [{speaker: 0, start: 0, end: 1.2}],
      speakerNames: {0: 'Maya'},
      fillers: [],
    },
  };

  const afterWho = chainQueueToNextStep(afterClear, 'who');
  assert.equal(afterWho[0].file.name, 'interview.clear.wav');
  assert.deepEqual(afterWho[0].chainSteps, ['clear', 'who']);
  assert.deepEqual(afterWho[0].carriedSpeakerTurns, [{speaker: 0, start: 0, end: 1.2}]);
  assert.deepEqual(afterWho[0].carriedSpeakerNames, {0: 'Maya'});

  const reset = resetQueueToOriginals(afterWho);
  assert.equal(reset[0].file, orig);
  assert.equal(reset[0].chainSteps, undefined);
  assert.equal(reset[0].carriedSpeakerTurns, undefined);
  assert.equal(reset[0].carriedSpeakerNames, undefined);
});

test('moveQueueItem reorders items safely and setQueueItemLanguage manages per-file overrides', async () => {
  const {moveQueueItem, setQueueItemLanguage} = await import('./batchQueue.ts');
  const q = appendFilesToQueue([], [fakeFile('a.wav'), fakeFile('b.wav'), fakeFile('c.wav')]);

  const moved = moveQueueItem(q, 0, 2);
  assert.deepEqual(
    moved.map((it) => it.file.name),
    ['b.wav', 'c.wav', 'a.wav'],
  );
  // Out-of-bounds or no-op returns original array
  assert.equal(moveQueueItem(q, 1, 1), q);
  assert.equal(moveQueueItem(q, -1, 1), q);
  assert.equal(moveQueueItem(q, 0, 9), q);

  const withLang = setQueueItemLanguage(moved, moved[0].id, 'ar');
  assert.equal(withLang[0].languageOverride, 'ar');
  assert.equal(withLang[1].languageOverride, undefined);

  const cleared = setQueueItemLanguage(withLang, moved[0].id, 'default');
  assert.equal(cleared[0].languageOverride, undefined);
});
