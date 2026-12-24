import assert from 'node:assert/strict';
import test from 'node:test';
import type {BatchQueueItem, PipelineResult} from '../types';
import {
  WORKFLOW_PRESETS,
  applyStepHandoff,
  computeStageWorkflowProgress,
  computeWorkflowProgress,
  formatWorkflowStatus,
  formatWorkflowSteps,
  getWorkflowPresetById,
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

test('workflow presets end in transcribe and format cleanly', () => {
  assert.ok(WORKFLOW_PRESETS.length >= 4);
  for (const preset of WORKFLOW_PRESETS) {
    assert.equal(preset.steps[preset.steps.length - 1], 'transcribe');
    assert.equal(formatWorkflowSteps(preset.steps), preset.label);
    assert.equal(getWorkflowPresetById(preset.id)?.id, preset.id);
  }
  assert.equal(getWorkflowPresetById('missing-preset'), null);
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

test('computeWorkflowProgress and formatWorkflowStatus scale across steps and files', () => {
  assert.equal(computeWorkflowProgress(0, 3, 0, 1, 50), 17);
  assert.equal(computeWorkflowProgress(2, 3, 0, 1, 100), 100);
  assert.equal(computeWorkflowProgress(1, 2, 1, 2, 50), 88);

  assert.equal(
    formatWorkflowStatus('uhm', 1, 3, 0, 1, 'demo.wav', 'Trimming...'),
    'Step 2/3 (Uhm) · Trimming...',
  );
  assert.equal(
    formatWorkflowStatus('who', 1, 3, 1, 2, 'b.mp4', 'Diarizing...'),
    'Step 2/3 (Who) · [2/2] b.mp4 · Diarizing...',
  );

  // Stage-first progress rises monotonically across files inside each stage
  assert.equal(computeStageWorkflowProgress(0, 4, 0, 2, 0), 1);
  assert.equal(computeStageWorkflowProgress(0, 4, 0, 2, 100), 13);
  assert.equal(computeStageWorkflowProgress(0, 4, 1, 2, 100), 25);
  assert.equal(computeStageWorkflowProgress(3, 4, 1, 2, 100), 100);
});
