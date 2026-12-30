export type CommandIconId = 'music' | 'narration' | 'article' | 'idea' | 'folder' | 'sample'
  | 'home' | 'project' | 'tasks' | 'settings' | 'theme' | 'legacy';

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
