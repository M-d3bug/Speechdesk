import type {
  DeviceProfile,
  EngineChoice,
  LufsPreset,
  TimestampGranularity,
  TranscriptFormat,
  UhmBias,
  WhisperSize,
} from '../types';
import {TRANSCRIPT_FORMAT_META} from './audioMath';
import {WHISPER_LANGUAGE_OPTIONS} from './routing';
import {TRANSLATION_LANGUAGES} from './translation';

/** How much of the device the models may use. */
export type WorkSpeed = 'full' | 'shared' | 'saver';

export interface AppSettings {
  /** 'auto' picks Voz, or Whisper on devices too small for Voz. */
  engine: EngineChoice | 'auto';
  whisperSize: WhisperSize;
  whisperLanguage: string;
  timestampGranularity: TimestampGranularity;
  keepModelLoaded: boolean;
  keepScreenOn: boolean;
  runWithScreenOff: boolean;
  workSpeed: WorkSpeed;
  exportFormat: TranscriptFormat;
  lufsPreset: LufsPreset;
  uhmBias: UhmBias;
  /** Voices with less than this part of the talking are ignored. */
  minSpeakerShare: number;
  /** Size of the transcript on screen, in pixels. */
  textSize: number;
  /** The transcript scrolls along with the sound. */
  followPlayback: boolean;
  /** The language translated to last, or '' before the first time. */
  translateTo: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  engine: 'auto',
  whisperSize: 'base',
  whisperLanguage: 'auto',
  timestampGranularity: 'segment',
  keepModelLoaded: false,
  keepScreenOn: true,
  runWithScreenOff: true,
  workSpeed: 'saver',
  exportFormat: 'srt',
  lufsPreset: 'spotify',
  uhmBias: 'balanced',
  minSpeakerShare: 0.05,
  textSize: 16,
  followPlayback: true,
  translateTo: '',
};

const SETTINGS_KEY = 'speechdesk_settings_v1';
const WORK_LIMITS: Record<WorkSpeed, {threads: number; gpuShare: number}> = {
  full: {threads: Infinity, gpuShare: 1},
  // With 2 threads, Voz works on the graphics chip alone. With more it keeps the processor busy at the same time.
  shared: {threads: 2, gpuShare: 0.6},
  saver: {threads: 2, gpuShare: 0.35},
};

export const TEXT_SIZE_MIN = 12;
export const TEXT_SIZE_MAX = 28;

const ALLOWED: Partial<Record<keyof AppSettings, readonly unknown[]>> = {
  engine: ['auto', 'voz', 'whisper', 'phonon'],
  workSpeed: ['full', 'shared', 'saver'],
  whisperSize: ['tiny', 'base', 'small', 'turbo'],
  whisperLanguage: WHISPER_LANGUAGE_OPTIONS.map((o) => o.code),
  timestampGranularity: ['segment', 'word'],
  exportFormat: TRANSCRIPT_FORMAT_META.map((f) => f.id),
  lufsPreset: ['spotify', 'applePodcasts', 'youtube', 'broadcast'],
  uhmBias: ['precision', 'balanced', 'recall'],
  minSpeakerShare: [0, 0.05, 0.1, 0.15, 0.2, 0.25],
  textSize: Array.from({length: TEXT_SIZE_MAX - TEXT_SIZE_MIN + 1}, (_, i) => TEXT_SIZE_MIN + i),
  translateTo: ['', ...TRANSLATION_LANGUAGES.map(([code]) => code)],
};

/** Reads saved settings, replacing anything missing or no longer valid with its default. */
export function parseSettings(raw: string | null): AppSettings {
  let saved: Record<string, unknown> = {};
  try {
    saved = (JSON.parse(raw ?? '{}') as Record<string, unknown>) ?? {};
  } catch {
    // Corrupt value: use the defaults
  }
  // The old battery saver switch did not hold back the graphics chip
  if (saved.batterySaver === true) saved.workSpeed ??= 'shared';
  // Saved before battery saver became the default: full speed was only the old default then
  if (saved.followPlayback === undefined && saved.workSpeed === 'full') delete saved.workSpeed;
  const entries = Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) => {
    const value = saved[key];
    const allowed = ALLOWED[key as keyof AppSettings];
    const valid = allowed ? allowed.includes(value) : typeof value === 'boolean';
    return [key, valid ? value : fallback];
  });
  return Object.fromEntries(entries) as AppSettings;
}

export function loadSettings(): AppSettings {
  try {
    return parseSettings(localStorage.getItem(SETTINGS_KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage failures
  }
}

export function limitProfile(profile: DeviceProfile, speed: WorkSpeed): DeviceProfile {
  const {threads, gpuShare} = WORK_LIMITS[speed];
  return {...profile, threads: Math.min(profile.threads, threads), gpuShare};
}
