import { createContext, useContext, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { keyFor, SHORTCUT_IDS, SHORTCUTS, type ShortcutId, type ShortcutOverrides } from '../../../shared/shortcuts.ts';
import { isShortcutBlocked, modalOpen } from './shortcutScope.ts';

const symbols: Record<string, string> = {
  Space: '空格', ArrowLeft: '←', ArrowRight: '→', ArrowDown: '↓', ArrowUp: '↑',
};
export function formatShortcut(chord: string) {
  return chord.split('+').map(key => symbols[key] ?? key).join('+');
}

type KeyEvent = KeyboardEvent | ReactKeyboardEvent;
const punctuation: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Backquote: '`', Minus: '-', Equal: '=',
};

/** Record and compare the same key, including Shift + punctuation and shifted digits. */
export function shortcutChord(e: KeyEvent) {
  const native = 'nativeEvent' in e ? e.nativeEvent : e;
  if (native.isComposing || native.keyCode === 229 || native.getModifierState?.('AltGraph') ||
    e.metaKey || ['Control', 'Alt', 'Shift', 'Meta', 'Dead', 'Process', 'Unidentified'].includes(e.key)) return '';
  const key = punctuation[e.code] ?? (/^Digit\d$/.test(e.code) ? e.code.slice(-1) :
    e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

export function createShortcuts(bindings: ShortcutOverrides = {}) {
  const index = new Map<string, ShortcutId>();
  for (const id of SHORTCUT_IDS) {
    const key = keyFor(bindings, id);
    if (key) index.set(SHORTCUTS[id].scope + ':' + key, id);
  }
  const label = (id: ShortcutId) => formatShortcut(keyFor(bindings, id));
  const matchesChord = (event: KeyEvent, id: ShortcutId) => {
    const key = keyFor(bindings, id);
    return !!key && !event.defaultPrevented && shortcutChord(event) === key
      && (typeof document === 'undefined' || !modalOpen());
  };
  return {
    label,
    hint(text: string, ...ids: ShortcutId[]) {
      const keys = ids.map(label).filter(Boolean).join(' / ');
      return keys ? text + '　' + keys : text;
    },
    matchesChord,
    match: (event: KeyEvent, id: ShortcutId) => (!event.repeat || SHORTCUTS[id].repeat) && matchesChord(event, id),
    action(event: KeyboardEvent, scope: 'review' | 'library' | 'app') {
      const id = index.get(scope + ':' + shortcutChord(event));
      if (!id || (event.repeat && !SHORTCUTS[id].repeat) || isShortcutBlocked(event, document, scope)) return;
      return id;
    },
  };
}

export const ShortcutsContext = createContext(createShortcuts());
export const useShortcuts = () => useContext(ShortcutsContext);
