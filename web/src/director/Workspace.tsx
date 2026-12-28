import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  ArrowsOutSimple, CaretDown, CaretLeft, ChatTeardropText, Check, Export, FilmSlate,
  SidebarSimple, SlidersHorizontal, SquaresFour, UsersThree, WarningCircle,
} from '@phosphor-icons/react';
import { ATTACHMENT_LIMITS, MAX_ATTACHMENTS, type AgentInfo, type AppSettings, type AttachmentRef, type AttachmentType, type Job, type Kind, type Mark as Annotation, type Project, type Version } from '../../../shared/desktop.ts';
import { INLINE_REVEAL_VARIANTS, PANEL_VARIANTS } from '../lib/motion.ts';
import { SlideThumb, TabUnderline } from '../lib/motionUi.tsx';
import { AudioPanel } from './AudioPanel.tsx';
import { Conversation, type Draft, type Pending } from './Conversation.tsx';
import { choices, icons, starts } from './Library.tsx';
import { adopt, currentShot, kinds, running, selected, sessionFor, stages, type Common } from './model.ts';
import { Player, type PlayerHandle } from './Player.tsx';
import { ExportDialog, ProjectDialog, SyncDialog, TeamPanel, Versions } from './Production.tsx';
import { Shots } from './Shots.tsx';
import { IconButton, Mark, time } from './ui.tsx';
import './workspace.css';

const studio = window.studio!;
const layouts = {
  desk: [ChatTeardropText, '画面与对话'],
  board: [SquaresFour, '分镜总览'],
  cinema: [ArrowsOutSimple, '沉浸放映'],
} as const;
const panels = {
  chat: [ChatTeardropText, '对话'],
  versions: [FilmSlate, '版本'],
  audio: [SlidersHorizontal, '声音'],
  team: [UsersThree, '团队'],
} as const;
type Panel = keyof typeof panels;
type View = keyof typeof layouts;
const MIME_EXT_FALLBACK: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};
function validateFileBeforeRead(file: File): string | null {
  const name = file.name || 'clipboard.png';
  const dot = name.lastIndexOf('.');
  let ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  if (!ext && file.type) ext = MIME_EXT_FALLBACK[file.type.split(';')[0].trim().toLowerCase()] ?? '';
  for (const [type, spec] of Object.entries(ATTACHMENT_LIMITS) as [AttachmentType, (typeof ATTACHMENT_LIMITS)[AttachmentType]][]) {
    if (spec.exts.includes(ext)) {
      if (type !== 'text' && file.size === 0) return `${spec.label}附件为空文件：${name}`;
      if (file.size > spec.maxBytes) {
        return `${spec.label}附件「${name}」超过上限（最大 ${Math.round(spec.maxBytes / (1024 * 1024))} MB）`;
      }
      return null;
    }
  }
  return `不支持的附件格式：${ext || name}`;
}

type Props = Common & {
  projects: Project[];
  settings: AppSettings;
  selectProject: (p: Project) => void;
  createWork: (kind: Kind) => void;
  tools: ReactNode; agents: AgentInfo[]; checkingAgents?: boolean; focus?: Job; leave: () => void; tasks: () => void;
  onNotice?: (text: string) => void;
};

export function Workspace(props: Props) {
  const { project: p, projects, settings, selectProject, createWork, agents, checkingAgents, focus, patch, run, leave, tools, tasks, onNotice } = props;
  const [view, setView] = useState<View>('desk');
  const [tab, select] = useState<Panel>('chat');
  const [hidden, hide] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [idle, setIdle] = useState(false);
  const [modal, show] = useState<'info' | 'sync' | 'export'>();
  const [watchId, setWatch] = useState<string>();
  const [compareId, setCompare] = useState<string>();
  const [pos, setPosition] = useState(p.position);
  const [busy, lock] = useState(false);
  const [stagingCount, setStagingCount] = useState(0);
  const [draft, compose] = useState<Draft>({ text: '', targets: [p.team[0]?.agent ?? 'codex'], attachments: [] });
  const [pin, mark] = useState<Pending>();
  const [storyTime, setStoryTime] = useState<number>();
  const player = useRef<PlayerHandle>(null);
  const location = useRef(p.position);
  const saved = useRef(p.position);
  const timer = useRef(0);
  const previousView = useRef<View>('desk');
  const version = p.versions.find(v => v.id === watchId) ?? selected(p) ?? p.versions[0];
  const compare = p.versions.find(v => v.id === compareId && v.id !== version?.id);
  const board = view === 'board';
  const cinema = view === 'cinema';
  const position = storyTime ?? pos;
  const { shot } = currentShot(p, version, position);
  const common = { project: p, patch, run, update: props.update };
  const newlyReturned = p.versions.filter(v => v.jobId && v.id !== version?.id && v.created > (selected(p)?.created ?? 0)).length;
  const change = (next: Partial<Draft>) => compose(prev => ({ ...prev, ...next }));
  const close = () => show(undefined);
  const savePosition = useEffectEvent(() => {
    clearTimeout(timer.current);
    if (Math.abs(saved.current - location.current) < .001) return;
    saved.current = location.current;
    void patch({ position: location.current });
  });
  useEffect(() => {
    window.addEventListener('pagehide', savePosition);
    return () => { window.removeEventListener('pagehide', savePosition); savePosition(); };
  }, []);
  function move(t: number, playing: boolean) {
    setPosition(t);
    location.current = t;
    if (playing) setStoryTime(undefined);
    clearTimeout(timer.current);
    if (!playing) timer.current = window.setTimeout(savePosition, 250);
    else if (Math.abs(t - saved.current) > 5) savePosition();
  }

  function layout(next: View) {
    if (next === 'cinema' && !cinema) previousView.current = view;
    if (next === 'desk') hide(false);
    if (next !== 'cinema') setIdle(false);
    setView(next);
  }
  function panel(next: Panel) {
    if (cinema) layout('desk');
    hide(false);
    select(next);
  }
  function watch(v: Version) {
    if (compareId === v.id) setCompare(version?.id);
    setWatch(v.id);
    setStoryTime(undefined);
    mark(undefined);
  }
  async function choose(v: Version) {
    const values = adopt(v, player.current?.time() ?? pos);
    if (p.stage === 'approved') values.stage = 'film';
    if (await patch(values)) {
      watch(v);
      setCompare(undefined);
      mark(undefined);
    }
  }
  function goto(m: Annotation) {
    setWatch(m.versionId);
    setCompare(undefined);
    mark(m);
    setStoryTime(undefined);
    player.current?.seek(m.time);
  }
  function begin(m: Pending) {
    mark(m);
    change({ marker: m });
    panel('chat');
  }
  function resume(j: Job) {
    if (j.agent && p.team.some(t => t.agent === j.agent)) {
      const session = j.type === 'chat' ? j.session : undefined;
      change({
        targets: [j.agent],
        session,
        fresh: !session,
        model: j.model,
        effort: j.effort,
        ...(j.status !== 'done' && { text: j.prompt }),
      });
    }
    panel('chat');
  }
  const focusOn = useEffectEvent((job: Job) => {
    const v = p.versions.find(v => v.id === job.versionId || v.jobId === job.id);
    if (v) { watch(v); panel('versions'); }
    else if (job.agent) resume(job);
  });
  function addAttachments(added: AttachmentRef[]) {
    if (!added.length) return;
    compose(prev => {
      const seen = new Set(prev.attachments.map(a => a.path));
      const merged = [...prev.attachments];
      for (const item of added) {
        if (seen.has(item.path) || merged.length >= MAX_ATTACHMENTS) break;
        seen.add(item.path);
        merged.push(item);
      }
      return { ...prev, attachments: merged };
    });
  }
  async function pickAttachments() {
    setStagingCount(c => c + 1);
    try {
      const picked = await run(() => studio.pickAttachments(p.id));
      if (picked?.length) addAttachments(picked);
    } finally {
      setStagingCount(c => c - 1);
    }
  }
  async function stageFiles(files: File[]) {
    const room = MAX_ATTACHMENTS - draft.attachments.length;
    if (room <= 0) return;
    setStagingCount(c => c + 1);
    try {
      const staged: AttachmentRef[] = [];
      for (const file of files.slice(0, room)) {
        const invalid = validateFileBeforeRead(file);
        if (invalid) {
          await run(() => Promise.reject(new Error(invalid)));
          continue;
        }
        const data = new Uint8Array(await file.arrayBuffer());
        const ref = await run(() => studio.stageAttachment(p.id, {
          name: file.name || 'clipboard.png',
          mime: file.type || undefined,
          data,
        }));
        if (ref) staged.push(ref);
      }
      addAttachments(staged);
    } finally {
      setStagingCount(c => c - 1);
    }
  }
  async function snapshotFrame() {
    if (draft.attachments.length >= MAX_ATTACHMENTS) return;
    setStagingCount(c => c + 1);
    try {
      const snap = await player.current?.snapshot();
      if (!snap) return;
      const ref = await run(() => studio.stageAttachment(p.id, {
        name: snap.name,
        mime: 'image/png',
        data: snap.data,
      }));
      if (ref) addAttachments([ref]);
    } finally {
      setStagingCount(c => c - 1);
    }
  }
  const team = p.team.map(m => m.agent).join(',');
  useEffect(() => {
    if (p.team[0]) change({ targets: [p.team[0].agent], session: undefined, fresh: false, model: undefined, effort: undefined });
  }, [team]);
  useEffect(() => { if (focus) focusOn(focus); }, [focus]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || document.querySelector('dialog[open]') ||
        (event.target as HTMLElement)?.closest('input,select,textarea,[contenteditable=true]')) return;
      if (event.key.toLowerCase() === 'f') layout(cinema ? previousView.current : 'cinema');
      if (event.key.toLowerCase() === 'p' && view === 'desk') hide(old => !old);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [view]);

  async function submit(kind: 'chat' | 'make' | 'save') {
    const prompt = draft.text.trim();
    if (busy || stagingCount > 0 || !prompt) return;
    lock(true);
    try {
      const anchor = draft.marker;
      if (anchor) {
        const note = { ...anchor, text: prompt, id: crypto.randomUUID() };
        if (!await patch({ marks: [...p.marks, note] })) return;
        change({ marker: undefined });
      }
      if (kind === 'save') { change({ text: '' }); return; }
      const range = player.current?.range();
      const start = anchor?.time ?? range?.[0] ?? storyTime ?? player.current?.time() ?? pos;
      const end = anchor?.end ?? (anchor ? undefined : range?.[1] ?? (shot && shot.end > start ? shot.end : undefined));
      const singleTarget = draft.targets.length === 1;
      const results = await Promise.all(draft.targets.map(agent => {
        const session = kind !== 'chat' || draft.fresh || !singleTarget ? undefined :
          draft.session ?? sessionFor(p, agent);
        const defaults = settings.agentDefaults[agent];
        const info = agents.find(a => a.id === agent);
        const model = singleTarget && draft.model !== undefined ? draft.model.trim() : defaults?.model;
        const rawEffort = singleTarget && draft.effort !== undefined ? draft.effort : defaults?.effort;
        const effectiveModelId = (model ?? '').trim() || info?.defaultModel || '';
        const matched = info?.models?.find(m => m.id === effectiveModelId);
        const allowedEfforts = matched?.efforts?.length ? ['default', ...matched.efforts] : undefined;
        const effort = rawEffort && allowedEfforts && !allowedEfforts.includes(rawEffort)
          ? 'default'
          : rawEffort;
        return run(() => studio.start(p.id, {
          type: kind, agent, prompt, session, time: start, end,
          versionId: anchor?.versionId ?? version?.id,
          ...(model !== undefined ? { model } : {}),
          ...(effort !== undefined ? { effort } : {}),
          ...(draft.attachments.length ? { attachments: draft.attachments } : {}),
        }));
      }));
      const failed = draft.targets.filter((_, i) => !results[i]);
      if (!failed.length) change({ text: '', session: undefined, fresh: false, model: undefined, effort: undefined, attachments: [] });
      else change({ targets: failed });
    } finally { lock(false); }
  }

  const isMaster = !!version && version.id === p.selected;
  const stageStatus = compare ? 'A/B 同声对照' : version ? (isMaster ? '已采用 · ' + stages[p.stage] : '预览中') : stages[p.stage];
  const stageTone = compare ? 'compare' : version && !isMaster ? 'preview' : p.stage === 'approved' ? 'approved' : 'master';

  return <div className={'dd-work ' + view + (hidden && !board ? ' folded' : '') + (leftCollapsed && view === 'desk' ? ' left-folded' : '') + (cinema && idle ? ' idle' : '')}>
    <header className="dd-top">
      <div className="dd-breadcrumb">
        <IconButton title="返回作品库" onClick={leave}><CaretLeft weight="bold" /></IconButton>
        <Mark size={18} />
        <button className="dd-text dd-title" onClick={() => show('info')} title={p.title + ' · 作品信息与工程设置'}>
          <b>{p.title}</b>
          <span className={'dd-stage-tag ' + p.stage}>{stages[p.stage]}</span>
          <CaretDown />
        </button>
        {!!p.missing?.length && <IconButton title="查看缺失素材" onClick={() => show('info')}><WarningCircle weight="fill" color="#ef6b6b" /></IconButton>}
      </div>
      <LayoutGroup id="dd-views">
        <nav className="dd-views" aria-label="切换视图">{(Object.keys(layouts) as View[]).map(k => {
          const [Icon, label] = layouts[k];
          return <button key={k} aria-pressed={k === view} onClick={() => layout(k)} title={label + (k === 'cinema' ? '　F' : '')}>
            {k === view && <SlideThumb layoutId="view" className="dd-slide-pill" />}
            <Icon weight={k === view ? 'fill' : 'regular'} /><span>{label}</span>
          </button>;
        })}</nav>
      </LayoutGroup>
      <div className="dd-actions">
        {tools}
        <button className="dd-export" title="导出成片" aria-label="导出" onClick={() => { player.current?.pause(); show('export'); }}>
          <Export weight="bold" /><span>导出</span>
        </button>
      </div>
    </header>

    <main className="dd-desk">
      <aside className="dd-left" aria-label="左侧创作入口与试片工程">
        <div className="dd-left-head">
          {!leftCollapsed && <span>创作入口</span>}
          <IconButton
            title={leftCollapsed ? '展开左侧创作栏' : '收折左侧创作栏'}
            onClick={() => setLeftCollapsed(v => !v)}
          >
            <SidebarSimple />
          </IconButton>
        </div>

        <div className="dd-left-entries">
          {choices.map(key => {
            const [Icon, , , desc] = starts[key];
            return <button
              key={key}
              type="button"
              className="dd-left-entry"
              title={kinds[key] + ' · ' + desc}
              onClick={() => createWork(key)}
            >
              <Icon size={14} />
              {!leftCollapsed && <>
                <b>{kinds[key]}</b>
                <small>{key === 'music' ? 'MV起点' : key === 'narration' ? '旁白起点' : key === 'article' ? '文章起点' : '灵感起点'}</small>
              </>}
            </button>;
          })}
        </div>

        {!leftCollapsed && <>
          <div className="dd-left-head">
            <span>试片工程 ({projects.length})</span>
          </div>
          <div className="dd-left-projects">
            {projects.map(item => {
              const Icon = icons[item.kind][0];
              const pending = item.versions.filter(v => v.jobId && v.created > (selected(item)?.created ?? 0)).length;
              const working = item.jobs.some(running);
              const badge = item.missing?.length ? '缺素材' : working ? '制作中' : pending ? `${pending}待审` : stages[item.stage];
              return <button
                key={item.id}
                type="button"
                className="dd-left-proj"
                aria-current={item.id === p.id ? 'true' : undefined}
                onClick={() => { if (item.id !== p.id) selectProject(item); }}
                title={item.title}
              >
                <div className="dd-left-proj-top">
                  <Icon size={14} />
                  <b>{item.title}</b>
                </div>
                <div className="dd-left-proj-sub">
                  <span>{kinds[item.kind]}</span>
                  <em>{badge}</em>
                </div>
              </button>;
            })}
          </div>
        </>}
      </aside>

      <div className="dd-version-line">
        <button className="dd-text dd-version-trigger" onClick={() => panel('versions')} title="查看和比较版本">
          <b>{version?.label ?? (p.versions.length ? '查看交回版本' : '尚未生成画面')}</b>
          <CaretDown />
        </button>
        <span className={'dd-status-chip ' + stageTone}>
          {stageTone === 'approved' && <Check size={11} weight="bold" aria-hidden="true" />}
          {stageStatus}
        </span>
        {version?.width && version.height ? <span className="dd-current-shot">
          {version.width} × {version.height}{version.fps ? ' · ' + Number(version.fps.toFixed(2)) + ' fps' : ''}
        </span> : null}
        <div className="dd-actions">
          {p.legacy && <button className="dd-text" onClick={() => run(() => studio.legacy(p.id))}>兼容审片</button>}
          {version && version.id !== p.selected && <button className="dd-adopt-inline" onClick={() => choose(version)}>
            <Check weight="bold" />采用此版
          </button>}
          <IconButton title={hidden ? '展开侧栏　P' : '收起侧栏　P'} aria-pressed={!hidden} onClick={() => hide(!hidden)}>
            <SidebarSimple />
          </IconButton>
        </div>
      </div>

      <div className="dd-stage">
        <Player ref={player} project={p} version={version} compare={compare} immersive={cinema} compact={board}
          marker={draft.marker ?? pin} onPosition={move} onMark={begin} onExit={() => layout(previousView.current)} onIdle={setIdle} />
      </div>

      <Shots project={p} version={version} position={position} board={board} setBoard={() => layout('board')}
        writeShots={shots => patch({ shots })} seek={next => {
          if (player.current?.duration()) { setStoryTime(undefined); player.current.seek(next); }
          else setStoryTime(next);
        }} />

      <aside className="dd-rail">
        <LayoutGroup id="dd-panels">
          <nav className="dd-panels" aria-label="创作工具">{(Object.keys(panels) as Panel[]).map(k => {
            const [Icon, label] = panels[k];
            const count = k === 'versions' ? p.versions.length : k === 'audio' ? p.tracks.length : k === 'team' ? p.team.length : 0;
            return <button key={k} aria-pressed={tab === k} onClick={() => panel(k)}>
              <Icon weight={tab === k ? 'fill' : 'regular'} />
              <span>{label}</span>
              {count > 0 && <em className="dd-tab-count">{count}</em>}
              {k === 'versions' && !!newlyReturned && <i title={'有 ' + newlyReturned + ' 个新版本'} />}
              {tab === k && <TabUnderline layoutId="panel-bar" className="dd-tab-underline" />}
            </button>;
          })}</nav>
        </LayoutGroup>

        {tab === 'chat' ? (
          <motion.div key="chat" className="dd-chat-shell" variants={PANEL_VARIANTS} initial="hidden" animate="visible">
            <Conversation
              {...{ project: p, version, shot, draft, settings, agentList: agents, checkingAgents, busy, staging: stagingCount > 0, submit, goTo: goto, resume, watch }}
              change={next => { if ('marker' in next && !next.marker) mark(undefined); change(next); }}
              deleteMark={id => void patch({ marks: p.marks.filter(m => m.id !== id) })}
              cancel={j => run(() => studio.cancel(p.id, j.id))}
              onPickAttachments={pickAttachments}
              onStageFiles={stageFiles}
              onSnapshotFrame={snapshotFrame}
              onOpenDir={() => void run(() => studio.reveal(p.id))}
              onExportChat={() => void run(() => studio.exportChat(p.id)).then(ok => { if (ok) onNotice?.('对话记录已导出'); })}
            />
          </motion.div>
        ) : (
          <motion.div key={tab} className="dd-panel-scroll" variants={PANEL_VARIANTS} initial="hidden" animate="visible">
            {tab === 'team' && <TeamPanel {...common} agents={agents} />}
            {tab === 'audio' && <>
              <AnimatePresence initial={false}>
                {version && version.id !== p.selected && version.tracks && (
                  <motion.p
                    key="audio-preview-banner"
                    className="dd-banner-note"
                    variants={INLINE_REVEAL_VARIANTS}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                  >
                    当前试听候选版本的独立混音。下方调节仅作用于已采用主版。
                  </motion.p>
                )}
              </AnimatePresence>
              <AudioPanel {...common} pause={() => player.current?.pause()} />
            </>}
            {tab === 'versions' && <Versions {...common} version={version} compare={compare} watch={watch} adopt={choose}
              pair={v => setCompare(v?.id)} revise={versions => {
                const base = versions[0];
                watch(base);
                setCompare(undefined);
                panel('chat');
                change({
                  text: versions.length > 1
                    ? '「' + versions.map(v => v.label).join('」和「') + '」都退回。换个方向，'
                    : '修改「' + base.label + '」在 ' + time(pos) + ' 的动作，',
                });
              }} />}
          </motion.div>
        )}
      </aside>
    </main>

    {modal === 'info' && <ProjectDialog {...common} close={close} sync={() => show('sync')} />}
    {modal === 'sync' && <SyncDialog {...common} close={close} />}
    {modal === 'export' && <ExportDialog {...common} close={close} tasks={tasks} />}
  </div>;
}
