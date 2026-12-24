import type {AppMode, BatchQueueItem, PipelineResult} from '../types';
import {deriveChainedFileName} from './batchQueue';
import {normalizeWhisperLanguage} from './routing';

export interface WorkflowPreset {
  id: string;
  label: string;
  steps: AppMode[];
  description: string;
}

export const WORKFLOW_STEP_LABELS: Record<AppMode, string> = {
  clear: 'Clear',
  uhm: 'Uhm',
  who: 'Who',
  ear: 'Ear',
  transcribe: 'Transcribe',
};

export const WORKFLOW_PRESETS: WorkflowPreset[] = [
  {
    id: 'clear-transcribe',
    label: 'Clear → Transcribe',
    steps: ['clear', 'transcribe'],
    description: 'Denoise and normalize loudness, then transcribe.',
  },
  {
    id: 'clear-uhm-transcribe',
    label: 'Clear → Uhm → Transcribe',
    steps: ['clear', 'uhm', 'transcribe'],
    description: 'Clean audio, trim fillers, then transcribe.',
  },
  {
    id: 'clear-who-transcribe',
    label: 'Clear → Who → Transcribe',
    steps: ['clear', 'who', 'transcribe'],
    description: 'Clean audio, detect speaker turns, then transcribe with labels.',
  },
  {
    id: 'ear-transcribe',
    label: 'Ear → Transcribe',
    steps: ['ear', 'transcribe'],
    description: 'Identify spoken language for Whisper, then transcribe.',
  },
  {
    id: 'full-pipeline',
    label: 'Clear → Uhm → Who → Transcribe',
    steps: ['clear', 'uhm', 'who', 'transcribe'],
    description: 'Full cleanup, filler removal, speaker turns, and transcript.',
  },
];

export function formatWorkflowSteps(steps: AppMode[]): string {
  return steps.map((s) => WORKFLOW_STEP_LABELS[s]).join(' → ');
}

export function getWorkflowPresetById(id: string | null): WorkflowPreset | null {
  if (!id) return null;
  return WORKFLOW_PRESETS.find((p) => p.id === id) ?? null;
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

export function computeWorkflowProgress(
  stepIndex: number,
  totalSteps: number,
  fileIndex: number,
  totalFiles: number,
  stepPercent?: number | null,
): number {
  const safeSteps = Math.max(1, totalSteps);
  const safeFiles = Math.max(1, totalFiles);
  const localPct = Math.max(0, Math.min(100, stepPercent ?? 0)) / 100;
  const fileProgress = (stepIndex + localPct) / safeSteps;
  const overall = (fileIndex + fileProgress) / safeFiles;
  return Math.max(1, Math.min(100, Math.round(overall * 100)));
}

export function computeStageWorkflowProgress(
  stepIndex: number,
  totalSteps: number,
  fileIndex: number,
  totalFiles: number,
  stepPercent?: number | null,
): number {
  const safeSteps = Math.max(1, totalSteps);
  const safeFiles = Math.max(1, totalFiles);
  const localPct = Math.max(0, Math.min(100, stepPercent ?? 0)) / 100;
  const stageProgress = (fileIndex + localPct) / safeFiles;
  const overall = (stepIndex + stageProgress) / safeSteps;
  return Math.max(1, Math.min(100, Math.round(overall * 100)));
}

export function formatWorkflowStatus(
  stepMode: AppMode,
  stepIndex: number,
  totalSteps: number,
  fileIndex: number,
  totalFiles: number,
  fileName: string,
  text: string,
): string {
  const stepLabel = `Step ${stepIndex + 1}/${totalSteps} (${WORKFLOW_STEP_LABELS[stepMode]})`;
  const fileLabel = totalFiles > 1 ? ` · [${fileIndex + 1}/${totalFiles}] ${fileName}` : '';
  return `${stepLabel}${fileLabel} · ${text}`;
}
