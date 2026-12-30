import { useState } from 'react';
import { CaretDown, CaretRight, DotsThree, Funnel, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { CATEGORY_UNCATEGORIZED } from '../../../../shared/categories.ts';
import type { Run } from '../../director/model.ts';
import { ContextMenu, DropdownMenu, type MenuEntry } from '../../ui/ContextMenu/ContextMenu.tsx';
import { ProjectRow, type ProjectActions, type Review } from './ProjectLead.tsx';
import { groupProjectsByCategory, type CategoryGroup, type LibraryTarget } from './resolveLibraryTarget.ts';
import library from './Library.module.css';
import styles from './ProjectTree.module.css';

const storageKey = 'fc.library.collapsedGroups';

function readCollapsed(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(saved)) return new Set(saved.filter(key => typeof key === 'string'));
  } catch { /* Storage can be unavailable. */ }
  return new Set();
}

type GroupActions = {
  onCreateInCategory?: (category?: string) => void;
  onSelectCategory?: (category: string) => void;
  onManageCategories: (focusCategory?: string, action?: 'rename' | 'delete') => void;
};

function groupItems({ name, isUncategorized }: CategoryGroup, {
  onCreateInCategory, onSelectCategory, onManageCategories,
}: GroupActions) {
  const items: MenuEntry[] = [];
  if (onSelectCategory) items.push({
    id: 'filter', label: '筛选此分类', icon: <Funnel size={14} />,
    onSelect: () => onSelectCategory(isUncategorized ? CATEGORY_UNCATEGORIZED : name),
  });
  if (isUncategorized) return items;
  if (onCreateInCategory) items.push({
    id: 'create', label: '在此分类新建作品', icon: <Plus size={14} />, onSelect: () => onCreateInCategory(name),
  });
  items.push(
    { id: 'rename', label: '重命名分类…', icon: <PencilSimple size={14} />, onSelect: () => onManageCategories(name, 'rename') },
    { id: 'delete', label: '删除分类…', icon: <Trash size={14} />, danger: true, onSelect: () => onManageCategories(name, 'delete') },
  );
  return items;
}

export function ProjectTree({
  targets, onReview, run, activeProjectId, active, onCompare, forceExpand, showEmpty,
  onManageCategories, onCreateInCategory, onSelectCategory, ...actions
}: ProjectActions & GroupActions & {
  targets: readonly LibraryTarget[];
  onReview: Review;
  run: Run;
  activeProjectId?: string;
  active?: 'desk' | 'board' | 'compare';
  onCompare?: () => void;
  forceExpand?: boolean;
  showEmpty?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  function toggle(key: string) {
    const next = new Set(collapsed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setCollapsed(next);
    try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch { /* Keep the in-memory selection. */ }
  }

  function row(target: LibraryTarget) {
    const current = target.project.id === activeProjectId;
    return <ProjectRow key={target.project.id} target={target} {...actions} onReview={onReview} run={run}
      active={current ? active ?? 'desk' : undefined} onCompare={current ? onCompare : undefined} />;
  }

  if (!actions.categories.length && !targets.some(target => target.project.category)) return targets.map(row);
  const groups = groupProjectsByCategory(targets, actions.categories, { showEmpty });
  return groups.map(group => {
    const items = groupItems(group, { onManageCategories, onCreateInCategory, onSelectCategory });
    const pinned = (forceExpand && group.items.length > 0) || group.items.some(t => t.project.id === activeProjectId);
    const expanded = pinned || !collapsed.has(group.key);
    const Caret = expanded ? CaretDown : CaretRight;
    const heading = (
      <div className={styles.heading}>
        <button type="button" className={styles.toggle} aria-expanded={expanded} aria-disabled={pinned}
          onClick={() => { if (!pinned) toggle(group.key); }} title={group.name}>
          <Caret size={12} />
          <span className={library.ellipsis}>{group.name}</span>
          <span className={styles.count}>{group.items.length}</span>
        </button>
        {!!items.length && <DropdownMenu items={items}>
          <button type="button" className={library.more} aria-label={group.name + ' 分类的更多操作'}>
            <DotsThree size={16} weight="bold" />
          </button>
        </DropdownMenu>}
      </div>
    );
    return (
      <section key={group.key} className={styles.group} aria-label={group.name}>
        {items.length ? <ContextMenu items={items}>{heading}</ContextMenu> : heading}
        {expanded && <div className={styles.children}>{group.items.map(row)}</div>}
      </section>
    );
  });
}
