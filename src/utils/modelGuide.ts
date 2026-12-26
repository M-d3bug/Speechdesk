import type {AppMode, DeviceProfile, EngineChoice, WhisperSize} from '../types';

export interface ModelNote {
  bestFor: string;
  keepInMind: string;
}

const ENGINE_NOTES: Record<Exclude<EngineChoice, 'whisper'>, ModelNote> = {
  voz: {
    bestFor: 'English and other European languages. The fastest choice, with word-level timing.',
    keepInMind:
      'Does not detect the language. For Arabic, Turkish, Chinese and other languages outside its 25, use Whisper. About 400 MB to download, once.',
  },
  phonon: {
    bestFor: 'The same 25 European languages, on computers with WebGPU. A second opinion when Voz gets something wrong.',
    keepInMind: 'Very slow without WebGPU. About 380 MB to download, once.',
  },
};

const WHISPER_NOTES: Record<WhisperSize, ModelNote> = {
  tiny: {
    bestFor: 'Quick drafts and older phones, in 99+ languages.',
    keepInMind: 'Makes the most mistakes, especially with accents or background noise.',
  },
  base: {
    bestFor: 'Everyday clear speech, in 99+ languages.',
    keepInMind: 'Try Small if names or accents come out wrong.',
  },
  small: {
    bestFor: 'Accents, noisier audio and languages other than English.',
    keepInMind: 'Noticeably slower than Base, mostly on phones.',
  },
  turbo: {
    bestFor: 'The best accuracy for difficult audio and less common languages.',
    keepInMind: 'Needs a computer with WebGPU and plenty of memory. Not recommended on phones.',
  },
};

const TOOL_NOTES: Record<Exclude<AppMode, 'transcribe'>, ModelNote> = {
  clear: {
    bestFor: 'Noisy or uneven voice recordings, before publishing or transcribing.',
    keepInMind: 'Made for speech, so music and ambience may be removed.',
  },
  uhm: {
    bestFor: 'Tidying podcasts, interviews and voice-overs by cutting "um" and "uh".',
    keepInMind: 'Check the cuts before exporting. You can restore each one.',
  },
  who: {
    bestFor: 'Meetings and interviews, to see who spoke when.',
    keepInMind: 'Works best when people do not talk over each other.',
  },
  ear: {
    bestFor: 'Finding out which language a recording is in, before choosing Voz or Whisper.',
    keepInMind: 'Short or noisy clips give less certain results.',
  },
};

export function getModelNote(mode: AppMode, engine: EngineChoice, whisperSize: WhisperSize): ModelNote {
  if (mode !== 'transcribe') return TOOL_NOTES[mode];
  return engine === 'whisper' ? WHISPER_NOTES[whisperSize] : ENGINE_NOTES[engine];
}

/** Voz refuses to load on devices reporting 2 GB of RAM or less, so those start on Whisper. */
export function defaultEngineFor(profile: Pick<DeviceProfile, 'ramGB'>): EngineChoice {
  return profile.ramGB <= 2 ? 'whisper' : 'voz';
}
