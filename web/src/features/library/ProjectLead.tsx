import { useState } from 'react';
import {
  Check, DotsThree, Folder, FolderOpen, FolderSimple, PencilSimple, Play, Plus, PushPin, PushPinSlash,
  SquaresFour, Trash, WarningCircle,
} from '@phosphor-icons/react';
import { categoryKey, UNCATEGORIZED_LABEL } from '../../../../shared/categories.ts';
import type { Project } from '../../../../shared/desktop.ts';
import { poster } from '../../assets/mist/index.ts';
import { kinds, type Run } from '../../director/model.ts';
import { time, when } from '../../director/ui.tsx';
import { ContextMenu, DropdownMenu, type MenuEntry } from '../../ui/ContextMenu/ContextMenu.tsx';
import { getProjectStatus } from '../projects/projectStatus.ts';
import type { LibraryTarget } from './resolveLibraryTarget.ts';
import styles from './Library.module.css';
import tree from './ProjectTree.module.css';

export type Review = (project: Project, versionId?: string, view?: 'desk' | 'board') => void;
export type ProjectActions = {
  categories: string[];
  onTogglePin: (project: Project) => void;
  onEdit: (project: Project) => void;
  onMoveCategory: (project: Project, category: string) => void;
  onNewCategoryFor: (project: Project) => void;
  onDelete: (project: Project) => void;
};
type CardProps = ProjectActions & { target: LibraryTarget; onReview: Review; run: Run };

function projectItems({
  target: { project, version, shots }, onReview, run, categories, onTogglePin, onEdit, onMoveCategory, onNewCategoryFor, onDelete,
}: CardProps): MenuEntry[] {
  const current = categoryKey(project.category ?? '');
  const moveItems = [...categories, ''].map((category): MenuEntry => {
    const selected = categoryKey(category) === current;
    return {
      id: 'category-' + category, label: category || UNCATEGORIZED_LABEL,
      icon: selected ? <Check size={14} weight="bold" /> : <span className={tree.checkSpace} />,
      onSelect: () => { if (!selected) onMoveCategory(project, category); },
    };
  });
  return [
    { id: 'open', label: '打开作品', icon: <Play size={14} weight="fill" />,
      onSelect: () => onReview(project, version?.id) },
    ...(!version && !shots.length ? [] : [{ id: 'board', label: '分镜总览', icon: <SquaresFour size={14} />,
      onSelect: () => onReview(project, version?.id, 'board') }]),
    { kind: 'separator', id: 'manage' },
    { id: 'pin', label: project.pinned ? '取消置顶' : '置顶作品',
      icon: project.pinned ? <PushPinSlash size={14} /> : <PushPin size={14} />, onSelect: () => onTogglePin(project) },
    { id: 'edit', label: '编辑作品信息…', icon: <PencilSimple size={14} />, onSelect: () => onEdit(project) },
    { kind: 'submenu', id: 'move', label: '移动到分类', icon: <FolderSimple size={14} />, items: [
      ...moveItems,
      { kind: 'separator', id: 'create' },
      { id: 'new-category', label: '新建分类…', icon: <Plus size={14} />, onSelect: () => onNewCategoryFor(project) },
    ] },
    { id: 'reveal', label: '在资源管理器中查看', icon: <FolderOpen size={14} />,
      onSelect: () => void run(() => window.studio!.reveal(project.id)) },
    { kind: 'separator', id: 'remove' },
    { id: 'delete', label: '删除作品…', icon: <Trash size={14} />, danger: true, onSelect: () => onDelete(project) },
  ];
}

function PinButton({ project, onTogglePin }: { project: Project; onTogglePin: ProjectActions['onTogglePin'] }) {
  return (
    <button type="button" className={styles.pinBtn}
      aria-label={project.pinned ? `取消置顶 ${project.title}` : `置顶 ${project.title}`}
      aria-pressed={!!project.pinned} title={project.pinned ? '取消置顶' : '置顶作品'}
      onClick={() => onTogglePin(project)}>
      <PushPin size={12} weight={project.pinned ? 'fill' : 'regular'} aria-hidden="true" />
    </button>
  );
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
        <button type="button" className={styles.project} aria-current={active ? 'true' : undefined}
          onClick={open} aria-label={project.title} title={project.title}>
          <Folder size={16} /><span className={styles.ellipsis}>{project.title}</span>
        </button>
        <PinButton project={project} onTogglePin={props.onTogglePin} />
        <Status project={project} compact />
        <DropdownMenu items={items}>
          <button type="button" aria-label={project.title + ' 的更多操作'} className={styles.more}>
            <DotsThree size={16} weight="bold" />
          </button>
        </DropdownMenu>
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
      <div className={'dd-tile ' + styles.tile} title={[project.title, meta, when(project.updated)].join('\n')}>
        <Thumbnail target={target} />
        <span className={styles.info}>
          <span className={styles.title}>
            <button type="button" className={styles.tileOpen} onClick={() => onReview(project, version?.id)}>
              <b className={styles.ellipsis}>{project.title}</b>
            </button>
            <PinButton project={project} onTogglePin={props.onTogglePin} />
            <Status project={project} />
          </span>
          <small className={tree.meta}>
            {project.category && <span className={tree.category} title={project.category}>{project.category}</span>}
            <span className={styles.ellipsis}>{meta}</span>
          </small>
        </span>
      </div>
    </ContextMenu>
  );
}
