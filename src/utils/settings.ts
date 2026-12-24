import type {EngineChoice, TimestampGranularity, TranscriptFormat, WhisperSize} from '../types';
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
};

const SETTINGS_KEY = 'speechdesk_settings_v1';
const BATTERY_SAVER_THREADS = 2;

const ALLOWED: Partial<Record<keyof AppSettings, readonly string[]>> = {
  engine: ['auto', 'voz', 'whisper', 'phonon'],
  whisperSize: ['tiny', 'base', 'small', 'turbo'],
  whisperLanguage: WHISPER_LANGUAGE_OPTIONS.map((o) => o.code),
  timestampGranularity: ['segment', 'word'],
  exportFormat: TRANSCRIPT_FORMAT_META.map((f) => f.id),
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
    const valid = allowed ? allowed.includes(value as string) : typeof value === 'boolean';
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
