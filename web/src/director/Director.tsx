import './director.css';
import '../styles/product.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from 'motion/react';
import {
  ArrowUpRight, ChatTeardropText, Check, ClockCounterClockwise, Export,
  FilmSlate, FilmStrip, FolderOpen, GearSix, Play, WarningCircle, X,
} from '@phosphor-icons/react';
import { BRAND_DISPLAY, BRAND_ZH } from '../../../shared/brand.ts';
import { THEME_ORDER, THEME_SPECS } from '../../../shared/themes.ts';
import { DEFAULT_CODEX_QUOTA_POLICY, type AgentInfo, type AppSettings, type Job, type Kind, type Project } from '../../../shared/desktop.ts';
import type { CommandItem } from '../lib/commands.ts';
import { createShortcuts, ShortcutsContext } from '../lib/shortcuts.ts';
import { shot4 } from '../assets/mist/index.ts';
import { activeCrew } from '../features/crew/dispatch.ts';
import { preferenceWriter, type PendingPreferences } from '../features/notebook/preferences.ts';
import crewStyles from '../features/crew/Crew.module.css';
import { TOAST_VARIANTS, resolveEffectiveMotion } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { CommandPalette } from '../ui/CommandPalette/CommandPalette.tsx';
import { Tooltip, TooltipProvider } from '../ui/Tooltip/Tooltip.tsx';
import { Create } from '../features/library/CreateDialog.tsx';
import { Library, type VaultFilter } from './Library.tsx';
import { SettingsDialog, type SaveSettingsResult } from './SettingsDialog.tsx';
import { Workspace, type ProjectSession, type WorkspaceEntry } from './Workspace.tsx';
import { Dialog, DialogCloseButton, IconButton, Mark, when } from './ui.tsx';
import { jobLabel, kinds, mergeProjects, message, running, states } from './model.ts';
import type { Run } from './model.ts';

const studio = window.studio!;
type TaskFilter = 'all' | 'decision' | 'active' | 'done' | 'issue';
const pendingDecision = (job: Job) => job.status === 'waiting' && !!job.crew?.decision;
const needsAttention = (job: Job) => !pendingDecision(job) && ['error', 'interrupted', 'cancelled', 'waiting'].includes(job.status);

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'studio-slate',
  motion: 'system',
  worksRoot: '',
  externalWorks: [],
  codexQuotaPolicy: DEFAULT_CODEX_QUOTA_POLICY,
  agentDefaults: {},
};

function jobIcon(type: Job['type']) {
  if (type === 'export') return <Export />;
  if (type === 'preview') return <FilmSlate />;
  if (type === 'chat') return <ChatTeardropText />;
  return <FilmStrip />;
}

function useSystemReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export default function Director() {
  const [projects, setProjects] = useState<Project[]>();
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const shortcuts = useMemo(() => createShortcuts(settings.shortcuts), [settings.shortcuts]);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  settingsRef.current = settings;
  const [current, setCurrent] = useState<string>();
  const [entry, setEntry] = useState<WorkspaceEntry>();
  const creatingSample = useRef(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [focus, setFocus] = useState<Job>();
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [modal, show] = useState<'tasks' | 'settings'>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [createKind, setCreateKind] = useState<Kind>();
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<VaultFilter>('all');
  const [film, screen] = useState<{ p: Project; job: Job }>();
  const [error, setError] = useState('');
  const [notice, notify] = useState('');
  const [checking, check] = useState(false);
  const sessionsRef = useRef<Map<string, ProjectSession>>(new Map());
  const generation = useRef(0);
  const detectSeq = useRef(0);
  const systemReduced = useSystemReducedMotion();
  const effectiveMotion = resolveEffectiveMotion(settings.motion, systemReduced);

  const project = projects?.find((p) => p.id === current);
  const jobs = (projects ?? []).flatMap((p) => p.jobs.map((job) => ({ p, job }))).sort((a, b) => {
    const first = pendingDecision(a.job);
    const second = pendingDecision(b.job);
    if (first !== second) return first ? -1 : 1;
    if (first && a.p.id !== b.p.id) return a.p.title.localeCompare(b.p.title) || a.p.id.localeCompare(b.p.id);
    return b.job.created - a.job.created;
  });
  const decisions = jobs.filter(({ job }) => pendingDecision(job));
  const pendingByProject = new Map<string, number>();
  for (const { p } of decisions) pendingByProject.set(p.id, (pendingByProject.get(p.id) ?? 0) + 1);
  const active = jobs.filter(({ job }) => running(job)).length;
  const doneCount = jobs.filter(({ job }) => job.status === 'done').length;
  const issueCount = jobs.filter(({ job }) => needsAttention(job)).length;
  const visibleJobs = jobs.filter(({ job }) => {
    if (taskFilter === 'decision') return pendingDecision(job);
    if (taskFilter === 'active') return running(job);
    if (taskFilter === 'done') return job.status === 'done';
    if (taskFilter === 'issue') return needsAttention(job);
    return true;
  });

  const run: Run = useCallback(async <T,>(task: () => Promise<T>, text?: string) => {
    try {
      const result = await task();
      if (text) notify(text);
      return result;
    } catch (e) { setError(message(e)); }
  }, []);

  const refresh = useCallback(async () => {
    const seq = ++generation.current;
    const all = await run(() => studio.list());
    if (all && generation.current === seq) setProjects((previous) => mergeProjects(previous, all));
    return all;
  }, [run]);

  const detect = useCallback(async () => {
    const seq = ++detectSeq.current;
    check(true);
    const list = await run(() => studio.agents());
    if (detectSeq.current !== seq) return;
    if (list) setAgents(list);
    check(false);
  }, [run]);

  const update = useCallback((task: () => Promise<Project>) => run(async () => {
    const changed = await task();
    setProjects((all) => mergeProjects(all, [changed]));
    return changed;
  }), [run]);

  const [preferences, setPreferences] = useState<Record<string, PendingPreferences>>({});
  const [savePreferences] = useState(() => preferenceWriter(
    async (id, values) => !!await update(() => studio.patch(id, values)), setPreferences,
  ));

  const saveSession = useCallback((projectId: string, next: ProjectSession) => {
    sessionsRef.current.set(projectId, next);
  }, []);

  const patchSession = useCallback((projectId: string, updater: (prev: ProjectSession) => ProjectSession) => {
    const existing = sessionsRef.current.get(projectId);
    if (!existing) return;
    sessionsRef.current.set(projectId, updater(existing));
  }, []);

  const open = useCallback((p: Project, job?: Job) => {
    show(undefined);
    setProjects((all) => mergeProjects(all, [p]));
    setEntry(undefined);
    setCurrent(p.id);
    setFocus(job && { ...job });
  }, []);

  const openSample = useCallback(async (poster = shot4, shotId?: string) => {
    if (creatingSample.current) return;
    creatingSample.current = true;
    setSampleBusy(true);
    try {
      const p = await run(() => studio.sample(shotId));
      if (p) {
        open(p);
        setEntry({ poster, view: 'desk' });
      }
    } finally {
      creatingSample.current = false;
      setSampleBusy(false);
    }
  }, [open, run]);

  const applyDomSettings = useCallback((next: AppSettings, resolvedMotion: 'standard' | 'reduced') => {
    document.documentElement.dataset.theme = next.theme;
    document.documentElement.dataset.motion = next.motion;
    document.documentElement.dataset.effectiveMotion = resolvedMotion;
  }, []);

  useEffect(() => {
    applyDomSettings(settings, effectiveMotion);
  }, [applyDomSettings, settings, effectiveMotion]);

  const loadSettings = useCallback(async () => {
    if (typeof studio.settings !== 'function') {
      applyDomSettings(DEFAULT_SETTINGS, resolveEffectiveMotion(DEFAULT_SETTINGS.motion, systemReduced));
      return;
    }
    const loaded = await run(() => studio.settings());
    if (loaded) {
      setSettings(loaded);
      settingsRef.current = loaded;
    }
  }, [applyDomSettings, run, systemReduced]);

  const saveSettings = useCallback(async (patch: Partial<AppSettings>): Promise<SaveSettingsResult> => {
    const cur = settingsRef.current;
    let mergedAgentDefaults = cur.agentDefaults;
    if (patch.agentDefaults) {
      mergedAgentDefaults = { ...cur.agentDefaults };
      for (const [id, val] of Object.entries(patch.agentDefaults) as [keyof AppSettings['agentDefaults'], AppSettings['agentDefaults']['codex']][]) {
        if (!val) continue;
        mergedAgentDefaults[id] = { ...(cur.agentDefaults[id] ?? {}), ...val };
      }
    }
    const safePatch: Partial<AppSettings> = {
      ...patch,
      ...(patch.agentDefaults ? { agentDefaults: patch.agentDefaults } : {}),
    };
    if (typeof studio.updateSettings !== 'function') {
      const next = { ...cur, ...safePatch, agentDefaults: mergedAgentDefaults };
      settingsRef.current = next;
      setSettings(next);
      return { ok: true, settings: next };
    }
    const prevRoot = cur.worksRoot;
    try {
      const next = await studio.updateSettings(safePatch);
      settingsRef.current = next;
      setSettings(next);
      if (patch.worksRoot && patch.worksRoot !== prevRoot) void refresh();
      return { ok: true, settings: next };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  }, [refresh]);

  useEffect(() => {
    void loadSettings();
    void refresh();
    void detect();
    return studio.onChange(async (id, focus, jobId) => {
      const list = await refresh();
      if (focus && id) {
        const p = list?.find((item) => item.id === id);
        if (p) {
          show(undefined);
          setEntry(undefined);
          setCurrent(id);
          const job = p.jobs.find((j) => j.id === jobId);
          setFocus(job);
          if (job?.type === 'export' && job.status === 'done') screen({ p, job });
        }
      }
    });
  }, [loadSettings, refresh, detect]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const action = shortcuts.action(e, 'app');
      if (action === 'palette') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (action === 'settings') {
        e.preventDefault();
        setPaletteOpen(false);
        show('settings');
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [shortcuts]);

  useEffect(() => { document.title = (project ? project.title + ' · ' : '') + BRAND_DISPLAY; }, [project?.title]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(''), 3400);
    return () => clearTimeout(timer);
  }, [notice]);

  const commands = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      { id: 'new-music', label: '新建歌曲 MV', group: '创作', keywords: ['music', 'mv', 'song'], execute: () => setCreateKind('music') },
      { id: 'new-narration', label: '新建已有旁白短片', group: '创作', keywords: ['narration', 'voice'], execute: () => setCreateKind('narration') },
      { id: 'new-article', label: '从文章改编新建', group: '创作', keywords: ['article', 'script'], execute: () => setCreateKind('article') },
      { id: 'new-idea', label: '从一句灵感新建', group: '创作', keywords: ['idea', 'blank'], execute: () => setCreateKind('idea') },
      { id: 'open-existing', label: '打开已有工程目录', group: '创作', keywords: ['open', 'import', 'linked'], execute: () => setCreateKind('linked') },
      { id: 'open-sample', label: '载入内置示例工程', group: '创作', keywords: ['sample', 'demo'], execute: () => { void openSample(); } },
    ];
    if (project) {
      list.push({ id: 'go-library', label: '返回作品库', group: '导航', keywords: ['home', 'library'], shortcut: shortcuts.label('library'), execute: () => { setCurrent(undefined); setFocus(undefined); } });
    }
    for (const p of projects ?? []) {
      list.push({
        id: 'proj-' + p.id,
        label: p.title,
        subtitle: kinds[p.kind],
        group: '切换工程',
        keywords: [p.kind, p.brief],
        execute: () => open(p),
      });
    }
    list.push(
      { id: 'open-tasks', label: '打开后台任务中心', group: '应用', keywords: ['tasks', 'jobs', 'queue'], execute: () => show('tasks') },
      { id: 'open-settings', label: '打开设置中心', group: '应用', keywords: ['settings', 'theme', 'agent', '快捷键'], shortcut: shortcuts.label('settings'), execute: () => show('settings') },
    );
    for (const themeId of THEME_ORDER) {
      const spec = THEME_SPECS[themeId];
      list.push({
        id: 'theme-' + themeId,
        label: `切换为${spec.name}`,
        subtitle: spec.desc,
        group: '外观',
        keywords: ['theme', themeId, spec.name],
        execute: () => { void saveSettings({ theme: themeId }).then((res) => { if (res.ok) notify(`已切换为${spec.name}`); }); },
      });
    }
    return list;
  }, [open, openSample, project, projects, saveSettings, shortcuts]);

  const tools = <>
    <Tooltip label={decisions.length ? `后台任务中心 · ${decisions.length} 项待拍板` : '后台任务中心'}>
      <button className={'dd-text dd-tasks-button' + (active > 0 ? ' active' : '')}
        onClick={() => { setTaskFilter(decisions.length ? 'decision' : 'all'); show('tasks'); }} aria-label="后台任务中心">
        {active > 0 ? <span className="dd-live-dot" aria-hidden="true" /> : <ClockCounterClockwise />}
        <span>任务</span>
        {decisions.length > 0 ? <b className={crewStyles.badge}>待拍板 {decisions.length}</b> : active > 0 && <b>{active}</b>}
      </button>
    </Tooltip>
    {!project && <Tooltip label="设置中心" shortcut={shortcuts.label('settings')}>
      <IconButton title="设置" onClick={() => show('settings')}><GearSix /></IconButton>
    </Tooltip>}
  </>;
  const close = () => show(undefined);

  return (
    <MotionConfig reducedMotion={effectiveMotion === 'reduced' ? 'always' : 'never'}>
      <ShortcutsContext value={shortcuts}><TooltipProvider>
        <div className="dd">
          {!projects ? <div className="dd-loading"><Mark size={20} /><span>正在进入{BRAND_ZH}工作台…</span></div> : !project ? (
            <Library
              projects={projects}
              worksRoot={settings.worksRoot}
              search={librarySearch}
              onSearchChange={setLibrarySearch}
              filter={libraryFilter}
              onFilterChange={setLibraryFilter}
              run={run}
              tools={tools}
              open={open}
              sessionFor={(id) => sessionsRef.current.get(id)}
              sampleBusy={sampleBusy}
              onOpenSample={openSample}
              onReview={(p, watchId, view, startAt) => { open(p); setEntry({ watchId, view, startAt }); }}
              onOpenPalette={() => setPaletteOpen(true)}
            />
          ) : (
            <Workspace
              key={project.id}
              project={preferences[project.id] ? { ...project, ...preferences[project.id].values } : project}
              pendingPreferences={preferences[project.id]}
              savePreferences={values => void savePreferences(project.id, values)}
              projects={projects}
              settings={settings}
              entry={entry}
              onSettings={() => show('settings')}
              initialSession={sessionsRef.current.get(project.id)}
              onSessionChange={(next) => saveSession(project.id, next)}
              onPatchSession={patchSession}
              selectProject={(p) => open(p)}
              createWork={(kind) => setCreateKind(kind)}
              onOpenPalette={() => setPaletteOpen(true)}
              run={run}
              tools={tools}
              agents={agents}
              checkingAgents={checking}
              focus={focus}
              onNotice={notify}
              leave={() => { setCurrent(undefined); setFocus(undefined); }}
              tasks={() => show('tasks')}
              update={update}
              patch={(fields) => update(() => studio.patch(project.id, fields))}
              onRetryDetect={detect}
            />
          )}

          {createKind && (
            <Create
              initial={createKind}
              worksRoot={settings.worksRoot}
              open={(p) => { setCreateKind(undefined); open(p); }}
              close={() => setCreateKind(undefined)}
              run={run}
            />
          )}

          {modal === 'settings' && (
            <SettingsDialog
              settings={settings}
              onSaveSettings={saveSettings}
              agents={agents}
              checking={checking}
              onDetect={detect}
              project={project}
              projects={projects ?? []}
              run={run}
              close={close}
            />
          )}

          {modal === 'tasks' && (
            <Dialog title="后台任务中心" subtitle={decisions.length
              ? `${pendingByProject.size} 部作品有 ${decisions.length} 项待拍板`
              : active ? `${active} 项任务正在运行` : `共 ${jobs.length} 条任务记录`} wide close={close}>
              <div className="dd-task-toolbar">
                <LayoutGroup id="dd-task-filter">
                  <div className="dd-filter-pills" role="group" aria-label="筛选任务状态">
                    {([
                      ['all', '全部', jobs.length],
                      ['decision', '待拍板', decisions.length],
                      ['active', '进行中', active],
                      ['done', '已完成', doneCount],
                      ['issue', '待处理 / 异常', issueCount],
                    ] as const).map(([key, label, count]) => (
                      <button key={key} type="button" aria-pressed={taskFilter === key} onClick={() => setTaskFilter(key)}>
                        {taskFilter === key && <SlideThumb layoutId="pill" className="dd-slide-pill" />}
                        {label}<span>{count}</span>
                      </button>
                    ))}
                  </div>
                </LayoutGroup>
              </div>
              <div className="dd-task-list">
                {!visibleJobs.length && (
                  <p className="dd-none">
                    {jobs.length ? '当前筛选下没有任务记录。' : '还没有任务。交办、讨论、预览渲染与导出记录会汇总在这里。'}
                  </p>
                )}
                {visibleJobs.map(({ p, job: j }, index) => (
                  <article key={j.id} className={'dd-task-card ' + j.status}>
                    {pendingDecision(j) && p.id !== visibleJobs[index - 1]?.p.id &&
                      <h3 className={crewStyles.group}>{p.title} · {pendingByProject.get(p.id)} 项待拍板</h3>}
                    <div className="dd-task-head">
                      <span className={'dd-task-icon ' + j.type}>{jobIcon(j.type)}</span>
                      <div className="dd-task-meta">
                        <div className="dd-between">
                          <b>{pendingDecision(j) ? '剧组协作' : p.title}</b>
                          <span className={'dd-pill dd-state ' + j.status}>
                            {running(j) && <span className="dd-live-dot" aria-hidden="true" />}
                            {pendingDecision(j) ? '待拍板' : states[j.status]}
                          </span>
                        </div>
                        <small>{jobLabel(j)} · {when(j.created)}</small>
                      </div>
                    </div>
                    {j.prompt && <p className="dd-task-prompt">{j.prompt}</p>}
                    {pendingDecision(j) && <p className={crewStyles.question}>{j.crew?.decision?.question}</p>}
                    {!pendingDecision(j) && (j.message || j.reply) && (
                      <details className="dd-task-log" open={j.status === 'error' || j.status === 'waiting'}>
                        <summary>{j.status === 'error' ? '查看失败原因' : '查看进度与回复'}</summary>
                        <p>{j.reply || j.message}</p>
                      </details>
                    )}
                    {running(j) && j.message && <small className="dd-task-live">{j.message.slice(-120)}</small>}
                    <div className="dd-row dd-task-actions">
                      {(running(j) || activeCrew(j) || (j.crew && j.status === 'error')) && <button className="dd-danger-ghost"
                        onClick={() => run(() => studio.cancel(p.id, j.id))}>{j.crew ? '叫停本次协作' : '取消任务'}</button>}
                      {j.output && j.type === 'export' && j.status === 'done' && <button onClick={() => screen({ p, job: j })}><Play weight="fill" />回看成片</button>}
                      {j.output && j.status === 'done' && <button onClick={() => run(() => studio.reveal(p.id, j.id))}><FolderOpen />查看文件</button>}
                      <button className="dd-text" onClick={() => open(p, j)}>
                        {pendingDecision(j) ? '去拍板' : j.versionId ? '查看版本' : j.crew ? '查看主创简报' : j.session ? '继续对话' : '回到作品'}<ArrowUpRight />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </Dialog>
          )}

          {film && (
            <Dialog wide title={'回看成片 · ' + film.p.title} subtitle={'导出完成 · ' + when(film.job.created)} close={() => screen(undefined)}>
              <div className="dd-screening-stage">
                <video src={studio.media(film.p.id, 'exports/' + film.job.id)} autoPlay controls />
              </div>
              <footer>
                <button onClick={() => run(() => studio.reveal(film.p.id, film.job.id))}><FolderOpen />在资源管理器中查看</button>
                <DialogCloseButton className="dd-primary">关闭</DialogCloseButton>
              </footer>
            </Dialog>
          )}

          {error && (
            <Dialog title="操作未完成" close={() => setError('')}>
              <div className="dd-form dd-error"><WarningCircle size={22} weight="fill" /><p>{error}</p></div>
              <footer>
                {!projects && <button onClick={() => { setError(''); void refresh(); }}>重试</button>}
                <DialogCloseButton className="dd-primary">知道了</DialogCloseButton>
              </footer>
            </Dialog>
          )}

          {paletteOpen && <CommandPalette commands={commands} onClose={() => setPaletteOpen(false)} />}

          <AnimatePresence>
            {notice && (
              <motion.button
                key="notice"
                role="status"
                className="dd-toast"
                variants={TOAST_VARIANTS}
                initial="hidden"
                animate="visible"
                exit="exit"
                onClick={() => notify('')}
              >
                <span className="dd-toast-icon"><Check weight="bold" /></span>
                <span>{notice}</span>
                <X className="dd-toast-close" />
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </TooltipProvider></ShortcutsContext>
    </MotionConfig>
  );
}
