import assert from 'node:assert/strict';
import test from 'node:test';
import type {AppMode, BatchQueueItem, PipelineResult} from '../types';
import {fileUnderRecording, isMadeFrom, keepRecordings, mainResults, resultTabs} from './recordings';
import {buildFileCacheKey} from './routing';

const make = (id: string, mode: AppMode, more: Partial<PipelineResult> = {}): PipelineResult => ({
  id,
  mode,
  recordingId: 'rec',
  fileName: 'talk.mp3',
  createdAt: 1,
  durationSec: 1,
  words: [],
  turns: [],
  fillers: [],
  ...more,
});

test('results of every step are filed under the added file, apart from versions made after clean-up', () => {
  const added = new File(['abc'], 'talk.mp3', {lastModified: 5});
  const cleaned = new File(['abcd'], 'talk.clear.wav', {lastModified: 9});
  const keyOf = (f: File) => buildFileCacheKey(f.name, f.size, f.lastModified);
  const first = fileUnderRecording(make(`${keyOf(added)}::voz::segment`, 'transcribe'), {
    file: added,
  } as BatchQueueItem);
  const second = fileUnderRecording(make(`${keyOf(cleaned)}::voz::segment`, 'transcribe'), {
    file: cleaned,
    originalFile: added,
    chainSteps: ['ear', 'clear'],
  } as BatchQueueItem);
  assert.equal(first.id, `${keyOf(added)}::voz::segment`);
  assert.equal(second.id, `${keyOf(added)}+clear::voz::segment`);
  assert.equal(first.recordingId, second.recordingId);
  assert.equal(isMadeFrom(first, added), true);
  assert.equal(isMadeFrom(second, added), false);
});

test('history shows one entry for each recording and keeps recordings whole', () => {
  const list = [
    make('a-ear', 'ear', {recordingId: 'a'}),
    make('b', 'transcribe', {recordingId: undefined}),
    make('a-fr', 'transcribe', {recordingId: 'a', translatedTo: 'fr'}),
    make('a-voz', 'transcribe', {recordingId: 'a'}),
    make('c-clear', 'clear', {recordingId: 'c'}),
  ];
  assert.deepEqual(mainResults(list).map((r) => r.id), ['a-voz', 'b', 'c-clear']);
  assert.deepEqual(keepRecordings(list, 2).map((r) => r.id), ['a-ear', 'b', 'a-fr', 'a-voz']);
});

test('tabs start with the transcript, and name models only when there is a choice', () => {
  const clear = make('clear', 'clear');
  const uhm = make('uhm', 'uhm');
  const voz = make('voz', 'transcribe', {engineUsed: 'voz'});
  const ear = make('ear', 'ear');
  const french = make('fr', 'transcribe', {engineUsed: 'voz', translatedTo: 'fr'});
  const labels = (list: PipelineResult[]) => resultTabs(list).map((t) => t.label);
  assert.deepEqual(labels([ear, french, voz, uhm, clear]), ['Transcript', 'French', 'Language', 'Sound', 'Ums']);
  const whisper = make('w', 'transcribe', {engineUsed: 'whisper', createdAt: 2});
  const again = make('voz2', 'transcribe', {engineUsed: 'voz', createdAt: 3});
  assert.deepEqual(labels([voz, whisper, again]), ['Voz', 'Whisper', 'Voz 2']);
});
