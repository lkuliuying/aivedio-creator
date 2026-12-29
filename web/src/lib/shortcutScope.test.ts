import assert from 'node:assert/strict';
import test from 'node:test';
import { isShortcutBlocked } from './shortcutScope.ts';

function blocked(key: string, target = '', open = '', modifiers: Partial<KeyboardEvent> = {}) {
  const matches = (selector: string) => (list: string) => list.split(',').includes(selector) ? {} : null;
  const event = { key, target: { closest: matches(target) }, ...modifiers } as KeyboardEvent;
  return isShortcutBlocked(event, { querySelector: matches(open) } as Pick<Document, 'querySelector'>);
}

test('命令面板移到选项或失焦后仍拦截退帧和折叠', () => {
  for (const key of ['ArrowLeft', 'p']) {
    assert.ok(blocked(key, '[role="option"]'));
    assert.ok(blocked(key, 'button', '[role="dialog"][aria-modal="true"]'));
    assert.ok(blocked(key, '', 'dialog[open]'));
    assert.ok(!blocked(key));
  }
});

test('编辑、菜单及原生按键由局部处理，播放器保留带 Shift 的跳秒', () => {
  for (const target of ['input', 'textarea', 'select', '[role="menu"]', '[role="textbox"]']) assert.ok(blocked('m', target));
  assert.ok(blocked(' ', 'button'));
  assert.ok(blocked('m', '', '', { isComposing: true }));
  assert.ok(blocked('p', '', '', { ctrlKey: true }));
  assert.ok(!blocked('ArrowRight', '', '', { shiftKey: true }));
});
