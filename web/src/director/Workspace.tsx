import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react';
import { motion } from 'motion/react';
import {
  ArrowsOutSimple, CaretDown, CaretLeft, Check, Columns, Export, MonitorPlay, Sidebar, SidebarSimple,
  SquaresFour, WarningCircle,
} from '@phosphor-icons/react';
import { BRAND_ZH } from '../../../shared/brand.ts';
import { defaultRoleFor } from '../../../shared/crew.ts';
import {
  ATTACHMENT_LIMITS,
  MAX_ATTACHMENTS,
  isVersionPending,
  type AgentInfo,
  type AppSettings,
  type AttachmentRef,
  type AttachmentType,
  type Job,
  type Mark as Annotation,
  type Project,
  type Version,
  type VersionReviewStatus,
} from '../../../shared/desktop.ts';
import { chooseMode, confirmProposal, proposalTarget, recipients, submission, type Action } from '../features/crew/dispatch.ts';
import type { ComposerPreferences } from '../features/notebook/preferences.ts';
import { buildRetryDraft, buildReviseDraft, mergeAttachments, resolveDirectionTarget } from '../features/notebook/direction.ts';
import { useShortcuts } from '../lib/shortcuts.ts';
import { PANEL_VARIANTS } from '../lib/motion.ts';
import { DesktopStatus, ProjectSidebar, type NavigationProps } from '../features/library/DesktopShell.tsx';
import type { ProjectActions, Review } from '../features/library/ProjectLead.tsx';
import { ProjectTree } from '../features/library/ProjectTree.tsx';
import { resolveLibraryTarget, sortProjects, type LibrarySession } from '../features/library/resolveLibraryTarget.ts';
import library from '../features/library/Library.module.css';
import { SplitHandle } from '../ui/SplitHandle/SplitHandle.tsx';
import { AudioPanel } from './AudioPanel.tsx';
import { Conversation, ConversationTools, type Draft, type Pending } from './Conversation.tsx';
import { currentShot, selected, stages, versionStatusInfo, type Common } from './model.ts';
import { Player, type PlayerHandle } from './Player.tsx';
import { ExportDialog, TeamPanel, Versions } from './Production.tsx';
import { Shots } from './Shots.tsx';
import { IconButton, time } from './ui.tsx';
import './workspace.css';

const studio = window.studio!;
const layouts = {
  desk: [MonitorPlay, '画面与对话'],
  board: [SquaresFour, '分镜总览'],
  cinema: [ArrowsOutSimple, '沉浸放映'],
} as const;
const panels = { chat: '对话', versions: '版本', audio: '声音', team: '团队' } as const;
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
const DEFAULT_LEFT_W = 236;
const DEFAULT_RIGHT_W = 368;
const MIN_MONITOR_W = 392;
const MIN_RIGHT_W = 312;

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

type Props = Common & ComposerPreferences & NavigationProps & {
  projects: Project[];
  settings: AppSettings;
  initialSession?: ProjectSession;
  entry?: WorkspaceEntry;
  onSessionChange?: (session: ProjectSession) => void;
  onPatchSession?: (projectId: string, updater: (prev: ProjectSession) => ProjectSession) => void;
  onReview: Review;
  sessionFor: (id: string) => LibrarySession | undefined;
  categories: string[];
  onManageCategories: (focusCategory?: string, action?: 'rename' | 'delete') => void;
  onCreateInCategory: (category?: string) => void;
  onEditProject: ProjectActions['onEdit'];
  onTogglePin: ProjectActions['onTogglePin'];
  onMoveCategory: ProjectActions['onMoveCategory'];
  onNewCategoryFor: ProjectActions['onNewCategoryFor'];
  onDeleteProject: ProjectActions['onDelete'];
  onRetryDetect?: () => void;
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
    onReview, sessionFor, sort, onSortChange, onTogglePin,
    categories, onManageCategories, onCreateInCategory, onEditProject, onMoveCategory, onNewCategoryFor, onDeleteProject,
    onOpenPalette,
    onRetryDetect,
    agents,
    checkingAgents,
    focus,
    patch,
    run,
    leave,
    tasks,
    onNotice,
  } = props;

  const validId = (id?: string) => (id && p.versions.some((v) => v.id === id) ? id : undefined);
  const [view, setView] = useState<View>(entry?.view ?? initialSession?.view ?? 'desk');
  const [tab, select] = useState<Panel>(entry?.view ? 'chat' : initialSession?.tab ?? 'chat');
  const [hidden, hide] = useState(!entry?.view && (initialSession?.rightHidden ?? false));
  const [folded, setFolded] = useState(initialSession?.leftCollapsed ?? false);
  const [leftLocked, setLeftLocked] = useState(initialSession?.leftLocked ?? false);
  const [width, setWidth] = useState(window.innerWidth);
  const [loop, setLoop] = useState<[number, number]>();
  const [marksOpen, setMarksOpen] = useState(false);
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const [idle, setIdle] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [watchId, setWatch] = useState<string | undefined>(() => validId(entry?.watchId ?? initialSession?.watchId));
  const [compareId, setCompare] = useState<string | undefined>(() => entry?.watchId && entry.watchId !== initialSession?.watchId ? undefined : validId(initialSession?.compareId));
  const [pos, setPosition] = useState(entry?.startAt ?? p.position);
  const [busy, lock] = useState(false);
  const submitting = useRef(false);
  const [focusJob, setFocusJob] = useState<Job>();
  const [stagingCount, setStagingCount] = useState(0);
  const latestProjectRef = useRef(p);
  latestProjectRef.current = p;
  const draftEpochRef = useRef(0);
  const draftGenerationRef = useRef(0);
  const retrySeqRef = useRef(0);
  const adoptingVersionRef = useRef<string | undefined>(undefined);
  const pendingTrackSavesRef = useRef(new Map<string, Promise<Project | undefined>>());
  const failedTrackBatchRef = useRef(new Set<string>());
  const trackSaveKey = (projectId: string, versionId?: string) => `${projectId}:${versionId ?? 'draft'}`;
  const enqueueTrackSave = useCallback((key: string, task: () => Promise<Project | undefined>): Promise<Project | undefined> => {
    const existing = pendingTrackSavesRef.current.get(key);
    if (!existing) failedTrackBatchRef.current.delete(key);
    const prev = existing ?? Promise.resolve(undefined);
    const next = prev.catch(() => undefined).then(async () => {
      try {
        const result = await task();
        if (!result) failedTrackBatchRef.current.add(key);
        return result;
      } catch {
        failedTrackBatchRef.current.add(key);
        return undefined;
      }
    });
    pendingTrackSavesRef.current.set(key, next);
    void next.finally(() => {
      if (pendingTrackSavesRef.current.get(key) === next) pendingTrackSavesRef.current.delete(key);
    });
    return next;
  }, []);
  const [gainOverrides, setGainOverrides] = useState<Record<string, { versionKey: string; gain: number; token: number }>>({});
  const handlePreviewGain = useCallback((versionKey: string, trackId: string, gain: number, token: number) => {
    setGainOverrides(prev => {
      const existing = prev[trackId];
      if (existing && existing.versionKey === versionKey && existing.token > token) return prev;
      return { ...prev, [trackId]: { versionKey, gain, token } };
    });
  }, []);
  const handleClearPreviewGain = useCallback((versionKey: string, trackId: string, token?: number) => {
    setGainOverrides(prev => {
      const existing = prev[trackId];
      if (!existing || existing.versionKey !== versionKey) return prev;
      if (token !== undefined && existing.token !== token) return prev;
      const { [trackId]: _, ...rest } = prev;
      return rest;
    });
  }, []);
  const [leftWidth, setLeftW] = useState(() => readPaneWidth(LEFT_W_KEY, DEFAULT_LEFT_W, 204, 300));
  const [rightWidth, setRightW] = useState(() => readPaneWidth(RIGHT_W_KEY, DEFAULT_RIGHT_W, MIN_RIGHT_W, 520));
  // Keep enough room for the monitor even if both panes are explicitly open at minimum size.
  const leftMax = Math.min(300, width - MIN_MONITOR_W - MIN_RIGHT_W);
  const leftW = Math.min(leftWidth, leftMax);
  // A splitter drag must not collapse the pane under the pointer.
  const narrow = width < DEFAULT_LEFT_W + DEFAULT_RIGHT_W + 600;
  const leftCollapsed = folded || (!leftLocked && narrow);
  const rightMax = Math.min(520, Math.floor(width * .37), width - MIN_MONITOR_W - (leftCollapsed ? 0 : leftW));
  const rightW = Math.min(rightWidth, rightMax);
  const toggleLeft = () => { setFolded(!leftCollapsed); setLeftLocked(leftCollapsed && narrow); };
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
  const audioVersionKey = version?.id ?? 'draft';
  const previewGainForActive = useCallback((trackId: string, gain: number, token: number) => {
    handlePreviewGain(audioVersionKey, trackId, gain, token);
  }, [audioVersionKey, handlePreviewGain]);
  const clearPreviewGainForActive = useCallback((trackId: string, token?: number) => {
    handleClearPreviewGain(audioVersionKey, trackId, token);
  }, [audioVersionKey, handleClearPreviewGain]);
  const liveGains = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [trackId, entry] of Object.entries(gainOverrides)) {
      if (entry.versionKey === audioVersionKey) out[trackId] = entry.gain;
    }
    return out;
  }, [gainOverrides, audioVersionKey]);
  const saveTracks = useCallback((targetVersionId: string | undefined, next: Project['tracks']) => {
    const key = trackSaveKey(p.id, targetVersionId);
    if (targetVersionId !== undefined && adoptingVersionRef.current === key) {
      return Promise.resolve(undefined);
    }
    if (targetVersionId !== undefined) {
      // Every versioned mix edit always targets its exact versionId so adopting another cut can never be overwritten.
      return enqueueTrackSave(key, () => props.update(() => studio.updateVersionTracks(p.id, targetVersionId, next)));
    }
    return enqueueTrackSave(key, () => patch({ tracks: next }));
  }, [enqueueTrackSave, p.id, patch, props.update]);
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

  const tree = useMemo(() => {
    return sortProjects(projects, sort).map(item => resolveLibraryTarget(item,
      item.id === p.id ? { watchId: version?.id } : sessionFor(item.id), 'resume'));
  }, [p.id, projects, sessionFor, sort, version?.id]);

  const newlyReturned = useMemo(() => {
    const selCreated = selected(p)?.created ?? 0;
    return p.versions.filter((v) => v.id !== p.selected && v.id !== version?.id && isVersionPending(v, selCreated)).length;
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

  const change = (next: Partial<Draft>) => {
    draftEpochRef.current += 1;
    compose((prev) => {
      const changed = { ...prev, ...next };
      if (!changed.text.trim()) changed.approvalTarget = undefined;
      else if (!prev.text.trim() && !changed.proposalId && !changed.replyTo) {
        // A reply in progress must never approve a proposal that arrived after typing started.
        changed.approvalTarget = proposalTarget(p, changed, target)?.id ?? null;
      }
      return changed;
    });
  };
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
    const pid = p.id;
    const key = trackSaveKey(pid, v.id);
    if (adoptingVersionRef.current === key) return;
    adoptingVersionRef.current = key;
    try {
      while (true) {
        const pendingSave = pendingTrackSavesRef.current.get(key);
        if (!pendingSave) break;
        const saved = await pendingSave;
        if (!saved || failedTrackBatchRef.current.has(key)) {
          failedTrackBatchRef.current.delete(key);
          onNotice?.('候选混音保存失败，已取消采用，请重试');
          return;
        }
      }
      if (failedTrackBatchRef.current.has(key)) {
        failedTrackBatchRef.current.delete(key);
        onNotice?.('候选混音保存失败，已取消采用，请重试');
        return;
      }
      const latest = latestProjectRef.current;
      if (!mountedRef.current || latest.id !== pid) return;
      const freshVersion = latest.versions.find(item => item.id === v.id) ?? v;
      const wasApproved = latest.stage === 'approved';
      const seconds = Math.min(player.current?.time() ?? pos, freshVersion.duration ?? Infinity);
      // Let backend apply the authoritative persisted tracks/shots of this version so stale UI snapshots never overwrite a recent save.
      const values = { selected: freshVersion.id, position: seconds, ...(wasApproved && { stage: 'film' as const }) };
      if (await patch(values)) {
        watch(freshVersion);
        setCompare(undefined);
        mark(undefined);
        if (wasApproved) onNotice?.('已切换采用版本，定稿签核已回退为「全片」待重新确认');
      }
    } finally {
      if (adoptingVersionRef.current === key) adoptingVersionRef.current = undefined;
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
    return () => {
      mountedRef.current = false;
      draftGenerationRef.current += 1;
    };
  }, []);

  const updateProjectDraft = (targetProjectId: string, updater: (prev: Draft) => Draft) => {
    if (mountedRef.current) {
      draftEpochRef.current += 1;
      compose(updater);
    } else {
      onPatchSession?.(targetProjectId, (sess) => ({ ...sess, draft: updater(sess.draft) }));
    }
  };

  async function retryJob(j: Job) {
    if (!j.agent || !p.team.some(t => t.agent === j.agent)) return;
    const seq = ++retrySeqRef.current;
    const startEpoch = draftEpochRef.current;
    const session = j.type === 'chat' ? j.session : undefined;
    const scope = j.scope
      ?? (j.proposal ? { time: j.proposal.time, end: j.proposal.end, rect: j.proposal.rect }
        : j.crew ? { time: j.crew.time, end: j.crew.end, rect: j.crew.rect } : undefined);
    const loopBounds = scope?.time !== undefined && scope.end !== undefined && scope.end > scope.time && !scope.rect
      ? ([scope.time, scope.end] as const) : undefined;
    let checked: { valid: AttachmentRef[]; missing: string[] } = { valid: [], missing: [] };
    if (j.attachments?.length) {
      try {
        checked = await studio.checkAttachments(p.id, j.attachments);
      } catch {
        if (mountedRef.current && seq === retrySeqRef.current) {
          onNotice?.('检查历史附件失败，已保留当前草稿，请重试');
        }
        return;
      }
    }
    if (!mountedRef.current || seq !== retrySeqRef.current || draftEpochRef.current !== startEpoch) return;
    const latest = latestProjectRef.current;
    const base = j.base ? latest.versions.find(v => v.id === j.base) : undefined;
    const targetVersion = j.base ? base : version;
    if (base) {
      watch(base);
      setCompare(undefined);
      if (scope?.time !== undefined) player.current?.seekVersion(base.id, scope.time, loopBounds);
      else player.current?.clearLoop();
    } else {
      player.current?.clearLoop();
      if (!j.base && !version && scope?.time !== undefined) setStoryTime(scope.time);
    }
    const restoredMarker = scope?.rect && scope.time !== undefined && targetVersion
      ? { versionId: targetVersion.id, time: scope.time, end: scope.end, rect: scope.rect }
      : undefined;
    const modePatch = chooseMode(latest, j.crew && latest.team.length > 1 ? 'crew' : 'single', [j.agent]);
    draftEpochRef.current += 1;
    draftGenerationRef.current += 1;
    compose(() => buildRetryDraft(
      { targets: modePatch.targets ?? [j.agent!], mode: modePatch.mode, session, fresh: !session },
      j.prompt,
      checked.valid,
      restoredMarker,
    ));
    if (checked.missing.length) {
      onNotice?.(`已恢复任务，已跳过失效附件：${checked.missing.join('、')}`);
    } else if (checked.valid.length || scope) {
      onNotice?.('已恢复上次任务的文案、附件与时间范围');
    }
  }

  function resume(j: Job, opts?: { preserveDraft?: boolean }) {
    panel('chat');
    setMarksOpen(false);
    if (opts?.preserveDraft && (draft.text.trim() || draft.attachments.length || draft.marker)) return;
    if (!j.agent || !p.team.some(t => t.agent === j.agent)) return;
    if (j.status === 'error' || j.status === 'interrupted' || j.status === 'cancelled') {
      void retryJob(j);
      return;
    }
    if (j.status === 'done') {
      const session = j.type === 'chat' ? j.session : undefined;
      draftGenerationRef.current += 1;
      change({
        ...chooseMode(p, j.crew && p.team.length > 1 ? 'crew' : 'single', [j.agent]), replyTo: null,
        session, fresh: !session,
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
    const gen = draftGenerationRef.current;
    setStagingCount((c) => c + 1);
    try {
      const picked = await run(() => studio.pickAttachments(pid));
      if (picked?.length && mountedRef.current && gen === draftGenerationRef.current) {
        updateProjectDraft(pid, (prev) => mergeAttachments(prev, picked));
      }
    } finally {
      if (mountedRef.current) setStagingCount((c) => c - 1);
    }
  }
  async function stageFiles(files: File[]) {
    const pid = p.id;
    const gen = draftGenerationRef.current;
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
      if (staged.length && mountedRef.current && gen === draftGenerationRef.current) {
        updateProjectDraft(pid, (prev) => mergeAttachments(prev, staged));
      }
    } finally {
      if (mountedRef.current) setStagingCount((c) => c - 1);
    }
  }
  async function snapshotFrame() {
    const pid = p.id;
    const gen = draftGenerationRef.current;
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
      if (ref && mountedRef.current && gen === draftGenerationRef.current) {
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
      draftGenerationRef.current += 1;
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
  const versionStatus = version ? versionStatusInfo(p, version) : undefined;
  const compareLabel = compare ? '结束对照' : 'A/B 对照';
  const stageStatus = versionStatus?.label ?? stages[p.stage];
  const versionTone = versionStatus?.tone;
  const versionName = version?.label ?? '尚未生成画面';
  const specs = version && [
    version.width && version.height && version.width + '×' + version.height,
    version.fps && Number(version.fps.toFixed(2)) + ' FPS',
    version.duration && time(version.duration).slice(0, -3),
  ].filter(Boolean).join(' · ');

  const compareWith = (base: Version, candidate: Version) => {
    watch(base);
    setCompare(candidate.id);
    layout('desk');
  };
  const startCompare = () => {
    const other = p.versions.find(v => v.id === p.selected && v.id !== version?.id)
      ?? p.versions.findLast(v => v.id !== version?.id);
    if (version && other) compareWith(version, other);
  };
  const navigate: Review = (project, id, next) => {
    if (project.id !== p.id) return onReview(project, id, next);
    if (next === 'desk') setCompare(undefined);
    layout(next ?? 'desk');
  };
  const showTree = !cinema && !leftCollapsed;
  const deskStyle = {
    '--vc-left-w': showTree ? `${leftW}px` : '0px',
    '--vc-right-w': hidden || cinema ? '0px' : `${rightW}px`,
  } as CSSProperties;

  return (
    <div style={deskStyle} className={'dd-work ' + view + (hidden ? ' folded' : '') + (showTree ? '' : ' left-folded') + (cinema && idle ? ' idle' : '')}>
      <header className="dd-top">
        <div className="dd-breadcrumb">
          {!cinema && <IconButton title={leftCollapsed ? '展开左侧导航' : '收折左侧导航'} aria-expanded={showTree}
            onClick={toggleLeft}><Sidebar /></IconButton>}
          <IconButton className="dd-home" onClick={leave} aria-label="返回作品库"
            title={shortcuts.hint('返回作品库', 'library')}><CaretLeft /></IconButton>
          {!showTree && <span>{BRAND_ZH}</span>}
        </div>
        <div className="dd-window-tabs">
          <button className="dd-title" onClick={() => onEditProject(p)} title={p.title + ' · 作品信息与工程设置'}>
            <span>{p.title}</span>
          </button>
          {!!p.missing?.length && (
            <IconButton title="查看缺失素材" onClick={() => onEditProject(p)}>
              <WarningCircle weight="fill" color="var(--vc-crimson)" />
            </IconButton>
          )}
          <span className="dd-view-divider" aria-hidden="true" />
          <nav className="dd-views" aria-label="切换视图">
            {(Object.keys(layouts) as View[]).map(k => {
              const [Icon, label] = layouts[k];
              return (
                <button key={k} aria-label={label} aria-pressed={k === view && !(k === 'desk' && compare)}
                  onClick={() => { if (k === 'desk') setCompare(undefined); layout(k); }} title={shortcuts.hint(label, k)}>
                  <Icon size={16} /><span>{label}</span>
                </button>
              );
            })}
          </nav>
          {version && p.versions.length > 1 && (
            <button className="dd-compare-toggle" aria-label={compareLabel} title={compareLabel}
              aria-pressed={!!compare && !board} onClick={() => compare ? setCompare(undefined) : startCompare()}>
              <Columns size={16} /><span>{compareLabel}</span>
            </button>
          )}
          <button className="dd-version-trigger" data-tone={versionTone}
            onClick={() => panel('versions')} title={versionName + ' · ' + stageStatus + '，查看和比较版本'}>
            <span>{versionName}</span> · {stageStatus}<CaretDown size={12} aria-hidden="true" />
          </button>
        </div>
        <div className="dd-actions">
          {hidden && !cinema && <IconButton title={shortcuts.hint('展开侧栏', 'sidebar')} onClick={() => hide(false)}><SidebarSimple /></IconButton>}
          {version && !isMaster && (
            <button className="dd-adopt-inline" onClick={() => choose(version)}>
              <Check weight="bold" />采用此版
            </button>
          )}
          <button className="dd-export" title="导出成片" aria-label="导出" onClick={() => { player.current?.pause(); setExportOpen(true); }}>
            <Export weight="bold" />导出成片
          </button>
        </div>
      </header>

      <main className="dd-desk">
        {showTree && (
          <ProjectSidebar count={projects.length} onCreate={() => onCreateInCategory()} onManageCategories={() => onManageCategories()}
            sort={sort} onSortChange={onSortChange}
            theme={props.theme} decisions={props.decisions} activeTasks={props.activeTasks}
            onOpenPalette={onOpenPalette} onTasks={props.onTasks} onSettings={props.onSettings} onToggleTheme={props.onToggleTheme}>
            <div className={library.tree}>
              <ProjectTree targets={tree} activeProjectId={p.id} onReview={navigate} run={run}
                active={board ? 'board' : compare ? 'compare' : 'desk'}
                onCompare={p.versions.length > 1 ? startCompare : undefined}
                categories={categories} onEdit={onEditProject} onDelete={onDeleteProject}
                {...{ onTogglePin, onMoveCategory, onNewCategoryFor, onManageCategories, onCreateInCategory }} />
            </div>
          </ProjectSidebar>
        )}
        {showTree && (
          <SplitHandle
            side="left"
            className="dd-split-left"
            value={leftW}
            min={204}
            max={leftMax}
            defaultValue={DEFAULT_LEFT_W}
            ariaLabel="调整左侧导航宽度"
            onChange={setLeftW}
            onCommit={(val) => savePaneWidth(LEFT_W_KEY, val)}
          />
        )}

        <div className="dd-stage">
          <Player
            ref={player}
            project={p}
            version={version}
            compare={compare}
            liveGains={liveGains}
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
          writeShots={async (shots) => {
            const wasApproved = p.stage === 'approved';
            const updated = await patch({ shots });
            if (wasApproved && updated?.stage === 'film') {
              onNotice?.('已修改分镜，定稿签核已回退为「全片」待重新确认');
            }
            return updated;
          }}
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
            min={MIN_RIGHT_W}
            max={rightMax}
            defaultValue={DEFAULT_RIGHT_W}
            ariaLabel="调整右侧协作栏宽度"
            onChange={setRightW}
            onCommit={(val) => savePaneWidth(RIGHT_W_KEY, val)}
          />
        )}

        <aside className="dd-rail">
          <nav className="dd-panels" aria-label="审片侧栏">
            {(Object.keys(panels) as Panel[]).map(k => (
              <button key={k} aria-pressed={tab === k && (k !== 'chat' || !marksOpen)}
                title={k === 'versions' && newlyReturned ? '有 ' + newlyReturned + ' 个新版本' : undefined}
                onClick={() => { panel(k); setMarksOpen(false); }}>
                {panels[k]}
                {k === 'versions' && !!newlyReturned && <i aria-hidden="true" />}
              </button>
            ))}
            <button className="dd-mark-toggle" aria-pressed={tab === 'chat' && marksOpen}
              onClick={() => { panel('chat'); setMarksOpen(tab !== 'chat' || !marksOpen); }}>批注 {p.marks.length}</button>
            <ConversationTools project={p} draft={draft} change={change}
              onOpenDir={() => void run(() => studio.reveal(p.id))}
              onExportChat={() => void run(() => studio.exportChat(p.id)).then((ok) => { if (ok) onNotice?.('对话记录已导出'); })}
            />
            <IconButton title={shortcuts.hint('收起侧栏', 'sidebar')} onClick={() => hide(true)}><SidebarSimple /></IconButton>
          </nav>

          {tab === 'chat' ? (
            <motion.div key="chat" className="dd-chat-shell" variants={PANEL_VARIANTS} initial="hidden" animate="visible">
              <Conversation
                {...{ project: p, version, shot, draft, settings, agentList: agents, checkingAgents, busy, staging: stagingCount > 0, submit, goTo: goto, resume, watch, onRetryDetect }}
                onAddMember={async agent => { await patch({ team: [...p.team, { agent, role: defaultRoleFor(agent) }] }); }}
                onOpenTeam={() => panel('team')}
                pendingPreferences={props.pendingPreferences} savePreferences={props.savePreferences}
                target={target}
                position={position}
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
                <AudioPanel
                  key={`${p.id}:${audioVersionKey}`}
                  {...common}
                  editingVersion={version}
                  onSaveTracks={saveTracks}
                  onPreviewGain={previewGainForActive}
                  onClearPreviewGain={clearPreviewGainForActive}
                  onSwitchToMaster={selected(p) ? () => watch(selected(p)!) : undefined}
                  onNotice={onNotice}
                  pause={() => player.current?.pause()}
                />
              )}
              {tab === 'versions' && (
                <Versions
                  {...common}
                  version={version}
                  compare={compare}
                  watch={watch}
                  adopt={choose}
                  pair={(v) => setCompare(v?.id)}
                  reviewVersions={async (ids, status) => {
                    const updated = await props.update(() => studio.reviewVersions(p.id, ids, status));
                    if (updated) onNotice?.(status === 'rejected' ? '已标记为退回' : '已恢复为待审候选');
                  }}
                  restoreApproved={async () => {
                    const updated = await props.update(() => studio.restoreApproved(p.id));
                    if (updated) {
                      const restored = selected(updated);
                      if (restored) watch(restored);
                      setCompare(undefined);
                      onNotice?.('已恢复上次定稿快照');
                    }
                  }}
                  revise={async (versions) => {
                    const base = versions[0];
                    if (versions.length > 1) {
                      const rejectable = versions.filter((v) => v.id !== p.selected);
                      const keptMaster = versions.find((v) => v.id === p.selected);
                      if (rejectable.length) {
                        const updated = await props.update(() => studio.reviewVersions(p.id, rejectable.map((v) => v.id), 'rejected'));
                        if (!updated) return;
                        onNotice?.(keptMaster ? `已退回对照候选「${rejectable[0].label}」，已采用主版保持不变` : '已将两个版本均标记为退回');
                      }
                      watch(keptMaster ?? base);
                      setCompare(undefined);
                      mark(undefined);
                      player.current?.clearLoop();
                      panel('chat');
                      draftEpochRef.current += 1;
                      draftGenerationRef.current += 1;
                      const promptText = keptMaster && rejectable.length
                        ? `退回对照候选「${rejectable[0].label}」，保留主版「${keptMaster.label}」，换个方向，`
                        : '「' + versions.map((v) => v.label).join('」和「') + '」都退回。换个方向，';
                      compose((prev) => buildReviseDraft(prev, promptText));
                      return;
                    }
                    watch(base);
                    setCompare(undefined);
                    mark(undefined);
                    player.current?.clearLoop();
                    panel('chat');
                    draftEpochRef.current += 1;
                    draftGenerationRef.current += 1;
                    compose((prev) => buildReviseDraft(prev, '修改「' + base.label + '」在 ' + time(pos) + ' 的动作，'));
                  }}
                />
              )}
            </motion.div>
          )}
        </aside>
      </main>
      {!cinema && (
        <DesktopStatus agents={agents} checking={checkingAgents} onOpenPalette={onOpenPalette}>
          {specs && <span className="dd-specs">{specs}</span>}
        </DesktopStatus>
      )}

      {exportOpen && <ExportDialog {...common} close={() => setExportOpen(false)} tasks={tasks} />}
    </div>
  );
}
