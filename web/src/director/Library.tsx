import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LayoutGroup } from 'motion/react';
import { ArrowRight, CaretDown, Command, FolderOpen, MagnifyingGlass, PencilSimple, Plus, X } from '@phosphor-icons/react';
import { choices, Create, starts } from '../features/library/CreateDialog.tsx';
import { BRAND_EN, BRAND_ZH } from '../../../shared/brand.ts';
import type { Kind, Project } from '../../../shared/desktop.ts';
import { OpeningDesk } from '../features/library/OpeningDesk.tsx';
import { ProjectLead, ProjectTile, type Review } from '../features/library/ProjectLead.tsx';
import { libraryShelf, resolveLibraryTarget, type LibrarySession, type VaultFilter, type VaultSort } from '../features/library/resolveLibraryTarget.ts';
import styles from '../features/library/Library.module.css';
import { TabUnderline } from '../lib/motionUi.tsx';
import { useShortcuts } from '../lib/shortcuts.ts';
import type { Run } from './model.ts';
import { IconButton, Mark } from './ui.tsx';

export type { VaultFilter };

const filters = [['all', '全部'], ['active', '进行中'], ['approved', '已定稿']] as const;
const labels = { music: '选一首歌', narration: '导入旁白', article: '改编文章', idea: '写一句灵感' };

export function Library({
  projects, worksRoot, search: controlledSearch, onSearchChange, filter: controlledFilter, onFilterChange,
  tools, open, run, onOpenPalette, sessionFor, onReview, onOpenSample, sampleBusy,
}: {
  projects: Project[];
  worksRoot?: string;
  search?: string;
  onSearchChange?: (q: string) => void;
  filter?: VaultFilter;
  onFilterChange?: (f: VaultFilter) => void;
  tools: ReactNode;
  open: (p: Project) => void;
  run: Run;
  onOpenPalette?: () => void;
  sessionFor: (id: string) => LibrarySession | undefined;
  onReview: Review;
  onOpenSample: (poster?: string, shotId?: string) => void;
  sampleBusy: boolean;
}) {
  const [create, setCreate] = useState<Kind>();
  const [idea, setIdea] = useState('');
  const [localSearch, setLocalSearch] = useState('');
  const [localFilter, setLocalFilter] = useState<VaultFilter>('all');
  const [sort, setSort] = useState<VaultSort>('updated');
  const searchInput = useRef<HTMLInputElement>(null);
  const search = controlledSearch ?? localSearch;
  const setSearch = onSearchChange ?? setLocalSearch;
  const filter = controlledFilter ?? localFilter;
  const setFilter = onFilterChange ?? setLocalFilter;
  const shortcuts = useShortcuts();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcuts.action(e, 'library') !== 'search' || !searchInput.current) return;
      e.preventDefault();
      searchInput.current.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcuts]);

  const empty = projects.length === 0;
  const { lead, items } = libraryShelf(projects, filter, search, sort);
  const card = (p: Project) => ({
    target: resolveLibraryTarget(p, sessionFor(p.id), p === lead ? 'review' : 'resume'),
    onReview, run,
  });
  const creation = (
    <div className={empty ? styles.sources : styles.starts}>
      {choices.filter((key) => !empty || key !== 'idea').map((key) => {
        const [Icon, , , desc] = starts[key];
        return (
          <button key={key} onClick={() => setCreate(key)} title={desc}>
            <Icon size={20} />
            <span><b>{labels[key]}</b></span>
            {empty && <ArrowRight />}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <header className={'dd-top ' + styles.top} data-opening={empty}>
        <div className={styles.brand}><Mark size={36} /><b>{BRAND_EN}</b>{BRAND_ZH}</div>
        {!empty && (
          <div className={styles.search}>
            <MagnifyingGlass size={16} />
            <input ref={searchInput} type="search" aria-label="搜索作品" placeholder="搜索片名或简介"
              value={search} onChange={(e) => setSearch(e.target.value)} />
            {search
              ? <IconButton title="清空搜索" onClick={() => setSearch('')}><X /></IconButton>
              : onOpenPalette && <IconButton title={shortcuts.hint('打开命令面板', 'palette')} onClick={onOpenPalette}>
                  <Command />
                </IconButton>}
          </div>
        )}
        <div className="dd-actions">
          {empty && onOpenPalette && (
            <IconButton title={shortcuts.hint('打开命令面板', 'palette')} onClick={onOpenPalette}>
              <MagnifyingGlass />
            </IconButton>
          )}
          {tools}
        </div>
      </header>
      <main className={'dd-library ' + styles.library}>
        <div className={styles.shelf + ' ' + (empty ? styles.opening : styles.returning)}>
          <div className={styles.heading}>
            <h1>作品库</h1>
            {!empty && <small>{projects.length} 部作品</small>}
            <div className={styles.controls}>
              <button className="dd-text" onClick={() => setCreate('linked')}>
                <FolderOpen />导入工程或视频
              </button>
              {!empty && <button className={styles.newWork} onClick={() => setCreate('idea')}>
                <Plus weight="bold" />新建作品
              </button>}
            </div>
          </div>
          {empty ? (
            <>
              <OpeningDesk onOpenSample={onOpenSample} busy={sampleBusy} />
              <section className={styles.create}>
                <div className={styles.prompt}>
                  <h2>你想拍什么？</h2>
                  <p>写下你的想法，和 AI 讨论分镜，确认后再制作。</p>
                </div>
                <form className={styles.idea} onSubmit={e => { e.preventDefault(); setCreate('idea'); }}>
                  <label>
                    <PencilSimple />
                    <input aria-label="创作灵感" value={idea} onChange={e => setIdea(e.target.value)}
                      placeholder="比如，末班车开走后，站台上只剩一只等人的小狗。" />
                  </label>
                  <button type="submit" className={styles.primary}>新建作品<ArrowRight weight="bold" /></button>
                </form>
                {creation}
              </section>
            </>
          ) : (
            <>
              {lead && <ProjectLead key={lead.id} {...card(lead)} single={items.length === 0} />}
              {lead && !items.length ? (
                <section className={styles.quick}>
                  <h2>开始新作品</h2>
                  {creation}
                </section>
              ) : (
                <section className={styles.recent}>
                  <div className={styles.sectionHeader}>
                    <h2>{search.trim() ? '搜索结果' : lead ? '其他作品' : '筛选结果'}</h2>
                    <small>{items.length} 部</small>
                    <LayoutGroup id="dd-vault-filter">
                      <div className={styles.filters} role="group" aria-label="按阶段筛选作品">
                        {filters.map(([key, label]) => (
                          <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                            {label}
                            {filter === key && <TabUnderline layoutId="filter" className={styles.underline} />}
                          </button>
                        ))}
                      </div>
                    </LayoutGroup>
                    <label className={styles.order}>
                      <select aria-label="作品排序" value={sort} onChange={(e) => setSort(e.target.value as VaultSort)}>
                        <option value="updated">最近更新</option>
                        <option value="created">最近创建</option>
                        <option value="title">作品名称</option>
                      </select>
                      <CaretDown size={12} />
                    </label>
                  </div>
                  {items.length ? (
                    <div className={styles.grid}>
                      {items.map((p) => <ProjectTile key={p.id} {...card(p)} />)}
                    </div>
                  ) : (
                    <p className="dd-none">没有匹配当前条件的作品</p>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </main>
      {create && <Create initial={create} initialBrief={create === 'idea' ? idea : undefined}
        worksRoot={worksRoot} open={open} close={() => setCreate(undefined)} run={run} />}
    </>
  );
}
