import type { ReactNode } from 'react';
import { Clock, GearSix, MagnifyingGlass, Moon, Plus, Sun, Tag } from '@phosphor-icons/react';
import { BRAND_EN } from '../../../../shared/brand.ts';
import type { AgentInfo, ThemeId } from '../../../../shared/desktop.ts';
import { BrandMark } from '../../components/BrandMark.tsx';
import { IconButton } from '../../director/ui.tsx';
import { useShortcuts } from '../../lib/shortcuts.ts';
import styles from './Library.module.css';
import tree from './ProjectTree.module.css';

export type NavigationProps = {
  theme: ThemeId;
  onToggleTheme: () => void;
  onSettings: () => void;
  onTasks: () => void;
  decisions: number;
  activeTasks: number;
  onOpenPalette: () => void;
};

export function ProjectSidebar({
  count, theme, onToggleTheme, onSettings, onTasks, decisions, activeTasks, onOpenPalette,
  onCreate, onStart, startActive, onManageCategories, children,
}: NavigationProps & {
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
          {onManageCategories && <IconButton title="管理分类" onClick={() => onManageCategories()}><Tag size={14} /></IconButton>}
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
