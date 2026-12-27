import type {AppMode, BatchQueueItem, PipelineResult} from '../types';
import {buildFileCacheKey} from './routing';
import {languageName} from './translation';

const fileKey = (file: File) => buildFileCacheKey(file.name, file.size, file.lastModified);

/** What all results made from one added file have in common. */
export const recordingOf = (result: PipelineResult) => result.recordingId ?? result.id;

/** Files a result under its recording. Clean-up changes the audio, so what came after it gets a place of its own. */
export function fileUnderRecording(result: PipelineResult, item: BatchQueueItem): PipelineResult {
  const recordingId = fileKey(item.originalFile ?? item.file);
  const cleanUps = (item.chainSteps ?? []).filter((step) => step === 'clear' || step === 'uhm');
  const kind = result.id.slice(fileKey(item.file).length);
  return {...result, recordingId, id: [recordingId, ...cleanUps].join('+') + kind};
}

/** Whether a result was made from this file as it was added, so its times fit the file. */
export const isMadeFrom = (result: PipelineResult, file: File) => result.id.startsWith(`${fileKey(file)}::`);

function byRecording(results: PipelineResult[]): Map<string, PipelineResult[]> {
  const groups = new Map<string, PipelineResult[]>();
  for (const r of results) groups.set(recordingOf(r), [...(groups.get(recordingOf(r)) ?? []), r]);
  return groups;
}

export const isTranscript = (result: PipelineResult) =>
  result.mode === 'transcribe' && !result.translatedTo && !result.summary;

/** One entry for each recording, in the order of the list: its transcript, or what else there is. */
export function mainResults(results: PipelineResult[]): PipelineResult[] {
  return [...byRecording(results).values()].map((group) => group.find(isTranscript) ?? group[0]);
}

/** The results of the most recent recordings, without cutting one of them in half. */
export function keepRecordings(results: PipelineResult[], max: number): PipelineResult[] {
  const kept = new Set([...byRecording(results).keys()].slice(0, max));
  return results.filter((r) => kept.has(recordingOf(r)));
}

const TAB_ORDER: AppMode[] = ['transcribe', 'ear', 'clear', 'uhm', 'who'];
const TAB_LABELS: Record<AppMode, string> = {
  transcribe: 'Transcript',
  ear: 'Language',
  clear: 'Sound',
  uhm: 'Ums',
  who: 'Speakers',
};
export const ENGINE_NAMES = {voz: 'Voz', 'phonon-2.5': 'Phonon', whisper: 'Whisper'} as const;

export interface ResultTab {
  id: string;
  label: string;
}

/** The results of one recording, side by side. */
export function resultTabs(results: PipelineResult[]): ResultTab[] {
  const rank = (r: PipelineResult) => TAB_ORDER.indexOf(r.mode) + (r.summary ? 0.3 : r.translatedTo ? 0.5 : 0);
  const sorted = [...results].sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt);
  const severalTranscripts = results.filter(isTranscript).length > 1;
  const seen = new Map<string, number>();
  return sorted.map((r) => {
    const label = r.summary
      ? 'Summary'
      : r.translatedTo
      ? languageName(r.translatedTo)
      : severalTranscripts && r.mode === 'transcribe' && r.engineUsed
        ? ENGINE_NAMES[r.engineUsed]
        : TAB_LABELS[r.mode];
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return {id: r.id, label: n > 1 ? `${label} ${n}` : label};
  });
}
