import type { Project } from '../../../shared/desktop.ts';
import { kinds } from '../director/model.ts';

export type CommandIconId = 'music' | 'narration' | 'article' | 'idea' | 'folder' | 'sample'
  | 'home' | 'project' | 'tasks' | 'settings' | 'theme' | 'legacy' | 'tag' | 'edit' | 'pin' | 'trash';

export type CommandItem = {
  id: string;
  label: string;
  group: string;
  icon?: CommandIconId;
  keywords?: string[];
  shortcut?: string;
  subtitle?: string;
  enabled?: boolean;
  execute: () => void;
};

export function projectCommands(projects: readonly Project[], current: Project | undefined, actions: {
  manage: () => void;
  edit: (id: string) => void;
  togglePin: (project: Project) => void;
  remove: (id: string) => void;
  open: (project: Project) => void;
}): CommandItem[] {
  const commands: CommandItem[] = [
    { id: 'manage-categories', label: '管理作品分类', group: '作品', icon: 'tag',
      keywords: ['category', 'tag', '新建分类'], execute: actions.manage },
  ];
  if (current) commands.push(
    { id: 'edit-project', label: '编辑当前作品信息', group: '作品', icon: 'edit',
      keywords: ['edit', '重命名'], execute: () => actions.edit(current.id) },
    { id: 'delete-project', label: '删除当前作品', group: '作品', icon: 'trash',
      keywords: ['delete', 'trash', '移除'], execute: () => actions.remove(current.id) },
    { id: 'toggle-project-pin', label: current.pinned ? '取消置顶当前作品' : '置顶当前作品', group: '当前作品', icon: 'pin',
      keywords: ['pin', 'top', '置顶'], execute: () => actions.togglePin(current) },
  );
  for (const p of projects) {
    commands.push({
      id: 'proj-' + p.id,
      label: p.title,
      subtitle: [kinds[p.kind], p.category].filter(Boolean).join(' · '),
      group: '切换工程',
      icon: 'project',
      keywords: [p.kind, p.brief, p.category ?? ''],
      execute: () => actions.open(p),
    });
  }
  return commands;
}

/** Filter and rank commands by simple case-insensitive substring match against label, group, subtitle, and keywords. */
export function filterCommands(items: readonly CommandItem[], query: string): CommandItem[] {
  const q = query.trim().toLowerCase();
  const active = items.filter((item) => item.enabled !== false);
  if (!q) return active;

  const scored: { item: CommandItem; score: number }[] = [];
  for (const item of active) {
    const label = item.label.toLowerCase();
    const subtitle = (item.subtitle ?? '').toLowerCase();
    const group = item.group.toLowerCase();
    const keywords = (item.keywords ?? []).join(' ').toLowerCase();

    let score = 0;
    if (label === q) score = 100;
    else if (label.startsWith(q)) score = 80;
    else if (label.includes(q)) score = 60;
    else if (keywords.includes(q)) score = 40;
    else if (subtitle.includes(q)) score = 30;
    else if (group.includes(q)) score = 20;

    if (score > 0) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((entry) => entry.item);
}
