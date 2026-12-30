import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Project } from '../../../shared/desktop.ts';
import { filterCommands, projectCommands, type CommandItem } from './commands.ts';

const noop = () => {};

describe('projectCommands', () => {
  const draft: Project = {
    id: 'a', title: '海边', kind: 'idea', created: 1, updated: 1, brief: '', position: 0, stage: 'idea',
    assets: [], tracks: [], jobs: [], marks: [], team: [], autonomy: 'ask', grants: [], versions: [], shots: [],
  };
  const current: Project = { ...draft, id: 'b', category: 'MV 预告' };
  const projects = [draft, current];

  it('作品库只提供全局分类管理和工程切换，可按分类找到同名作品', () => {
    let opened: Project | undefined;
    const items = projectCommands(projects, undefined, {
      manage: noop, edit: noop, remove: noop, togglePin: noop, open: p => { opened = p; },
    });
    assert.deepEqual(items.map(item => item.icon), ['tag', 'project', 'project']);
    assert.equal(items[1].subtitle, '一句灵感');
    const matches = filterCommands(items, 'mv 预告');
    assert.equal(matches.length, 1);
    assert.equal(matches[0].subtitle, '一句灵感 · MV 预告');
    matches[0].execute();
    assert.equal(opened, current);
  });

  it('工作台编辑与删除命令只针对当前工程 ID', () => {
    const calls: string[] = [];
    const items = projectCommands(projects, current, {
      manage: () => calls.push('manage'), edit: id => calls.push('edit-' + id), remove: id => calls.push('remove-' + id),
      togglePin: noop, open: noop,
    });
    for (const label of ['管理作品分类', '编辑当前作品信息', '删除当前作品']) filterCommands(items, label)[0].execute();
    assert.deepEqual(calls, ['manage', 'edit-b', 'remove-b']);
  });

  it('置顶命令随当前作品的状态切换，可用中英文关键词找到', () => {
    for (const work of [current, { ...current, pinned: true }]) {
      const calls: Project[] = [];
      const items = projectCommands([draft, work], work, {
        manage: noop, edit: noop, remove: noop, open: noop, togglePin: p => calls.push(p),
      });
      const pin = items.find(item => item.icon === 'pin');
      assert.ok(pin);
      assert.equal(pin.group, '当前作品');
      assert.equal(pin.label, work.pinned ? '取消置顶当前作品' : '置顶当前作品');
      for (const keyword of ['pin', 'top', '置顶']) assert.deepEqual(filterCommands(items, keyword), [pin]);
      pin.execute();
      assert.deepEqual(calls, [work]);
    }
  });
});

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
