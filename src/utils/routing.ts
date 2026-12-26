import type {DeviceProfile, EngineChoice, SpeakerTurn, WhisperSize, WordSpan} from '../types';

export const WHISPER_LANG_CODES = new Set([
  'en', 'zh', 'de', 'es', 'ru', 'ko', 'fr', 'ja', 'pt', 'tr', 'pl', 'ca', 'nl', 'ar', 'sv', 'it',
  'id', 'hi', 'fi', 'vi', 'he', 'uk', 'el', 'ms', 'cs', 'ro', 'da', 'hu', 'ta', 'no', 'th', 'ur',
  'hr', 'bg', 'lt', 'la', 'mi', 'ml', 'cy', 'sk', 'te', 'fa', 'lv', 'bn', 'sr', 'az', 'sl', 'kn',
  'et', 'mk', 'br', 'eu', 'is', 'hy', 'ne', 'mn', 'bs', 'kk', 'sq', 'sw', 'gl', 'mr', 'pa', 'si',
  'km', 'sn', 'yo', 'so', 'af', 'oc', 'ka', 'be', 'tg', 'sd', 'gu', 'am', 'yi', 'lo', 'uz', 'fo',
  'ht', 'ps', 'tk', 'nn', 'mt', 'sa', 'lb', 'my', 'bo', 'tl', 'mg', 'as', 'tt', 'haw', 'ln', 'ha',
  'ba', 'jw', 'su',
]);

export const WHISPER_LANGUAGE_OPTIONS: Array<{code: string; label: string}> = [
  {code: 'auto', label: 'Auto-detect language'},
  {code: 'ar', label: 'Arabic (ar)'},
  {code: 'en', label: 'English (en)'},
  {code: 'fr', label: 'French (fr)'},
  {code: 'es', label: 'Spanish (es)'},
  {code: 'de', label: 'German (de)'},
  {code: 'tr', label: 'Turkish (tr)'},
  {code: 'ur', label: 'Urdu (ur)'},
  {code: 'fa', label: 'Persian (fa)'},
  {code: 'hi', label: 'Hindi (hi)'},
  {code: 'id', label: 'Indonesian (id)'},
  {code: 'ru', label: 'Russian (ru)'},
  {code: 'zh', label: 'Chinese (zh)'},
  {code: 'ja', label: 'Japanese (ja)'},
  {code: 'ko', label: 'Korean (ko)'},
  {code: 'pt', label: 'Portuguese (pt)'},
  {code: 'it', label: 'Italian (it)'},
];

export type WhisperDtypeConfig =
  | 'q8'
  | 'q4'
  | {
      encoder_model: 'fp16' | 'q4f16' | 'q4' | 'q8';
      decoder_model_merged: 'q4f16' | 'q4' | 'q8';
    };

const LANGUAGE_NAME_TO_CODE: Record<string, string> = {
  arabic: 'ar',
  english: 'en',
  french: 'fr',
  spanish: 'es',
  german: 'de',
  turkish: 'tr',
  urdu: 'ur',
  persian: 'fa',
  farsi: 'fa',
  hindi: 'hi',
  indonesian: 'id',
  russian: 'ru',
  chinese: 'zh',
  japanese: 'ja',
  korean: 'ko',
  portuguese: 'pt',
  italian: 'it',
  dutch: 'nl',
  polish: 'pl',
  swedish: 'sv',
  finnish: 'fi',
  danish: 'da',
  norwegian: 'no',
  greek: 'el',
  hebrew: 'he',
  ukrainian: 'uk',
  vietnamese: 'vi',
  thai: 'th',
  malay: 'ms',
  czech: 'cs',
  romanian: 'ro',
  hungarian: 'hu',
  catalan: 'ca',
  bengali: 'bn',
  tamil: 'ta',
};

export function normalizeWhisperLanguage(language: string | null | undefined): string | undefined {
  if (!language || language === 'auto') return undefined;
  const trimmed = language.trim().toLowerCase();
  const base = trimmed.split(/[-_]/)[0];
  if (WHISPER_LANG_CODES.has(base)) return base;
  return LANGUAGE_NAME_TO_CODE[trimmed] ?? LANGUAGE_NAME_TO_CODE[base];
}

const CODE_TO_LANGUAGE_NAME: Record<string, string> = {
  ar: 'Arabic',
  en: 'English',
  fr: 'French',
  es: 'Spanish',
  de: 'German',
  tr: 'Turkish',
  ur: 'Urdu',
  fa: 'Persian',
  hi: 'Hindi',
  id: 'Indonesian',
  ru: 'Russian',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  pt: 'Portuguese',
  it: 'Italian',
  nl: 'Dutch',
  pl: 'Polish',
  sv: 'Swedish',
  fi: 'Finnish',
  da: 'Danish',
  no: 'Norwegian',
  el: 'Greek',
  he: 'Hebrew',
  uk: 'Ukrainian',
  vi: 'Vietnamese',
  th: 'Thai',
  ms: 'Malay',
  cs: 'Czech',
  ro: 'Romanian',
  hu: 'Hungarian',
  ca: 'Catalan',
  bn: 'Bengali',
  ta: 'Tamil',
};

export function getLanguageDisplayName(language: string | null | undefined): string {
  if (!language) return 'Unknown';
  const code = normalizeWhisperLanguage(language);
  if (code && CODE_TO_LANGUAGE_NAME[code]) return CODE_TO_LANGUAGE_NAME[code];
  const trimmed = language.trim();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function computeWorkerThreads(
  hardwareConcurrency: number,
  crossOriginIsolated: boolean,
  maxThreads = 8,
): number {
  if (!crossOriginIsolated) return 1;
  const cores = Math.max(1, Math.floor(hardwareConcurrency || 1));
  const cap = Math.max(1, Math.floor(maxThreads));
  // Match ant-web's measured desktop/phone knee (cores - 1): 7 threads significantly beats 4 on 8-core CPUs.
  return Math.max(1, Math.min(cap, cores - 1));
}

export function deriveDeviceProfile(
  ramGB: number,
  hasWebGPU: boolean,
  hasWebGPUFp16 = false,
  threads = 1,
  crossOriginIsolated = false,
  isMobile = false,
): DeviceProfile {
  return {
    // Only enable transient weight repacking on mobile or genuinely tiny (<4 GB) memory devices.
    // Desktop privacy browsers (e.g. Brave farbling) can report deviceMemory = 4 on 16 GB machines.
    lowMemory: isMobile || ramGB < 4,
    // A phone draws its whole screen with the one graphics chip, and shares its memory with it. A model there can
    // freeze the phone until it is restarted, so phones only use the processor, and never more than half of it.
    hasWebGPU: hasWebGPU && !isMobile,
    hasWebGPUFp16: hasWebGPUFp16 && !isMobile,
    ramGB,
    threads: Math.max(1, isMobile ? Math.min(4, Math.ceil(threads / 2)) : threads),
    isMobile,
    crossOriginIsolated,
    gpuShare: 1,
  };
}

export function formatComputeModeLabel(profile: DeviceProfile): string {
  if (profile.hasWebGPU) {
    const base = profile.hasWebGPUFp16 ? 'WebGPU FP16' : 'WebGPU';
    return `${base} · ${profile.threads}t`;
  }
  if (profile.crossOriginIsolated && profile.threads > 1) {
    return `CPU · ${profile.threads} threads`;
  }
  return 'CPU · 1 thread';
}

export function resolveWhisperFallbackDtype(model: string): WhisperDtypeConfig {
  return model.includes('whisper-large-v3-turbo') ? 'q4' : 'q8';
}

export function resolveWhisperConfig(
  size: WhisperSize,
  hasWebGPU: boolean,
  hasWebGPUFp16: boolean,
): {model: string; dtype: WhisperDtypeConfig} {
  const model =
    size === 'tiny'
      ? 'onnx-community/whisper-tiny_timestamped'
      : size === 'small'
        ? 'onnx-community/whisper-small_timestamped'
        : size === 'turbo'
          ? 'onnx-community/whisper-large-v3-turbo_timestamped'
          : 'onnx-community/whisper-base_timestamped';

  if (size === 'turbo') {
    if (hasWebGPU) {
      return {
        model,
        dtype: hasWebGPUFp16
          ? {encoder_model: 'q4f16', decoder_model_merged: 'q4f16'}
          : {encoder_model: 'q4', decoder_model_merged: 'q4'},
      };
    }
    return {
      model,
      dtype: 'q4',
    };
  }

  if (hasWebGPU) {
    return {
      model,
      dtype: hasWebGPUFp16
        ? {encoder_model: 'fp16', decoder_model_merged: 'q4f16'}
        : {encoder_model: 'q4', decoder_model_merged: 'q4'},
    };
  }

  return {
    model,
    dtype: 'q8',
  };
}

export function chooseDirectEngine(engine: EngineChoice): 'voz' | 'phonon-2.5' | 'whisper' {
  if (engine === 'voz') return 'voz';
  return engine === 'phonon' ? 'phonon-2.5' : 'whisper';
}

/** Each word gets the speaker of the turn it falls in, or of the nearest turn when it sits in a gap between two. */
export function attachSpeakersToWords(words: WordSpan[], turns: SpeakerTurn[]): WordSpan[] {
  if (!turns.length) return words;
  return words.map((w) => {
    const mid = (w.start + w.end) / 2;
    const distance = (t: SpeakerTurn) => Math.max(t.start - mid, mid - t.end, 0);
    const nearest = turns.reduce((best, t) => (distance(t) < distance(best) ? t : best));
    return {...w, speaker: nearest.speaker};
  });
}

export function buildFileCacheKey(name: string, size: number, lastModified: number): string {
  return `${name}::${size}::${lastModified}`;
}
