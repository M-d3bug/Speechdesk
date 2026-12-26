import assert from 'node:assert/strict';
import test from 'node:test';
import {defaultEngineFor} from './modelGuide';
import {deriveDeviceProfile} from './routing';

test('defaultEngineFor picks Voz on phones and desktops, Whisper only where Voz cannot load', () => {
  assert.equal(defaultEngineFor(deriveDeviceProfile(4, false, false, 1, false, true)), 'voz');
  assert.equal(defaultEngineFor(deriveDeviceProfile(8, true)), 'voz');
  assert.equal(defaultEngineFor(deriveDeviceProfile(2, true)), 'whisper');
});
