import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight, Check, ClockCounterClockwise, FileText, FilmStrip, FolderOpen, Lightbulb,
  MagnifyingGlass, Microphone, MusicNotes, Play, Plus, SpeakerHigh, Waveform, X,
} from '@phosphor-icons/react';
import type { Kind, Project } from '../../../shared/desktop.ts';
import { basename, kinds, running, selected, stages } from './model.ts';
import type { Run } from './model.ts';
import { Dialog, IconButton, Mark, ScreeningRoomArt, time, when } from './ui.tsx';

const studio = window.studio!;
const starts = {
  music: [MusicNotes, '选择一首歌', '想讲什么故事？也可以贴入歌词或写下你听到的情绪。', '导入原曲，按节拍与情绪编排 MV 画面'],
  narration: [Microphone, '选择一段旁白录音', '写下旁白的背景、画面想法或逐字稿。', '保留原始配音，由团队设计同步视觉叙事'],
  article: [FileText, '文章原文', '粘贴文章或故事，接下来和团队一起改编成剧本。', '粘贴文字稿，拆解镜头语言并试拍样片'],
  idea: [Lightbulb, '创作灵感', '例如，一盏总在深夜亮起的小灯，等到了它的第一位房客。', '一句话起稿，与 AI 班底从零推演短片'],
} as const;
type Start = keyof typeof starts;
const choices = Object.keys(starts) as Start[];
const icons = { ...starts, linked: [FolderOpen], video: [FilmStrip] };
type VaultFilter = 'all' | 'active' | 'approved';

function Create({ initial, open, close, run }: {
  initial: Kind; open: (p: Project) => void; close: () => void; run: Run;
}) {
  const [kind, choose] = useState<Kind>(initial);
  const [title, rename] = useState('');
  const [brief, write] = useState('');
  const [source, setSource] = useState<Partial<Record<Kind, string>>>({});
  const [copy, setCopy] = useState(false);
  const [busy, lock] = useState(false);
  const file = source[kind];
  const link = kind === 'linked';
  const importing = link || kind === 'video';
  const audio = kind === 'music' || kind === 'narration';
  const needsFile = importing || audio;
  const titleHint = link ? '使用工程中的作品名称' : file ? basename(file).replace(/\.[^.]+$/, '') : brief.trim().split(/[。\n！？]/)[0].slice(0, 18);
  const info = importing ? null : starts[kind as Start];

  async function pick() {
    const path = await run(() => studio.pick(link ? 'folder' : audio ? 'audio' : 'video'));
    if (path) setSource({ ...source, [kind]: path });
  }
  const valid = (needsFile ? !!file : !!brief.trim()) && !!(title.trim() || titleHint);
  async function create() {
    if (!valid || busy) return;
    lock(true);
    const p = await run(() => studio.create({
      title: title.trim() || (link ? '' : titleHint),
      kind,
      file,
      brief: brief.trim(),
      copy: link && copy,
    }));
    lock(false);
    if (p) open(p);
  }

  return <Dialog
    title={importing ? '打开已有作品' : '新建作品'}
    subtitle={importing ? '接入已有审片工程或本地成片文件' : '选择创作起点，建立新的试片室工程'}
    close={close}
    busy={busy}>
    <form onSubmit={e => { e.preventDefault(); void create(); }}>
      <fieldset className="dd-form" disabled={busy}>
        <div className="dd-tabs" aria-label="选择创作起点">
          {(importing ? ['linked', 'video'] as const : choices).map(key => {
            const Icon = icons[key][0];
            return <button key={key} type="button" aria-pressed={kind === key} onClick={() => choose(key)}>
              <Icon />{key === 'linked' ? '工程目录' : key === 'video' ? '单个视频' : kinds[key]}
            </button>;
          })}
        </div>

        {needsFile && <button type="button" className="dd-picker" onClick={pick}>
          {audio ? <Waveform size={24} /> : <FolderOpen size={24} />}
          <span>
            <b>{file ? basename(file) : link ? '选择工程目录' : audio ? info?.[1] : '选择视频文件'}</b>
            <small title={file}>{file || (link ? '选择包含 studio/studio.json 的文件夹' : audio ? '原始录音将作为作品主音轨' : '导入本地视频，开始逐帧审片与混音')}</small>
          </span>
          <ArrowRight />
        </button>}

        {link && <div className="dd-import-modes" role="group" aria-label="选择加入方式">
          <button type="button" aria-pressed={!copy} onClick={() => setCopy(false)}>
            <b>{!copy && <Check weight="bold" />}关联原目录</b>
            <small>新版本保存在本机工作区，采用和导出不会自动写回原工程。</small>
          </button>
          <button type="button" aria-pressed={copy} onClick={() => setCopy(true)}>
            <b>{copy && <Check weight="bold" />}复制为新作</b>
            <small>复制到独立工作区自由实验，修改完全不影响原目录。</small>
          </button>
        </div>}

        {info && <label>{audio ? '创作要求（可选）' : info[1]}<textarea rows={audio ? 3 : 5}
          placeholder={info[2]} value={brief} onChange={e => write(e.target.value)} autoFocus={!needsFile} /></label>}

        <label>作品名称
          <input value={title} onChange={e => rename(e.target.value)} placeholder={titleHint || '可根据内容自动填写'} maxLength={100} />
        </label>
      </fieldset>
      <footer>
        <button type="button" className="dd-text" style={{ marginRight: 'auto' }} disabled={busy}
          onClick={() => choose(importing ? 'idea' : 'linked')}>
          {importing ? '改为从零新建' : '改为打开已有工程'}
        </button>
        <button type="button" disabled={busy} onClick={close}>取消</button>
        <button className="dd-primary" disabled={!valid || busy}>
          {busy ? '正在准备…' : importing ? '加入作品库' : '创建作品'}<ArrowRight />
        </button>
      </footer>
    </form>
  </Dialog>;
}

function Tile({ project: p, open }: { project: Project; open: () => void }) {
  const v = selected(p) ?? p.versions.at(-1);
  const cover = v?.poster ?? v?.shots?.[0]?.image ?? p.shots[0]?.image ?? p.assets.find(a => a.type === 'image')?.path;
  const Icon = icons[p.kind][0];
  const pending = p.versions.filter(item => item.jobId && item.created > (selected(p)?.created ?? 0)).length;
  const working = p.jobs.some(running);
  const status = p.missing?.length ? '缺少素材' : working ? '制作中' :
    pending ? pending + ' 版待审' : stages[p.stage];
  const tone = p.missing?.length ? 'missing' : working ? 'working' :
    pending ? 'pending' : p.stage === 'approved' ? 'approved' : '';

  return <button className="dd-tile" onClick={open} title={p.title + (p.source ? '\n' + p.source : '')}>
    <span className={'dd-cover ' + p.kind}>
      {cover ? <img src={studio.media(p.id, cover)} alt="" /> :
        v?.path ? <video muted preload="metadata" src={studio.media(p.id, v.path) + '#t=0.2'} /> :
        <span className="dd-cover-type"><Icon weight="light" size={40} /></span>}
      <span className="dd-play"><Play weight="fill" size={18} /></span>
      {!!v?.duration && <time>{time(v.duration).slice(0, -3)}</time>}
      <span className={'dd-badge ' + tone}>
        {working && <span className="dd-live-dot" aria-hidden="true" />}
        {status}
      </span>
    </span>
    <strong className="dd-tile-title">{p.title}</strong>
    <small className="dd-tile-meta">
      <span>{kinds[p.kind]}</span>
      <i>·</i>
      <span>{when(p.updated)}</span>
      {p.tracks.length > 0 && <span title={'含 ' + p.tracks.length + ' 条混音轨'} style={{ display: 'inline-flex' }}><SpeakerHigh /></span>}
      {(p.versions.length > 0 || p.shots.length > 0) && <span className="dd-tile-counts">
        {p.versions.length > 0 ? p.versions.length + '版' : ''}
        {p.versions.length > 0 && p.shots.length > 0 ? ' · ' : ''}
        {p.shots.length > 0 ? p.shots.length + '镜' : ''}
      </span>}
    </small>
  </button>;
}

export function Library({ projects, tools, open, run }: {
  projects: Project[]; tools: ReactNode; open: (p: Project) => void; run: Run;
}) {
  const [create, setCreate] = useState<Kind>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<VaultFilter>('all');
  const [busy, lock] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') ||
        (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]')) return;
      if (searchInput.current) { e.preventDefault(); searchInput.current.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const empty = !projects.length;
  const activeCount = projects.filter(p => p.jobs.some(running) || p.stage !== 'approved').length;
  const approvedCount = projects.filter(p => p.stage === 'approved').length;
  const results = projects
    .filter(p => {
      if (filter === 'active' && !p.jobs.some(running) && p.stage === 'approved') return false;
      if (filter === 'approved' && p.stage !== 'approved') return false;
      const q = search.trim().toLowerCase();
      return !q || p.title.toLowerCase().includes(q) || p.brief.toLowerCase().includes(q);
    })
    .sort((a, b) => b.updated - a.updated);

  const openSample = async () => {
    lock(true);
    const p = await run(() => studio.sample());
    lock(false);
    if (p) open(p);
  };

  const sample = <button disabled={busy} className="dd-text dd-sample-trigger" onClick={openSample}>
    <Play weight="fill" />{busy ? '准备示例…' : '打开示例'}
  </button>;

  return <>
    <header className="dd-top dd-lobby-top">
      <div className="dd-brand"><Mark />VideoCut <span>试片室</span></div>
      <div className="dd-actions">{tools}</div>
    </header>
    <main className="dd-library">
      <div className={'dd-shelf' + (empty ? ' empty' : '')}>
        <div className="dd-library-title">
          <div className="dd-library-heading">
            <h1>作品库</h1>
            {!empty && <small>{projects.length} 部作品</small>}
          </div>
          {!empty && <div className="dd-search">
            <MagnifyingGlass />
            <input ref={searchInput} type="search" aria-label="搜索作品" placeholder="搜索片名或简介  /"
              value={search} onChange={e => setSearch(e.target.value)} />
            {search && <IconButton title="清空搜索" onClick={() => setSearch('')}><X /></IconButton>}
          </div>}
          {!empty && <button onClick={() => setCreate('linked')}><FolderOpen />打开已有作品</button>}
          {!empty && <button className="dd-primary" onClick={() => setCreate('idea')}><Plus weight="bold" />新建作品</button>}
        </div>

        {empty ? <>
          <section className="dd-hero">
            <ScreeningRoomArt />
            <div className="dd-hero-content">
              <span className="dd-eyebrow">Screening Room · AI Film Desk</span>
              <h2>从一个想法，到一部片。</h2>
              <p>你是导演，AI 是制作班底。在这里构思分镜、逐帧审片、框选批注、对照版本与混音定稿。</p>
              <div className="dd-hero-actions">
                <button className="dd-primary" onClick={() => setCreate('idea')}><Plus weight="bold" />新建作品</button>
                <button onClick={() => setCreate('linked')}><FolderOpen />打开已有作品</button>
                {sample}
              </div>
            </div>
          </section>
          <div className="dd-section-title"><h2>选择创作起点</h2><small>四类入口均支持代码绘制画面与混合素材</small></div>
          <div className="dd-starts">
            {choices.map(key => {
              const [Icon, , , desc] = starts[key];
              return <button key={key} onClick={() => setCreate(key)}>
                <div className="dd-start-top">
                  <span className="dd-start-icon"><Icon size={20} weight="duotone" /></span>
                  <ArrowRight className="dd-start-arrow" />
                </div>
                <div className="dd-start-copy">
                  <b>{kinds[key]}</b>
                  <small>{desc}</small>
                </div>
              </button>;
            })}
          </div>
        </> : <>
          <div className="dd-quick-bar" aria-label="快捷创作入口">
            <span className="dd-quick-label">快速开始</span>
            {choices.map(key => {
              const [Icon] = starts[key];
              return <button key={key} className="dd-quick-chip" onClick={() => setCreate(key)}>
                <Icon weight="duotone" />{kinds[key]}
              </button>;
            })}
            {sample}
          </div>

          <div className="dd-section-title">
            <h2><ClockCounterClockwise />{search ? '搜索结果' : '最近更新'}</h2>
            <div className="dd-filter-pills" role="group" aria-label="按阶段筛选作品">
              {([
                ['all', '全部', projects.length],
                ['active', '制作与审片中', activeCount],
                ['approved', '已定稿', approvedCount],
              ] as const).map(([key, label, count]) => (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {label}<span>{count}</span>
                </button>
              ))}
            </div>
          </div>

          {results.length ? <div className="dd-tiles">
            {results.map(p => <Tile project={p} key={p.id} open={() => open(p)} />)}
          </div> : <p className="dd-none">没有匹配当前条件的作品</p>}
        </>}
      </div>
    </main>
    {create && <Create initial={create} open={open} close={() => setCreate(undefined)} run={run} />}
  </>;
}
