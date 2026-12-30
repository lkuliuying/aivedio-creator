import type { ReactNode } from 'react';
import { ArrowsDownUp, Check, Clock, GearSix, MagnifyingGlass, Moon, Plus, Sun, Tag } from '@phosphor-icons/react';
import { BRAND_EN } from '../../../../shared/brand.ts';
import type { AgentInfo, ThemeId } from '../../../../shared/desktop.ts';
import { BrandMark } from '../../components/BrandMark.tsx';
import { IconButton } from '../../director/ui.tsx';
import { useShortcuts } from '../../lib/shortcuts.ts';
import { DropdownMenu, type MenuEntry } from '../../ui/ContextMenu/ContextMenu.tsx';
import { DEFAULT_VAULT_SORT, defaultSortOrder, type VaultSort, type VaultSortState } from './resolveLibraryTarget.ts';
import styles from './Library.module.css';
import tree from './ProjectTree.module.css';

type SidebarNavigation = {
  theme: ThemeId;
  onToggleTheme: () => void;
  onSettings: () => void;
  onTasks: () => void;
  decisions: number;
  activeTasks: number;
  onOpenPalette: () => void;
};

type SortControls = {
  sort: VaultSortState;
  onSortChange: (next: VaultSortState) => void;
};

export type NavigationProps = SidebarNavigation & SortControls;

export const VAULT_SORT_OPTIONS = [
  { value: 'updated', label: '最近更新' },
  { value: 'created', label: '创建时间' },
  { value: 'title', label: '作品名称' },
] as const;

export function selectSortField(sort: VaultSortState, by: VaultSort): VaultSortState {
  return sort.by === by ? sort : { by, order: defaultSortOrder(by) };
}

function SortMenu({ sort, onSortChange }: SortControls) {
  const isCustomSort = sort.by !== DEFAULT_VAULT_SORT.by || sort.order !== DEFAULT_VAULT_SORT.order;
  const field = VAULT_SORT_OPTIONS.find(option => option.value === sort.by);
  const directions = sort.by === 'title' ? { desc: 'Z → A', asc: 'A → Z' } : { desc: '最新优先', asc: '最早优先' };
  const labels = sort.by === 'title' ? { desc: directions.desc + '（降序）', asc: directions.asc + '（升序）' } : directions;
  const sortSummary = `排序方式：${field?.label}（${directions[sort.order]}）`;
  const check = (selected: boolean) => selected ? <Check size={14} weight="bold" /> : <span className={tree.checkSpace} />;
  const items: MenuEntry[] = [
    ...VAULT_SORT_OPTIONS.map(({ value, label }) => ({
      id: value, label, icon: check(sort.by === value), onSelect: () => onSortChange(selectSortField(sort, value)),
    })),
    { kind: 'separator', id: 'order' },
    ...(['desc', 'asc'] as const).map(order => ({
      id: order,
      label: labels[order],
      icon: check(sort.order === order),
      onSelect: () => onSortChange({ by: sort.by, order }),
    })),
  ];
  return (
    <DropdownMenu items={items}>
      <button type="button" className="dd-icon" aria-label="排序作品" aria-pressed={isCustomSort || undefined} title={sortSummary}>
        <ArrowsDownUp size={14} />
      </button>
    </DropdownMenu>
  );
}

export function ProjectSidebar({
  count, theme, onToggleTheme, onSettings, onTasks, decisions, activeTasks, onOpenPalette,
  onCreate, onStart, startActive, onManageCategories, sort = DEFAULT_VAULT_SORT, onSortChange, children,
}: SidebarNavigation & Partial<SortControls> & {
  count: number;
  onCreate: () => void;
  onStart?: () => void;
  startActive?: boolean;
  onManageCategories?: () => void;
  children: ReactNode;
}) {
  const shortcuts = useShortcuts();
  return (
    <aside className={styles.sidebar} aria-label="作品导航">
      <div className={styles.brand}>
        <BrandMark size={16} />{BRAND_EN}
        <IconButton title={shortcuts.hint('打开命令面板', 'palette')} onClick={onOpenPalette}><MagnifyingGlass size={16} /></IconButton>
      </div>
      <div className={styles.actions}>
        <button aria-label={onStart ? '新建作品，输入灵感' : '新建作品'} aria-current={startActive}
          onClick={onStart ?? onCreate}><Plus size={16} />新建作品</button>
        <button aria-label="后台任务中心" onClick={onTasks}>
          <Clock size={16} />后台任务
          {decisions > 0 ? <span className={styles.badge} data-tone="pending">待拍板 {decisions}</span>
            : activeTasks > 0 && <span className={styles.badge}>{activeTasks}</span>}
        </button>
      </div>
      <div className={styles.catalog}>
        <div className={tree.catalogHead}>
          <h2>作品<span>{count}</span></h2>
          <div className={tree.catalogActions}>
            {onSortChange && <SortMenu sort={sort} onSortChange={onSortChange} />}
            {onManageCategories && <IconButton title="管理分类" onClick={() => onManageCategories()}><Tag size={14} /></IconButton>}
          </div>
        </div>
        {children}
      </div>
      <div className={styles.foot}>
        <button onClick={onToggleTheme}>
          {theme === 'daylight' ? <><Moon size={16} />深色模式</> : <><Sun size={16} />浅色模式</>}
        </button>
        <IconButton title="设置" onClick={onSettings}><GearSix size={16} /></IconButton>
      </div>
    </aside>
  );
}

export function DesktopStatus({ agents, checking, onOpenPalette, children }: {
  agents: AgentInfo[];
  checking?: boolean;
  onOpenPalette: () => void;
  children: ReactNode;
}) {
  const shortcuts = useShortcuts();
  return (
    <footer className={styles.status}>
      {checking ? <span>正在检测本机助手…</span> : agents.filter(a => a.available).map(a => (
        <span key={a.id} title={a.version}><i />{a.name} 已就绪</span>
      ))}
      {children}
      <button onClick={onOpenPalette}><kbd>{shortcuts.label('palette')}</kbd> 命令</button>
    </footer>
  );
}
