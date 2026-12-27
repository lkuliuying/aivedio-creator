import './director.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowClockwise, ArrowUpRight, Check, ClockCounterClockwise, FolderOpen, GearSix, WarningCircle, X } from '@phosphor-icons/react';
import type { AgentInfo, Job, Project } from '../../../shared/desktop.ts';
import { Library } from './Library.tsx';
import { Workspace } from './Workspace.tsx';
import { Dialog, IconButton, Mark, when } from './ui.tsx';
import { jobLabel, mergeProjects, message, running, states } from './model.ts';
import type { Run } from './model.ts';

const studio = window.studio!;

export default function Director() {
  const [projects, setProjects] = useState<Project[]>();
  const [current, setCurrent] = useState<string>();
  const [focus, setFocus] = useState<Job>();
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [modal, show] = useState<'tasks'|'settings'>();
  const [film, screen] = useState<{p: Project; job: Job}>();
  const [error, setError] = useState('');
  const [notice, notify] = useState('');
  const [checking, check] = useState(false);
  const generation = useRef(0);
  const project = projects?.find(p => p.id === current);
  const jobs = (projects ?? []).flatMap(p => p.jobs.map(job => ({ p, job }))).sort((a,b) => b.job.created - a.job.created);
  const active = jobs.filter(({job}) => running(job)).length;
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
    if (all && generation.current === seq) setProjects(previous => mergeProjects(previous,all));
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
    setProjects(all => mergeProjects(all,[changed]));
    return changed;
  }), [run]);
  function open(p: Project, job?: Job) {
    show(undefined);
    setProjects(all => mergeProjects(all,[p]));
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
          if (job?.type === 'export' && job.status === 'done') screen({p,job});
        }
      }
    });
  }, [refresh, detect]);
  useEffect(() => { document.title = (project ? project.title + ' · ' : '') + 'VideoCut 试片室'; }, [project?.title]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const tools = <>
    <button className="dd-text dd-tasks-button" onClick={() => show('tasks')} title="所有作品的任务">
      <ClockCounterClockwise /><span>任务</span>{active > 0 && <b>{active}</b>}
    </button>
    <IconButton title="设置" onClick={() => show('settings')}><GearSix /></IconButton>
  </>;
  const close = () => show(undefined);
  return <div className="dd">
    {!projects ? <div className="dd-loading"><Mark /> 正在读取作品库…</div> : !project ?
      <Library projects={projects} run={run} tools={tools} open={open} /> :
      <Workspace key={project.id} project={project} run={run} tools={tools} agents={agents} focus={focus}
        leave={() => { setCurrent(undefined); setFocus(undefined); }} tasks={() => show('tasks')}
        update={update} patch={fields => update(() => studio.patch(project.id,fields))} />}
    {modal === 'settings' && <Dialog title="设置" close={close}>
      <div className="dd-form">
        <div className="dd-between"><h3>本机 Agent</h3><button className="dd-text" onClick={detect} disabled={checking}>
          <ArrowClockwise className={checking ? 'dd-spin' : ''}/>{checking ? '检测中…' : '重新检测'}</button></div>
        <div>{agents.map(a => <div className="dd-agent" key={a.id}>
          <div><b>{a.name}</b><small>{a.version || a.error}</small></div>
          <span className={a.available ? 'dd-ok' : 'dd-muted'}>{a.available ? '已检测到' : '未检测到'}</span></div>)}</div>
        <p className="dd-help">本机命令可用后，可以在每部作品的「团队」中分配职责和管理授权。登录状态与剩余额度以实际任务为准。</p>
        <hr/>
        <details className="dd-keys">
          <summary>审片快捷键</summary>
          {[
            ['空格','播放或暂停'],['← →','上、下一帧'],['Shift + ← →','跳转一秒'],
            ['D','框选批注'],['Shift + 拖动时间轴','设置循环范围'],['L','循环当前镜头或清除循环'],
            ['R','从选区或影片开头播放'],['1 / 2 / Q','切到 A、B 或按住 Q 暂看 B'],
            ['M','静音'],['P','收起或展开侧栏'],['F','进入或退出沉浸放映'],
          ].map(([key,action]) => <div className="dd-between" key={key}><span>{action}</span><kbd>{key}</kbd></div>)}
        </details>
        <hr/>
        <h3>本机存储与后台任务</h3>
        <p className="dd-help">项目记录和候选版本保存在本机。制作或导出时关窗，任务会在系统托盘继续运行。</p>
        {!!(project || projects?.[0]) && <button onClick={() => run(() => studio.reveal((project ?? projects![0]).id))}>
          <FolderOpen/>打开{project ? '当前' : '最近'}作品的工作目录</button>}
      </div>
    </Dialog>}
    {modal === 'tasks' && <Dialog title="所有任务" wide close={close}>
      <div className="dd-task-list">
        {!jobs.length && <p className="dd-none">还没有任务。交办、讨论和导出记录会出现在这里。</p>}
        {jobs.map(({p,job:j}) => <article key={j.id}>
          <div className="dd-between"><b>{p.title}</b>
            <span className={'dd-state ' + j.status}>{states[j.status]}</span></div>
          <small>{jobLabel(j)}　·　{when(j.created)}</small>
          <p>{j.prompt}</p>
          {(j.message || j.reply) && <details open={j.status === 'error' || j.status === 'waiting'}>
            <summary>{j.status === 'error' ? '查看原因' : '查看进度与回复'}</summary>
            <p>{j.reply || j.message}</p>
          </details>}
          {running(j) && j.message && <small>{j.message.slice(-120)}</small>}
          <div className="dd-row">
            {running(j) && <button onClick={() => run(() => studio.cancel(p.id,j.id))}>取消任务</button>}
            {j.output && j.type === 'export' && j.status === 'done' && <button onClick={() => screen({p, job:j})}>回看成片</button>}
            {j.output && j.status === 'done' && <button onClick={() => run(() => studio.reveal(p.id,j.id))}><FolderOpen/>查看文件</button>}
            <button className="dd-text" onClick={() => open(p,j)}>
              {j.versionId ? '查看版本' : j.session ? '继续对话' : '回到作品'}<ArrowUpRight/></button>
          </div>
        </article>)}
      </div>
    </Dialog>}
    {film && <Dialog wide title={'回看成片 · ' + film.p.title} close={() => screen(undefined)}>
      <video src={studio.media(film.p.id,'exports/' + film.job.id)} autoPlay controls style={{width:'100%',maxHeight:'65vh'}}/>
    </Dialog>}
    {error && <Dialog title="操作未完成" close={() => setError('')}>
      <div className="dd-form dd-error"><WarningCircle size={24}/><p>{error}</p></div>
      <footer>{!projects && <button onClick={() => { setError(''); void refresh(); }}>重试</button>}
        <button className="dd-primary" onClick={() => setError('')}>知道了</button></footer>
    </Dialog>}
    {notice && <button role="status" className="dd-toast" onClick={() => notify('')}><Check/>{notice}<X/></button>}
  </div>;
}
