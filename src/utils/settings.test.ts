import assert from 'node:assert/strict';
import test from 'node:test';
import {DEFAULT_SETTINGS, limitThreads, parseSettings} from './settings';

test('parseSettings returns defaults for missing or corrupt data', () => {
  for (const raw of [null, '', '{broken', 'null', '[]', '42']) {
    assert.deepEqual(parseSettings(raw), DEFAULT_SETTINGS);
  }
});

test('parseSettings keeps valid values and replaces invalid ones', () => {
  const parsed = parseSettings(
    JSON.stringify({
      engine: 'whisper',
      whisperLanguage: 'ar',
      whisperSize: 'huge',
      exportFormat: 'exe',
      batterySaver: true,
      minSpeakerShare: 0.1,
      uhmBias: 'everything',
      keepScreenOn: 'yes',
      unknown: 1,
    }),
  );
  assert.deepEqual(parsed, {
    ...DEFAULT_SETTINGS,
    engine: 'whisper',
    whisperLanguage: 'ar',
    batterySaver: true,
    minSpeakerShare: 0.1,
  });
});

test('settings survive a save and load round trip', () => {
  const custom = {...DEFAULT_SETTINGS, keepModelLoaded: true, keepScreenOn: false, exportFormat: 'md' as const};
  assert.deepEqual(parseSettings(JSON.stringify(custom)), custom);
});

test('limitThreads only lowers the thread count in battery saver', () => {
  assert.equal(limitThreads(7, false), 7);
  assert.equal(limitThreads(7, true), 2);
  assert.equal(limitThreads(1, true), 1);
});
