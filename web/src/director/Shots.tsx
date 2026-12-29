import { useEffect, useState } from 'react';
import { ChatText, FilmSlate, ListPlus, NotePencil } from '@phosphor-icons/react';
import type { Project, Shot, Version } from '../../../shared/desktop.ts';
import { timelineShots } from '../features/player/timeScale.ts';
import { useFrameQueue } from '../features/player/useFrameQueue.ts';
import type { Pending } from '../features/notebook/direction.ts';
import styles from '../features/storyboard/Board.module.css';
import { currentShot } from './model.ts';
import { Dialog, DialogCloseButton, IconButton, ordinal, time } from './ui.tsx';

const studio = window.studio!;
type Props = {
  project: Project; version?: Version; position: number; board: boolean;
  seek: (t: number) => void; writeShots: (shots: Shot[]) => Promise<Project | undefined>;
  marker?: Pending;
};

const shortTime = (seconds: number) => time(seconds).replace(/\.00$/, '');

export function Shots({ project, version, position, board, seek, writeShots, marker }: Props) {
  const saved = currentShot(project, version, position).shots;
  const [edit, dialog] = useState(false);
  const [title, name] = useState('');
  const [description, describe] = useState('');
  const [duration, length] = useState('5');
  const [target, choose] = useState<number>();
  const total = version?.duration ?? Math.max(0, ...project.assets.filter(a => a.type === 'audio').map(a => a.duration ?? 0));
  const shots = timelineShots(saved, total);
  const index = shots.findIndex((s, i) => s.start <= position && (position < s.end || (i === shots.length - 1 && position === s.end)));
  const strip = useFrameQueue(version && studio.media(project.id, version.path), shots, board);
  const ratio = (version?.width || 16) / (version?.height || 9);
  useEffect(() => {
    if (board) strip.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index, board]);

  function form(i?: number) {
    const item = i == null ? undefined : shots[i];
    name(item?.title ?? '');
    describe(item?.description ?? '');
    length(item ? String(+(item.end - item.start).toFixed(3)) : '5');
    choose(i);
    dialog(true);
  }

  async function save() {
    const start = target == null ? saved.at(-1)?.end ?? 0 : saved[target].start;
    const shot = {
      ...(target == null ? { id: crypto.randomUUID() } : saved[target]),
      title: title.trim(),
      description: description.trim(),
      start,
      end: start + Number(duration),
    };
    const changed = [...saved];
    if (target == null) changed.push(shot);
    else {
      const delta = shot.end - changed[target].end;
      changed[target] = shot;
      for (let i = target + 1; i < changed.length; i++) changed[i] = { ...changed[i], start: changed[i].start + delta, end: changed[i].end + delta };
    }
    if (await writeShots(changed)) dialog(false);
  }

  if (!board) return null;
  const canEdit = !version || version.id === project.selected;
  const marks = project.marks.filter(m => m.versionId === version?.id);

  return <section className={'dd-shots ' + styles.board} aria-label="分镜总览" data-many={shots.length > 4}>
    {shots.length > 0 && <div className={styles.actions}>
      <small>{saved.length ? saved.length + ' 镜' : '时间采样，尚未划分镜头'}</small>
      {canEdit && <button onClick={() => form()}><ListPlus />添加镜头</button>}
    </div>}
    <div className={'dd-strip ' + styles.grid} ref={strip}>
      {shots.map((s, i) => {
        const count = marks.filter(m => m.time >= s.start && m.time < s.end).length;
        const rect = i === index ? marker?.rect : undefined;
        return <div key={s.id} className={styles.card}>
          <button className={'dd-shot-btn ' + styles.shot} onClick={() => seek(s.start)}
            title={s.title + ' · ' + shortTime(s.start) + ' – ' + shortTime(s.end)} aria-label={s.title} aria-current={index === i}>
            <span className={styles.frame}>
              <span className={styles.picture} style={{ aspectRatio: ratio, width: Math.min(100, ratio * 56.25) + '%' }}>
                {s.image ? <img src={studio.media(project.id, s.image)} alt="" /> :
                  version ? <canvas width={Math.round(640 * Math.min(1, ratio))} height={Math.round(640 / Math.max(1, ratio))}
                    data-at={s.start + (s.end - s.start) * .5} /> : <strong>{ordinal(i)}</strong>}
                {rect && <span className="dp-rect" style={{ left: rect.x*100+'%', top: rect.y*100+'%',
                  width: rect.w*100+'%', height: rect.h*100+'%' }} />}
              </span>
              {count > 0 && <span className={styles.count}><ChatText weight="fill" />{String(count).padStart(2, '0')}</span>}
              <time>{s.end - s.start < .05 ? '<0.1' : (s.end - s.start).toFixed(1)} s</time>
            </span>
            <span className={styles.info}>
              {saved.length > 0 && <strong>{ordinal(i)}</strong>}
              <b>{s.title}</b>{s.scale && <small>{s.scale}</small>}
              <time>{shortTime(s.start)} – {shortTime(s.end)}</time>
            </span>
            {s.description && <span className={styles.description} title={s.description}>{s.description}</span>}
          </button>
          {canEdit && saved.length > 0 && <IconButton className={styles.edit} title={'编辑镜头 ' + ordinal(i)}
            onClick={() => form(i)}><NotePencil /></IconButton>}
        </div>;
      })}
    </div>
    {!shots.length && <div className={styles.empty}>
      <FilmSlate size={34} weight="light" />
      <h3>从第一镜开始</h3>
      <p>{canEdit ? '手动添加镜头，或在导演手记中让团队先写一份分镜。' : '当前版本尚未划分镜头。'}</p>
      {canEdit && <button className="dd-primary" onClick={() => form()}><ListPlus />添加镜头</button>}
    </div>}

    {edit && <Dialog title={target == null ? '添加镜头' : '编辑镜头 · ' + ordinal(target)} subtitle="调整分镜时长会自动顺移后续镜头起止时间" close={() => dialog(false)}>
      <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <div className="dd-form">
          <label>镜头名称<input value={title} onChange={e => name(e.target.value)} placeholder="例如：海雾散开 / 守塔人特写" autoFocus required /></label>
          <label>持续时间（秒）<input type="number" min=".01" step="any" required value={duration} onChange={e => length(e.target.value)} /></label>
          <label>动作、构图与声音说明<textarea value={description} onChange={e => describe(e.target.value)} rows={4} placeholder="记录镜头的景别、运镜、主体动作与声音情绪…" /></label>
          <p className="dd-help">修改镜头时长仅更新分镜标记，已生成的视频与音轨长度保持不变。</p>
        </div>
        <footer>
          <DialogCloseButton>取消</DialogCloseButton>
          <button className="dd-primary" disabled={!title.trim()}>保存镜头</button>
        </footer>
      </form>
    </Dialog>}
  </section>;
}
