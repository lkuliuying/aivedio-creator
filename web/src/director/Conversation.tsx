import { useEffect, useRef } from 'react';
import { ArrowRight, ArrowUpLeft, ChatCircle, ClockCounterClockwise, PushPin, ShootingStar, X } from '@phosphor-icons/react';
import type { AgentId, Job, Mark, Project, Shot, Version } from '../../../shared/desktop.ts';
import { agents, jobLabel, running, sessionFor, states } from './model.ts';
import { IconButton, time, when } from './ui.tsx';

export type Pending = Omit<Mark,'id'|'text'>;
export type Draft = {
  text:string; marker?:Pending; targets:AgentId[]; session?:string; fresh?:boolean;
};

type Props = {
  project:Project; version?:Version; shot?:Shot; draft:Draft; change:(fields:Partial<Draft>)=>void;
  busy:boolean; submit:(kind:'chat'|'make'|'save')=>void; goTo:(mark:Mark)=>void;
  resume:(job:Job)=>void; watch:(version:Version)=>void; cancel:(job:Job)=>void;
};

export function Conversation({project:p,version,shot,draft,change,busy,submit,goTo,resume,watch,cancel}:Props) {
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const jobs = p.jobs.filter(j => j.agent);
  const marks = p.marks.filter(m => m.versionId === version?.id);
  const last = jobs.at(-1);
  const single = draft.targets.length === 1;
  const session = draft.session ?? (!draft.fresh && single && sessionFor(p,draft.targets[0]));
  const other = draft.marker && draft.marker.versionId !== version?.id;
  const subject = shot ? '「'+shot.title+'」' : '这一镜';
  const starters = version ? [
    ['试另一种拍法', '保留'+subject+'的主体和时长，试一种不同的构图和运镜。'],
    ['调整动作节奏', '调整'+subject+'的动作节奏，保留原声和切镜时间。'],
  ] : [
    ['讨论故事方向', '围绕这部作品的创意，提出两个情绪明显不同的故事方向。'],
    ['试做有声样片', '选择最能体现故事氛围的一幕，先做一段有声样片。'],
  ];
  useEffect(() => {
    if (feed.current && (last || marks.length)) feed.current.scrollTop = feed.current.scrollHeight;
  },[last?.id,last?.status,marks.length]);
  useEffect(() => { if (draft.marker || draft.session) input.current?.focus(); },[draft.marker,draft.session]);

  return <>
    <div className="dd-feed" ref={feed}>
      <div className="dd-feed-title">
        <b>{jobs.length ? '制作记录' : '与 AI 协作'}</b>
        {session && <button className="dd-text" onClick={() => change({session:undefined,fresh:true})}>
          <ChatCircle/>新对话</button>}
      </div>
      {!jobs.length && <div className="dd-intent">
        <div><ShootingStar size={18}/>创作起点</div>
        {p.brief ? <p>{p.brief}</p> : <p>{version ? '播放时按 D，框住想改的地方。也可以直接说出你希望保留的动作和节奏。'
          : '先和团队聊聊故事与画风，或直接交办第一版。'}</p>}
        {!marks.length && !draft.text && !draft.marker && <section className="dd-starters">
          <small>{version ? '从' + subject + '开始' : '第一步'}</small>
          {starters.map(([label,text]) => <button key={label} onClick={() => {
            change({text}); input.current?.focus();
          }}>{label}<ArrowUpLeft/></button>)}
        </section>}
      </div>}
      {jobs.map(j => {
        const candidate = p.versions.find(v => v.id === j.versionId || v.jobId === j.id);
        return <article className="dd-message" key={j.id}>
          <p className="dd-request">{j.prompt}</p>
          <div className="dd-between">
            <strong>{jobLabel(j)}</strong>
            <small title={when(j.created)} className={'dd-state ' + j.status}>{states[j.status]}</small>
          </div>
          <p>{j.reply || j.message || (running(j) ? '正在等待接单…' : '')}</p>
          <div className="dd-row">
            {candidate && <button onClick={() => watch(candidate)}>查看版本<ArrowRight/></button>}
            {running(j) ? <button className="dd-text" onClick={() => cancel(j)}>取消任务</button>
              : <button className="dd-text" onClick={() => { resume(j); input.current?.focus(); }}>
                <ClockCounterClockwise/>{j.status === 'done' ? '接着聊' : '重新编辑'}</button>}
          </div>
        </article>;
      })}
      {marks.length > 0 && <div className="dd-marks">
        <b>此版批注 · {marks.length}</b>
        {marks.map(m => <button key={m.id} title="回到批注位置" onClick={() => goTo(m)}>
          <time>{time(m.time)}</time><span>{m.text}</span>
        </button>)}
      </div>}
    </div>
    <div className="dd-compose">
      <div className="dd-recipients">
        {p.team.map(member => {
          const id = member.agent;
          const chosen = draft.targets.includes(id);
          return <button key={id} title={member.role + ' · 可多选并行制作'} aria-pressed={chosen}
            onClick={() => {
              const targets = chosen ? draft.targets.filter(x => x!==id) : [...draft.targets,id];
              if (targets.length) change({targets,session:undefined,fresh:false});
            }}>{agents[id]}</button>;
        })}
      </div>
      <div className="dd-input">
        {draft.marker && <div className="dd-pin">
          <PushPin weight="fill"/>
          <time>{time(draft.marker.time)}{draft.marker.end != null && ' – ' + time(draft.marker.end)}</time>
          <span>{other ? '先前版本' : draft.marker.rect ? '框选批注' : '批注'}</span>
          <IconButton title="取消标记" onClick={() => change({marker:undefined})}><X/></IconButton>
        </div>}
        <textarea ref={input} rows={3} value={draft.text} aria-label="导演要求"
          disabled={busy} onChange={e => change({text:e.target.value})}
          onKeyDown={e => {
            if (e.key === 'Enter' && e.ctrlKey && !e.nativeEvent.isComposing && !busy && draft.text.trim()) {
              e.preventDefault(); submit(draft.marker ? 'save' : single ? 'chat':'make');
            }
          }}
          placeholder={draft.marker ? '希望这里怎么改？也可以只记一条批注。' : !single ? '同一份要求，每位成员各做一版…' :
            session ? '继续讨论，或交办下一步…' : '说说你的想法，或给这段画面提要求…'}/>
        <div className="dd-submit">
          {draft.marker && <button className="dd-text" disabled={!draft.text.trim() || busy} onClick={()=>submit('save')}
            title="只保存到此版本 · Ctrl + Enter">保存批注</button>}
          {single && <button className="dd-chat" disabled={!draft.text.trim() || busy} onClick={()=>submit('chat')}
            title="只讨论创作方向">讨论一下</button>}
          <button className="dd-primary" disabled={!draft.text.trim() || busy || !draft.targets.length} onClick={()=>submit('make')}>
            {busy ? '处理中…' : single ? '直接交办' : '并行交办 × ' + draft.targets.length}<ArrowRight weight="bold"/>
          </button>
        </div>
      </div>
    </div>
  </>;
}
