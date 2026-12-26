import assert from 'node:assert/strict';
import test from 'node:test';
import type {WordSpan} from '../types';
import {
  guessLanguage,
  toSentences,
  toTranslatedWords,
  toTranslationLanguage,
  TRANSLATION_LANGUAGES,
  translationSteps,
} from './translation';
import list from './translationModels.json';

const words = (text: string, speaker?: number): WordSpan[] =>
  text.split(' ').map((t, i) => ({text: t, start: i, end: i + 0.9, ...(speaker !== undefined && {speaker})}));

test('languages other than English take two steps', () => {
  assert.deepEqual(translationSteps('en', 'fr'), ['en>fr']);
  assert.deepEqual(translationSteps('ar', 'en'), ['ar>en']);
  assert.deepEqual(translationSteps('ar', 'de'), ['ar>en', 'en>de']);
});

test('languages reported by the speech models are recognised', async () => {
  assert.equal(toTranslationLanguage('french'), 'fr');
  assert.equal(toTranslationLanguage('zh'), 'zh-Hans');
  assert.equal(toTranslationLanguage('no'), 'nb');
  assert.equal(toTranslationLanguage(undefined), undefined);
  assert.equal(await guessLanguage('Guten Tag, ich heiße Anna und wohne seit drei Jahren in Berlin.'), 'de');
  assert.equal(await guessLanguage(''), undefined);
});

test('whole sentences are translated, split at pauses and speakers, and keep their times', () => {
  const said = [
    ...words('Hello there. How are you'),
    {text: 'Fine.', start: 5, end: 5.5, speaker: 1},
    {text: 'Later', start: 20, end: 21, speaker: 1},
  ];
  const sentences = toSentences(said, 'en');
  assert.deepEqual(sentences.map((s) => s.text), ['Hello there.', 'How are you', 'Fine.', 'Later']);
  const translated = toTranslatedWords(sentences, ['Bonjour à tous.', 'Ça va', 'Bien.', '']);
  assert.deepEqual(translated.map((w) => w.text), ['Bonjour', 'à', 'tous.', 'Ça', 'va', 'Bien.']);
  assert.equal(translated[0].start, 0);
  assert.equal(translated[2].end, 1.9);
  assert.equal(translated[5].speaker, 1);
  assert.equal('speaker' in translated[0], false);
});

test('Chinese and Japanese lines can break after punctuation', () => {
  const [sentence] = toSentences(words('今日 は、 晴れ'), 'ja');
  assert.equal(sentence.text, '今日は、晴れ');
  assert.deepEqual(toTranslatedWords([sentence], ['今天，晴。']).map((w) => w.text), ['今天，', '晴。']);
});

test('every language can be translated in both directions, from at least two copies', () => {
  const models = list.models as unknown as Record<string, Array<{type: string; sha256: string; copies: unknown[]}>>;
  for (const [code] of TRANSLATION_LANGUAGES) {
    if (code === 'en') continue;
    for (const step of [`${code}>en`, `en>${code}`]) {
      const types = models[step].map((f) => f.type).sort().join();
      assert.ok(['lex,model,vocab', 'lex,model,srcvocab,trgvocab'].includes(types), `${step} ${types}`);
      for (const f of models[step]) {
        assert.match(f.sha256, /^[0-9a-f]{64}$/);
        assert.ok(f.copies.length >= 2, step);
      }
    }
  }
});
