import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight, Check, ClockCounterClockwise, FileText, FilmStrip, FolderOpen, Lightbulb, MagnifyingGlass,
  Microphone, MusicNotes, Play, Plus, SpeakerHigh, Waveform, X,
} from '@phosphor-icons/react';
import type { Kind, Project } from '../../../shared/desktop.ts';
import { basename, kinds, running, selected, stages } from './model.ts';
import type { Run } from './model.ts';
import { Dialog, Grove, IconButton, Mark, time, when } from './ui.tsx';

const studio = window.studio!;
const starts = {
  music:   [MusicNotes, '选择一首歌', '想讲什么故事？也可以贴入歌词或写下你听到的情绪。'],
  narration: [Microphone, '选择一段旁白录音', '写下旁白的背景、画面想法或逐字稿。'],
  article: [FileText, '文章原文', '粘贴文章或故事，接下来和团队一起改编成剧本。'],
  idea:    [Lightbulb, '创作灵感', '例如，一盏总在深夜亮起的小灯，等到了它的第一位房客。'],
} as const;
type Start = keyof typeof starts;
const choices = Object.keys(starts) as Start[];
const icons = { ...starts, linked: [FolderOpen], video: [FilmStrip] };

function Create({ initial, open, close, run }: {
  initial: Kind; open: (p: Project) => void; close: () => void; run: Run;
}) {
  const [kind, choose] = useState(initial);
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
    const p = await run(() => studio.create({ title: title.trim() || (link ? '' : titleHint), kind, file, brief: brief.trim(), copy: link && copy }));
    lock(false);
    if (p) open(p);
  }
  return <Dialog title={importing ? '打开已有作品' : '新建作品'} close={close} busy={busy}>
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
          {audio ? <Waveform size={26} /> : <FolderOpen size={26} />}
          <span><b>{file ? basename(file) : link ? '选择工程目录' : audio ? info?.[1] : '选择视频文件'}</b>
            <small title={file}>{file || (link ? '选择包含 studio/studio.json 的文件夹' : audio ? '原始录音会作为作品的原声' : '导入本地视频，开始逐帧审片')}</small>
          </span><ArrowRight />
        </button>}
        {link && <>
          <div className="dd-options" role="group" aria-label="选择加入方式">
            {[false, true].map(value => <button key={String(value)} type="button" aria-pressed={copy === value}
              onClick={() => setCopy(value)}>{copy === value && <Check weight="bold"/>}{value ? '复制为新作' : '关联原目录'}</button>)}
          </div>
          <p className="dd-help">{copy ? '将工程复制到独立工作区，修改只保存在新作中。目录外的素材可能需要重新关联。'
            : '保留与原目录的关联。新版本保存在本机工作区，采用和导出不会自动写回原工程。'}</p>
        </>}
        {info && <label>{audio ? '创作要求（可选）' : info[1]}<textarea rows={audio ? 3 : 6}
          placeholder={info[2]} value={brief} onChange={e => write(e.target.value)} autoFocus={!needsFile} /></label>}
        <label>作品名称<input value={title} onChange={e => rename(e.target.value)} placeholder={titleHint || '可根据内容自动填写'} maxLength={100}/></label>
      </fieldset>
      <footer><button type="button" disabled={busy} onClick={close}>取消</button>
        <button className="dd-primary" disabled={!valid || busy}>{busy ? '正在准备…' : importing ? '加入作品库' : '创建作品'}<ArrowRight /></button>
      </footer>
    </form>
  </Dialog>;
}

function Tile({ project: p, open }: { project: Project; open: () => void }) {
  const v = selected(p) ?? p.versions.at(-1);
  const cover = v?.poster ?? v?.shots?.[0]?.image ?? p.shots[0]?.image ?? p.assets.find(a => a.type === 'image')?.path;
  const Icon = icons[p.kind][0];
  const pending = p.versions.filter(v => v.jobId && v.created > (selected(p)?.created ?? 0)).length;
  const status = p.missing?.length ? '缺少素材' : p.jobs.some(running) ? '制作中' :
    pending ? pending + ' 版待审' : stages[p.stage];
  return <button className="dd-tile" onClick={open} title={p.title + (p.source ? '\n' + p.source : '')}>
    <span className={'dd-cover ' + p.kind}>
      {cover ? <img src={studio.media(p.id, cover)} alt="" /> :
        v?.path ? <video muted preload="metadata" src={studio.media(p.id, v.path) + '#t=0.2'} /> :
        <span className="dd-cover-type"><Icon weight="light" size={44}/></span>}
      <span className="dd-play"><Play weight="fill"/></span>
      {!!v?.duration && <time>{time(v.duration).slice(0,-3)}</time>}
      <span className="dd-badge">{status}</span>
    </span>
    <strong>{p.title}</strong>
    <small>{kinds[p.kind]} <i>·</i> {when(p.updated)}{p.tracks.length > 0 && <SpeakerHigh />}</small>
  </button>;
}

export function Library({ projects, tools, open, run }: {
  projects: Project[]; tools: ReactNode; open: (p: Project) => void; run: Run;
}) {
  const [create, setCreate] = useState<Kind>();
  const [search, setSearch] = useState('');
  const [busy, lock] = useState(false);
  const results = projects.filter(p => p.title.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b) => b.updated - a.updated);
  const empty = !projects.length;
  const sample = <button disabled={busy} className="dd-text" onClick={async () => {
    lock(true);
    const p = await run(() => studio.sample());
    lock(false);
    if (p) open(p);
  }}><Play weight="fill" />{busy ? '准备示例…' : '打开示例'}</button>;
  return <>
    <header className="dd-top dd-lobby-top">
      <div className="dd-brand"><Mark />VideoCut <span>试片室</span></div>
      <div className="dd-actions">{tools}</div>
    </header>
    <main className="dd-library">
      <div className={'dd-shelf' + (empty ? ' empty' : '')}>
        <div className="dd-library-title">
          <h1>作品库</h1>
          {!empty && <div className="dd-search"><MagnifyingGlass /><input type="search" aria-label="搜索作品"
            placeholder="搜索作品" value={search} onChange={e => setSearch(e.target.value)}/>
            {search && <IconButton title="清空搜索" onClick={() => setSearch('')}><X /></IconButton>}</div>}
          {!empty && <button onClick={() => setCreate('linked')}><FolderOpen />打开已有作品</button>}
          {!empty && <button className="dd-primary" onClick={() => setCreate('idea')}><Plus weight="bold"/>新建作品</button>}
        </div>
        {empty ? <>
          <section className="dd-hero">
            <Grove />
            <div>
              <h2>从一个想法，到一部片。</h2>
              <p>和你的 AI 制作团队一起，试镜头、听原声、看成片。</p>
              <button className="dd-primary" onClick={() => setCreate('idea')}><Plus weight="bold" />新建作品</button>
              <button onClick={() => setCreate('linked')}><FolderOpen />打开已有作品</button>
            </div>
          </section>
          <div className="dd-section-title"><h2>选择创作起点</h2>{sample}</div>
          <div className="dd-starts">
            {choices.map(key => {
              const [Icon] = starts[key];
              return <button key={key} onClick={() => setCreate(key)}>
                <Icon size={25} weight="duotone" />{kinds[key]}<ArrowRight />
              </button>;
            })}
          </div>
        </> : <>
          <div className="dd-section-title"><h2><ClockCounterClockwise />{search ? '搜索结果' : '最近更新'}</h2>{sample}</div>
          {results.length ? <div className="dd-tiles">{results.map(p => <Tile project={p} key={p.id} open={() => open(p)} />)}</div>
            : <p className="dd-none">没有匹配的作品</p>}
        </>}
      </div>
    </main>
    {create && <Create initial={create} open={open} close={() => setCreate(undefined)} run={run}/>}
  </>;
}
