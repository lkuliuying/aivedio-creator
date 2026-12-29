import assert from 'node:assert/strict';
import test from 'node:test';
import { THEME_ORDER, THEME_SPECS, themeCss } from '../../../shared/themes.ts';
import { mistNote, mistPosition, mistShots } from '../../../shared/mist.ts';

function luminance(color: string) {
  const [r,g,b] = color.slice(1).match(/../g)!.map(part => {
    const channel = parseInt(part, 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}

function contrast(text: string, background: string) {
  const a = luminance(text), b = luminance(background);
  return (Math.max(a,b) + .05) / (Math.min(a,b) + .05);
}

test('主题同步窗口、缩略图与渲染器，保证常规文字对比度', () => {
  const css = themeCss();
  assert.deepEqual(THEME_ORDER, ['daylight', 'studio-slate', 'darkroom']);
  assert.ok(css.startsWith(':root,:root[data-theme="daylight"]{color-scheme:light;'));
  for (const id of THEME_ORDER) {
    const { chrome, preview, colors } = THEME_SPECS[id];
    assert.equal(chrome.background, colors['bg-canvas']);
    assert.equal(chrome.overlay, preview.canvas);
    assert.equal(chrome.symbol, colors['ink-2']);
    assert.equal(chrome.source, id === 'daylight' ? 'light' : 'dark');
    assert.equal(preview.sidebar, colors['bg-sidebar']);
    assert.equal(preview.canvas, colors['bg-canvas']);
    assert.equal(preview.surface, colors['bg-surface']);
    assert.equal(preview.accent, colors.locator);
    assert.ok(css.includes(':root[data-theme="' + id + '"]'));
    for (const ink of [colors.ink, colors['ink-2'], colors['ink-3']]) {
      for (const bg of [preview.sidebar, preview.canvas, preview.surface, colors['bg-elevated']]) {
        assert.ok(contrast(ink,bg) >= 4.5, id + ' ' + ink + ' / ' + bg);
      }
    }
    assert.ok(contrast(colors['paper-secondary'], colors.paper) >= 4.5);
    assert.ok(contrast(colors['on-primary'], colors.primary) >= 4.5);
  }
});

test('示例选镜定位在所选镜头内，海报默认回到手记原帧', () => {
  assert.equal(mistPosition(),mistNote.time);
  assert.equal(mistPosition('1'),0);
  for (const shot of mistShots) {
    const position = mistPosition(shot.id);
    assert.ok(position >= shot.start && position < shot.end);
  }
});
