import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveShortcutAction} from './shortcuts';

test('resolveShortcutAction maps Space, J, L, and Cmd/Ctrl+E properly', () => {
  assert.equal(resolveShortcutAction({key: ' ', targetTagName: 'BODY'}), 'togglePlay');
  assert.equal(resolveShortcutAction({key: 'j', targetTagName: 'DIV'}), 'seekBack');
  assert.equal(resolveShortcutAction({key: 'L', targetTagName: 'MAIN'}), 'seekForward');
  assert.equal(resolveShortcutAction({key: 'e', ctrlKey: true, targetTagName: 'BODY'}), 'export');
  assert.equal(resolveShortcutAction({key: 'E', metaKey: true, targetTagName: 'INPUT'}), 'export');
});

test('resolveShortcutAction ignores typing contexts and button Space presses', () => {
  assert.equal(resolveShortcutAction({key: ' ', targetTagName: 'INPUT'}), null);
  assert.equal(resolveShortcutAction({key: 'j', targetTagName: 'TEXTAREA'}), null);
  assert.equal(resolveShortcutAction({key: 'l', targetTagName: 'SELECT'}), null);
  assert.equal(resolveShortcutAction({key: 'j', targetTagName: 'DIV', isContentEditable: true}), null);
  assert.equal(resolveShortcutAction({key: ' ', targetTagName: 'BUTTON'}), null);
  assert.equal(resolveShortcutAction({key: ' ', targetTagName: 'A'}), null);
  assert.equal(resolveShortcutAction({key: 'j', ctrlKey: true, targetTagName: 'DIV'}), null);
});

test('resolveShortcutAction maps Cmd/Ctrl+Z, Shift+Z, and Y to undo/redo outside text inputs', () => {
  assert.equal(resolveShortcutAction({key: 'z', ctrlKey: true, targetTagName: 'BODY'}), 'undo');
  assert.equal(resolveShortcutAction({key: 'Z', metaKey: true, shiftKey: true, targetTagName: 'MAIN'}), 'redo');
  assert.equal(resolveShortcutAction({key: 'y', ctrlKey: true, targetTagName: 'DIV'}), 'redo');
  assert.equal(resolveShortcutAction({key: 'z', ctrlKey: true, targetTagName: 'INPUT'}), null);
  assert.equal(resolveShortcutAction({key: 'z', metaKey: true, targetTagName: 'TEXTAREA'}), null);
});
