import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMarkdownTokens, safeLinkHref } from './safeMarkdown.ts';

describe('safeMarkdown', () => {
  it('blocks unsafe link schemes while preserving http/https/mailto', () => {
    assert.equal(safeLinkHref('javascript:alert(1)'), null);
    assert.equal(safeLinkHref('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(safeLinkHref('https://example.com/a'), 'https://example.com/a');
    assert.equal(safeLinkHref('http://127.0.0.1:8790'), 'http://127.0.0.1:8790/');
    assert.equal(safeLinkHref('mailto:hi@example.com'), 'mailto:hi@example.com');
  });

  it('tokenizes headings, lists, tables, and fenced code blocks', () => {
    const md = [
      '### 镜头节奏建议',
      '- 第 1 镜停留 **3.5s**',
      '- 第 2 镜使用 `ease-out`',
      '',
      '```ts',
      'const speed = 1.25;',
      '```',
      '',
      '| 镜头 | 时长 |',
      '| --- | --- |',
      '| 薄雾 | 3.5s |',
    ].join('\n');
    const tokens = parseMarkdownTokens(md);
    const types = tokens.map((t) => t.type);
    assert.ok(types.includes('heading'));
    assert.ok(types.includes('list'));
    assert.ok(types.includes('code'));
    assert.ok(types.includes('table'));
  });
});
