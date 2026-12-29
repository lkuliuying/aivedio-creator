import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  ArrowsOutSimple, CaretDown, Check, Columns, Export, FilmSlate, GearSix, MonitorPlay, Stack, Waveform,
  FolderOpen, MagnifyingGlass, Play, Plus, SidebarSimple,
  SquaresFour, UsersThree, WarningCircle,
} from '@phosphor-icons/react';
import {
  ATTACHMENT_LIMITS,
  MAX_ATTACHMENTS,
  type AgentInfo,
  type AppSettings,
  type AttachmentRef,
  type AttachmentType,
  type Job,
  type Kind,
  type Mark as Annotation,
  type Project,
  type Version,
} from '../../../shared/desktop.ts';
import { chooseMode, confirmProposal, proposalTarget, recipients, submission, type Action } from '../features/crew/dispatch.ts';
import type { ComposerPreferences } from '../features/notebook/preferences.ts';
import { mergeAttachments, resolveDirectionTarget } from '../features/notebook/direction.ts';
import { useShortcuts } from '../lib/shortcuts.ts';
import { getProjectStatus } from '../features/projects/projectStatus.ts';
import { INLINE_REVEAL_VARIANTS, PANEL_VARIANTS } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { ContextMenu } from '../ui/ContextMenu/ContextMenu.tsx';
import { Popover } from '../ui/Popover/Popover.tsx';
import { SplitHandle } from '../ui/SplitHandle/SplitHandle.tsx';
import { AudioPanel } from './AudioPanel.tsx';
import { Conversation, ConversationTools, type Draft, type Pending } from './Conversation.tsx';
import { choices, icons, starts } from '../features/library/CreateDialog.tsx';
import { adopt, currentShot, kinds, selected, stages, type Common } from './model.ts';
import { Player, type PlayerHandle } from './Player.tsx';
import { ExportDialog, ProjectDialog, SyncDialog, TeamPanel, Versions } from './Production.tsx';
import { Shots } from './Shots.tsx';
import { IconButton, Mark, time } from './ui.tsx';
import './workspace.css';

const studio = window.studio!;
const layouts = {
  desk: [MonitorPlay, '画面与对话'],
  board: [SquaresFour, '分镜总览'],
  cinema: [ArrowsOutSimple, '沉浸放映'],
} as const;
const panels = {
  chat: [FilmSlate, '审片'],
  versions: [Stack, '版本'],
  audio: [Waveform, '声音'],
  team: [UsersThree, '团队'],
} as const;
type Panel = keyof typeof panels;
type View = keyof typeof layouts;

export type ProjectSession = {
  draft: Draft;
  view: View;
  tab: Panel;
  watchId?: string;
  compareId?: string;
  leftCollapsed: boolean;
  leftLocked?: boolean;
  rightHidden: boolean;
};

const LEFT_W_KEY = 'fc.pane.leftW';
const RIGHT_W_KEY = 'fc.pane.rightW';
const DEFAULT_LEFT_W = 216;
const DEFAULT_RIGHT_W = 372;

function readPaneWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return raw;
  } catch { /* ignore */ }
  return fallback;
}

function savePaneWidth(key: string, value: number) {
  try { localStorage.setItem(key, String(Math.round(value))); } catch { /* ignore */ }
}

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

export type WorkspaceEntry = { watchId?: string; view?: 'desk' | 'board'; poster?: string; startAt?: number };

type Props = Common & ComposerPreferences & {
  projects: Project[];
  settings: AppSettings;
  initialSession?: ProjectSession;
  entry?: WorkspaceEntry;
  onSettings: () => void;
  onSessionChange?: (session: ProjectSession) => void;
  onPatchSession?: (projectId: string, updater: (prev: ProjectSession) => ProjectSession) => void;
  selectProject: (p: Project) => void;
  createWork: (kind: Kind) => void;
  onOpenPalette?: () => void;
  onRetryDetect?: () => void;
  tools: ReactNode;
  agents: AgentInfo[];
  checkingAgents?: boolean;
  focus?: Job;
  leave: () => void;
  tasks: () => void;
  onNotice?: (text: string) => void;
};

export function Workspace(props: Props) {
  const {
    project: p,
    projects,
    settings,
    initialSession,
    entry,
    onSessionChange,
    onPatchSession,
    selectProject,
    createWork,
    onOpenPalette,
    onRetryDetect,
    agents,
    checkingAgents,
    focus,
    patch,
    run,
    leave,
    tools,
    tasks,
    onNotice,
  } = props;

  const validId = (id?: string) => (id && p.versions.some((v) => v.id === id) ? id : undefined);
  const [view, setView] = useState<View>(entry?.view ?? initialSession?.view ?? 'desk');
  const [tab, select] = useState<Panel>(entry?.view ? 'chat' : initialSession?.tab ?? 'chat');
  const [hidden, hide] = useState(!entry?.view && (initialSession?.rightHidden ?? false));
  const [folded, setFolded] = useState(initialSession?.leftCollapsed ?? true);
  const [leftLocked, setLeftLocked] = useState(initialSession?.leftLocked ?? false);
  const [width, setWidth] = useState(window.innerWidth);
  const [loop, setLoop] = useState<[number, number]>();
  const [marksOpen, setMarksOpen] = useState(false);
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [idle, setIdle] = useState(false);
  const [modal, show] = useState<'info' | 'sync' | 'export'>();
  const [watchId, setWatch] = useState<string | undefined>(() => validId(entry?.watchId ?? initialSession?.watchId));
  const [compareId, setCompare] = useState<string | undefined>(() => entry?.watchId && entry.watchId !== initialSession?.watchId ? undefined : validId(initialSession?.compareId));
  const [pos, setPosition] = useState(entry?.startAt ?? p.position);
  const [busy, lock] = useState(false);
  const submitting = useRef(false);
  const [focusJob, setFocusJob] = useState<Job>();
  const [stagingCount, setStagingCount] = useState(0);
  const [leftWidth, setLeftW] = useState(() => readPaneWidth(LEFT_W_KEY, DEFAULT_LEFT_W, 184, 300));
  const [rightWidth, setRightW] = useState(() => readPaneWidth(RIGHT_W_KEY, 0, 312, 520));
  const rightMax = Math.max(312, Math.min(520, Math.floor(width * .37)));
  const rightW = Math.min(rightMax, rightWidth || Math.max(336, Math.round(width * .25)));
  const leftMax = Math.max(184, Math.min(300, Math.floor(width * .23)));
  const leftW = Math.min(leftWidth, leftMax);
  const leftCollapsed = folded || (!leftLocked && width - leftW - (hidden ? 0 : rightW) - 48 < 640);
  const toggleLeft = () => { setFolded(!leftCollapsed); setLeftLocked(leftCollapsed); };
  const [draft, compose] = useState<Draft>(() => initialSession?.draft ?? {
    text: '',
    targets: [p.team[0]?.agent ?? 'codex'],
    attachments: [],
  });
  const [pin, mark] = useState<Annotation>();
  const [storyTime, setStoryTime] = useState<number>();
  const player = useRef<PlayerHandle>(null);
  const location = useRef(pos);
  const saved = useRef(p.position);
  const timer = useRef(0);
  const previousView = useRef<View>('desk');

  const version = p.versions.find((v) => v.id === watchId) ?? selected(p) ?? p.versions[0];
  const compare = p.versions.find((v) => v.id === compareId && v.id !== version?.id);
  const board = view === 'board';
  const cinema = view === 'cinema';
  const position = storyTime ?? pos;
  const { shot, shots } = currentShot(p, version, position);
  const frameMark = p.marks.findLast(m => m.versionId === version?.id && Math.abs(m.time - position) < .6 / (version?.fps || 24));
  const marker = [draft.marker, pin, frameMark].find(m => m && m.versionId === version?.id && Math.abs(m.time - position) < .6 / (version?.fps || 24));
  const target = resolveDirectionTarget({ project: p, version, position: pos, loop, storyTime,
    marker: draft.marker, attachments: draft.attachments, snapshotMeta: draft.snapshotMeta });
  const common = { project: p, patch, run, update: props.update };

  const projectGroups = useMemo(() => {
    const items = projects
      .map((item) => ({ project: item, status: getProjectStatus(item) }))
      .sort((a, b) => b.project.updated - a.project.updated);
    return {
      attention: items.filter((i) => i.status.group === 'attention'),
      working: items.filter((i) => i.status.group === 'working'),
      settled: items.filter((i) => i.status.group === 'settled'),
    };
  }, [projects]);

  const newlyReturned = useMemo(() => {
    const selCreated = selected(p)?.created ?? 0;
    return p.versions.filter((v) => v.jobId && v.id !== version?.id && v.created > selCreated).length;
  }, [p, version?.id]);

  // Keep per-project session synced up to Director so switching works never drops unsent content.
  useEffect(() => {
    onSessionChange?.({
      draft,
      view,
      tab,
      watchId,
      compareId,
      leftCollapsed: folded,
      leftLocked,
      rightHidden: hidden,
    });
  }, [compareId, draft, hidden, folded, leftLocked, onSessionChange, tab, view, watchId]);

  const change = (next: Partial<Draft>) => compose((prev) => {
    const changed = { ...prev, ...next };
    if (!changed.text.trim()) changed.approvalTarget = undefined;
    else if (!prev.text.trim() && !changed.proposalId && !changed.replyTo) {
      // A reply in progress must never approve a proposal that arrived after typing started.
      changed.approvalTarget = proposalTarget(p, changed, target)?.id ?? null;
    }
    return changed;
  });
  const close = () => show(undefined);
  const savePosition = useEffectEvent(() => {
    clearTimeout(timer.current);
    if (Math.abs(saved.current - location.current) < 0.001) return;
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
    if (playing || version) setStoryTime(undefined);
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
    panel('chat');
    setMarksOpen(false);
    player.current?.seekVersion(m.versionId, m.time);
  }
  function begin(m: Pending) {
    mark(undefined);
    setMarksOpen(false);
    change({ marker: m });
    panel('chat');
  }
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const updateProjectDraft = (targetProjectId: string, updater: (prev: Draft) => Draft) => {
    if (mountedRef.current) {
      compose(updater);
    } else {
      onPatchSession?.(targetProjectId, (sess) => ({ ...sess, draft: updater(sess.draft) }));
    }
  };

  function resume(j: Job, opts?: { preserveDraft?: boolean }) {
    panel('chat');
    setMarksOpen(false);
    if (opts?.preserveDraft && (draft.text.trim() || draft.attachments.length || draft.marker)) return;
    if (j.agent && p.team.some(t => t.agent === j.agent)) {
      const session = j.type === 'chat' ? j.session : undefined;
      change({
        ...chooseMode(p, j.crew && p.team.length > 1 ? 'crew' : 'single', [j.agent]), replyTo: null,
        session, fresh: !session,
        ...(j.status !== 'done' && { text: j.prompt }),
      });
    }
  }
  function openCrew(job: Job) {
    if (!job.crew) return;
    panel('chat');
    setMarksOpen(false);
    setFocusJob({ ...job });
    const base = p.versions.find(v => v.id === job.base);
    if (base) {
      watch(base);
      setCompare(undefined);
      if (job.crew.time != null) player.current?.seekVersion(base.id, job.crew.time);
    } else if (!version) setStoryTime(job.crew.time);
  }
  const focusOn = useEffectEvent((job: Job) => {
    if (job.crew && !job.versionId) return openCrew(job);
    if (job.proposal) {
      panel('chat');
      setMarksOpen(false);
      setFocusJob({ ...job });
      return;
    }
    const v = p.versions.find((v) => v.id === job.versionId || v.jobId === job.id);
    if (v) { watch(v); panel('versions'); }
    else if (job.agent) resume(job, { preserveDraft: true });
  });

  async function pickAttachments() {
    const pid = p.id;
    setStagingCount((c) => c + 1);
    try {
      const picked = await run(() => studio.pickAttachments(pid));
      if (picked?.length) updateProjectDraft(pid, (prev) => mergeAttachments(prev, picked));
    } finally {
      if (mountedRef.current) setStagingCount((c) => c - 1);
    }
  }
  async function stageFiles(files: File[]) {
    const pid = p.id;
    const room = MAX_ATTACHMENTS - draft.attachments.length;
    if (room <= 0) return;
    setStagingCount((c) => c + 1);
    try {
      const staged: AttachmentRef[] = [];
      for (const file of files.slice(0, room)) {
        const invalid = validateFileBeforeRead(file);
        if (invalid) {
          await run(() => Promise.reject(new Error(invalid)));
          continue;
        }
        const data = new Uint8Array(await file.arrayBuffer());
        const ref = await run(() => studio.stageAttachment(pid, {
          name: file.name || 'clipboard.png',
          mime: file.type || undefined,
          data,
        }));
        if (ref) staged.push(ref);
      }
      if (staged.length) updateProjectDraft(pid, (prev) => mergeAttachments(prev, staged));
    } finally {
      if (mountedRef.current) setStagingCount((c) => c - 1);
    }
  }
  async function snapshotFrame() {
    const pid = p.id;
    if (draft.attachments.length >= MAX_ATTACHMENTS) return;
    setStagingCount((c) => c + 1);
    try {
      const snap = await player.current?.snapshot();
      if (!snap) return;
      const ref = await run(() => studio.stageAttachment(pid, {
        name: snap.name,
        mime: 'image/png',
        data: snap.data,
      }));
      if (ref) {
        updateProjectDraft(pid, (prev) =>
          mergeAttachments(prev, [ref], { versionId: snap.versionId, time: snap.time }),
        );
      }
    } finally {
      if (mountedRef.current) setStagingCount((c) => c - 1);
    }
  }

  const team = p.team.map((m) => m.agent).join(',');
  useEffect(() => {
    compose((prev) => {
      if (prev.proposalId || prev.replyTo) return prev;
      const { mode, targets } = recipients(p, prev);
      if ((!prev.mode || prev.mode === mode) && targets.join(',') === prev.targets.join(',')) return prev;
      return { ...prev, ...chooseMode(p, mode, targets), mode: prev.mode && mode };
    });
  }, [team]);
  useEffect(() => { if (focus) focusOn(focus); }, [focus]);
  const shortcuts = useShortcuts();
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const action = shortcuts.action(event, 'review');
      if (action === 'cinema') layout(cinema ? previousView.current : 'cinema');
      else if (action === 'sidebar' && !cinema) hide((old) => !old);
      else if (action === 'desk' || action === 'board') layout(action);
      else if (action === 'library') leave();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [view, shortcuts, leave]);

  async function submit(kind: Action | { approve: string }) {
    const pid = p.id;
    if (submitting.current || stagingCount > 0 || (props.pendingPreferences && kind !== 'save')) return;
    const plan = typeof kind === 'object'
      ? confirmProposal(p, draft, kind.approve)
      : submission(kind, { project: p, draft, target, agentList: agents, settings });
    if (!plan) return;
    if (plan.type === 'notice') return onNotice?.(plan.message);
    submitting.current = true;
    lock(true);
    try {
      if ((plan.type === 'start' || plan.type === 'save') && plan.mark) {
        if (!await patch({ marks: [...p.marks, plan.mark] })) return;
        updateProjectDraft(pid, (prev) => ({ ...prev, marker: undefined }));
      }
      if (plan.type === 'save') {
        updateProjectDraft(pid, prev => ({ ...prev, text: '', approvalTarget: undefined }));
        return;
      }
      if (plan.type === 'approve') {
        const assignee = draft.assignees?.[plan.jobId];
        if (!await props.update(() => studio.approve(pid, plan.jobId, assignee, plan.text))) return;
      } else if (plan.type === 'note') {
        if (!await props.update(() => studio.crew(pid, plan.jobId, plan.action))) return;
      } else {
        const results = await Promise.all(plan.tasks.map(task => props.update(() => studio.start(pid, task))));
        const failed = plan.tasks.filter((_, i) => !results[i]).map(task => task.agent);
        if (failed.length) {
          if (failed.length < plan.tasks.length) {
            updateProjectDraft(pid, prev => ({ ...prev, ...chooseMode(p, failed.length === 1 ? 'single' : 'parallel', failed) }));
          }
          return;
        }
      }
      updateProjectDraft(pid, prev => ({
        ...prev, text: '', session: undefined, fresh: false, proposalId: undefined, approvalTarget: undefined,
        attachments: [], snapshotMeta: undefined, omitTarget: false, replyTo: undefined,
      }));
    } finally {
      submitting.current = false;
      if (mountedRef.current) lock(false);
    }
  }

  const isMaster = !!version && version.id === p.selected;
  const stageStatus = compare ? 'A/B 对照' : version ? (isMaster ? '已采用 · ' + stages[p.stage] : '待审') : stages[p.stage];
  const stageTone = compare ? 'compare' : version && !isMaster ? 'preview' : p.stage === 'approved' ? 'approved' : 'master';

  const compareWith = (base: Version, candidate: Version) => {
    watch(base);
    setCompare(candidate.id);
    layout('desk');
  };
  const deskStyle = {
    '--vc-left-w': `${leftW}px`,
    '--vc-right-w': `${rightW}px`,
  } as CSSProperties;

  const renderProjectRow = ({ project: item, status }: { project: Project; status: ReturnType<typeof getProjectStatus> }) => {
    const Icon = icons[item.kind][0];
    return (
      <ContextMenu
        key={item.id}
        items={[
          { id: 'open', label: '打开作品', icon: <Play size={14} weight="fill" />, onSelect: () => { if (item.id !== p.id) selectProject(item); } },
          { id: 'reveal', label: '在资源管理器中查看', icon: <FolderOpen size={14} />, onSelect: () => void run(() => studio.reveal(item.id)) },
        ]}
      >
        <button
          type="button"
          className="dd-left-proj"
          aria-current={item.id === p.id ? 'true' : undefined}
          onClick={() => { if (item.id !== p.id) selectProject(item); }}
          title={item.title}
        >
          <div className="dd-left-proj-top">
            {status.tone === 'pending' && <span className="dd-amber-dot" aria-hidden="true" />}
            {status.tone === 'missing' && <WarningCircle size={12} weight="fill" color="var(--vc-crimson)" aria-hidden="true" />}
            {status.tone === 'working' && <span className="dd-live-dot" aria-hidden="true" />}
            {(status.tone === '' || status.tone === 'approved') && <Icon size={14} />}
            <b>{item.title}</b>
          </div>
          {!leftCollapsed && (
            <div className="dd-left-proj-sub">
              <span>{kinds[item.kind]}</span>
              <em className={'tone-' + (status.tone || 'idle')}>{status.shortLabel}</em>
            </div>
          )}
        </button>
      </ContextMenu>
    );
  };

  return (
    <div className={'dd-work ' + view + (hidden ? ' folded' : '') + (leftCollapsed ? ' left-folded' : '') + (cinema && idle ? ' idle' : '')}>
      <header className="dd-top">
        <div className="dd-breadcrumb">
          <button className="dd-text dd-home" onClick={leave} title={shortcuts.hint('返回作品库', 'library')}><Mark size={32} /><strong>FrameCraft</strong></button>
          <button className="dd-text dd-title" onClick={() => show('info')} title={p.title + ' · 作品信息与工程设置'}>
            <b>{p.title}</b>
            <CaretDown />
          </button>
          {!!p.missing?.length && (
            <IconButton title="查看缺失素材" onClick={() => show('info')}>
              <WarningCircle weight="fill" color="var(--vc-crimson)" />
            </IconButton>
          )}
        </div>
        <LayoutGroup id="dd-views">
          <nav className="dd-views" aria-label="切换视图">
            {(Object.keys(layouts) as View[]).map((k) => {
              const [Icon, label] = layouts[k];
              return (
                <button key={k} aria-label={label} aria-pressed={k === view} onClick={() => layout(k)} title={shortcuts.hint(label, k)}>
                  {k === view && <SlideThumb layoutId="view" className="dd-slide-pill" />}
                  <Icon weight={k === view ? 'fill' : 'regular'} /><span>{label}</span>
                </button>
              );
            })}
          </nav>
        </LayoutGroup>
        <div className="dd-actions">
          {tools}
          <button className="dd-export" title="导出成片" aria-label="导出" onClick={() => { player.current?.pause(); show('export'); }}>
            <Export weight="bold" /><span>导出</span>
          </button>
        </div>
      </header>

      <main className="dd-desk" style={deskStyle}>
        <aside className="dd-left" aria-label="工程导航">
          <nav className="dd-rail-nav" aria-label="创作工具">
            <button onClick={leave} title={shortcuts.hint('返回作品库', 'library')}><FolderOpen />作品库</button>
            <hr />
            {(Object.keys(panels) as Panel[]).map(k => {
              const [Icon, label] = panels[k];
              return <button key={k} aria-pressed={tab === k && !hidden} onClick={() => panel(k)}>
                <Icon weight={tab === k && !hidden ? 'fill' : 'regular'} />{label}
                {k === 'versions' && !!newlyReturned && <i title={'有 ' + newlyReturned + ' 个新版本'} />}
              </button>;
            })}
          </nav>
          {!leftCollapsed && <>
            <div className="dd-left-head">
              <Popover
                open={newMenuOpen}
                onOpenChange={setNewMenuOpen}
                side="bottom"
                align="start"
                ariaLabel="新建或打开工程"
                trigger={
                  <button type="button" className="dd-left-new-btn" aria-expanded={newMenuOpen} title="新建作品或打开已有工程">
                    <Plus size={14} weight="bold" />
                    <span>新建</span>
                  </button>
                }
              >
                <div className="dd-new-menu">
                  {choices.map((key) => {
                    const [Icon, , , desc] = starts[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        className="dd-new-menu-item"
                        onClick={() => { setNewMenuOpen(false); createWork(key); }}
                      >
                        <Icon size={16} />
                        <span>
                          <b>{kinds[key]}</b>
                          <small>{desc}</small>
                        </span>
                      </button>
                    );
                  })}
                  <div className="dd-new-menu-sep" />
                  <button
                    type="button"
                    className="dd-new-menu-item"
                    onClick={() => { setNewMenuOpen(false); createWork('linked'); }}
                  >
                    <FolderOpen size={16} />
                    <span>
                      <b>打开已有工程</b>
                      <small>关联本地审片目录或导入视频</small>
                    </span>
                  </button>
                </div>
              </Popover>

              <div className="dd-left-head-actions">
                {onOpenPalette && (
                  <IconButton title={shortcuts.hint('命令面板', 'palette')} onClick={onOpenPalette}>
                    <MagnifyingGlass size={14} />
                  </IconButton>
                )}
                <IconButton title="收折左侧导航" onClick={toggleLeft}><SidebarSimple /></IconButton>
              </div>
            </div>

            <div className="dd-left-projects">
              {projectGroups.attention.length > 0 && (
                <div className="dd-nav-group">
                  <div className="dd-nav-group-label">待你验收</div>
                  {projectGroups.attention.map(renderProjectRow)}
                </div>
              )}
              {projectGroups.working.length > 0 && (
                <div className="dd-nav-group">
                  <div className="dd-nav-group-label">制作中</div>
                  {projectGroups.working.map(renderProjectRow)}
                </div>
              )}
              {projectGroups.settled.length > 0 && (
                <div className="dd-nav-group">
                  <div className="dd-nav-group-label">最近工程</div>
                  {projectGroups.settled.map(renderProjectRow)}
                </div>
              )}
            </div>
          </>}
          <div className="dd-rail-foot">
            {leftCollapsed && <IconButton title="展开左侧导航" onClick={toggleLeft}><SidebarSimple /></IconButton>}
            {leftCollapsed && <IconButton title={shortcuts.hint('命令面板', 'palette')} onClick={onOpenPalette}><MagnifyingGlass /></IconButton>}
            <IconButton title={shortcuts.hint('设置', 'settings')} aria-label="设置" onClick={props.onSettings}><GearSix /></IconButton>
          </div>
        </aside>

        {!cinema && !leftCollapsed && (
          <SplitHandle
            side="left"
            className="dd-split-left"
            value={leftW}
            min={184}
            max={leftMax}
            defaultValue={DEFAULT_LEFT_W}
            ariaLabel="调整左侧导航宽度"
            onChange={setLeftW}
            onCommit={(val) => savePaneWidth(LEFT_W_KEY, val)}
          />
        )}

        <div className="dd-version-line">
          <button className="dd-text dd-version-trigger" onClick={() => panel('versions')} title="查看和比较版本">
            <b>{version?.label ?? (p.versions.length ? '查看交回版本' : '尚未生成画面')}</b>
            <CaretDown />
          </button>
          <span className={'dd-status-chip ' + stageTone}>
            {stageTone === 'approved' && <Check size={11} weight="bold" aria-hidden="true" />}
            {stageStatus}
          </span>
          {version?.width && version.height ? (
            <span className="dd-current-shot">
              {board ? shots.length + ' 镜' + (version.duration ? ' · ' + +version.duration.toFixed(2) + ' 秒' : '')
                : version.width + ' × ' + version.height}{version.fps ? '  /  ' + Number(version.fps.toFixed(2)) + ' FPS' : ''}
            </span>
          ) : null}
          <div className="dd-actions">
            {p.legacy && <button className="dd-text" onClick={() => run(() => studio.legacy(p.id))}>兼容审片</button>}
            {version && p.versions.length > 1 && <button className="dd-text" onClick={() => {
              if (compare) setCompare(undefined);
              else {
                const other = p.versions.find(v => v.id === p.selected && v.id !== version.id) ?? p.versions.findLast(v => v.id !== version.id);
                if (other) compareWith(version, other);
              }
            }}><Columns />{compare ? '结束对照' : 'A/B 对照'}</button>}
            {version && version.id !== p.selected && (
              <button className="dd-adopt-inline" onClick={() => choose(version)}>
                <Check weight="bold" />采用此版
              </button>
            )}
            {hidden && <IconButton title={shortcuts.hint('展开侧栏', 'sidebar')} onClick={() => hide(false)}><SidebarSimple /></IconButton>}
          </div>
        </div>

        <div className="dd-stage">
          <Player
            ref={player}
            project={p}
            version={version}
            compare={compare}
            immersive={cinema}
            board={board}
            poster={p.sample && (!version || p.versions[0]?.id === version.id) ? entry?.poster : undefined}
            startAt={entry?.startAt}
            marker={marker}
            onRangeChange={setLoop}
            onSnapshot={() => { panel('chat'); void snapshotFrame(); }}
            onGoToMark={goto}
            onEnterCinema={() => layout('cinema')}
            onPosition={move}
            onMark={begin}
            onExit={() => layout(previousView.current)}
            onIdle={setIdle}
          />
        </div>

        <Shots
          project={p}
          version={version}
          position={position}
          board={board}
          marker={marker}
          writeShots={(shots) => patch({ shots })}
          seek={(next) => {
            if (player.current?.duration()) { setStoryTime(undefined); player.current.seek(next); }
            else setStoryTime(next);
          }}
        />

        {!cinema && !hidden && (
          <SplitHandle
            side="right"
            className="dd-split-right"
            value={rightW}
            min={312}
            max={rightMax}
            defaultValue={DEFAULT_RIGHT_W}
            ariaLabel="调整右侧协作栏宽度"
            onChange={setRightW}
            onCommit={(val) => savePaneWidth(RIGHT_W_KEY, val)}
          />
        )}

        <aside className="dd-rail">
          <nav className="dd-panels" aria-label="审片侧栏">
            <button aria-pressed={tab === 'chat' && !marksOpen} onClick={() => { panel('chat'); setMarksOpen(false); }}>导演手记</button>
            <button aria-pressed={tab === 'chat' && marksOpen} onClick={() => { panel('chat'); setMarksOpen(true); }}>批注 {p.marks.length}</button>
            {tab !== 'chat' && <b>{panels[tab][1]}</b>}
            {tab === 'chat' && (
              <ConversationTools project={p} draft={draft} change={change}
                onOpenDir={() => void run(() => studio.reveal(p.id))}
                onExportChat={() => void run(() => studio.exportChat(p.id)).then((ok) => { if (ok) onNotice?.('对话记录已导出'); })}
              />
            )}
            <IconButton title={shortcuts.hint('收起侧栏', 'sidebar')} onClick={() => hide(true)}><SidebarSimple /></IconButton>
          </nav>

          {tab === 'chat' ? (
            <motion.div key="chat" className="dd-chat-shell" variants={PANEL_VARIANTS} initial="hidden" animate="visible">
              <Conversation
                {...{ project: p, version, shot, draft, settings, agentList: agents, checkingAgents, busy, staging: stagingCount > 0, submit, goTo: goto, resume, watch, onRetryDetect }}
                pendingPreferences={props.pendingPreferences} savePreferences={props.savePreferences}
                target={target}
                board={board}
                marksOpen={marksOpen}
                onMarksChange={setMarksOpen}
                activeMarkId={pin && marker === pin ? pin.id : frameMark?.id}
                onClearRange={() => player.current?.clearLoop()}
                onCompare={compareWith}
                focusJob={focusJob}
                openCrew={openCrew}
                crewAction={(job, action) => props.update(() => studio.crew(p.id, job.id, action))}
                change={(next) => { if ('marker' in next && !next.marker) mark(undefined); change(next); }}
                deleteMark={(id) => { if (pin?.id === id) mark(undefined); void patch({ marks: p.marks.filter(m => m.id !== id) }); }}
                cancel={async (j) => { await run(() => studio.cancel(p.id, j.id)); }}
                onPickAttachments={pickAttachments}
                onStageFiles={stageFiles}
                onSnapshotFrame={snapshotFrame}
              />
            </motion.div>
          ) : (
            <motion.div key={tab} className="dd-panel-scroll" variants={PANEL_VARIANTS} initial="hidden" animate="visible">
              {tab === 'team' && <TeamPanel {...common} agents={agents} />}
              {tab === 'audio' && (
                <>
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
                </>
              )}
              {tab === 'versions' && (
                <Versions
                  {...common}
                  version={version}
                  compare={compare}
                  watch={watch}
                  adopt={choose}
                  pair={(v) => setCompare(v?.id)}
                  revise={(versions) => {
                    const base = versions[0];
                    watch(base);
                    setCompare(undefined);
                    panel('chat');
                    change({
                      text: versions.length > 1
                        ? '「' + versions.map((v) => v.label).join('」和「') + '」都退回。换个方向，'
                        : '修改「' + base.label + '」在 ' + time(pos) + ' 的动作，',
                    });
                  }}
                />
              )}
            </motion.div>
          )}
        </aside>
      </main>

      {modal === 'info' && <ProjectDialog {...common} close={close} sync={() => show('sync')} />}
      {modal === 'sync' && <SyncDialog {...common} close={close} />}
      {modal === 'export' && <ExportDialog {...common} close={close} tasks={tasks} />}
    </div>
  );
}
