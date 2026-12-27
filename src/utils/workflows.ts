import type {AppMode, BatchQueueItem, PipelineResult} from '../types';
import {cutsAfter, deriveChainedFileName} from './batchQueue';
import {normalizeWhisperLanguage} from './routing';

export const WORKFLOW_STEP_LABELS: Record<AppMode, string> = {
  clear: 'Clean sound',
  uhm: 'Remove ums',
  who: 'Label speakers',
  ear: 'Find language',
  transcribe: 'Transcribe',
};

/** Cuts must come before speaker labels and transcription, because they move every later timestamp. */
const STEP_ORDER: AppMode[] = ['clear', 'ear', 'uhm', 'who'];

/** Any mix of clean-up steps, in the one order that works, ending in the transcript. */
export function buildTranscribeSteps(extras: AppMode[]): AppMode[] {
  return [...STEP_ORDER.filter((step) => extras.includes(step)), 'transcribe'];
}

export function applyStepHandoff(
  item: BatchQueueItem,
  stepMode: AppMode,
  res: PipelineResult,
): BatchQueueItem {
  const originalFile = item.originalFile ?? item.file;
  const prevSteps = item.chainSteps ?? [];
  const nextSteps =
    prevSteps[prevSteps.length - 1] === stepMode ? prevSteps : [...prevSteps, stepMode];

  const hasProcessedAudio =
    Boolean(res.outputWavBlob) && (stepMode === 'clear' || stepMode === 'uhm');
  const nextFile = hasProcessedAudio
    ? new File([res.outputWavBlob!], deriveChainedFileName(item.file.name, stepMode), {
        type: 'audio/wav',
        lastModified: Date.now(),
      })
    : item.file;

  const nextSpeakerTurns =
    stepMode === 'who' && res.turns.length > 0 ? res.turns : item.carriedSpeakerTurns;

  return {
    ...item,
    file: nextFile,
    originalFile,
    chainSteps: nextSteps,
    carriedSpeakerTurns: nextSpeakerTurns,
    carriedCuts: cutsAfter(item, res),
    result: res,
  };
}

export function resolveWorkflowLanguage(
  stepMode: AppMode,
  res: PipelineResult,
  currentLanguage: string,
): {language: string; useWhisper: boolean} {
  if (stepMode === 'ear') {
    const normalized = normalizeWhisperLanguage(res.language);
    if (normalized) {
      return {language: normalized, useWhisper: true};
    }
  }
  return {language: currentLanguage, useWhisper: false};
}

/** How far one recording is through all of its steps, in percent. */
export function computeStepProgress(
  stepIndex: number,
  totalSteps: number,
  stepPercent?: number | null,
): number {
  const local = Math.max(0, Math.min(100, stepPercent ?? 0)) / 100;
  return Math.round(((stepIndex + local) / Math.max(1, totalSteps)) * 100);
}
