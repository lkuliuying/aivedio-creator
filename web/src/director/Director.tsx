import './director.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  ArrowClockwise, ArrowUpRight, ChatTeardropText, Check, ClockCounterClockwise, Export,
  FilmSlate, FilmStrip, FolderOpen, GearSix, Play, WarningCircle, X,
} from '@phosphor-icons/react';
import type { AgentInfo, Job, Kind, Project } from '../../../shared/desktop.ts';
import { TOAST_VARIANTS } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { Create, Library } from './Library.tsx';
import { Workspace } from './Workspace.tsx';
import { Dialog, DialogCloseButton, IconButton, Mark, when } from './ui.tsx';
import { jobLabel, mergeProjects, message, running, states } from './model.ts';
import type { Run } from './model.ts';

const studio = window.studio!;
type TaskFilter = 'all' | 'active' | 'done' | 'issue';

const shortcuts = [
  ['空格', '播放 / 暂停'],
  ['← / →', '上一帧 / 下一帧'],
  ['Shift + ← / →', '后退 / 前进一秒'],
  ['D', '开启框选批注'],
  ['Ctrl + Enter', '保存批注或发送'],
  ['Shift + 拖动时间轴', '设置循环区间'],
  ['L', '循环当前镜头 / 清除'],
  ['R', '从选区或片头播放'],
  ['1 / 2 / 按住 Q', '单看 A / B / 暂看 B'],
  ['M', '静音 / 取消静音'],
  ['P', '收起 / 展开右侧栏'],
  ['F / Esc', '进入 / 退出沉浸放映'],
] as const;

function jobIcon(type: Job['type']) {
  if (type === 'export') return <Export />;
  if (type === 'preview') return <FilmSlate />;
  if (type === 'chat') return <ChatTeardropText />;
  return <FilmStrip />;
}

export default function Director() {
  const [projects, setProjects] = useState<Project[]>();
  const [current, setCurrent] = useState<string>();
  const [focus, setFocus] = useState<Job>();
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [modal, show] = useState<'tasks' | 'settings'>();
  const [createKind, setCreateKind] = useState<Kind>();
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');
  const [film, screen] = useState<{ p: Project; job: Job }>();
  const [error, setError] = useState('');
  const [notice, notify] = useState('');
  const [checking, check] = useState(false);
  const generation = useRef(0);
  const project = projects?.find(p => p.id === current);
  const jobs = (projects ?? []).flatMap(p => p.jobs.map(job => ({ p, job }))).sort((a, b) => b.job.created - a.job.created);
  const active = jobs.filter(({ job }) => running(job)).length;
  const doneCount = jobs.filter(({ job }) => job.status === 'done').length;
  const issueCount = jobs.filter(({ job }) => ['error', 'interrupted', 'cancelled', 'waiting'].includes(job.status)).length;
  const visibleJobs = jobs.filter(({ job }) => {
    if (taskFilter === 'active') return running(job);
    if (taskFilter === 'done') return job.status === 'done';
    if (taskFilter === 'issue') return ['error', 'interrupted', 'cancelled', 'waiting'].includes(job.status);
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
    if (all && generation.current === seq) setProjects(previous => mergeProjects(previous, all));
    return all;
  }, [run]);
  const detect = useCallback(async () => {
    check(true);
    const list = await run(() => studio.agents());
    if (list) setAgents(list);
    check(false);
  }, [run]);
  const update = useCallback((task: () => Promise<Project>) => run(async () => {
    const changed = await task();
    setProjects(all => mergeProjects(all, [changed]));
    return changed;
  }), [run]);

  function open(p: Project, job?: Job) {
    show(undefined);
    setProjects(all => mergeProjects(all, [p]));
    setCurrent(p.id);
    setFocus(job);
  }

  useEffect(() => {
    void refresh();
    void detect();
    return studio.onChange(async (id, focus, jobId) => {
      const list = await refresh();
      if (focus && id) {
        const p = list?.find(item => item.id === id);
        if (p) {
          show(undefined);
          setCurrent(id);
          const job = p.jobs.find(j => j.id === jobId);
          setFocus(job);
          if (job?.type === 'export' && job.status === 'done') screen({ p, job });
        }
      }
    });
  }, [refresh, detect]);

  useEffect(() => { document.title = (project ? project.title + ' · ' : '') + 'VideoCut 试片室'; }, [project?.title]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(''), 3600);
    return () => clearTimeout(timer);
  }, [notice]);

  const tools = <>
    <button className={'dd-text dd-tasks-button' + (active > 0 ? ' active' : '')} onClick={() => show('tasks')} title="后台任务中心">
      {active > 0 ? <span className="dd-live-dot" aria-hidden="true" /> : <ClockCounterClockwise />}
      <span>任务</span>
      {active > 0 && <b>{active}</b>}
    </button>
    <IconButton title="设置" onClick={() => show('settings')}><GearSix /></IconButton>
  </>;
  const close = () => show(undefined);

  return <div className="dd">
    {!projects ? <div className="dd-loading"><Mark /><span>正在进入试片室…</span></div> : !project ?
      <Library projects={projects} run={run} tools={tools} open={open} /> :
      <Workspace key={project.id} project={project} projects={projects} selectProject={p => open(p)}
        createWork={kind => setCreateKind(kind)} run={run} tools={tools} agents={agents} focus={focus}
        leave={() => { setCurrent(undefined); setFocus(undefined); }} tasks={() => show('tasks')}
        update={update} patch={fields => update(() => studio.patch(project.id, fields))} />}

    {createKind && <Create initial={createKind} open={p => { setCreateKind(undefined); open(p); }} close={() => setCreateKind(undefined)} run={run} />}

    {modal === 'settings' && <Dialog title="设置" subtitle="本机 Agent、快捷键与存储路径" wide close={close}>
      <div className="dd-form dd-settings">
        <section className="dd-section-card">
          <div className="dd-between">
            <div className="dd-card-head">
              <h3>本机 Agent 环境</h3>
              <small>检测到命令行客户端后，可在作品的「团队」面板分配职责</small>
            </div>
            <button className="dd-text" onClick={detect} disabled={checking}>
              <ArrowClockwise className={checking ? 'dd-spin' : ''} />{checking ? '检测中…' : '重新检测'}
            </button>
          </div>
          <div className="dd-agent-list">
            {agents.map(a => <div className="dd-agent" key={a.id}>
              <div className="dd-agent-meta">
                <span className={'dd-dot ' + (a.available ? 'ok' : 'off')} aria-hidden="true" />
                <div>
                  <b>{a.name}</b>
                  <small>{a.version || a.error || '未找到可执行命令'}</small>
                </div>
              </div>
              <span className={'dd-pill ' + (a.available ? 'ok' : 'muted')}>{a.available ? '已检测到' : '未检测到'}</span>
            </div>)}
          </div>
          <p className="dd-help">登录状态与剩余额度以实际接单时客户端反馈为准，应用不会修改全局 Agent 配置。</p>
        </section>

        <section className="dd-section-card">
          <details className="dd-keys" open>
            <summary>审片快捷键速查</summary>
            <div className="dd-keys-grid">
              {shortcuts.map(([key, action]) => <div className="dd-key-item" key={key}>
                <span>{action}</span><kbd>{key}</kbd>
              </div>)}
            </div>
          </details>
        </section>

        <section className="dd-section-card">
          <div className="dd-between">
            <div className="dd-card-head">
              <h3>本机存储与后台托盘</h3>
              <small>制作、渲染或导出进行时关闭窗口，任务会自动转入系统托盘继续执行。</small>
            </div>
            {!!(project || projects?.[0]) && <button onClick={() => run(() => studio.reveal((project ?? projects![0]).id))}>
              <FolderOpen />打开{project ? '当前' : '最近'}作品目录
            </button>}
          </div>
        </section>
      </div>
    </Dialog>}

    {modal === 'tasks' && <Dialog title="后台任务中心" subtitle={active ? `${active} 项任务正在运行` : `共 ${jobs.length} 条任务记录`} wide close={close}>
      <div className="dd-task-toolbar">
        <LayoutGroup id="dd-task-filter">
          <div className="dd-filter-pills" role="group" aria-label="筛选任务状态">
            {([
              ['all', '全部', jobs.length],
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
        {!visibleJobs.length && <p className="dd-none">
          {jobs.length ? '当前筛选下没有任务记录。' : '还没有任务。交办、讨论、预览渲染与导出记录会汇总在这里。'}
        </p>}
        {visibleJobs.map(({ p, job: j }) => <article key={j.id} className={'dd-task-card ' + j.status}>
          <div className="dd-task-head">
            <span className={'dd-task-icon ' + j.type}>{jobIcon(j.type)}</span>
            <div className="dd-task-meta">
              <div className="dd-between">
                <b>{p.title}</b>
                <span className={'dd-pill dd-state ' + j.status}>
                  {running(j) && <span className="dd-live-dot" aria-hidden="true" />}
                  {states[j.status]}
                </span>
              </div>
              <small>{jobLabel(j)} · {when(j.created)}</small>
            </div>
          </div>
          {j.prompt && <p className="dd-task-prompt">{j.prompt}</p>}
          {(j.message || j.reply) && <details className="dd-task-log" open={j.status === 'error' || j.status === 'waiting'}>
            <summary>{j.status === 'error' ? '查看失败原因' : '查看进度与回复'}</summary>
            <p>{j.reply || j.message}</p>
          </details>}
          {running(j) && j.message && <small className="dd-task-live">{j.message.slice(-120)}</small>}
          <div className="dd-row dd-task-actions">
            {running(j) && <button className="dd-danger-ghost" onClick={() => run(() => studio.cancel(p.id, j.id))}>取消任务</button>}
            {j.output && j.type === 'export' && j.status === 'done' && <button onClick={() => screen({ p, job: j })}><Play weight="fill" />回看成片</button>}
            {j.output && j.status === 'done' && <button onClick={() => run(() => studio.reveal(p.id, j.id))}><FolderOpen />查看文件</button>}
            <button className="dd-text" onClick={() => open(p, j)}>
              {j.versionId ? '查看版本' : j.session ? '继续对话' : '回到作品'}<ArrowUpRight />
            </button>
          </div>
        </article>)}
      </div>
    </Dialog>}

    {film && <Dialog wide title={'回看成片 · ' + film.p.title} subtitle={'导出完成 · ' + when(film.job.created)} close={() => screen(undefined)}>
      <div className="dd-screening-stage">
        <video src={studio.media(film.p.id, 'exports/' + film.job.id)} autoPlay controls />
      </div>
      <footer>
        <button onClick={() => run(() => studio.reveal(film.p.id, film.job.id))}><FolderOpen />在资源管理器中查看</button>
        <DialogCloseButton className="dd-primary">关闭</DialogCloseButton>
      </footer>
    </Dialog>}

    {error && <Dialog title="操作未完成" close={() => setError('')}>
      <div className="dd-form dd-error"><WarningCircle size={22} weight="fill" /><p>{error}</p></div>
      <footer>
        {!projects && <button onClick={() => { setError(''); void refresh(); }}>重试</button>}
        <DialogCloseButton className="dd-primary">知道了</DialogCloseButton>
      </footer>
    </Dialog>}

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
  </div>;
}
