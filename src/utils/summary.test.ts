import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSetup, parseSummary, secondsToWait, splitText, summaryService, summaryToText} from './summary';

test('reads a summary written as asked', () => {
  const made = parseSummary('They plan a visit. It is on Friday.\n\n- Call the bank\n- Bring 3 papers');
  assert.deepEqual(made, {text: 'They plan a visit. It is on Friday.', points: ['Call the bank', 'Bring 3 papers']});
  assert.equal(summaryToText(made), 'They plan a visit. It is on Friday.\n\n- Call the bank\n- Bring 3 papers');
});

test('reads past headings, bold text, numbers and thoughts', () => {
  const answer =
    '<think>Hmm.\n- no</think>\n## Summary\n**They** plan a visit.\n\n**Key points:**\n1. **Bank:** call it\n2) Bring papers\n\nPoints clés :\n• 3.5 million';
  assert.deepEqual(parseSummary(answer), {text: 'They plan a visit.', points: ['Bank: call it', 'Bring papers', '3.5 million']});
});

test('a sentence that starts with a number is not a point', () => {
  assert.equal(parseSummary('2026 was a good year.').text, '2026 was a good year.');
});

test('parts keep all of the text and stay under the limit', () => {
  const text = Array.from({length: 300}, (_, i) => `Line ${i} says something.`).join('\n');
  const parts = splitText(text, 1000);
  assert.ok(parts.every((p) => p.length <= 1000));
  assert.equal(parts.join('\n'), text);
  assert.deepEqual(splitText('x'.repeat(25), 10).map((p) => p.length), [10, 10, 5]);
  assert.deepEqual(splitText('short', 1000), ['short']);
});

test('reads how long to wait', () => {
  assert.equal(secondsToWait('Please try again in 7.66s. Need more?', null), 7.66);
  assert.equal(secondsToWait('Please try again in 1m2.5s.', null), 62.5);
  assert.equal(secondsToWait('Please retry in 41.2s.', null), 41.2);
  assert.equal(secondsToWait('try again in 2h3m0s', null), 7380);
  assert.equal(secondsToWait('try again in 250ms', null), undefined);
  assert.equal(secondsToWait('', '12'), 12);
  assert.equal(secondsToWait('Quota exceeded', null), undefined);
});

test('picks a model that can write, the best first', () => {
  const pick = (id: Parameters<typeof summaryService>[0], ids: string[]) => summaryService(id).pickModels(ids);
  assert.deepEqual(
    pick('gemini', ['models/gemini-3.8-flash', 'models/gemini-3.8-flash-tts', 'models/gemini-4-carbon', 'models/gemini-flash-latest', 'models/gemini-3.5-flash-lite', 'models/gemini-3.1-flash-image']),
    ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
  );
  assert.equal(pick('groq', ['whisper-large-v3', 'openai/gpt-oss-safeguard-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'])[0], 'openai/gpt-oss-120b');
  assert.deepEqual(pick('openrouter', ['openai/gpt-9', 'google/gemma-4-31b-it:free', 'openrouter/free']), ['openrouter/free', 'google/gemma-4-31b-it:free']);
  assert.deepEqual(pick('openai', ['gpt-5', 'gpt-5-mini', 'gpt-5.4-mini', 'gpt-image-2', 'gpt-5-2025-08-07']), ['gpt-5.4-mini', 'gpt-5-mini', 'gpt-5']);
  assert.equal(pick('anthropic', ['claude-opus-5-6', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5'])[0], 'claude-haiku-5-5');
});

test('a damaged or unknown setup starts anew', () => {
  assert.equal(parseSetup('{oops').service, 'gemini');
  assert.equal(parseSetup('{"service":"gone"}').service, 'gemini');
  assert.equal(parseSetup('{"service":"groq"}').service, 'groq');
});
