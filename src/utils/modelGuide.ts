import type {DeviceProfile, EngineChoice, WhisperSize} from '../types';

const WHISPER_NOTES: Record<WhisperSize, string> = {
  tiny: 'Over 99 languages. Quick drafts.',
  base: 'Over 99 languages. Everyday clear speech.',
  small: 'Over 99 languages. Accents and noise.',
  turbo: 'Over 99 languages. Most accurate, best on computers.',
};

/** What a model is good for, in one line. */
export function getModelNote(engine: EngineChoice, whisperSize: WhisperSize): string {
  if (engine === 'voz') return 'Fastest. 25 European languages.';
  if (engine === 'phonon') return 'A second opinion, best on computers.';
  return WHISPER_NOTES[whisperSize];
}

/** Voz refuses to load on devices reporting 2 GB of RAM or less, so those start on Whisper. */
export function defaultEngineFor(profile: Pick<DeviceProfile, 'ramGB'>): EngineChoice {
  return profile.ramGB <= 2 ? 'whisper' : 'voz';
}
