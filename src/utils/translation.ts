import type {WordSpan} from '../types';
import {splitSegmentToWords} from './audioMath';
import {normalizeWhisperLanguage} from './routing';

/** Languages the translation models know, with the code the language guesser uses for each. All go through English. */
const LANGUAGES: Record<string, string> = {
  af: 'afr', sq: 'als', ar: 'arb', az: 'azj', eu: 'eus', be: 'bel', bn: 'ben', bs: 'bos', bg: 'bul', ca: 'cat',
  'zh-Hans': 'cmn', hr: 'hrv', cs: 'ces', da: 'dan', nl: 'nld', en: 'eng', et: 'ekk', fi: 'fin', fr: 'fra',
  gl: 'glg', de: 'deu', el: 'ell', gu: 'guj', he: 'heb', hi: 'hin', hu: 'hun', is: 'isl', id: 'ind', it: 'ita',
  ja: 'jpn', kn: 'kan', ko: 'kor', lv: 'lvs', lt: 'lit', ms: 'zlm', ml: 'mal', mr: 'mar', nb: 'nob', fa: 'pes',
  pl: 'pol', pt: 'por', ro: 'ron', ru: 'rus', sr: 'srp', sk: 'slk', sl: 'slv', es: 'spa', sv: 'swe', tl: 'tgl',
  ta: 'tam', te: 'tel', th: 'tha', tr: 'tur', uk: 'ukr', ur: 'urd', vi: 'vie',
};

const NAMES = new Intl.DisplayNames(['en'], {type: 'language'});
export const languageName = (code: string) => (code === 'zh-Hans' ? 'Chinese' : (NAMES.of(code) ?? code));

export const TRANSLATION_LANGUAGES = Object.keys(LANGUAGES)
  .map((code) => [code, languageName(code)] as const)
  .sort((a, b) => a[1].localeCompare(b[1]));

/** The code used here for a language a speech model reported, if it can be translated. */
export function toTranslationLanguage(language: string | null | undefined): string | undefined {
  const code = normalizeWhisperLanguage(language);
  const known = code === 'zh' ? 'zh-Hans' : code === 'no' ? 'nb' : code;
  return known && known in LANGUAGES ? known : undefined;
}

export async function guessLanguage(text: string): Promise<string | undefined> {
  const {franc} = await import('franc');
  const guess = franc(text.slice(0, 5000), {only: Object.values(LANGUAGES)});
  return Object.keys(LANGUAGES).find((code) => LANGUAGES[code] === guess);
}

/** The models needed one after the other: "fr>en", "en>de". */
export function translationSteps(from: string, to: string): string[] {
  return from === 'en' || to === 'en' ? [`${from}>${to}`] : [`${from}>en`, `en>${to}`];
}

export interface Sentence {
  text: string;
  start: number;
  end: number;
  speaker?: number;
}

const MAX_WORDS = 60;
const PAUSE_SEC = 1.5;

/** Whole sentences, because subtitle-length pieces lose their meaning when they are translated one by one. */
export function toSentences(words: WordSpan[], language: string): Sentence[] {
  const space = /^(zh|ja)/.test(language) ? '' : ' ';
  const sentences: Sentence[] = [];
  let count = 0;
  let prev: WordSpan | undefined;
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const goesOn =
      prev !== undefined &&
      prev.speaker === w.speaker &&
      count < MAX_WORDS &&
      w.start - prev.end < PAUSE_SEC &&
      !/[.!?…。！？؟]["'”’)]?$/.test(prev.text.trim());
    if (goesOn) {
      const last = sentences[sentences.length - 1];
      last.text += space + text;
      last.end = w.end;
      count += 1;
    } else {
      sentences.push({text, start: w.start, end: w.end, speaker: w.speaker});
      count = 1;
    }
    prev = w;
  }
  return sentences;
}

/** Spreads each translated sentence over the time of the original one. */
export function toTranslatedWords(sentences: Sentence[], translated: string[]): WordSpan[] {
  return sentences.flatMap(({start, end, speaker}, i) =>
    // Chinese and Japanese have no spaces, so lines can only break after a comma or a full stop
    splitSegmentToWords(translated[i].replace(/([、。，！？；])(?=\S)/g, '$1 '), start, end).map((w) =>
      speaker === undefined ? w : {...w, speaker},
    ),
  );
}
