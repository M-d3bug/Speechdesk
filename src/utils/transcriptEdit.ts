import type {WordSpan} from '../types';
import {splitSegmentToWords, type TranscriptLine} from './audioMath';

export function formatSpeakerLabel(
  speaker: number,
  speakerNames?: Record<number, string>,
): string {
  const custom = speakerNames?.[speaker]?.trim();
  return custom ? custom : `Speaker ${speaker}`;
}

export function getUniqueSpeakers(words: WordSpan[]): number[] {
  const set = new Set<number>();
  for (const w of words) {
    if (w.speaker !== undefined) {
      set.add(w.speaker);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function replaceLineWords(
  allWords: WordSpan[],
  line: TranscriptLine,
  newText: string,
): WordSpan[] {
  if (!line.words.length) return allWords;
  const firstRef = line.words[0];
  const startIdx = allWords.indexOf(firstRef);
  if (startIdx < 0) return allWords;
  const count = line.words.length;

  const trimmed = newText.trim();
  const replacement: WordSpan[] = trimmed
    ? splitSegmentToWords(trimmed, line.start, line.end).map((w) =>
        line.speaker !== undefined ? {...w, speaker: line.speaker} : w,
      )
    : [];

  return [...allWords.slice(0, startIdx), ...replacement, ...allWords.slice(startIdx + count)];
}

export function findMatchingLineIndices(
  lines: TranscriptLine[],
  query: string,
  speakerNames?: Record<number, string>,
): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const speakerLabel =
      line.speaker !== undefined ? formatSpeakerLabel(line.speaker, speakerNames).toLowerCase() : '';
    if (line.text.toLowerCase().includes(q) || speakerLabel.includes(q)) {
      hits.push(i);
    }
  }
  return hits;
}

export function replaceAllInWords(
  words: WordSpan[],
  find: string,
  replaceWith: string,
  opts: {matchCase?: boolean} = {},
): {words: WordSpan[]; count: number} {
  const needle = find;
  if (!needle) return {words, count: 0};
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escaped, opts.matchCase ? 'g' : 'gi');
  let count = 0;

  const nextWords = words.map((w) => {
    const matches = w.text.match(re);
    if (!matches?.length) return w;
    count += matches.length;
    return {...w, text: w.text.replace(re, () => replaceWith)};
  });

  return {words: count > 0 ? nextWords : words, count};
}

export interface HistoryStack<T> {
  past: T[];
  present: T;
  future: T[];
}

export function createHistory<T>(initial: T): HistoryStack<T> {
  return {past: [], present: initial, future: []};
}

export function pushHistory<T>(
  stack: HistoryStack<T>,
  next: T,
  maxPast = 30,
): HistoryStack<T> {
  const past = [...stack.past, stack.present];
  return {
    past: past.length > maxPast ? past.slice(past.length - maxPast) : past,
    present: next,
    future: [],
  };
}

export function undoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (!stack.past.length) return stack;
  const previous = stack.past[stack.past.length - 1];
  return {
    past: stack.past.slice(0, -1),
    present: previous,
    future: [stack.present, ...stack.future],
  };
}

export function redoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (!stack.future.length) return stack;
  const next = stack.future[0];
  return {
    past: [...stack.past, stack.present],
    present: next,
    future: stack.future.slice(1),
  };
}

