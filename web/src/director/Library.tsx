import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown, ArrowRight, ArrowUp, MagnifyingGlass, Plus, Sidebar, Tag, X,
} from '@phosphor-icons/react';
import { BRAND_ZH } from '../../../shared/brand.ts';
import { shot1, shot2, shot3, shot4 } from '../assets/mist/index.ts';
import { CATEGORY_ALL, CATEGORY_UNCATEGORIZED, UNCATEGORIZED_LABEL, categoryKey } from '../../../shared/categories.ts';
import type { AgentInfo, Kind, Project } from '../../../shared/desktop.ts';
import {
  DesktopStatus, ProjectSidebar, VAULT_SORT_OPTIONS, selectSortField, type NavigationProps,
} from '../features/library/DesktopShell.tsx';
import { Create } from '../features/library/CreateDialog.tsx';
import { OpeningDesk } from '../features/library/OpeningDesk.tsx';
import { ProjectTile, type ProjectActions, type Review } from '../features/library/ProjectLead.tsx';
import { ProjectTree } from '../features/library/ProjectTree.tsx';
import {
  categoryCounts, compareProjects, libraryShelf, resolveLibraryTarget, type LibrarySession, type VaultCategoryFilter, type VaultFilter,
} from '../features/library/resolveLibraryTarget.ts';
import styles from '../features/library/Library.module.css';
import { useShortcuts } from '../lib/shortcuts.ts';
import { Select } from '../ui/Select/Select.tsx';
import { basename, type Run } from './model.ts';
import { IconButton } from './ui.tsx';

export type { VaultCategoryFilter, VaultFilter };

const filters = [['all', '全部'], ['active', '进行中'], ['approved', '已定稿']] as const;
const narrowWindow = '(max-width: 1020px)';

type CategoryControls = {
  projects: Project[];
  categories: string[];
  categoryFilter: VaultCategoryFilter;
  onCategoryFilterChange: (cat: VaultCategoryFilter) => void;
  onManageCategories: (focusCategory?: string, action?: 'rename' | 'delete') => void;
};

function CategoryBar({ projects, categories, categoryFilter, onCategoryFilterChange, onManageCategories }: CategoryControls) {
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [categoryFilter]);

  const counts = categoryCounts(projects);
  const tabs = [
    { value: CATEGORY_ALL, label: '全部', count: projects.length },
    ...categories.map(name => ({ value: name, label: name, count: counts.get(categoryKey(name)) ?? 0 })),
  ];
  const uncategorized = counts.get(CATEGORY_UNCATEGORIZED);
  if (categories.length && uncategorized) {
    tabs.push({ value: CATEGORY_UNCATEGORIZED, label: UNCATEGORIZED_LABEL, count: uncategorized });
  }
  const active = categoryKey(categoryFilter);
  return (
    <div className={styles.categoryBar}>
      <div className={styles.categoryTabs} role="group" aria-label="按分类筛选作品">
        {tabs.map(({ value, label, count }) => {
          const pressed = categoryKey(value) === active;
          return (
            <button key={value} ref={pressed ? selected : undefined} aria-pressed={pressed}
              title={label} onClick={() => onCategoryFilterChange(value)}>
              <span className={styles.ellipsis}>{label}</span><span>{count}</span>
            </button>
          );
        })}
      </div>
      <button onClick={() => onManageCategories()}>
        {categories.length ? <><Tag size={14} />管理分类</> : <><Plus size={14} />新建分类</>}
      </button>
    </div>
  );
}

export function Library({
  projects, worksRoot, search, onSearchChange, filter, onFilterChange,
  categories, categoryFilter, onCategoryFilterChange, onManageCategories, onCreateInCategory,
  sort, onSortChange, onTogglePin, onEditProject, onMoveCategory, onNewCategoryFor, onDeleteProject,
  agents, checking, theme, onToggleTheme, onSettings, onTasks, decisions, activeTasks,
  open, run, onOpenPalette, sessionFor, onReview, onOpenSample, sampleBusy,
}: NavigationProps & CategoryControls & {
  onCreateInCategory?: (category?: string) => void;
  onEditProject: ProjectActions['onEdit'];
  onTogglePin: ProjectActions['onTogglePin'];
  onMoveCategory: ProjectActions['onMoveCategory'];
  onNewCategoryFor: ProjectActions['onNewCategoryFor'];
  onDeleteProject: ProjectActions['onDelete'];
  worksRoot: string;
  search: string;
  onSearchChange: (q: string) => void;
  filter: VaultFilter;
  onFilterChange: (f: VaultFilter) => void;
  agents: AgentInfo[];
  checking: boolean;
  open: (p: Project) => void;
  run: Run;
  sessionFor: (id: string) => LibrarySession | undefined;
  onReview: Review;
  onOpenSample: () => void;
  sampleBusy: boolean;
}) {
  const [create, setCreate] = useState<{ kind: Kind; category?: string }>();
  const [idea, setIdea] = useState('');
  const [folded, setFolded] = useState(() => window.matchMedia(narrowWindow).matches);
  const searchInput = useRef<HTMLInputElement>(null);
  const ideaInput = useRef<HTMLInputElement>(null);
  const shortcuts = useShortcuts();
  const empty = !projects.length;
  const canSample = !projects.some(p => p.sample === 'mist');
  const searching = !!search.trim();
  const filtered = filter !== 'all' || searching || categoryFilter !== CATEGORY_ALL;
  const customCategory = categoryFilter !== CATEGORY_ALL && categoryFilter !== CATEGORY_UNCATEGORIZED ? categoryFilter : undefined;
  const categoryName = categoryFilter === CATEGORY_UNCATEGORIZED ? UNCATEGORIZED_LABEL : customCategory;
  const view = searching ? '搜索结果' : categoryName ?? (filter === 'approved' ? '已定稿' : filter === 'active' ? '进行中' : '新创作');
  const rootLabel = !worksRoot || basename(worksRoot) === 'works' ? '默认作品库' : basename(worksRoot);
  const { lead, items } = libraryShelf(projects, filter, search, sort, categoryFilter);
  const targets = (lead ? [lead, ...items] : items).map(p =>
    resolveLibraryTarget(p, sessionFor(p.id), p === lead ? 'review' : 'resume'));
  // A pending cut can lead the home cards without changing the sidebar's chronological order.
  const treeTargets = lead && items[0] && compareProjects(lead, items[0], sort) > 0
    ? targets.toSorted((a, b) => compareProjects(a.project, b.project, sort)) : targets;
  const cardProps = {
    onReview, run, categories, onTogglePin, onEdit: onEditProject, onMoveCategory, onNewCategoryFor, onDelete: onDeleteProject,
  };
  const createInCategory = onCreateInCategory ?? ((category?: string) => setCreate({ kind: 'idea', category }));

  useEffect(() => {
    const media = window.matchMedia(narrowWindow);
    const resize = () => setFolded(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (empty || shortcuts.action(e, 'library') !== 'search') return;
      e.preventDefault();
      setFolded(false);
      requestAnimationFrame(() => searchInput.current?.focus());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [empty, shortcuts]);

  function resetFilters() {
    onSearchChange('');
    onFilterChange('all');
    onCategoryFilterChange(CATEGORY_ALL);
  }

  return (
    <>
      <div className={styles.shell} data-folded={folded}>
        <header className={'dd-top ' + styles.top}>
          <div className={styles.left}>
            <IconButton title={folded ? '展开侧栏' : '收折侧栏'} aria-expanded={!folded}
              onClick={() => setFolded(!folded)}><Sidebar size={16} /></IconButton>
            {folded && <span>{BRAND_ZH}</span>}
          </div>
          <span className={styles.view} title={view}>{view}</span>
          {(filtered || !empty) && (
            <button onClick={() => setCreate({ kind: 'linked', category: customCategory })}>导入工程或视频</button>
          )}
        </header>

        {!folded && (
          <ProjectSidebar count={projects.length} {...{ theme, onToggleTheme, onSettings, onTasks, decisions, activeTasks, onOpenPalette }}
            sort={sort} onSortChange={onSortChange}
            onManageCategories={() => onManageCategories()} onCreate={() => setCreate({ kind: 'idea' })}
            startActive={!filtered} onStart={() => {
              resetFilters();
              requestAnimationFrame(() => ideaInput.current?.focus());
            }}>
            {!empty && <>
              <div className={styles.search}>
                <MagnifyingGlass size={14} />
                <input ref={searchInput} type="search" aria-label="搜索作品" placeholder="搜索片名、简介或分类"
                  value={search} onChange={e => onSearchChange(e.target.value)} />
                {search && <IconButton title="清空搜索" onClick={() => {
                  onSearchChange('');
                  searchInput.current?.focus();
                }}><X size={16} /></IconButton>}
              </div>
              <div className={styles.filters} role="group" aria-label="按阶段筛选作品">
                {filters.map(([key, label]) => (
                  <button key={key} aria-pressed={filter === key} onClick={() => onFilterChange(key)}>{label}</button>
                ))}
              </div>
            </>}
            <div className={styles.tree}>
              <ProjectTree targets={treeTargets} {...cardProps} forceExpand={searching} showEmpty={!filtered}
                onSelectCategory={onCategoryFilterChange} onCreateInCategory={createInCategory} onManageCategories={onManageCategories} />
            </div>
          </ProjectSidebar>
        )}

        <main className={'dd-library ' + styles.canvas}>
          {(categories.length > 0 || !empty) && (
            <CategoryBar {...{ projects, categories, categoryFilter, onCategoryFilterChange, onManageCategories }} />
          )}
          {filtered ? (
            <section className={styles.results} aria-label="筛选结果">
              <div className={styles.sectionHead}>
                <h1 className={styles.ellipsis} title={categoryName ?? view}>{categoryName ?? view}</h1>
                <span>{targets.length} 部</span>
                <Select size="sm" ariaLabel="作品排序" className={styles.sort} align="end"
                  value={sort.by} options={VAULT_SORT_OPTIONS} onChange={by => onSortChange(selectSortField(sort, by))} />
                <IconButton title={sort.order === 'asc' ? '切换为降序' : '切换为升序'}
                  onClick={() => onSortChange({ ...sort, order: sort.order === 'asc' ? 'desc' : 'asc' })}>
                  {sort.order === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                </IconButton>
                {customCategory && <button onClick={() => createInCategory(customCategory)}><Plus size={14} />在此分类新建</button>}
                <button onClick={resetFilters}><X size={14} />清空筛选</button>
              </div>
              {targets.map(target => <ProjectTile key={target.project.id} target={target} {...cardProps} />)}
              {!targets.length && (customCategory && !searching && filter === 'all' ? (
                <div className={styles.emptyCategory}>
                  <p>此分类下还没有作品</p>
                  <button onClick={() => createInCategory(customCategory)}><Plus size={14} />在此分类新建作品</button>
                </div>
              ) : <p>没有匹配当前条件的作品</p>)}
            </section>
          ) : (
            <div className={styles.center}>
              <OpeningDesk idea={idea} setIdea={setIdea} input={ideaInput} create={kind => setCreate({ kind })} />
              <section className={styles.recent} aria-label="继续最近的作品">
                {canSample && empty && (
                  <div className={styles.sampleBanner}>
                    <div className={styles.sampleHead}>
                      <div className={styles.info}>
                        <h2>《雾海来信》内置示例</h2>
                        <p>9 秒四镜有声样片，一键体验监看审片与 AI 剧组协作</p>
                      </div>
                      <button className={styles.sampleBtn} disabled={sampleBusy} onClick={onOpenSample}>
                        {sampleBusy ? '准备示例…' : '打开示例工程'}<ArrowRight size={14} />
                      </button>
                    </div>
                    <div className={styles.sampleStrip} aria-hidden="true">
                      {[shot1, shot2, shot3, shot4].map((src, i) => (
                        <span key={i} className={styles.sampleFrame}>
                          <img src={src} alt="" />
                          <small>{String(i + 1).padStart(2, '0')}</small>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {!empty && <>
                  <div className={styles.sectionHead}>
                    <h2>继续最近的作品</h2>
                    {canSample && (
                      <button disabled={sampleBusy} onClick={onOpenSample}>
                        {sampleBusy ? '准备示例…' : '打开《雾海来信》内置示例'}<ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                  <div className={styles.strip}>
                    {targets.slice(0, 2).map(target => <ProjectTile key={target.project.id} target={target} {...cardProps} />)}
                  </div>
                </>}
              </section>
            </div>
          )}
          <small className={styles.hint}>本地工作区与原工程目录完全隔离 · 采用与写回原工程分开操作</small>
        </main>

        <DesktopStatus {...{ agents, checking, onOpenPalette }}>
          <span className={styles.ellipsis} title={worksRoot}>工作区　{rootLabel}</span>
        </DesktopStatus>
      </div>
      {create && <Create initial={create.kind} initialBrief={create.kind === 'idea' ? idea : undefined}
        categories={categories} initialCategory={create.category}
        worksRoot={worksRoot} open={open} close={() => setCreate(undefined)} run={run} />}
    </>
  );
}
