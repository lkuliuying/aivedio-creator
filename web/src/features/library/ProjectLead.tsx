import { useState, type ReactNode } from 'react';
import { Menu } from '@base-ui/react/menu';
import {
  ArrowRight, ArrowUUpLeft, DotsThree, FilmSlate, FolderOpen, Play, PushPin, SealCheck, SquaresFour, WarningCircle,
} from '@phosphor-icons/react';
import type { Project } from '../../../../shared/desktop.ts';
import { mistShots } from '../../../../shared/mist.ts';
import { poster } from '../../assets/mist/index.ts';
import { DirectorNote } from '../../director/DirectorNote.tsx';
import { currentShot, kinds, type Run } from '../../director/model.ts';
import { time, when } from '../../director/ui.tsx';
import { ContextMenu } from '../../ui/ContextMenu/ContextMenu.tsx';
import menu from '../../ui/ContextMenu/ContextMenu.module.css';
import { timecode } from '../player/timeScale.ts';
import { getProjectStatus } from '../projects/projectStatus.ts';
import { mistFrames, mistSketches, ShotImage, ShotStrip, useShotPreview } from './ShotStrip.tsx';
import type { LibraryTarget } from './resolveLibraryTarget.ts';
import styles from './Library.module.css';

export type Review = (project: Project, versionId?: string, view?: 'desk' | 'board', startAt?: number) => void;
type CardProps = { target: LibraryTarget; onReview: Review; run: Run };

function isMist({ project, version }: LibraryTarget) {
  return project.sample === 'mist' && version === project.versions[0];
}

function noteFor(target: LibraryTarget, preview?: number) {
  const { project, version } = target;
  const frame = preview == null ? undefined : target.shots[preview];
  const mark = project.marks.findLast(m => m.versionId === version?.id && m.text.trim() &&
    (!frame || (m.time >= frame.start && m.time < frame.end)));
  const at = mark?.time ?? frame?.start ?? project.position;
  const { shot, index } = currentShot(project, version, at);
  const title = shot?.title || (mark ? '画面批注' : version?.note ? '制作说明' : '创作简报');
  return {
    title, index: index + 1,
    text: mark?.text || shot?.description || version?.note || project.brief || '打开作品，写下你的第一条导演手记。',
    time: mark || shot ? timecode(at, version?.fps) : undefined,
  };
}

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

/** Keep the whole media surface usable when a local image or video has gone missing. */
function Artwork({ target, excerpt }: { target: LibraryTarget; excerpt?: string }) {
  const { project, version, cover } = target;
  const media = (path: string) => window.studio!.media(project.id, path);
  const image = isMist(target) ? poster : cover && media(cover);
  const video = version?.path && media(version.path);
  const [failedImage, failImage] = useState<string>();
  const [failedVideo, failVideo] = useState<string>();
  if (image && image !== failedImage) return (
    <img src={image} className={isMist(target) ? styles.poster : undefined} alt="" draggable={false} onError={() => failImage(image)} />
  );
  if (video && video !== failedVideo) return (
    <video muted preload="metadata" src={video + '#t=0.2'} onError={() => failVideo(video)} />
  );
  if (excerpt) return <span className={styles.excerpt}><span>{excerpt}</span></span>;
  return <span className={styles.slate} aria-hidden="true"><FilmSlate weight="thin" /></span>;
}

function projectInfo({ project, version, shots }: LibraryTarget) {
  const tracks = version && version.id !== project.selected ? version.tracks ?? [] : project.tracks;
  return [project.title, version?.label, project.brief, project.source,
    [project.versions.length && project.versions.length + ' 版', shots.length && shots.length + ' 镜',
      tracks.length && tracks.length + ' 条混音轨', when(project.updated)].filter(Boolean).join(' · '),
  ].filter(Boolean).join('\n');
}

export function Lead({ artwork, note, status, label, title, meta, actions, onOpen, hint, children, sample }: {
  artwork: ReactNode; note: ReactNode; status: ReactNode; label?: string; title: string; sample?: boolean;
  meta: string[]; actions: ReactNode; onOpen?: () => void; hint?: string; children?: ReactNode;
}) {
  return (
    <section className={styles.lead} aria-label={title}>
      <article className={styles.billboard} title={hint}>
        {artwork}
        <div className={styles.credits}>
          <div className={styles.eyebrow}>
            {status}
            {label && <span className={styles.version} title={label}>{label}</span>}
            {sample && <span className={styles.version}>示例</span>}
          </div>
          <h2 className={styles.title} data-long={title.length > 7}>
            {onOpen ? <button className="dd-tile" onClick={onOpen}>{title}</button> : title}
          </h2>
          <div className={styles.metadata}>{meta.map((part) => <span key={part}>{part}</span>)}</div>
          <div className={styles.actions}>{actions}</div>
        </div>
      </article>
      {note}
      {children}
    </section>
  );
}

function draftKind(project: Project) {
  return project.kind === 'idea' ? '灵感草稿' : kinds[project.kind];
}

function BriefLead({ target, onReview }: CardProps) {
  const { project, shots } = target;
  const status = getProjectStatus(project);
  const open = () => onReview(project, undefined, 'desk');
  const brief = project.brief.trim() || shots[0]?.description;
  return (
    <article className={styles.brief} title={projectInfo(target)} aria-label={project.title}>
      <div>
        <div className={styles.eyebrow}>{status.tone ? status.label : '最近更新'}<span>/</span>{draftKind(project)}</div>
        <h2 className={styles.title} data-long={project.title.length > 7}>
          <button onClick={open}>{project.title}</button>
        </h2>
        <div className={styles.actions}>
          <button onClick={open}>继续创作<ArrowRight /></button>
          {shots.length > 0 && <button className={styles.secondary} onClick={() => onReview(project, undefined, 'board')}><SquaresFour />分镜总览</button>}
        </div>
      </div>
      <div className={styles.synopsis}>
        <h3><PushPin weight="fill" />创作简报</h3>
        <p>{brief ? '“' + brief + '”' : '打开作品，写下你的第一条导演手记。'}</p>
      </div>
    </article>
  );
}

function FilmLead({ target, onReview, single }: CardProps & { single: boolean }) {
  const { project, version, review, shots } = target;
  const selection = useShotPreview();
  const mist = isMist(target);
  const mistIndex = (id?: string) => mistShots.findIndex(shot => shot.id === id);
  const current = currentShot(project, version, project.position).index;
  const frames = single ? shots.map(shot => ({
    ...shot, image: shot.image ? window.studio!.media(project.id, shot.image) : mist ? mistFrames[mistIndex(shot.id)] : undefined,
  })) : [];
  const preview = selection.index == null ? undefined : frames[selection.index];
  const chosen = selection.selected == null ? undefined : frames[selection.selected];
  const note = noteFor(target, single ? selection.index ?? current : undefined);
  const sketch = mist ? mistSketches[mistIndex(shots[note.index - 1]?.id)] : undefined;
  const status = getProjectStatus(project);
  const open = () => onReview(project, version?.id, 'desk', chosen?.start);
  const meta = [mist ? '动画短片' : kinds[project.kind]];
  if (shots.length) meta.push(shots.length + ' 镜');
  if (version?.duration) meta.push(time(version.duration).slice(0, -3));
  return (
    <Lead
      title={project.title} hint={projectInfo(target)} label={version?.label} meta={meta} sample={!!project.sample}
      artwork={<ShotImage src={preview?.image} className={styles.still}><Artwork target={target} /></ShotImage>}
      note={<DirectorNote {...note} showcase compact sketch={sketch} className={styles.note} />}
      status={<b className={status.tone === 'pending' ? styles.awaiting : undefined}>{status.label}</b>}
      onOpen={open}
      actions={<>
        <button className={styles.primary} onClick={open}>
          <Play weight="fill" />{review ? '审看新稿' : version ? '继续审看' : '继续创作'}
        </button>
        {chosen
          ? <button className={styles.secondary} onClick={() => selection.choose(undefined)}><ArrowUUpLeft />返回海报</button>
          : (version || shots.length > 0) && <button className={styles.secondary} onClick={() => onReview(project, version?.id, 'board')}>
              <SquaresFour />分镜总览
            </button>}
      </>}
    >
      {frames.length > 0 && <ShotStrip label="预览作品分镜" frames={frames} selection={selection} current={current} />}
    </Lead>
  );
}

export function ProjectLead(props: CardProps & { single: boolean }) {
  const { target } = props;
  return (
    <ContextMenu items={projectItems(props)}>
      {target.version || target.cover || isMist(target)
        ? <FilmLead key={target.version?.id} {...props} />
        : <BriefLead {...props} />}
    </ContextMenu>
  );
}

export function ProjectTile(props: CardProps) {
  const { target, onReview } = props;
  const { project, version, shots } = target;
  const status = getProjectStatus(project);
  const items = projectItems(props);
  const draft = !version && !shots.length;
  const Icon = status.tone === 'approved' ? SealCheck : status.tone === 'missing' ? WarningCircle : FilmSlate;
  return (
    <article className={styles.tile}>
      <ContextMenu items={items}>
        <button className={'dd-tile ' + styles.open} onClick={() => onReview(project, version?.id)} title={projectInfo(target)}>
          <span className={styles.cover}>
            <Artwork target={target} excerpt={project.brief.trim()} />
            {!!version?.duration && <time>{time(version.duration).slice(0, -3)}</time>}
          </span>
          <strong><span>{project.title}</span>{project.sample && <em>示例</em>}</strong>
          <small>
            <span>{draft ? draftKind(project) : isMist(target) ? '动画短片' : kinds[project.kind]}
              {shots.length > 0 && ' · ' + shots.length + ' 镜'}</span>
            {(!draft || status.tone) && <span data-tone={status.tone}><Icon size={14} />{status.label}</span>}
          </small>
        </button>
        <Menu.Root>
          <Menu.Trigger aria-label={project.title + ' 的更多操作'} className={styles.more}><DotsThree weight="bold" /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={4} style={{ zIndex: 80 }}>
              <Menu.Popup className={menu.popup}>
                {items.map((item) => (
                  <Menu.Item key={item.id} className={menu.item} onClick={item.onSelect}>
                    {item.icon}{item.label}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </ContextMenu>
    </article>
  );
}
