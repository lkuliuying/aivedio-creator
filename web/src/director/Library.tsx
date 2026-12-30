import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, MagnifyingGlass, Sidebar, X,
} from '@phosphor-icons/react';
import { BRAND_ZH } from '../../../shared/brand.ts';
import type { AgentInfo, Kind, Project } from '../../../shared/desktop.ts';
import { DesktopStatus, ProjectSidebar, type NavigationProps } from '../features/library/DesktopShell.tsx';
import { Create } from '../features/library/CreateDialog.tsx';
import { OpeningDesk } from '../features/library/OpeningDesk.tsx';
import { ProjectRow, ProjectTile, type Review } from '../features/library/ProjectLead.tsx';
import { libraryShelf, resolveLibraryTarget, type LibrarySession, type VaultFilter, type VaultSort } from '../features/library/resolveLibraryTarget.ts';
import styles from '../features/library/Library.module.css';
import { useShortcuts } from '../lib/shortcuts.ts';
import { basename, type Run } from './model.ts';
import { IconButton } from './ui.tsx';

export type { VaultFilter };

const filters = [['all', '全部'], ['active', '进行中'], ['approved', '已定稿']] as const;
const narrowWindow = '(max-width: 1020px)';

export function Library({
  projects, worksRoot, search, onSearchChange, filter, onFilterChange,
  agents, checking, theme, onToggleTheme, onSettings, onTasks, decisions, activeTasks,
  open, run, onOpenPalette, sessionFor, onReview, onOpenSample, sampleBusy,
}: NavigationProps & {
  projects: Project[];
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
  const [create, setCreate] = useState<Kind>();
  const [idea, setIdea] = useState('');
  const [folded, setFolded] = useState(() => window.matchMedia(narrowWindow).matches);
  const [sort, setSort] = useState<VaultSort>('updated');
  const searchInput = useRef<HTMLInputElement>(null);
  const ideaInput = useRef<HTMLInputElement>(null);
  const shortcuts = useShortcuts();
  const empty = !projects.length;
  const canSample = !projects.some(p => p.sample === 'mist');
  const filtered = filter !== 'all' || !!search.trim();
  const view = search.trim() ? '搜索结果' : filter === 'approved' ? '已定稿' : filter === 'active' ? '进行中' : '新创作';
  const rootLabel = !worksRoot || basename(worksRoot) === 'works' ? '默认作品库' : basename(worksRoot);
  const { lead, items } = libraryShelf(projects, filter, search, filtered ? sort : 'updated');
  const cards = (lead ? [lead, ...items] : items).map(p => ({
    target: resolveLibraryTarget(p, sessionFor(p.id), p === lead ? 'review' : 'resume'),
    onReview, run,
  }));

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
          <span className={styles.view}>{view}</span>
          <button onClick={() => setCreate('linked')}>导入工程或视频</button>
        </header>

        {!folded && (
          <ProjectSidebar count={projects.length} {...{ theme, onToggleTheme, onSettings, onTasks, decisions, activeTasks, onOpenPalette }}
            onCreate={() => setCreate('idea')} startActive={!filtered} onStart={() => {
              resetFilters();
              requestAnimationFrame(() => ideaInput.current?.focus());
            }}>
            {!empty && <>
              <div className={styles.search}>
                <MagnifyingGlass size={14} />
                <input ref={searchInput} type="search" aria-label="搜索作品" placeholder="搜索片名或简介"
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
              {cards.map(card => <ProjectRow key={card.target.project.id} {...card} />)}
            </div>
          </ProjectSidebar>
        )}

        <main className={'dd-library ' + styles.canvas}>
          {filtered ? (
            <section className={styles.results} aria-label="筛选结果">
              <div className={styles.sectionHead}>
                <h1>{view}</h1><span>{cards.length} 部</span>
                <select aria-label="作品排序" value={sort} onChange={e => setSort(e.target.value as VaultSort)}>
                  <option value="updated">最近更新</option>
                  <option value="created">最近创建</option>
                  <option value="title">作品名称</option>
                </select>
                <button onClick={resetFilters}><X size={14} />清空筛选</button>
              </div>
              {cards.map(card => <ProjectTile key={card.target.project.id} {...card} />)}
              {!cards.length && <p>没有匹配当前条件的作品</p>}
            </section>
          ) : (
            <div className={styles.center}>
              <OpeningDesk idea={idea} setIdea={setIdea} input={ideaInput} create={setCreate} />
              <section className={styles.recent} aria-label="继续最近的作品">
                {canSample && empty && (
                  <div className={styles.sampleBanner}>
                    <div className={styles.info}>
                      <h2>《雾海来信》内置示例</h2>
                      <p>9 秒四镜有声样片，一键体验监看审片与 AI 剧组协作</p>
                    </div>
                    <button className={styles.sampleBtn} disabled={sampleBusy} onClick={onOpenSample}>
                      {sampleBusy ? '准备示例…' : '打开示例工程'}<ArrowRight size={14} />
                    </button>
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
                    {cards.slice(0, 2).map(card => <ProjectTile key={card.target.project.id} {...card} />)}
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
      {create && <Create initial={create} initialBrief={create === 'idea' ? idea : undefined}
        worksRoot={worksRoot} open={open} close={() => setCreate(undefined)} run={run} />}
    </>
  );
}
