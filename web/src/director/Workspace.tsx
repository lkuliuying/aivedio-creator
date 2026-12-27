import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowsOutSimple, CaretDown, CaretLeft, ChatTeardropText, Export, SidebarSimple, SquaresFour, WarningCircle,
} from '@phosphor-icons/react';
import type { AgentInfo, Job, Mark as Annotation, Version } from '../../../shared/desktop.ts';
import { AudioPanel } from './AudioPanel.tsx';
import { Conversation, type Draft, type Pending } from './Conversation.tsx';
import { adopt, currentShot, selected, sessionFor, stages, type Common } from './model.ts';
import { Player, type PlayerHandle } from './Player.tsx';
import { ExportDialog, ProjectDialog, SyncDialog, TeamPanel, Versions } from './Production.tsx';
import { Shots } from './Shots.tsx';
import { IconButton, Mark, time } from './ui.tsx';
import './workspace.css';

const studio = window.studio!;
const layouts = {
  desk: [ChatTeardropText, '画面与对话'], board: [SquaresFour,'分镜总览'], cinema: [ArrowsOutSimple,'沉浸放映'],
} as const;
const panels = { chat:'对话', versions:'版本', audio:'声音', team:'团队' };
type Panel = keyof typeof panels;
type View = keyof typeof layouts;
type Props = Common & {
  tools: ReactNode; agents: AgentInfo[]; focus?: Job; leave:()=>void; tasks:()=>void;
};

export function Workspace(props: Props) {
  const {project:p, agents, focus, patch, run, leave, tools, tasks} = props;
  const [view, setView] = useState<View>('desk');
  const [tab, select] = useState<Panel>('chat');
  const [hidden, hide] = useState(false);
  const [idle, setIdle] = useState(false);
  const [modal, show] = useState<'info'|'sync'|'export'>();
  const [watchId, setWatch] = useState<string>();
  const [compareId, setCompare] = useState<string>();
  const [pos, setPosition] = useState(p.position);
  const [busy, lock] = useState(false);
  const [draft, compose] = useState<Draft>({text:'',targets:[p.team[0]?.agent ?? 'codex']});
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
  const {shot} = currentShot(p, version, position);
  const common = {project:p,patch,run,update:props.update};
  const newlyReturned = p.versions.filter(v => v.jobId && v.id !== version?.id && v.created > (selected(p)?.created ?? 0)).length;
  const change = (next:Partial<Draft>) => compose(prev => ({...prev,...next}));
  const close = () => show(undefined);
  const savePosition = useEffectEvent(() => {
    clearTimeout(timer.current);
    if (Math.abs(saved.current-location.current) < .001) return;
    saved.current = location.current;
    void patch({position:location.current});
  });
  useEffect(() => {
    window.addEventListener('pagehide',savePosition);
    return () => { window.removeEventListener('pagehide',savePosition); savePosition(); };
  }, []);
  function move(t:number,playing:boolean) {
    setPosition(t);
    location.current = t;
    if (playing) setStoryTime(undefined);
    clearTimeout(timer.current);
    if (!playing) timer.current = window.setTimeout(savePosition, 250);
    else if (Math.abs(t - saved.current) > 5) savePosition();
  }

  function layout(next:View) {
    if (next === 'cinema' && !cinema) previousView.current = view;
    if (next === 'desk') hide(false);
    if (next !== 'cinema') setIdle(false);
    setView(next);
  }
  function panel(next:Panel) {
    if (cinema) layout('desk');
    hide(false);
    select(next);
  }
  function watch(v:Version) {
    if (compareId === v.id) setCompare(version?.id);
    setWatch(v.id);
    setStoryTime(undefined);
    mark(undefined);
  }
  async function choose(v:Version) {
    const values = adopt(v, player.current?.time() ?? pos);
    if (p.stage === 'approved') values.stage = 'film';
    if (await patch(values)) {
      watch(v);
      setCompare(undefined);
      mark(undefined);
    }
  }
  function goto(m:Annotation) {
    setWatch(m.versionId);
    setCompare(undefined);
    mark(m);
    setStoryTime(undefined);
    player.current?.seek(m.time);
  }
  function begin(m:Pending) {
    mark(m);
    change({marker:m});
    panel('chat');
  }
  function resume(j:Job) {
    if (j.agent && p.team.some(t => t.agent === j.agent)) {
      const session = j.type === 'chat' ? j.session : undefined;
      change({targets:[j.agent],session,fresh:!session,...(j.status !== 'done' && {text:j.prompt})});
    }
    panel('chat');
  }
  const focusOn = useEffectEvent((job:Job) => {
    const v = p.versions.find(v => v.id === job.versionId || v.jobId === job.id);
    if (v) { watch(v); panel('versions'); }
    else if (job.agent) resume(job);
  });
  const team = p.team.map(m=>m.agent).join(',');
  useEffect(() => {
    if (p.team[0]) change({targets:[p.team[0].agent],session:undefined,fresh:false});
  }, [team]);
  useEffect(() => { if (focus) focusOn(focus); }, [focus]);
  useEffect(() => {
    const key = (event:KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || document.querySelector('dialog[open]') ||
        (event.target as HTMLElement)?.closest('input,select,textarea,[contenteditable=true]')) return;
      if (event.key.toLowerCase() === 'f') layout(cinema ? previousView.current : 'cinema');
      if (event.key.toLowerCase() === 'p' && view === 'desk') hide(old => !old);
    };
    window.addEventListener('keydown',key);
    return () => window.removeEventListener('keydown',key);
  }, [view]);

  async function submit(kind:'chat'|'make'|'save') {
    const prompt = draft.text.trim();
    if (busy || !prompt) return;
    lock(true);
    try {
      const anchor = draft.marker;
      if (anchor) {
        const note = {...anchor, text:prompt, id:crypto.randomUUID()};
        if (!await patch({marks:[...p.marks,note]})) return;
        change({marker:undefined});
      }
      if (kind === 'save') {change({text:''});return;}
      const range = player.current?.range();
      const start = anchor?.time ?? range?.[0] ?? storyTime ?? player.current?.time() ?? pos;
      const end = anchor?.end ?? (anchor ? undefined : range?.[1] ?? (shot && shot.end > start ? shot.end : undefined));
      const results = await Promise.all(draft.targets.map(agent => {
        const session = kind !== 'chat' || draft.fresh || draft.targets.length > 1 ? undefined :
          draft.session ?? sessionFor(p,agent);
        return run(() => studio.start(p.id,{type:kind, agent, prompt, session, time:start, end,
          versionId:anchor?.versionId ?? version?.id}));
      }));
      const failed = draft.targets.filter((_,i) => !results[i]);
      if (!failed.length) change({text:'',session:undefined,fresh:false});
      else change({targets:failed});
    } finally {lock(false);}
  }

  return <div className={'dd-work ' + view + (hidden && !board ? ' folded' : '') + (cinema && idle ? ' idle' : '')}>
    <header className="dd-top">
      <div className="dd-breadcrumb">
        <IconButton title="返回作品库" onClick={leave}><CaretLeft weight="bold"/></IconButton>
        <Mark/>
        <button className="dd-text dd-title" onClick={() => show('info')} title={p.title + ' · 作品信息'}>
          <b>{p.title}</b><CaretDown/>
        </button>
        {!!p.missing?.length && <IconButton title="查看缺失素材" onClick={() => show('info')}><WarningCircle color="#ffac93"/></IconButton>}
      </div>
      <nav className="dd-views" aria-label="切换视图">{(Object.keys(layouts) as View[]).map(k => {
        const [Icon,label] = layouts[k];
        return <button key={k} aria-pressed={k===view} onClick={() => layout(k)} title={label + (k==='cinema'?'　F':'')}>
          <Icon weight={k === view ? 'fill':'regular'}/><span>{label}</span>
        </button>;
      })}</nav>
      <div className="dd-actions">{tools}
        <button className="dd-export" onClick={() => {player.current?.pause();show('export');}}><Export/>导出</button>
      </div>
    </header>
    <main className="dd-desk">
      <div className="dd-version-line">
        <button className="dd-text" onClick={() => panel('versions')} title="查看和比较版本">
          <b>{version?.label ?? (p.versions.length ? '查看交回版本' : '画面版本')}</b><CaretDown/>
        </button>
        <small>{version && version.id !== p.selected ? '预览中' : stages[p.stage]}</small>
        {version?.width && version.height ? <span className="dd-current-shot">
          {version.width} × {version.height}{version.fps ? '　' + Number(version.fps.toFixed(2)) + ' fps' : ''}
        </span> : null}
        <div className="dd-actions">
          {p.legacy && <button className="dd-text" onClick={() => run(() => studio.legacy(p.id))}>兼容审片</button>}
          {version && version.id!==p.selected && <button className="dd-text" onClick={() => choose(version)}>采用此版</button>}
          <IconButton title={hidden ? '展开侧栏　P' : '收起侧栏　P'} onClick={() => hide(!hidden)}><SidebarSimple/></IconButton>
        </div>
      </div>
      <div className="dd-stage">
        <Player ref={player} project={p} version={version} compare={compare} immersive={cinema} compact={board}
          marker={draft.marker ?? pin} onPosition={move} onMark={begin} onExit={() => layout(previousView.current)} onIdle={setIdle}/>
      </div>
      <Shots project={p} version={version} position={position} board={board} setBoard={() => layout('board')}
        writeShots={shots => patch({shots})} seek={next => {
          if (player.current?.duration()) { setStoryTime(undefined); player.current.seek(next); }
          else setStoryTime(next);
        }}/>
      <aside className="dd-rail">
        <nav className="dd-panels" aria-label="创作工具">{(Object.keys(panels) as Panel[]).map(k =>
          <button key={k} aria-pressed={tab===k} onClick={() => panel(k)}>{panels[k]}
            {k === 'versions' && !!newlyReturned && <i title={'有 ' + newlyReturned + ' 个新版本'}/>}
          </button>)}</nav>
        {tab === 'chat' ? <Conversation {...{project:p,version,shot,draft,busy,submit,goTo:goto,resume,watch}}
          change={next => { if ('marker' in next && !next.marker) mark(undefined); change(next); }}
          cancel={j => run(() => studio.cancel(p.id,j.id))}/> :
          <div key={tab} className="dd-panel-scroll">
            {tab === 'team' && <TeamPanel {...common} agents={agents}/>}
            {tab === 'audio' && <>
              {version && version.id!==p.selected && version.tracks && <p className="dd-help">
                当前试听候选的独立声音。下方调整只影响已采用的版本。</p>}
              <AudioPanel {...common} pause={() => player.current?.pause()}/>
            </>}
            {tab === 'versions' && <Versions {...common} version={version} compare={compare} watch={watch} adopt={choose}
              pair={v => setCompare(v?.id)} revise={versions => {
                const base = versions[0];
                watch(base);
                setCompare(undefined);
                panel('chat');
                change({text:versions.length>1 ? '「'+versions.map(v => v.label).join('」和「')+'」都退回。换个方向，' :
                  '修改「'+base.label+'」在 '+time(pos)+' 的动作，'});
              }}/>}
          </div>}
      </aside>
    </main>
    {modal==='info' && <ProjectDialog {...common} close={close} sync={() => show('sync')}/>}
    {modal==='sync' && <SyncDialog {...common} close={close}/>}
    {modal==='export' && <ExportDialog {...common} close={close} tasks={tasks}/>}
  </div>;
}
