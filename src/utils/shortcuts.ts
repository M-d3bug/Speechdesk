export type ShortcutAction = 'togglePlay' | 'seekBack' | 'seekForward' | 'export' | 'undo' | 'redo' | null;

export interface ShortcutInput {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  targetTagName?: string;
  isContentEditable?: boolean;
}

const TEXT_INPUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const INTERACTIVE_SPACE_TAGS = new Set(['BUTTON', 'A', 'SUMMARY']);

export function resolveShortcutAction(input: ShortcutInput): ShortcutAction {
  const key = input.key;
  const lower = key.toLowerCase();
  const tag = (input.targetTagName ?? '').toUpperCase();
  const isTextTarget = TEXT_INPUT_TAGS.has(tag) || Boolean(input.isContentEditable);

  // Cmd/Ctrl+E triggers quick export regardless of focus (unless Alt is also held)
  if ((input.metaKey || input.ctrlKey) && !input.altKey && lower === 'e') {
    return 'export';
  }

  // Cmd/Ctrl+Z / Shift+Z / Y trigger workspace undo/redo outside text inputs
  if ((input.metaKey || input.ctrlKey) && !input.altKey && !isTextTarget) {
    if (lower === 'z') {
      return input.shiftKey ? 'redo' : 'undo';
    }
    if (lower === 'y' && !input.shiftKey) {
      return 'redo';
    }
  }

  // Ignore playback shortcuts while typing or when modifier keys are held
  if (isTextTarget || input.metaKey || input.ctrlKey || input.altKey) {
    return null;
  }

  if (key === ' ' || key === 'Spacebar') {
    if (INTERACTIVE_SPACE_TAGS.has(tag)) return null;
    return 'togglePlay';
  }

  if (lower === 'j') return 'seekBack';
  if (lower === 'l') return 'seekForward';

  return null;
}
