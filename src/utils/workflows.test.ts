import assert from 'node:assert/strict';
import test from 'node:test';
import type {BatchQueueItem, PipelineResult} from '../types';
import {
  applyStepHandoff,
  buildTranscribeSteps,
  computeStepProgress,
  resolveWorkflowLanguage,
} from './workflows';

function makeFile(name: string, content = 'audio'): File {
  return new File([content], name, {type: 'audio/wav', lastModified: 1000});
}

function makeResult(mode: PipelineResult['mode'], partial: Partial<PipelineResult> = {}): PipelineResult {
  return {
    id: `test::${mode}`,
    fileName: 'clip.wav',
    createdAt: 1000,
    mode,
    durationSec: 5,
    words: [],
    turns: [],
    fillers: [],
    ...partial,
  };
}

test('buildTranscribeSteps accepts every mix of steps and always ends in the transcript', () => {
  const extras = ['clear', 'ear', 'uhm', 'who'] as const;
  for (let mask = 0; mask < 16; mask++) {
    const picked = extras.filter((_, i) => mask & (1 << i));
    // The order they were ticked in must not matter
    assert.deepEqual(buildTranscribeSteps([...picked].reverse()), [...picked, 'transcribe']);
  }
});

test('speaker labels alone keep the recording untouched', () => {
  assert.deepEqual(buildTranscribeSteps(['who']), ['who', 'transcribe']);
  const file = makeFile('call.mp3');
  const turns = [{speaker: 0, start: 0, end: 4}];
  const after = applyStepHandoff({id: 'q', file, status: 'running'}, 'who', makeResult('who', {turns}));
  assert.equal(after.file, file);
  assert.deepEqual(after.carriedSpeakerTurns, turns);
});

test('applyStepHandoff chains WAVs from clear/uhm and carries speaker turns from who', () => {
  const original = makeFile('interview.mp4', 'orig');
  const startItem: BatchQueueItem = {
    id: 'q1',
    file: original,
    status: 'running',
    progressPct: 10,
  };

  const clearedBlob = new Blob(['cleaned-pcm'], {type: 'audio/wav'});
  const afterClear = applyStepHandoff(
    startItem,
    'clear',
    makeResult('clear', {outputWavBlob: clearedBlob}),
  );
  assert.equal(afterClear.file.name, 'interview.clear.wav');
  assert.equal(afterClear.originalFile, original);
  assert.deepEqual(afterClear.chainSteps, ['clear']);

  const trimmedBlob = new Blob(['trimmed-pcm'], {type: 'audio/wav'});
  const afterUhm = applyStepHandoff(
    afterClear,
    'uhm',
    makeResult('uhm', {outputWavBlob: trimmedBlob}),
  );
  assert.equal(afterUhm.file.name, 'interview.clear.uhm.wav');
  assert.equal(afterUhm.originalFile, original);
  assert.deepEqual(afterUhm.chainSteps, ['clear', 'uhm']);

  const turns = [{speaker: 1, start: 0, end: 2.5}];
  const afterWho = applyStepHandoff(afterUhm, 'who', makeResult('who', {turns}));
  assert.equal(afterWho.file.name, 'interview.clear.uhm.wav');
  assert.deepEqual(afterWho.carriedSpeakerTurns, turns);
  assert.deepEqual(afterWho.chainSteps, ['clear', 'uhm', 'who']);
});

test('resolveWorkflowLanguage sets Whisper language only on valid ear output', () => {
  const ar = resolveWorkflowLanguage('ear', makeResult('ear', {language: 'Arabic'}), 'auto');
  assert.deepEqual(ar, {language: 'ar', useWhisper: true});

  const unknown = resolveWorkflowLanguage('ear', makeResult('ear', {language: 'xyz'}), 'en');
  assert.deepEqual(unknown, {language: 'en', useWhisper: false});

  const nonEar = resolveWorkflowLanguage('clear', makeResult('clear', {language: 'fr'}), 'auto');
  assert.deepEqual(nonEar, {language: 'auto', useWhisper: false});
});

test('computeStepProgress spreads progress across the steps', () => {
  assert.equal(computeStepProgress(0, 1, 42), 42);
  assert.equal(computeStepProgress(0, 3, 50), 17);
  assert.equal(computeStepProgress(1, 2, null), 50);
  assert.equal(computeStepProgress(2, 3, 130), 100);
});
