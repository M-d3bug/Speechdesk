import type {AppMode, BatchQueueItem, PipelineResult} from '../types';
import {exportTranscript, getActiveFillers} from './audioMath';
import {addCuts} from './cutTime';
import {summaryToText} from './summary';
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

export function buildCombinedTranscript(results: PipelineResult[]): string {
  const transcriptResults = results.filter(
    (r) => r.mode === 'transcribe' && r.words.length > 0,
  );
  return transcriptResults
    .map((r) => `=== ${r.fileName} ===\n${exportTranscript(r, 'txt')}`)
    .join('\n\n');
}

/** Without the ending: "talk.mp3", or "talk.mp3.fr" for its French translation. */
export const exportName = (result: PipelineResult) =>
  result.summary
    ? `${result.fileName}.summary`
    : result.translatedTo
      ? `${result.fileName}.${result.translatedTo}`
      : result.fileName;

export async function buildBatchZipEntries(
  results: PipelineResult[],
): Promise<ZipInputEntry[]> {
  const entries: ZipInputEntry[] = [];

  const taken = new Set<string>();
  /** Several results can come from the same file, such as transcripts by two models. */
  const unique = (name: string, difference = '') => {
    let free = taken.has(name) ? `${name}.${difference}` : name;
    for (let n = 2, base = free; taken.has(free); n++) free = `${base}.${n}`;
    taken.add(free);
    return free;
  };

  for (const r of results) {
    if (r.summary) {
      entries.push({name: `${unique(exportName(r))}.txt`, data: summaryToText(r.summary)});
    } else if (r.mode === 'transcribe') {
      const name = unique(exportName(r), r.engineUsed);
      for (const fmt of ['txt', 'srt', 'vtt', 'json', 'csv', 'md', 'ass', 'lrc'] as const) {
        entries.push({name: `${name}.${fmt}`, data: exportTranscript(r, fmt)});
      }
    } else if (r.outputWavBlob) {
      const buf = new Uint8Array(await r.outputWavBlob.arrayBuffer());
      entries.push({name: `${unique(`${r.fileName}.processed`, r.mode)}.wav`, data: buf});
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

/** Everything cut out of the recording so far, once this result is used as the next input. */
export function cutsAfter(item: BatchQueueItem, res: PipelineResult) {
  if (res.mode !== 'uhm' || !res.outputWavBlob) return item.carriedCuts;
  return addCuts(item.carriedCuts, getActiveFillers(res.fillers, res.excludedFillerIndices));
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
      carriedCuts: cutsAfter(item, res),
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
