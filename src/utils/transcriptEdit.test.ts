import assert from 'node:assert/strict';
import test from 'node:test';
import type {WordSpan} from '../types';
import {exportTranscript, groupWordsIntoLines} from './audioMath';
import {
  createHistory,
  findMatchingLineIndices,
  formatSpeakerLabel,
  getUniqueSpeakers,
  pushHistory,
  redoHistory,
  replaceAllInWords,
  replaceLineWords,
  undoHistory,
} from './transcriptEdit';

test('formatSpeakerLabel and getUniqueSpeakers resolve custom names cleanly', () => {
  const words: WordSpan[] = [
    {text: 'Hello', start: 0, end: 0.4, speaker: 2},
    {text: 'world', start: 0.5, end: 1.0, speaker: 1},
    {text: 'again', start: 1.1, end: 1.5, speaker: 2},
  ];
  assert.deepEqual(getUniqueSpeakers(words), [1, 2]);
  assert.equal(formatSpeakerLabel(1, {1: '  Host  '}), 'Host');
  assert.equal(formatSpeakerLabel(2, {1: 'Host'}), 'Speaker 2');
});

test('replaceLineWords updates phrase text while preserving timestamps and speaker', () => {
  const words: WordSpan[] = [
    {text: 'First', start: 0, end: 0.4, speaker: 1},
    {text: 'line.', start: 0.4, end: 1.0, speaker: 1},
    {text: 'Second', start: 2.0, end: 2.5, speaker: 2},
    {text: 'line.', start: 2.5, end: 3.0, speaker: 2},
  ];
  const lines = groupWordsIntoLines(words);
  const edited = replaceLineWords(words, lines[0], 'Updated opening sentence.');
  assert.equal(edited.length, 5);
  assert.equal(edited[0].speaker, 1);
  assert.equal(edited[0].text, 'Updated');
  assert.equal(edited[2].text, 'sentence.');
  assert.equal(edited[3].text, 'Second');
  assert.equal(edited[3].speaker, 2);
});

test('findMatchingLineIndices matches both phrase text and renamed speakers', () => {
  const lines = groupWordsIntoLines([
    {text: 'Salam', start: 0, end: 0.4, speaker: 1},
    {text: 'everyone.', start: 0.4, end: 0.9, speaker: 1},
    {text: 'Welcome', start: 2.0, end: 2.4, speaker: 2},
    {text: 'back.', start: 2.4, end: 2.8, speaker: 2},
  ]);
  assert.deepEqual(findMatchingLineIndices(lines, 'welcome'), [1]);
  assert.deepEqual(findMatchingLineIndices(lines, 'nadia', {1: 'Nadia'}), [0]);
  assert.deepEqual(findMatchingLineIndices(lines, '   '), []);
});

test('exportTranscript applies renamed speaker labels across formats', () => {
  const result = {
    id: 'r1',
    fileName: 'pod.wav',
    createdAt: 1000,
    mode: 'transcribe' as const,
    durationSec: 3,
    words: [
      {text: 'Hi', start: 0, end: 0.4, speaker: 1},
      {text: 'there.', start: 0.4, end: 0.9, speaker: 1},
    ],
    turns: [],
    fillers: [],
    speakerNames: {1: 'Maya'},
  };
  assert.match(exportTranscript(result, 'txt'), /\[Maya\] Hi there\./);
  assert.match(exportTranscript(result, 'srt'), /\[Maya\] Hi there\./);
  assert.match(exportTranscript(result, 'vtt'), /<v Maya>Hi there\./);
  assert.match(exportTranscript(result, 'ass'), /,Default,Maya,0,0,0,,Hi there\./);
  assert.match(exportTranscript(result, 'lrc'), /\[Maya\] Hi there\./);
  assert.match(exportTranscript(result, 'csv'), /,Maya,Hi there\./);
  assert.match(exportTranscript(result, 'md'), /\*\*Maya:\*\* Hi there\./);
});

test('replaceAllInWords supports case-insensitive and case-sensitive replacement with metadata preserved', () => {
  const words: WordSpan[] = [
    {text: 'Hello', start: 0.1, end: 0.5, speaker: 1},
    {text: 'hello', start: 0.6, end: 1.0, speaker: 2},
    {text: 'world.', start: 1.1, end: 1.5, speaker: 2},
  ];
  const ci = replaceAllInWords(words, 'hello', 'Hi', {matchCase: false});
  assert.equal(ci.count, 2);
  assert.equal(ci.words[0].text, 'Hi');
  assert.equal(ci.words[0].start, 0.1);
  assert.equal(ci.words[0].speaker, 1);
  assert.equal(ci.words[1].text, 'Hi');
  assert.equal(ci.words[1].speaker, 2);

  const cs = replaceAllInWords(words, 'Hello', 'Hey', {matchCase: true});
  assert.equal(cs.count, 1);
  assert.equal(cs.words[0].text, 'Hey');
  assert.equal(cs.words[1].text, 'hello');

  const none = replaceAllInWords(words, 'missing', 'x');
  assert.equal(none.count, 0);
  assert.equal(none.words, words);
});

test('HistoryStack handles push, undo, redo, and clears redo branch on new edit', () => {
  let stack = createHistory(['a']);
  assert.deepEqual(stack.present, ['a']);
  assert.equal(undoHistory(stack), stack);
  assert.equal(redoHistory(stack), stack);

  stack = pushHistory(stack, ['a', 'b']);
  stack = pushHistory(stack, ['a', 'b', 'c']);
  assert.equal(stack.past.length, 2);

  stack = undoHistory(stack);
  assert.deepEqual(stack.present, ['a', 'b']);
  assert.equal(stack.future.length, 1);

  stack = redoHistory(stack);
  assert.deepEqual(stack.present, ['a', 'b', 'c']);
  assert.equal(stack.future.length, 0);

  stack = undoHistory(stack);
  stack = pushHistory(stack, ['a', 'x']);
  assert.deepEqual(stack.present, ['a', 'x']);
  assert.equal(stack.future.length, 0);
});
