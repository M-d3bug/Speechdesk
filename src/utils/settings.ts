import type {
  EngineChoice,
  LufsPreset,
  TimestampGranularity,
  TranscriptFormat,
  UhmBias,
  WhisperSize,
} from '../types';
import {TRANSCRIPT_FORMAT_META} from './audioMath';
import {WHISPER_LANGUAGE_OPTIONS} from './routing';

export interface AppSettings {
  /** 'auto' picks Voz, or Whisper on devices too small for Voz. */
  engine: EngineChoice | 'auto';
  whisperSize: WhisperSize;
  whisperLanguage: string;
  timestampGranularity: TimestampGranularity;
  keepModelLoaded: boolean;
  keepScreenOn: boolean;
  runWithScreenOff: boolean;
  batterySaver: boolean;
  exportFormat: TranscriptFormat;
  lufsPreset: LufsPreset;
  uhmBias: UhmBias;
  /** Voices with less than this part of the talking are ignored. */
  minSpeakerShare: number;
  /** Size of the transcript on screen, in pixels. */
  textSize: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  engine: 'auto',
  whisperSize: 'base',
  whisperLanguage: 'auto',
  timestampGranularity: 'segment',
  keepModelLoaded: false,
  keepScreenOn: true,
  runWithScreenOff: true,
  batterySaver: false,
  exportFormat: 'srt',
  lufsPreset: 'spotify',
  uhmBias: 'balanced',
  minSpeakerShare: 0.05,
  textSize: 16,
};

const SETTINGS_KEY = 'speechdesk_settings_v1';
const BATTERY_SAVER_THREADS = 2;

export const TEXT_SIZE_MIN = 12;
export const TEXT_SIZE_MAX = 28;

const ALLOWED: Partial<Record<keyof AppSettings, readonly unknown[]>> = {
  engine: ['auto', 'voz', 'whisper', 'phonon'],
  whisperSize: ['tiny', 'base', 'small', 'turbo'],
  whisperLanguage: WHISPER_LANGUAGE_OPTIONS.map((o) => o.code),
  timestampGranularity: ['segment', 'word'],
  exportFormat: TRANSCRIPT_FORMAT_META.map((f) => f.id),
  lufsPreset: ['spotify', 'applePodcasts', 'youtube', 'broadcast'],
  uhmBias: ['precision', 'balanced', 'recall'],
  minSpeakerShare: [0, 0.05, 0.1, 0.15, 0.2, 0.25],
  textSize: Array.from({length: TEXT_SIZE_MAX - TEXT_SIZE_MIN + 1}, (_, i) => TEXT_SIZE_MIN + i),
};

/** Reads saved settings, replacing anything missing or no longer valid with its default. */
export function parseSettings(raw: string | null): AppSettings {
  let saved: Record<string, unknown> = {};
  try {
    saved = (JSON.parse(raw ?? '{}') as Record<string, unknown>) ?? {};
  } catch {
    // Corrupt value: use the defaults
  }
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

export function limitThreads(threads: number, batterySaver: boolean): number {
  return batterySaver ? Math.min(threads, BATTERY_SAVER_THREADS) : threads;
}
