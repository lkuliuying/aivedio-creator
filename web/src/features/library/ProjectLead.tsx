import { useState } from 'react';
import { Menu } from '@base-ui/react/menu';
import {
  Check, DotsThree, Folder, FolderOpen, Play, SquaresFour, WarningCircle,
} from '@phosphor-icons/react';
import type { Project } from '../../../../shared/desktop.ts';
import { poster } from '../../assets/mist/index.ts';
import { kinds, type Run } from '../../director/model.ts';
import { time, when } from '../../director/ui.tsx';
import { ContextMenu } from '../../ui/ContextMenu/ContextMenu.tsx';
import menu from '../../ui/ContextMenu/ContextMenu.module.css';
import { getProjectStatus } from '../projects/projectStatus.ts';
import type { LibraryTarget } from './resolveLibraryTarget.ts';
import styles from './Library.module.css';

export type Review = (project: Project, versionId?: string, view?: 'desk' | 'board') => void;
type CardProps = { target: LibraryTarget; onReview: Review; run: Run };

function projectItems({ target: { project, version, shots }, onReview, run }: CardProps) {
  return [
    { id: 'open', label: '打开作品', icon: <Play size={14} weight="fill" />,
      onSelect: () => onReview(project, version?.id) },
    ...(!version && !shots.length ? [] : [{ id: 'board', label: '分镜总览', icon: <SquaresFour size={14} />,
      onSelect: () => onReview(project, version?.id, 'board') }]),
    { id: 'reveal', label: '在资源管理器中查看', icon: <FolderOpen size={14} />,
      onSelect: () => void run(() => window.studio!.reveal(project.id)) },
  ];
}

function Status({ project, compact }: { project: Project; compact?: boolean }) {
  const { tone, label, shortLabel } = getProjectStatus(project);
  if (!tone) return null;
  return (
    <span className={styles.badge} data-tone={tone}>
      {tone === 'approved' ? <Check weight="bold" size={12} /> :
        tone === 'missing' ? <WarningCircle size={12} /> : <i />}
      {compact ? tone === 'pending' ? '待审' : shortLabel : label}
    </span>
  );
}

export function ProjectRow(props: CardProps & {
  active?: 'desk' | 'board' | 'compare';
  onCompare?: () => void;
}) {
  const { target, onReview, active, onCompare } = props;
  const { project, version, shots } = target;
  const items = projectItems(props);
  const open = () => onReview(project, version?.id);
  return (
    <ContextMenu items={items}>
      <div className={styles.row} data-active={active}>
        <button className={styles.project} aria-current={active ? "true" : undefined} onClick={open} aria-label={project.title} title={project.title}>
          <Folder size={16} /><span className={styles.ellipsis}>{project.title}</span><Status project={project} compact />
        </button>
        <Menu.Root>
          <Menu.Trigger aria-label={project.title + ' 的更多操作'} className={styles.more}><DotsThree size={16} weight="bold" /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={4} style={{ zIndex: 80 }}>
              <Menu.Popup className={menu.popup}>
                {items.map(item => (
                  <Menu.Item key={item.id} className={menu.item} onClick={item.onSelect}>
                    {item.icon}{item.label}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      {version && (
        <button className={styles.sub} aria-current={active === 'desk'} onClick={() => onReview(project, version.id, 'desk')}>
          <span className={styles.ellipsis}>{version.label}</span>
          {!!version.duration && <small>{time(version.duration).slice(0, -3)}</small>}
        </button>
      )}
      {shots.length > 0 && (
        <button className={styles.sub} aria-current={active === 'board'} onClick={() => onReview(project, version?.id, 'board')}>
          分镜总览<small>{shots.length} 镜</small>
        </button>
      )}
      {onCompare && (
        <button className={styles.sub} aria-current={active === 'compare'} onClick={onCompare}>
          A/B 同声对照<small>{project.versions.length} 版</small>
        </button>
      )}
      {!version && !shots.length && project.brief.trim() && (
        <button className={styles.sub} onClick={open} title={project.brief}>
          <span className={styles.ellipsis}>{project.brief}</span>
        </button>
      )}
    </ContextMenu>
  );
}

function Thumbnail({ target }: { target: LibraryTarget }) {
  const { project, version, cover } = target;
  const [failed, setFailed] = useState<string>();
  const src = project.sample === 'mist' && version === project.versions[0] ? poster
    : cover && window.studio!.media(project.id, cover);
  if (!src || failed === src) return null;
  return <img className={styles.thumb} src={src} alt="" draggable={false} onError={() => setFailed(src)} />;
}

export function ProjectTile(props: CardProps) {
  const { target, onReview } = props;
  const { project, version, shots } = target;
  const kind = project.kind === 'idea' ? '灵感草稿' : kinds[project.kind];
  const brief = project.brief.trim();
  const meta = [
    version?.label || kind,
    shots.length > 0 && shots.length + ' 镜',
    version?.duration && time(version.duration).slice(0, -3),
    version?.fps && Number(version.fps.toFixed(2)) + ' FPS',
    !version && !shots.length && brief && '“' + brief + '”',
  ].filter(Boolean).join(' · ');

  return (
    <ContextMenu items={projectItems(props)}>
      <button className={'dd-tile ' + styles.tile} onClick={() => onReview(project, version?.id)}
        title={[project.title, meta, when(project.updated)].join('\n')}>
        <Thumbnail target={target} />
        <span className={styles.info}>
          <span className={styles.title}>
            <b className={styles.ellipsis}>{project.title}</b>
            <Status project={project} />
          </span>
          <small className={styles.ellipsis}>{meta}</small>
        </span>
      </button>
    </ContextMenu>
  );
}
