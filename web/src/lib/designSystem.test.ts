import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const tokens = 'styles/tokens.css';

function desktopFiles(ext: 'css' | 'tsx') {
  const files = globSync([`director/*.${ext}`, `features/**/*.${ext}`, `ui/**/*.${ext}`], { cwd: root });
  assert.ok(files.length, `未找到桌面端 .${ext} 文件`);
  return files.sort();
}

const styles = [tokens, 'styles/product.css', ...desktopFiles('css')].map(file => ({
  file,
  css: readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
}));

const declarations = styles.flatMap(({ file, css }) =>
  Array.from(css.matchAll(/[{};]\s*([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g), ([, name, value]) => ({
    file, property: name.toLowerCase(), value: value.trim(),
  })),
);

// Ignore the whole var() fallback, including nested functions, but keep surrounding calc() lengths.
function* spacingPixels(value: string) {
  let varDepth = 0;
  for (const [token, number] of value.matchAll(/\bvar\(|[()]|([+-]?(?:\d*\.)?\d+)px\b/gi)) {
    if (varDepth) {
      if (token.endsWith('(')) varDepth++;
      if (token === ')') varDepth--;
    } else if (number) yield Math.abs(Number(number));
    else if (token.toLowerCase() === 'var(') varDepth = 1;
  }
}

test('桌面端内外边距和间隔遵循间距刻度', () => {
  const scale = new Set([0, 4, 8, 12, 16, 24, 32, 48]);
  const spacing = /^(?:(?:padding|margin)(?:-[\w-]+)?|(?:row-|column-)?gap)$/;
  assert.deepEqual(declarations.filter(({ property, value }) =>
    spacing.test(property) && [...spacingPixels(value)].some(px => !scale.has(px))), []);
});

test('桌面端圆角不使用像素字面量', () => {
  assert.deepEqual(declarations.filter(({ file, property, value }) =>
    file !== tokens && /^border-(?:[\w-]+-)?radius$/.test(property) && /\dpx\b/i.test(value)), []);
});

test('桌面端字号不使用半像素', () => {
  assert.deepEqual(declarations.filter(({ property, value }) =>
    (property === 'font-size' || property === 'font') && /\b\d+\.5px\b/i.test(value)), []);
});

test('桌面端颜色字面量只在主题令牌中定义', () => {
  const color = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|(?<![\w-])(?:rgba?\(|(?:white|black)(?![\w-]))/gi;
  assert.deepEqual(styles.flatMap(({ file, css }) =>
    file === tokens ? [] : Array.from(css.matchAll(color), ([literal]) => ({ file, literal }))), []);
});

test('桌面端图标不使用 light 字重', () => {
  const light = /\bweight\s*=\s*(?:\{\s*)?['"]light['"]/;
  assert.deepEqual(desktopFiles('tsx').filter(file => light.test(readFileSync(join(root, file), 'utf8'))), []);
});
