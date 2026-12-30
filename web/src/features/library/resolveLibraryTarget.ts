import {
  CATEGORY_ALL, CATEGORY_UNCATEGORIZED, UNCATEGORIZED_LABEL, categoryKey, collectCategories,
} from '../../../../shared/categories.ts';
import { isVersionPending, type Project, type Version } from '../../../../shared/desktop.ts';
import { mistDefaults, mistNote, mistShots } from '../../../../shared/mist.ts';
import { currentShot, selected } from '../../director/model.ts';
import { getProjectStatus } from '../projects/projectStatus.ts';

export type VaultFilter = 'all' | 'active' | 'approved';
export type VaultCategoryFilter = typeof CATEGORY_ALL | typeof CATEGORY_UNCATEGORIZED | string;
export type VaultSort = 'updated' | 'created' | 'title';
export type VaultSortOrder = 'asc' | 'desc';
export type VaultSortState = { by: VaultSort; order: VaultSortOrder };
export const DEFAULT_VAULT_SORT: VaultSortState = { by: 'updated', order: 'desc' };
export type LibrarySession = { watchId?: string };

export function defaultSortOrder(by: VaultSort): VaultSortOrder {
  return by === 'title' ? 'asc' : 'desc';
}

export function normalizeVaultSort(raw: unknown): VaultSortState {
  if (!raw || typeof raw !== 'object' || !('by' in raw) || !('order' in raw)) return DEFAULT_VAULT_SORT;
  const { by, order } = raw;
  if ((by === 'updated' || by === 'created' || by === 'title') && (order === 'asc' || order === 'desc')) {
    return { by, order };
  }
  return DEFAULT_VAULT_SORT;
}

function sortState(sort: VaultSort | VaultSortState): VaultSortState {
  return typeof sort === 'string' ? { by: sort, order: defaultSortOrder(sort) } : sort;
}

export function compareProjects(a: Project, b: Project, { by, order }: VaultSortState) {
  const pinned = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
  if (pinned) return pinned;
  const cmp = by === 'title' ? a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) : a[by] - b[by];
  return (order === 'asc' ? cmp : -cmp) || b.updated - a.updated || a.id.localeCompare(b.id);
}

export function sortProjects(projects: readonly Project[], sort: VaultSort | VaultSortState = DEFAULT_VAULT_SORT): Project[] {
  const state = sortState(sort);
  return projects.toSorted((a, b) => compareProjects(a, b, state));
}

/** Match Workspace's active version without modifying the adopted cut or any drafts. */
export function resolveLibraryTarget(project: Project, session: LibrarySession | undefined, intent: 'review' | 'resume') {
  const adopted = selected(project);
  let pending: Version | undefined;
  if (intent === 'review') {
    const cutoff = adopted?.created ?? 0;
    for (const version of project.versions) {
      if (version.id !== project.selected && isVersionPending(version, cutoff) &&
          (!pending || version.created >= pending.created)) pending = version;
    }
  }
  const version = pending ?? project.versions.find((v) => v.id === session?.watchId) ?? adopted ?? project.versions[0];
  // Edits to the adopted storyboard are saved at project level until the next cut is adopted.
  const { shots } = currentShot(project, version, project.position);
  const cover = version?.poster || shots.find((shot) => shot.image)?.image ||
    (!version ? project.assets.find((asset) => asset.type === 'image')?.path : undefined);
  return { project, version, shots, cover, review: !!pending };
}

export type LibraryTarget = ReturnType<typeof resolveLibraryTarget>;
export type CategoryGroup = {
  key: string;
  name: string;
  isUncategorized: boolean;
  items: LibraryTarget[];
};

/** Counts always describe the whole library, including while the shelf is filtered. */
export function categoryCounts(projects: readonly Project[]) {
  const counts = new Map<string, number>();
  for (const project of projects) {
    const key = project.category ? categoryKey(project.category) : CATEGORY_UNCATEGORIZED;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function groupProjectsByCategory(
  targets: readonly LibraryTarget[], categories: readonly string[], options?: { showEmpty?: boolean },
): CategoryGroup[] {
  const groups = new Map<string, CategoryGroup>();
  for (const name of collectCategories(categories, targets.map(t => t.project))) {
    const key = categoryKey(name);
    groups.set(key, { key, name, isUncategorized: false, items: [] });
  }
  const uncategorized: LibraryTarget[] = [];
  for (const target of targets) {
    const group = groups.get(categoryKey(target.project.category ?? ''));
    (group?.items ?? uncategorized).push(target);
  }
  const result = [...groups.values()].filter(group => options?.showEmpty !== false || group.items.length);
  if (uncategorized.length) result.push({
    key: CATEGORY_UNCATEGORIZED, name: UNCATEGORIZED_LABEL, isUncategorized: true, items: uncategorized,
  });
  return result;
}

// Shots and tracks are flat records. Ignore property order when comparing a saved copy.
function sameRows<T extends object>(items: T[], original: T[]) {
  return items.length === original.length && items.every((row, i) =>
    Object.keys(row).length === Object.keys(original[i]).length &&
    (Object.keys(row) as (keyof T)[]).every(key => row[key] === original[i][key]));
}

// The preview job creates both the first version and a lighthouse note without any user edits.
function isIntroSample(p: Project) {
  return !p.pinned && p.sample === 'mist' && p.title === mistDefaults.title && p.brief === mistDefaults.brief &&
    !p.selected && p.stage !== 'approved' && sameRows(p.shots, mistShots) &&
    (!p.versions[0]?.tracks || sameRows(p.tracks, p.versions[0].tracks)) &&
    p.versions.length <= 1 && !p.jobs.some(j => j.type === 'make' && j.versionId) &&
    p.marks.length <= 1 && p.marks.every(m => m.time === mistNote.time && m.text === mistNote.text);
}

function chooseLead(recent: Project[]) {
  if (recent[0]?.pinned) return recent[0];
  const personal = recent.filter(p => !isIntroSample(p));
  const candidates = personal.length ? personal : recent;
  return candidates.find(p => getProjectStatus(p).pendingCount > 0) ?? candidates[0];
}

export function libraryShelf(
  projects: readonly Project[], filter: VaultFilter, search: string,
  sort: VaultSort | VaultSortState = DEFAULT_VAULT_SORT, category: VaultCategoryFilter = CATEGORY_ALL,
) {
  const query = search.trim().toLowerCase();
  const key = categoryKey(category);
  const state = sortState(sort);
  const matched = projects.filter((project) => {
    if (category === CATEGORY_UNCATEGORIZED) {
      if (project.category) return false;
    } else if (category !== CATEGORY_ALL && categoryKey(project.category ?? '') !== key) return false;
    if (filter === 'active' && project.stage === 'approved' && getProjectStatus(project).tone !== 'working') return false;
    if (filter === 'approved' && project.stage !== 'approved') return false;
    return !query || project.title.toLowerCase().includes(query) || project.brief.toLowerCase().includes(query)
      || (project.category ?? '').toLowerCase().includes(query);
  });
  const items = sortProjects(matched, state);
  const lead = filter === 'all' && category === CATEGORY_ALL && !query && state.by === 'updated' && state.order === 'desc'
    ? chooseLead(items) : undefined;
  return { lead, items: lead ? items.filter(p => p !== lead) : items };
}
