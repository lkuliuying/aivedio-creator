import {
  CATEGORY_ALL, CATEGORY_UNCATEGORIZED, UNCATEGORIZED_LABEL, categoryKey, collectCategories,
} from '../../../../shared/categories.ts';
import type { Project, Version } from '../../../../shared/desktop.ts';
import { mistDefaults, mistNote, mistShots } from '../../../../shared/mist.ts';
import { currentShot, selected } from '../../director/model.ts';
import { getProjectStatus } from '../projects/projectStatus.ts';

export type VaultFilter = 'all' | 'active' | 'approved';
export type VaultCategoryFilter = typeof CATEGORY_ALL | typeof CATEGORY_UNCATEGORIZED | string;
export type VaultSort = 'updated' | 'created' | 'title';
export type LibrarySession = { watchId?: string };

/** Match Workspace's active version without modifying the adopted cut or any drafts. */
export function resolveLibraryTarget(project: Project, session: LibrarySession | undefined, intent: 'review' | 'resume') {
  const adopted = selected(project);
  let pending: Version | undefined;
  if (intent === 'review') {
    for (const version of project.versions) {
      if (version.jobId && version.created > (adopted?.created ?? 0) &&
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
  return p.sample === 'mist' && p.title === mistDefaults.title && p.brief === mistDefaults.brief &&
    !p.selected && p.stage !== 'approved' && sameRows(p.shots, mistShots) &&
    (!p.versions[0]?.tracks || sameRows(p.tracks, p.versions[0].tracks)) &&
    p.versions.length <= 1 && !p.jobs.some(j => j.type === 'make' && j.versionId) &&
    p.marks.length <= 1 && p.marks.every(m => m.time === mistNote.time && m.text === mistNote.text);
}

function chooseLead(recent: Project[]) {
  const personal = recent.filter(p => !isIntroSample(p));
  const candidates = personal.length ? personal : recent;
  return candidates.find(p => getProjectStatus(p).pendingCount > 0) ?? candidates[0];
}

export function libraryShelf(
  projects: Project[], filter: VaultFilter, search: string, sort: VaultSort, category: VaultCategoryFilter = CATEGORY_ALL,
) {
  const query = search.trim().toLowerCase();
  const key = categoryKey(category);
  const recent = projects.filter((project) => {
    if (category === CATEGORY_UNCATEGORIZED) {
      if (project.category) return false;
    } else if (category !== CATEGORY_ALL && categoryKey(project.category ?? '') !== key) return false;
    if (filter === 'active' && project.stage === 'approved' && getProjectStatus(project).tone !== 'working') return false;
    if (filter === 'approved' && project.stage !== 'approved') return false;
    return !query || project.title.toLowerCase().includes(query) || project.brief.toLowerCase().includes(query)
      || (project.category ?? '').toLowerCase().includes(query);
  }).sort((a, b) => b.updated - a.updated);
  const lead = filter === 'all' && category === CATEGORY_ALL && !query ? chooseLead(recent) : undefined;
  const items = recent.filter((p) => p !== lead);
  if (sort === 'created') items.sort((a, b) => b.created - a.created);
  if (sort === 'title') items.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
  return { lead, items };
}
