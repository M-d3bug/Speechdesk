export type AppMode = 'transcribe' | 'clear' | 'uhm' | 'who' | 'ear';
export type EngineChoice = 'voz' | 'whisper' | 'phonon';
export type WhisperSize = 'tiny' | 'base' | 'small' | 'turbo';
export type TimestampGranularity = 'segment' | 'word';
export type TranscriptFormat = 'txt' | 'srt' | 'vtt' | 'json' | 'csv' | 'md' | 'ass' | 'lrc';
export type ComputeBackend = 'webgpu' | 'wasm';
export type LufsPreset = 'spotify' | 'applePodcasts' | 'youtube' | 'broadcast';
export type UhmBias = 'precision' | 'balanced' | 'recall';

export interface WordSpan {
  text: string;
  start: number;
  end: number;
  speaker?: number;
  isFiller?: boolean;
}

export interface SpeakerTurn {
  speaker: number;
  start: number;
  end: number;
}

export interface FillerSpan {
  start: number;
  end: number;
  confidence: number;
  type?: string | null;
}

export interface LanguageCandidate {
  language: string;
  probability: number;
}

export interface Summary {
  text: string;
  points: string[];
}

export interface PipelineResult {
  id: string;
  /** Shared by everything made from the same added file. */
  recordingId?: string;
  /** Set on translations: the language they are in, and the transcript they were made from. */
  translatedTo?: string;
  translationOf?: string;
  /** Set on summaries, with the transcript they were made from. */
  summary?: Summary;
  summaryOf?: string;
  fileName: string;
  createdAt: number;
  mode: AppMode;
  durationSec: number;
  language?: string | null;
  languageReliable?: boolean;
  candidates?: LanguageCandidate[];
  engineUsed?: 'voz' | 'phonon-2.5' | 'whisper';
  backendUsed?: ComputeBackend;
  timestampGranularity?: TimestampGranularity;
  words: WordSpan[];
  turns: SpeakerTurn[];
  fillers: FillerSpan[];
  measuredLUFS?: number | null;
  outputWavBlob?: Blob;
  speakerNames?: Record<number, string>;
  excludedFillerIndices?: number[];
  /** What had been cut out of the recording before this was made, in the times of the original. */
  cuts?: Array<{start: number; end: number}>;
  processingMs?: number;
}

export interface SubtitleWrapOptions {
  maxCharsPerLine: number;
  maxLines: number;
}

export interface CachedModelEntry {
  id: string;
  label: string;
  bytes: number;
  items: Array<{cacheName: string; url: string}>;
}

export interface DeviceProfile {
  lowMemory: boolean;
  hasWebGPU: boolean;
  hasWebGPUFp16: boolean;
  ramGB: number;
  threads: number;
  crossOriginIsolated: boolean;
  /** The part of the time the graphics chip may be busy with us, from 0 to 1. */
  gpuShare: number;
  /** Maker of the graphics chip the browser gives us, like 'intel'. */
  gpuVendor?: string;
}

export interface ProgressUpdate {
  text: string;
  percent?: number | null;
}

export type BatchItemStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface BatchQueueItem {
  id: string;
  file: File;
  originalFile?: File;
  chainSteps?: AppMode[];
  carriedSpeakerTurns?: SpeakerTurn[];
  carriedSpeakerNames?: Record<number, string>;
  carriedCuts?: Array<{start: number; end: number}>;
  languageOverride?: string;
  status: BatchItemStatus;
  statusText?: string;
  /** The step being worked on while status is 'running'. */
  runningStep?: AppMode;
  progressPct?: number | null;
  result?: PipelineResult;
  error?: string;
}
