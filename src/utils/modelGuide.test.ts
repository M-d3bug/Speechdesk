import assert from 'node:assert/strict';
import test from 'node:test';
import {defaultEngineFor, engineFor, whisperSizeFor} from './modelGuide';
import {deriveDeviceProfile} from './routing';

test('defaultEngineFor picks Voz on computers, Whisper on phones and where Voz cannot load', () => {
  assert.equal(defaultEngineFor(deriveDeviceProfile(4, false, false, 1, false, true)), 'whisper');
  assert.equal(defaultEngineFor(deriveDeviceProfile(8, true)), 'voz');
  assert.equal(defaultEngineFor(deriveDeviceProfile(2, true)), 'whisper');
});

test('models that can freeze a phone are replaced there, and kept on computers', () => {
  const phone = deriveDeviceProfile(8, true, true, 7, true, true);
  assert.equal(engineFor('phonon', phone), 'whisper');
  assert.equal(engineFor('voz', phone), 'voz');
  assert.equal(whisperSizeFor('turbo', phone), 'base');
  assert.equal(whisperSizeFor('small', phone), 'small');
  const computer = deriveDeviceProfile(8, true, true, 7, true);
  assert.equal(engineFor('phonon', computer), 'phonon');
  assert.equal(whisperSizeFor('turbo', computer), 'turbo');
});
