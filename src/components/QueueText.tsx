import type {AppMode, BatchQueueItem} from '../types';
import {displayName, plural} from '../utils/format';
import {getLanguageDisplayName} from '../utils/routing';

export const WORKING_ON: Record<AppMode, string> = {
  clear: 'Cleaning the sound',
  uhm: 'Removing ums and uhs',
  who: 'Working out who speaks when',
  ear: 'Finding the language',
  transcribe: 'Transcribing',
};

export const FINISHED: Record<AppMode, string> = {
  clear: 'Sound cleaned',
  uhm: 'Ums and uhs removed',
  who: 'Speakers labelled',
  ear: 'Language found',
  transcribe: 'Transcribed',
};

/** The recording the person added, whatever clean-up has produced from it since. */
export const itemName = (item: BatchQueueItem) => displayName((item.originalFile ?? item.file).name);

export function describeResult(item: BatchQueueItem): string {
  const res = item.result;
  if (!res) return 'Done';
  switch (res.mode) {
    case 'transcribe':
      return plural(res.words.length, 'word');
    case 'clear':
      return 'Sound cleaned';
    case 'uhm':
      return plural(res.fillers.length, 'um or uh', 'ums and uhs');
    case 'who':
      return plural(new Set(res.turns.map((t) => t.speaker)).size, 'speaker');
    case 'ear':
      return getLanguageDisplayName(res.language);
  }
}

export function runningText(item: BatchQueueItem): string {
  return `${WORKING_ON[item.runningStep ?? 'transcribe']}, ${item.progressPct ?? 0}%`;
}

/** "3 ready, 1 failed" */
export function describeOutcome(queue: BatchQueueItem[]): string {
  const count = (status: BatchQueueItem['status']) => queue.filter((it) => it.status === status).length;
  const parts = [
    [count('done'), 'ready'],
    [count('error'), 'failed'],
    [count('cancelled'), 'stopped'],
  ] as const;
  return parts
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(', ');
}
