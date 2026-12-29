import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bindingError, changeShortcut, conflicts, keyFor, parseShortcuts, SHORTCUT_IDS, SHORTCUTS,
} from '../../../shared/shortcuts.ts';
import { createShortcuts, shortcutChord } from './shortcuts.ts';
import { isShortcutBlocked } from './shortcutScope.ts';

function event(key: string, options: Partial<KeyboardEvent> = {}) {
  return { key, ...options } as KeyboardEvent;
}

test('所有默认键合法，清除、恢复不会改变其他绑定，提示跟随当前设置', () => {
  assert.deepEqual(parseShortcuts({}), {});
  for (const id of SHORTCUT_IDS) {
    const key = SHORTCUTS[id].key;
    assert.equal(bindingError(id, key), undefined);
    assert.deepEqual(conflicts({}, id, key), []);
    const cleared = changeShortcut({}, id, '').replace;
    assert.equal(keyFor(cleared, id), '');
    assert.deepEqual(changeShortcut(cleared, id, key).replace, {});
  }
  const commands = createShortcuts({ previous: '', 'previous-alt': 'K', mute: '' });
  assert.equal(commands.hint('上一帧', 'previous', 'previous-alt'), '上一帧　K');
  assert.equal(commands.hint('静音', 'mute'), '静音');
  assert.ok(!commands.match(event(','), 'previous-alt'));
  assert.ok(commands.match(event('k', { repeat: true }), 'previous-alt'));
});

test('交换与替换互斥，取消不修改源设置，单项恢复也会遇到冲突', () => {
  const original = { search: 'M' }; // 作品库和审片工作区互斥
  const result = changeShortcut(original, 'mute', 'P');
  assert.deepEqual(result.occupied, ['sidebar']);
  assert.deepEqual(result.swap, { search: 'M', mute: 'P', sidebar: 'M' });
  assert.deepEqual(result.replace, { search: 'M', mute: 'P', sidebar: '' });
  assert.deepEqual(original, { search: 'M' });
  assert.deepEqual(changeShortcut(result.swap!, 'sidebar', 'P').swap, original);
  assert.deepEqual(changeShortcut(result.replace, 'sidebar', 'P').occupied, ['mute']);
});

test('框选保存与统一发送允许同键，全局键冲突时不能只交换其中一项', () => {
  const clash = changeShortcut({}, 'palette', 'Ctrl+Enter');
  assert.deepEqual(clash.occupied, ['save-mark', 'send']);
  assert.equal(clash.swap, undefined);
  assert.deepEqual(clash.replace, { palette: 'Ctrl+Enter', 'save-mark': '', send: '' });
  assert.deepEqual(parseShortcuts(clash.replace), clash.replace);
  const inverse = changeShortcut({}, 'send', 'Ctrl+K');
  assert.deepEqual(inverse.occupied, ['palette']);
  assert.equal(inverse.swap, undefined);
  assert.equal(changeShortcut({ search: 'M' }, 'mute', 'Ctrl+K').swap, undefined);
  assert.deepEqual(conflicts({}, 'search', 'M'), []);
  assert.deepEqual(conflicts({}, 'send', 'Ctrl+Enter'), []);
  assert.deepEqual(changeShortcut({}, 'send', 'Ctrl+Shift+Enter').replace, { send: 'Ctrl+Shift+Enter' });
});

test('拒绝非法按键及冲突配置，保护键盘导航和文字编辑', () => {
  for (const raw of [[], null, { nope: 'K' }, { mute: 7 }, { mute: 'P' }, { make: 'Ctrl+Enter' },
    { mute: 'Ctrl+Ctrl+M' }, { send: 'A' }, { send: 'Ctrl+V' }, { send: 'Shift+Enter' }, { discuss: 'Ctrl+J' },
    { palette: 'Tab' }, { sidebar: 'Escape' }, { play: 'Alt+F4' }]) {
    assert.equal(parseShortcuts(raw), undefined);
  }
});

test('精确匹配修饰键，长按、输入法与已拦截事件不重复提交', () => {
  const shortcuts = createShortcuts();
  const send = event('Enter', { ctrlKey: true });
  const oldMake = event('Enter', { ctrlKey: true, shiftKey: true });
  assert.ok(shortcuts.match(send, 'send'));
  assert.ok(shortcuts.match(send, 'save-mark'));
  assert.ok(!shortcuts.match(oldMake, 'save-mark'));
  assert.ok(!shortcuts.match(oldMake, 'send'));
  assert.ok(shortcuts.matchesChord({ ...send, repeat: true }, 'send'));
  for (const extra of [{ repeat: true }, { altKey: true }, { metaKey: true },
    { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
    assert.ok(!shortcuts.match({ ...send, ...extra }, 'send'));
  }
  assert.equal(shortcutChord(event('<', { code: 'Comma', shiftKey: true })), 'Shift+,');
  assert.equal(shortcutChord(event('!', { code: 'Digit1', shiftKey: true })), 'Shift+1');
  assert.equal(shortcutChord(event(' ', { code: 'Space' })), 'Space');
});

test('自定义组合在工作台生效，焦点位于弹窗、命令面板或输入框时不穿透', () => {
  const binding = createShortcuts({ mute: 'Ctrl+J' });
  const e = event('j', { ctrlKey: true });
  const page = { querySelector: () => null };
  assert.ok(binding.match(e, 'mute'));
  assert.ok(!isShortcutBlocked(e, page, 'review'));
  assert.ok(isShortcutBlocked(e, { querySelector: () => ({} as Element) }, 'review'));
  const target = { closest: () => ({}) } as unknown as Element;
  assert.ok(isShortcutBlocked({ ...e, target }, page, 'review'));
  assert.ok(!binding.match(event('m'), 'mute'));
});
