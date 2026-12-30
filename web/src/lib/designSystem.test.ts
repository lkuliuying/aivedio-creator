import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const tokens = join('styles', 'tokens.css');
const sources = readdirSync(root, { recursive: true, encoding: 'utf8' });

function sourceFiles(ext: 'css' | 'tsx') {
  const files = sources.filter(file => file.endsWith(`.${ext}`));
  assert.ok(files.length, `web/src 下未找到 .${ext} 文件`);
  return files.sort();
}

const styles = sourceFiles('css').map(file => ({
  file,
  css: readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
}));

const declarations = styles.flatMap(({ file, css }) =>
  Array.from(css.matchAll(/[{};]\s*([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g), ([, name, value]) => ({
    file, property: name.toLowerCase(), value: value.trim(),
  })),
);

test('内外边距和间隔遵循间距刻度', () => {
  const scale = new Set([0, 4, 8, 12, 16, 24, 32, 48]);
  const spacing = /^(?:(?:padding|margin)(?:-[\w-]+)?|(?:grid-)?(?:row-|column-)?gap)$/;
  const pixels = /((?:\d*\.)?\d+)px\b/gi;
  assert.deepEqual(declarations.filter(({ property, value }) =>
    spacing.test(property) && [...value.matchAll(pixels)].some(([, px]) => !scale.has(Number(px)))), []);
});

test('圆角不使用像素字面量', () => {
  assert.deepEqual(declarations.filter(({ file, property, value }) =>
    file !== tokens && /^border-(?:[\w-]+-)?radius$/.test(property) && /\dpx\b/i.test(value)), []);
});

test('字号不使用半像素', () => {
  assert.deepEqual(declarations.filter(({ property, value }) =>
    (property === 'font-size' || property === 'font') && /\.50*px\b/i.test(value)), []);
});

test('样式表中的颜色字面量只在主题令牌中定义', () => {
  const color = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|(?<![\w-])(?:rgba?\(|(?:white|black)(?![\w-]))/gi;
  assert.deepEqual(styles.flatMap(({ file, css }) =>
    file === tokens ? [] : Array.from(css.matchAll(color), ([literal]) => ({ file, literal }))), []);
});

test('图标不使用 light 字重', () => {
  const light = /\bweight\s*=\s*(?:\{\s*)?['"`]light['"`]/;
  assert.deepEqual(sourceFiles('tsx').filter(file => light.test(readFileSync(join(root, file), 'utf8'))), []);
});
