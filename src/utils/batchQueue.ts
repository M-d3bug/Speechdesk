import type {AppMode, BatchQueueItem, PipelineResult} from '../types';
import {exportTranscript} from './audioMath';
import {fileIdentityKey, type ZipInputEntry} from './zipExport';

let seqCounter = 0;

export function createQueueItem(file: File): BatchQueueItem {
  seqCounter += 1;
  return {
    id: `${fileIdentityKey(file)}::q${seqCounter}`,
    file,
    status: 'queued',
    statusText: 'Queued',
    progressPct: null,
  };
}

export function appendFilesToQueue(
  queue: BatchQueueItem[],
  files: File[],
): BatchQueueItem[] {
  if (files.length === 0) return queue;
  const existingKeys = new Set(queue.map((item) => fileIdentityKey(item.file)));
  const additions: BatchQueueItem[] = [];

  for (const file of files) {
    const key = fileIdentityKey(file);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    additions.push(createQueueItem(file));
  }

  return additions.length > 0 ? [...queue, ...additions] : queue;
}

export function removeQueueItem(
  queue: BatchQueueItem[],
  id: string,
): BatchQueueItem[] {
  return queue.filter((item) => !(item.id === id && item.status !== 'running'));
}

export function resetFailedAndCancelledToQueued(
  queue: BatchQueueItem[],
): BatchQueueItem[] {
  return queue.map((item) =>
    item.status === 'error' || item.status === 'cancelled'
      ? {
          ...item,
          status: 'queued',
          statusText: 'Queued',
          progressPct: null,
          error: undefined,
        }
      : item,
  );
}

export function prepareQueueForRun(
  queue: BatchQueueItem[],
  mode: AppMode,
  forceRerunAll = false,
): BatchQueueItem[] {
  return queue.map((item) => {
    const alreadyDoneForMode =
      !forceRerunAll &&
      item.status === 'done' &&
      item.result?.mode === mode;

    if (alreadyDoneForMode) {
      return item;
    }

    return {
      ...item,
      status: 'queued',
      statusText: 'Queued',
      progressPct: null,
      error: undefined,
      result: item.result?.mode === mode && !forceRerunAll ? item.result : undefined,
    };
  });
}

export function markRemainingQueuedAsCancelled(
  queue: BatchQueueItem[],
): BatchQueueItem[] {
  return queue.map((item) =>
    item.status === 'queued' || item.status === 'running'
      ? {
          ...item,
          status: 'cancelled',
          statusText: 'Cancelled',
          progressPct: null,
        }
      : item,
  );
}

export interface BatchSummary {
  total: number;
  queued: number;
  running: number;
  done: number;
  doneForMode: number;
  error: number;
  cancelled: number;
  pendingForMode: number;
}

export function summarizeBatch(queue: BatchQueueItem[], mode: AppMode): BatchSummary {
  let queued = 0;
  let running = 0;
  let done = 0;
  let doneForMode = 0;
  let error = 0;
  let cancelled = 0;

  for (const item of queue) {
    if (item.status === 'queued') queued++;
    else if (item.status === 'running') running++;
    else if (item.status === 'done') {
      done++;
      if (item.result?.mode === mode) doneForMode++;
    } else if (item.status === 'error') error++;
    else if (item.status === 'cancelled') cancelled++;
  }

  return {
    total: queue.length,
    queued,
    running,
    done,
    doneForMode,
    error,
    cancelled,
    pendingForMode: queue.length - doneForMode,
  };
}

export function buildCombinedTranscript(results: PipelineResult[]): string {
  const transcriptResults = results.filter(
    (r) => r.mode === 'transcribe' && r.words.length > 0,
  );
  return transcriptResults
    .map((r) => `=== ${r.fileName} ===\n${exportTranscript(r, 'txt')}`)
    .join('\n\n');
}

export async function buildBatchZipEntries(
  results: PipelineResult[],
): Promise<ZipInputEntry[]> {
  const entries: ZipInputEntry[] = [];

  for (const r of results) {
    if (r.mode === 'transcribe') {
      for (const fmt of ['txt', 'srt', 'vtt', 'json', 'csv', 'md', 'ass', 'lrc'] as const) {
        entries.push({name: `${r.fileName}.${fmt}`, data: exportTranscript(r, fmt)});
      }
    } else if (r.outputWavBlob) {
      const buf = new Uint8Array(await r.outputWavBlob.arrayBuffer());
      entries.push({name: `${r.fileName}.processed.wav`, data: buf});
    } else {
      entries.push({
        name: `${r.fileName}.${r.mode}.json`,
        data: JSON.stringify(
          {
            fileName: r.fileName,
            mode: r.mode,
            durationSec: r.durationSec,
            language: r.language,
            languageReliable: r.languageReliable,
            candidates: r.candidates,
            turns: r.turns,
            fillers: r.fillers,
          },
          null,
          2,
        ),
      });
    }
  }

  return entries;
}

export function deriveChainedFileName(fileName: string, step: AppMode): string {
  const dotIdx = fileName.lastIndexOf('.');
  const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  const suffix = `.${step}`;
  const cleanStem = stem.endsWith(suffix) ? stem : `${stem}${suffix}`;
  return `${cleanStem}.wav`;
}

export function chainQueueToNextStep(
  queue: BatchQueueItem[],
  sourceMode: AppMode,
): BatchQueueItem[] {
  return queue.map((item) => {
    const res = item.result;
    const originalFile = item.originalFile ?? item.file;
    const prevSteps = item.chainSteps ?? [];

    if (!res) {
      return {
        ...item,
        originalFile,
        status: 'queued',
        statusText: 'Queued',
        progressPct: null,
        error: undefined,
      };
    }

    const nextSteps =
      prevSteps[prevSteps.length - 1] === sourceMode ? prevSteps : [...prevSteps, sourceMode];

    const hasProcessedAudio = Boolean(res.outputWavBlob) && (sourceMode === 'clear' || sourceMode === 'uhm');
    const nextFile = hasProcessedAudio
      ? new File([res.outputWavBlob!], deriveChainedFileName(item.file.name, sourceMode), {
          type: 'audio/wav',
          lastModified: Date.now(),
        })
      : item.file;

    const nextSpeakerTurns =
      sourceMode === 'who' && res.turns.length > 0
        ? res.turns
        : item.carriedSpeakerTurns;
    const nextSpeakerNames =
      sourceMode === 'who' && res.speakerNames && Object.keys(res.speakerNames).length > 0
        ? res.speakerNames
        : item.carriedSpeakerNames;

    return {
      ...item,
      file: nextFile,
      originalFile,
      chainSteps: nextSteps,
      carriedSpeakerTurns: nextSpeakerTurns,
      carriedSpeakerNames: nextSpeakerNames,
      status: 'queued',
      statusText: 'Queued',
      progressPct: null,
      error: undefined,
      result: undefined,
    };
  });
}

export function resetQueueToOriginals(queue: BatchQueueItem[]): BatchQueueItem[] {
  return queue.map((item) => ({
    id: item.id,
    file: item.originalFile ?? item.file,
    languageOverride: item.languageOverride,
    status: 'queued',
    statusText: 'Queued',
    progressPct: null,
  }));
}

export function moveQueueItem(
  queue: BatchQueueItem[],
  fromIndex: number,
  toIndex: number,
): BatchQueueItem[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= queue.length ||
    toIndex >= queue.length
  ) {
    return queue;
  }
  const next = [...queue];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function setQueueItemLanguage(
  queue: BatchQueueItem[],
  id: string,
  language: string,
): BatchQueueItem[] {
  const normalized = !language || language === 'default' ? undefined : language;
  return queue.map((item) =>
    item.id === id ? {...item, languageOverride: normalized} : item,
  );
}
