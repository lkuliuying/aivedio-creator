import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LayoutGroup } from 'motion/react';
import {
  ArrowRight, Check, ClockCounterClockwise, FileText, FilmStrip, FolderOpen, Lightbulb,
  MagnifyingGlass, Microphone, MusicNotes, Play, Plus, SpeakerHigh, WarningCircle, Waveform, X,
} from '@phosphor-icons/react';
import { BRAND_EN, BRAND_ZH } from '../../../shared/brand.ts';
import type { Kind, Project } from '../../../shared/desktop.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { basename, kinds, running, selected, stages } from './model.ts';
import type { Run } from './model.ts';
import { Dialog, DialogCloseButton, IconButton, Mark, time, when } from './ui.tsx';

const studio = window.studio!;
export const starts = {
  music: [MusicNotes, '选择一首歌', '想讲什么故事？也可以贴入歌词或写下你听到的情绪。', '导入原曲，按节拍与段落编排画面'],
  narration: [Microphone, '选择一段旁白录音', '写下旁白的背景、画面想法或逐字稿。', '以原配音为主轨，同步编排分镜'],
  article: [FileText, '文章原文', '粘贴文章或故事，接下来和团队一起改编成剧本。', '拆解文字稿为镜头清单并试拍样片'],
  idea: [Lightbulb, '创作灵感', '例如，一盏总在深夜亮起的小灯，等到了它的第一位房客。', '从简要构想建立空白工程'],
} as const;
export type Start = keyof typeof starts;
export const choices = Object.keys(starts) as Start[];
export const icons = { ...starts, linked: [FolderOpen], video: [FilmStrip] };
type VaultFilter = 'all' | 'active' | 'approved';

export function Create({ initial, worksRoot, open, close, run }: {
  initial: Kind; worksRoot?: string; open: (p: Project) => void; close: () => void; run: Run;
}) {
  const [kind, choose] = useState<Kind>(initial);
  const [title, rename] = useState('');
  const [brief, write] = useState('');
  const [source, setSource] = useState<Partial<Record<Kind, string>>>({});
  const [saveDir, setSaveDir] = useState<string>();
  const [copy, setCopy] = useState(false);
  const [busy, lock] = useState(false);
  const file = source[kind];
  const link = kind === 'linked';
  const importing = link || kind === 'video';
  const audio = kind === 'music' || kind === 'narration';
  const needsFile = importing || audio;
  const titleHint = link ? '使用工程中的作品名称' : file ? basename(file).replace(/\.[^.]+$/, '') : brief.trim().split(/[。\n！？]/)[0].slice(0, 18);
  const folderLabel = (title.trim() || (link && file ? basename(file) : titleHint) || '未命名作品')
    .replace(/[\\/:*?"<>|]/g, ' ').trim();
  const baseRoot = saveDir || worksRoot || '';
  const savePreview = baseRoot ? `${baseRoot.replace(/[\\/]+$/, '')}\\${folderLabel}` : folderLabel;
  const info = importing ? null : starts[kind as Start];

  async function pick() {
    const path = await run(() => studio.pick(link ? 'folder' : audio ? 'audio' : 'video'));
    if (path) setSource({ ...source, [kind]: path });
  }
  async function pickSaveDir() {
    const dir = await run(() => studio.pickFolder('选择作品保存位置', baseRoot || undefined));
    if (dir) setSaveDir(dir);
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
      ...(saveDir ? { saveDir } : {}),
    }));
    lock(false);
    if (p) open(p);
  }

  return <Dialog
    title={importing ? '打开已有作品' : '新建作品'}
    subtitle={importing ? '接入已有审片工程或本地成片文件' : `选择创作起点，建立新的${BRAND_ZH}工程`}
    close={close}
    busy={busy}>
    <form onSubmit={e => { e.preventDefault(); void create(); }}>
      <fieldset className="dd-form" disabled={busy}>
        <LayoutGroup id="dd-create-tabs">
          <div className="dd-tabs" aria-label="选择创作起点">
            {(importing ? ['linked', 'video'] as const : choices).map(key => {
              const Icon = icons[key][0];
              return <button key={key} type="button" aria-pressed={kind === key} onClick={() => choose(key)}>
                {kind === key && <SlideThumb layoutId="tab" className="dd-slide-tab" />}
                <Icon />{key === 'linked' ? '工程目录' : key === 'video' ? '单个视频' : kinds[key]}
              </button>;
            })}
          </div>
        </LayoutGroup>

        {needsFile && <button type="button" className="dd-picker" onClick={pick}>
          {audio ? <Waveform size={22} /> : <FolderOpen size={22} />}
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

        {(worksRoot || saveDir) && <div className="fc-save-row">
          <span>保存位置</span>
          <div className="fc-save-picker">
            <span className="fc-save-path" title={savePreview}>{savePreview}</span>
            {saveDir && <button type="button" className="dd-text" onClick={() => setSaveDir(undefined)}>默认</button>}
            <button type="button" onClick={() => void pickSaveDir()}>更改</button>
          </div>
        </div>}
      </fieldset>
      <footer>
        <button type="button" className="dd-text" style={{ marginRight: 'auto' }} disabled={busy}
          onClick={() => choose(importing ? 'idea' : 'linked')}>
          {importing ? '改为从零新建' : '改为打开已有工程'}
        </button>
        <DialogCloseButton disabled={busy}>取消</DialogCloseButton>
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
        <span className="dd-cover-type"><Icon weight="regular" size={30} /></span>}
      {!!v?.duration && <time>{time(v.duration).slice(0, -3)}</time>}
      <span className={'dd-badge ' + tone}>
        {working && <span className="dd-live-dot" aria-hidden="true" />}
        {tone === 'approved' && <Check size={11} weight="bold" aria-hidden="true" />}
        {tone === 'missing' && <WarningCircle size={11} weight="fill" aria-hidden="true" />}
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

export function Library({ projects, worksRoot, tools, open, run }: {
  projects: Project[]; worksRoot?: string; tools: ReactNode; open: (p: Project) => void; run: Run;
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

  const sample = <button disabled={busy} className="dd-text" onClick={openSample}>
    <Play weight="fill" />{busy ? '准备示例…' : '载入示例'}
  </button>;

  return <>
    <header className="dd-top dd-lobby-top">
      <div className="dd-brand"><Mark />{BRAND_EN} <span>{BRAND_ZH}</span></div>
      <div className="dd-actions">{tools}</div>
    </header>
    <main className="dd-library">
      <div className={'dd-shelf' + (empty ? ' empty' : '')}>
        <div className="dd-library-title">
          <div className="dd-library-heading">
            <h1>作品库</h1>
            {!empty && <small>{projects.length} 个工程</small>}
          </div>
          {!empty && <div className="dd-search">
            <MagnifyingGlass />
            <input ref={searchInput} type="search" aria-label="搜索作品" placeholder="搜索片名或简介  /"
              value={search} onChange={e => setSearch(e.target.value)} />
            {search && <IconButton title="清空搜索" onClick={() => setSearch('')}><X /></IconButton>}
          </div>}
          {!empty && sample}
          <button onClick={() => setCreate('linked')}><FolderOpen />打开已有工程</button>
          <button className="dd-primary" onClick={() => setCreate('idea')}><Plus weight="bold" />新建作品</button>
        </div>

        {empty ? <div className="dd-empty-desk">
          <section className="dd-empty-lead">
            <div className="dd-empty-copy">
              <h2>当前工作区尚无工程</h2>
              <p>从下方任一起点创建工程，打开本地已有目录，或直接载入内置示例查看完整审片与混音流程。</p>
            </div>
            <div className="dd-empty-actions">
              <button disabled={busy} onClick={openSample}><Play weight="fill" />{busy ? '准备示例…' : '打开示例工程'}</button>
            </div>
          </section>

          <div>
            <div className="dd-section-title">
              <h2>选择创作起点</h2>
              <small>支持代码实时绘制画面与本地音视频混合</small>
            </div>
            <div className="dd-starts">
              {choices.map(key => {
                const [Icon, , , desc] = starts[key];
                return <button key={key} onClick={() => setCreate(key)}>
                  <span className="dd-start-head"><Icon weight="regular" /><b>{kinds[key]}</b></span>
                  <small>{desc}</small>
                </button>;
              })}
            </div>
          </div>

          <div className="dd-empty-foot">
            <span>本地工作区与原工程目录相互隔离，采用与导出不会自动覆写源工程文件。</span>
          </div>
        </div> : <>
          <div className="dd-section-title">
            <h2><ClockCounterClockwise />{search ? '搜索结果' : '最近更新'}</h2>
            <LayoutGroup id="dd-vault-filter">
              <div className="dd-filter-pills" role="group" aria-label="按阶段筛选作品">
                {([
                  ['all', '全部', projects.length],
                  ['active', '进行中', activeCount],
                  ['approved', '已定稿', approvedCount],
                ] as const).map(([key, label, count]) => (
                  <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                    {filter === key && <SlideThumb layoutId="pill" className="dd-slide-pill" />}
                    {label}<span>{count}</span>
                  </button>
                ))}
              </div>
            </LayoutGroup>
          </div>

          {results.length ? <div className="dd-tiles">
            {results.map(p => <Tile project={p} key={p.id} open={() => open(p)} />)}
          </div> : <p className="dd-none">没有匹配当前条件的作品</p>}
        </>}
      </div>
    </main>
    {create && <Create initial={create} worksRoot={worksRoot} open={open} close={() => setCreate(undefined)} run={run} />}
  </>;
}
