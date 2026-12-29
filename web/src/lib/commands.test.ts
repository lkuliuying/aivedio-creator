import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterCommands, type CommandItem } from './commands.ts';

const noop = () => {};
const sample: CommandItem[] = [
  { id: 'new-music', label: '新建歌曲 MV', group: '创作', keywords: ['music', 'mv'], execute: noop },
  { id: 'open-settings', label: '打开设置中心', group: '应用', keywords: ['theme', 'config'], shortcut: 'Ctrl+,', execute: noop },
  { id: 'disabled-export', label: '导出成片', group: '工作区', enabled: false, execute: noop },
  { id: 'theme-light', label: '切换为清朗浅色', group: '外观', keywords: ['daylight', 'light'], execute: noop },
];

describe('filterCommands', () => {
  it('excludes disabled commands and returns all active items on empty query', () => {
    const res = filterCommands(sample, '  ');
    assert.equal(res.length, 3);
    assert.ok(res.every((i) => i.id !== 'disabled-export'));
  });

  it('matches Chinese label and English keywords with prefix priority', () => {
    assert.equal(filterCommands(sample, '新建')[0]?.id, 'new-music');
    assert.equal(filterCommands(sample, 'daylight')[0]?.id, 'theme-light');
    assert.equal(filterCommands(sample, 'theme')[0]?.id, 'open-settings');
  });
});
