import assert from 'node:assert/strict';
import test from 'node:test';
import type {DeviceProfile} from '../types';
import {DEFAULT_SETTINGS, limitProfile, parseSettings} from './settings';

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
    workSpeed: 'shared',
    minSpeakerShare: 0.1,
  });
  assert.equal(parseSettings('{"batterySaver":true,"workSpeed":"saver"}').workSpeed, 'saver');
  assert.equal(parseSettings('{"batterySaver":false}').workSpeed, 'saver');
  // Full speed was the old default, so only a choice made since battery saver became the default counts
  assert.equal(parseSettings('{"workSpeed":"full"}').workSpeed, 'saver');
  assert.equal(parseSettings('{"workSpeed":"full","followPlayback":true}').workSpeed, 'full');
  assert.equal(parseSettings('{"workSpeed":"shared"}').workSpeed, 'shared');
});

test('settings survive a save and load round trip', () => {
  const custom = {...DEFAULT_SETTINGS, keepModelLoaded: true, keepScreenOn: false, exportFormat: 'md' as const};
  assert.deepEqual(parseSettings(JSON.stringify(custom)), custom);
});

test('limitProfile lowers the threads and the share of the graphics chip', () => {
  const profile = {threads: 7, gpuShare: 1} as DeviceProfile;
  const limits = (threads: number, speed: 'full' | 'shared' | 'saver') => {
    const limited = limitProfile({...profile, threads}, speed);
    return [limited.threads, limited.gpuShare];
  };
  assert.deepEqual(limits(7, 'full'), [7, 1]);
  assert.deepEqual(limits(7, 'shared'), [2, 0.6]);
  assert.deepEqual(limits(7, 'saver'), [2, 0.35]);
  assert.deepEqual(limits(1, 'saver'), [1, 0.35]);
});
