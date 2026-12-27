import { useEffect, useRef, useState } from 'react';
import { CaretLeft, CaretRight, FilmSlate, ListPlus, NotePencil, SquaresFour } from '@phosphor-icons/react';
import type { Project, Shot, Version } from '../../../shared/desktop.ts';
import { currentShot } from './model.ts';
import { Dialog, IconButton, ordinal, time } from './ui.tsx';

const studio = window.studio!;
type Props = {
  project: Project; version?: Version; position: number; board: boolean;
  seek: (t: number) => void; writeShots: (shots: Shot[]) => Promise<Project | undefined>;
  setBoard: () => void;
};

/** Seek one muted decoder per strip. A feature film should not instantiate a video per shot. */
function useFrames(source: string | undefined, shots: Shot[]) {
  const strip = useRef<HTMLDivElement>(null);
  const key = shots.map(s => [s.start, s.end, s.image].join(',')).join('|');
  useEffect(() => {
    const container = strip.current;
    if (!source || !container) return;
    const frames = Array.from(container.querySelectorAll('canvas'));
    if (!frames.length) return;
    const film = document.createElement('video');
    film.muted = true;
    film.preload = 'auto';
    let drawing: HTMLCanvasElement | undefined;
    const queue = new Set<HTMLCanvasElement>();
    function next() {
      if (drawing || film.readyState < 1) return;
      const frame = queue.values().next().value;
      if (!frame) return;
      drawing = frame;
      queue.delete(frame);
      film.currentTime = Math.min(Number(frame.dataset.at), Math.max(0, film.duration - .04));
    }
    film.onloadedmetadata = next;
    film.onseeked = () => {
      if (!drawing) return;
      const { videoWidth: w, videoHeight: h } = film;
      const factor = Math.min(drawing.width / w, drawing.height / h);
      if (w && h) drawing.getContext('2d')?.drawImage(film, (drawing.width - w * factor) / 2, (drawing.height - h * factor) / 2, w * factor, h * factor);
      observer.unobserve(drawing);
      drawing = undefined;
      next();
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const target = entry.target as HTMLCanvasElement;
        if (entry.isIntersecting && drawing !== target) queue.add(target);
        else queue.delete(target);
      }
      next();
    }, { root: container, rootMargin: '180px' });
    for (const frame of frames) observer.observe(frame);
    film.src = source;
    return () => {
      observer.disconnect();
      film.onseeked = film.onloadedmetadata = null;
      film.removeAttribute('src');
      film.load();
    };
  }, [source, key]);
  return strip;
}

export function Shots({ project, version, position, board, seek, writeShots, setBoard }: Props) {
  const saved = currentShot(project, version, position).shots;
  const [edit, dialog] = useState(false);
  const [title, name] = useState('');
  const [description, describe] = useState('');
  const [duration, length] = useState('5');
  const [target, choose] = useState<number>();
  const total = version?.duration ?? Math.max(0, ...project.assets.filter(a => a.type === 'audio').map(a => a.duration ?? 0));
  const slices = Math.min(8, Math.max(1, Math.ceil(total / 1.5)));
  // These are seek points, never saved as authored shots.
  const shots: Shot[] = saved.length ? saved : total ? Array.from({ length: slices }, (_, i) => ({
    id: 'seek-' + i, start: total * i / slices, end: total * (i + 1) / slices, title: time(total * i / slices),
  })) : [];
  const index = shots.findLastIndex(s => s.start <= position);
  const strip = useFrames(version && studio.media(project.id, version.path), shots);
  const active = shots[index];

  useEffect(() => {
    if (!board) strip.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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

  if (!board && !shots.length) return null;
  const canEdit = !version || version.id === project.selected;
  const totalSavedDuration = saved.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);

  return <section className="dd-shots">
    <div className="dd-shot-top">
      <b>{board ? '分镜总览' : !saved.length ? '快速定位' : active ? ordinal(index) + '  ' + active.title : '分镜'}</b>
      {board && <small>
        {saved.length ? `${saved.length} 镜 · 共 ${totalSavedDuration.toFixed(1)} 秒` : total ? '时间采样，尚未划分镜头' : '尚未划分镜头'}
      </small>}
      {!board && !!saved.length && active && <small>{time(active.start)} – {time(active.end)} · {(active.end - active.start).toFixed(1)}s</small>}
      <div className="dd-actions">
        {board && canEdit && <>
          {!!saved.length && active && <button className="dd-text" onClick={() => form(index)}><NotePencil />编辑当前镜头</button>}
          <button className="dd-primary" onClick={() => form()}><ListPlus weight="bold" />添加镜头</button>
        </>}
        {!board && <>
          <button onClick={setBoard} className="dd-text"><SquaresFour />{saved.length ? '全部分镜' : '规划分镜'}</button>
          <IconButton title="上一镜" disabled={index <= 0} onClick={() => seek(shots[index - 1].start)}><CaretLeft /></IconButton>
          <IconButton title="下一镜" disabled={index >= shots.length - 1} onClick={() => seek(shots[index + 1].start)}><CaretRight /></IconButton>
        </>}
      </div>
    </div>

    <div className="dd-strip" ref={strip}>
      {shots.map((s, i) => <div key={s.id} className="dd-shot-card">
        <button className="dd-shot-btn" onClick={() => seek(s.start)} title={s.title} aria-label={s.title} aria-current={index === i}>
          <span className="dd-shot-image">
            {s.image ? <img src={studio.media(project.id, s.image)} alt="" /> :
              version ? <canvas width={480} height={270} data-at={s.start + (s.end - s.start) * .36} /> :
              <span>{ordinal(i)}</span>}
            {saved.length > 0 && (version || s.image) && <i>{ordinal(i)}</i>}
            {board && saved.length > 0 && <time>{(s.end - s.start).toFixed(1)}s</time>}
          </span>
          {!board && !!saved.length && <span className="dd-shot-detail">
            <b>{s.title}</b>
            <time>{time(s.start)} – {time(s.end)}</time>
          </span>}
          {board && <>
            <b>{s.title}</b>
            <small>{s.description || (saved.length ? time(s.start) + ' – ' + time(s.end) : '点击跳至此处')}</small>
          </>}
        </button>
        {board && canEdit && saved.length > 0 && <IconButton className="dd-shot-edit" title={'编辑镜头 ' + ordinal(i)}
          onClick={e => { e.stopPropagation(); form(i); }}><NotePencil /></IconButton>}
      </div>)}
    </div>

    {!shots.length && <div className="dd-board-empty">
      <FilmSlate size={34} weight="light" />
      <h3>从第一镜开始</h3>
      <p>手动添加镜头规划，或在右侧对话中让 AI 团队先撰写一份完整分镜。</p>
      <button className="dd-primary" onClick={() => form()}><ListPlus weight="bold" />添加镜头</button>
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
          <button type="button" onClick={() => dialog(false)}>取消</button>
          <button className="dd-primary" disabled={!title.trim()}>保存镜头</button>
        </footer>
      </form>
    </Dialog>}
  </section>;
}
