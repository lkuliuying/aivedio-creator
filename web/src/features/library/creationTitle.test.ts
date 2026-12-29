import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { creationTitle } from './creationTitle.ts';

describe('creationTitle', () => {
  it('uses the opening clause of a story', () => {
    assert.equal(creationTitle('末班车开走以后，站台上只剩一只等人的小狗。'), '末班车开走以后');
    assert.equal(creationTitle('海雾里的邮局。…'), '海雾里的邮局');
  });

  it('stops at punctuation or a line break and preserves internal spaces', () => {
    for (const separator of ['？', '！', '；', '：', '…', ',', '.', '?', '!', ';', ':', '\n', '\r\n']) {
      assert.equal(creationTitle('  Last train  ' + separator + 'City lights'), 'Last train');
    }
  });

  it('skips empty opening fragments', () => {
    assert.equal(creationTitle('  …… \n 雨停了！'), '雨停了');
    assert.equal(creationTitle('  \n ， … '), '');
    assert.equal(creationTitle(''), '');
  });

  it('limits unpunctuated text to 18 complete graphemes', () => {
    const prefix = '风'.repeat(17);
    assert.equal(creationTitle(prefix + '👩🏽‍🚀出发'), prefix + '👩🏽‍🚀');
    assert.equal(creationTitle(prefix + 'e\u0301cho'), prefix + 'e\u0301');
  });
});
