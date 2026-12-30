import type { Project } from '../../../../shared/desktop.ts';

type Choices = Pick<Project, 'agentModels' | 'workMode'>;
export type PendingPreferences = { values: Choices; saving: boolean };
export type ComposerPreferences = {
  pendingPreferences?: PendingPreferences;
  savePreferences: (values: Choices) => void;
};

/** Stay mounted above the workspaces. Flush only the newest choices for each project in order. */
export function preferenceWriter(
  save: (id: string, values: Choices) => Promise<boolean>,
  show: (pending: Record<string, PendingPreferences>) => void,
) {
  const rows = new Map<string, PendingPreferences>();
  async function write(id: string, patch: Choices) {
    const previous = rows.get(id);
    const values = { ...previous?.values, ...patch };
    rows.set(id, { values, saving: true });
    show(Object.fromEntries(rows));
    if (previous?.saving) return;

    for (;;) {
      const current = rows.get(id)!;
      const saved = await save(id, current.values);
      if (!rows.has(id)) return;
      if (current !== rows.get(id)) continue;
      if (saved) rows.delete(id);
      else rows.set(id, { ...current, saving: false });
      show(Object.fromEntries(rows));
      return;
    }
  }
  return Object.assign(write, {
    discard(id: string) {
      if (rows.delete(id)) show(Object.fromEntries(rows));
    },
  });
}
