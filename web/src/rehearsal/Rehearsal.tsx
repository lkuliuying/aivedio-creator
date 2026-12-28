import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { actions, direction, effective, type Action, type Decision, type Focus, type Trial } from '../../../shared/rehearsal.ts';
import { UI_EASE_OUT } from '../lib/motion.ts';
import { BRAND_EN } from '../../../shared/brand.ts';
import { BrandMark } from '../components/BrandMark.tsx';
import { fmtTime2 } from '../lib/time.ts';
import { Player, type PlayerHandle } from './Player.tsx';
import './rehearsal.css';

async function request<T>(url:string, body?:object):Promise<T> {
  const r = await fetch(url, body ? {method:'POST',headers:{'X-Studio-Actor':'user','Content-Type':'application/json'},
    body:JSON.stringify(body)} : {cache:'no-store'});
  const value = await r.json();
  if (!r.ok) throw Error(value.error?.message || '试片室暂时无法访问');
  return value;
}
const code = (id:string) => id === 'base' ? '原' : id.toUpperCase();
const views = {single:'单画面',split:'并排',wipe:'划像'};

export function Rehearsal({project,picker,update}:{project:string; picker:ReactNode; update:number}) {
  const url = '/api/projects/' + encodeURIComponent(project) + '/rehearsal';
  const [trial,setTrial] = useState<Trial>();
  const [error,setError] = useState('');
  useEffect(() => {
    let done = false;
    const open = () => request<Trial>(url).then(t => {
      if (!done) setTrial(old => old && old.rev > t.rev ? old : t);
    }).catch(e => { if (!done) setError(e.message); });
    void open();
    const refresh = () => { if (!document.hidden) void open(); };
    window.addEventListener('focus',refresh);
    return () => { done = true; window.removeEventListener('focus',refresh); };
  },[url,update]);
  if (!trial) return <main className="center-msg">{picker} {error || '正在核对试演版本…'}</main>;
  return <Room {...{trial,picker,url,setTrial,error,setError}} />;
}

function Room({trial:t,picker,url,setTrial,error,setError}:{
  trial:Trial; picker:ReactNode; url:string; setTrial:(t:Trial)=>void; error:string; setError:(v:string)=>void;
}) {
  const {brief, timeline, takes, history} = t;
  const player = useRef<PlayerHandle>(null);
  const linked = history.find(d => String(d.id) === new URLSearchParams(location.search).get('decision'));
  const [active,setActive] = useState(linked?.focus.take ?? t.focus.take);
  const [mode,setMode] = useState<keyof typeof views>('single');
  const [side,setSide] = useState<'watch'|'write'|'history'|'intent'>(linked ? 'intent' : 'watch');
  const [hidden,hide] = useState(false);
  const [running,setRunning] = useState(false);
  const [anchor,mark] = useState<Focus>();
  const [note,write] = useState('');
  const [keep,protect] = useState('');
  const [scope,limit] = useState<Decision['scope']>('shot');
  const [intention,explain] = useState('');
  const [busy,lock] = useState(false);
  const [notice,tell] = useState('');
  const [past,inspect] = useState<Focus|undefined>(linked?.focus);
  const question = brief.question ?? {prompt:'你希望这一刻更接近哪种感觉？',options:['安静一点','更有力量']};
  const state = direction(t);
  const {candidate,request:job,selected,phase} = state;
  const [compareAfter,compare] = useState(candidate?.id===active ? active : undefined);
  function changeTake(id:string) {
    if (id===candidate?.id) compare(id);
    else if (id!==job?.focus.take) compare(undefined);
    setActive(id);
  }
  const current = effective(history);
  const version = (id:string) => takes.find(v=>v.id===id)!;
  const base = '/files/' + encodeURIComponent(t.project) + '/';
  const stamp = (f:Focus) => fmtTime2(brief.offset + f.frame/timeline.fps);
  const timer = useRef<number>(0);
  const posTimer = useRef<number>(0);
  const prev = useRef(candidate?.id);
  useEffect(()=>()=>{clearTimeout(timer.current);clearTimeout(posTimer.current);},[]);
  useEffect(()=>{
    clearTimeout(posTimer.current);
    if (prev.current !== candidate?.id && candidate) flash('收到新试演，点「看改后」检查动作');
    prev.current = candidate?.id;
  },[t.rev]);
  useEffect(()=>{
    function key(e:KeyboardEvent) {
      if (e.target instanceof HTMLElement && e.target.matches('textarea,input,select')) return;
      if (e.key.toLowerCase()==='p' && !e.ctrlKey && !e.metaKey) hide(v=>!v);
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[]);
  function flash(message:string) {
    tell(message);
    clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>tell(''),2800);
  }
  function savePosition(f:Focus) {
    clearTimeout(posTimer.current);
    posTimer.current=window.setTimeout(()=>{
      request(url+'/focus',{rev:t.rev,focus:f,sha256:version(f.take).sha256})
        .catch(e=>setError(e.message));
    },120);
  }
  function locate(f:Focus) {
    inspect(f);
    player.current?.seek(f);
  }
  function bind(f:Focus) {
    mark(f); inspect(undefined); setSide('write'); hide(false);
  }
  function capture() {
    const f = player.current?.capture();
    if (!f) flash('请等当前帧就绪后再操作');
    return f;
  }
  async function submit(kind:Action, f?:Focus, extra:Partial<Decision>={}) {
    if (busy) return;
    const focus = f ?? capture();
    if (!focus) return;
    clearTimeout(posTimer.current);lock(true);setError('');
    try {
      const viewing = f && kind!=='local' && kind!=='undo' ? capture() : undefined;
      if (viewing===null) return;
      clearTimeout(posTimer.current);
      await request(url+'/decide',{rev:t.rev,sha256:version(focus.take).sha256,kind,focus,viewing,...extra});
      const updated = await request<Trial>(url);
      setTrial(updated);
      if (kind === 'intent') explain('');
      if (kind !== 'undo' && kind !== 'local') {
        if (side==='write') { mark(undefined);write(''); protect(''); }
        setSide('watch');
      }
      flash(kind==='undo' ? '已撤回，当前依据已更新' : actions[kind] + ' · 已记录');
    } catch(e) { setError((e as Error).message); }
    finally { lock(false); }
  }
  const [left,right] = candidate && job && compareAfter===candidate.id && [candidate.id,job.focus.take].includes(active)
    ? [job.focus.take,candidate.id] : active==='base' ? ['base',selected && selected!=='base' ? selected : 'b']
      : active==='a'||active==='b' ? ['a','b'] : ['base',active];
  const visible = takes.filter(v=>!v.request || v.id===candidate?.id || v.id===active || v.id===selected);
  const focus = (side==='write' ? anchor : past) ?? job?.focus;
  const evidence = (f:Focus) => <button className="rr-focus" onClick={()=>locate(f)}>
    <b>{code(f.take)}</b> {stamp(f)} · {f.region?.kind==='box'?'框选区域':f.region?'画面标记':'时间点'} <span>回到原帧 ↗</span>
  </button>;
  const tabs = <div className="rr-views">{(Object.keys(views) as (keyof typeof views)[]).map((k,i)=>
    <button key={k} aria-pressed={mode===k} onClick={()=>setMode(k)}><i aria-hidden>{['▭','◫','◧'][i]}</i>{views[k]}</button>)}</div>;
  const toggle = (value:typeof side) => {hide(false);setSide(side===value ? 'watch' : value);};
  const status = <div className="rr-kicker"><span>镜头 {brief.shot.split(' · ')[0]}　/　{timeline.sections[0]?.label ?? brief.work}</span><em>{phase}</em></div>;
  const form = {text:note,keep};
  const mixed = selected && anchor && selected!==anchor.take;
  const isAfter = candidate?.id===active;
  return <div className="rr">
    <header className="rr-top">
      <div className="rr-brand"><BrandMark size={20} />{BRAND_EN}</div>
      {picker}
      <nav>{(['watch','write','history'] as const).map((v,i)=>
        <button key={v} aria-pressed={side===v} onClick={()=>{hide(false);setSide(v);}}>
          <small>0{i+1}</small>{['看试演','改一镜','记录'][i]}</button>)}</nav>
      <div className="rr-more">
        <button aria-pressed={side==='intent'} onClick={()=>toggle('intent')}>创作意图</button>
        <button title="收起或展开侧栏 P" aria-label="收起或展开侧栏" onClick={()=>hide(!hidden)}>◨</button>
      </div>
    </header>
    <main className="rr-desk">
      <Player ref={player} takes={takes.map(v=>({id:v.id,label:v.label,url:base+v.path,strip:base+v.strip}))}
        audio={base+brief.audio.path} fps={timeline.fps} duration={timeline.duration} offset={brief.offset}
        peaks={timeline.envelope?.values ?? []} active={active} pair={[left,right]} mode={mode}
        onMode={setMode} onActive={changeTake} onMark={bind} onPosition={savePosition} initial={linked?.focus ?? t.focus}
        marker={focus} onContextChange={setRunning}/>
      {!hidden && <aside className="rr-rail">
        <section className="rr-body" key={side+phase}>
          {status}
          {side==='watch' && <>
            <h1>{candidate ? '验收返修' : brief.shot.split(' · ').at(-1)}</h1>
            {phase==='问清感受' ? <>
              <p>{question.prompt}</p>
              <div className="rr-row">{question.options.map(txt=>
                <button key={txt} disabled={busy} onClick={()=>submit('change',job!.focus,{text:txt})}>{txt}</button>)}</div>
              <p className="rr-sub">选一句交给 Agent，也可以自己说。</p>
            </> : <p>{state.intent || brief.intent}</p>}
            {tabs}
            {mode!=='single' && <p className="rr-sub">左 {version(left).label}　/　右 {version(right).label}</p>}
            <div className="rr-takes">{visible.map(v=>
              <button key={v.id} aria-pressed={active===v.id} onClick={()=>{changeTake(v.id);inspect(undefined);}}>
                <img src={base+v.poster} alt=""/><span><b>{code(v.id)}　{v.label}</b>
                {selected===v.id ? <em>已采用</em> : active===v.id ? <em>预览中</em>:null}<small>{v.note}</small></span>
              </button>)}</div>
            <div className="rr-row"><button onClick={()=>player.current?.playContext()}>{running?'停止并返回':'连看前后动作'}</button>
              <button onClick={()=>player.current?.mark()}>框选画面　D</button></div>
            <div className="rr-row">{(['like','change','keep'] as const).map(k=>
              <button key={k} disabled={busy} onClick={()=>submit(k)}>{actions[k]}</button>)}</div>
            {job ? <div className="rr-review">
              <h3>{actions[job.kind]} · {phase}</h3>
              {evidence(job.focus)}
              <p>{job.text || (job.main ? '用 '+code(job.main)+' 的整体，保留 '+code(job.focus.take)+' 标记处的动作。' :
                job.kind==='neither' ? phase==='问清感受' ? '先停一下，找找方向。' : '换一个叙事方向试一次。' : '按标记检查这段动作。')}</p>
              {job.keep && <p>保留　{job.keep}</p>}
              {candidate && <div className="rr-row">
                <button onClick={()=>{compare(candidate.id);locate(job.focus);}}>看改前</button>
                <button onClick={()=>locate({...job.focus,take:candidate.id})}>改后同一帧</button></div>}
            </div> : <div className="rr-review">
              <button className="rr-link" onClick={()=>locate({...t.focus,frame:brief.review.frame,take:'base'})}>
                {fmtTime2(brief.offset+brief.review.frame/timeline.fps)}　回看原版 ↗</button>
              <p>{brief.review.fact} {brief.review.interpretation}</p>
            </div>}
            {selected && <p className="rr-sub">想留下另一版的动作？切到那一版，框住它就能组合。</p>}
          </>}
          {side==='write' && <>
            <h1>修改这一镜</h1>
            <p>停在想说的地方，点一下或框起来。可以不写字。</p>
            <div className="rr-row"><button onClick={()=>player.current?.mark()}>在画面标记　D</button>
              <button onClick={()=>{const f=capture();if(f)bind(f);}}>绑定当前帧</button></div>
            {anchor && <>{evidence(anchor)}<p className="rr-sub">{anchor.range.map(x=>fmtTime2(brief.offset+x)).join(' – ')}
              <button className="rr-link" onClick={()=>mark(undefined)}>清除标记</button></p></>}
            <label>想改什么<textarea rows={3} placeholder="比如，这里还没打动我" value={note}
              onFocus={()=>{if(!anchor){const f=capture();if(f)bind(f);}}} onChange={e=>write(e.target.value)}/></label>
            <label>希望保留<textarea rows={2} placeholder="可选" value={keep}
              onFocus={()=>{if(!anchor){const f=capture();if(f)bind(f);}}} onChange={e=>protect(e.target.value)}/></label>
            <div className="rr-row">{(['like','keep'] as const).map(k=>
              <button key={k} disabled={busy} onClick={()=>submit(k,anchor,form)}>{actions[k]}</button>)}</div>
            <p className="rr-sub">提交后保存在本机，等当前 Agent 接手。不会自动启动新会话。</p>
          </>}
          {side==='history' && <>
            <h1>本轮记录</h1>
            {!history.length && <p>还没有做决定。切换预览不会留下偏好。</p>}
            {[...history].reverse().map(d=><article key={d.id}>
              <h3>{actions[d.kind]} {d.main && code(d.main)+' + '}{d.target?'第 '+d.target+' 条':' · '+code(d.focus.take)}<small>#{d.id}</small></h3>
              {d.kind!=='undo' && <>{evidence(d.focus)}
                {d.rejected && <p>已否决　{d.rejected.map(code).join('、')}</p>}
                <p>{d.text}</p>{d.keep&&<p>保留　{d.keep}</p>}
                {takes.filter(v=>v.request===d.id).map(v=><button key={v.id} className="rr-link"
                  onClick={()=>locate({...d.focus,take:v.id})}>回看 {v.label} ↗</button>)}
                {current.some(f=>f.id===d.id) ? <button className="rr-link" disabled={busy}
                  onClick={()=>submit('undo',d.focus,{target:d.id})}>撤回这条</button> : <small>已撤回</small>}</>}
            </article>)}
          </>}
          {side==='intent' && <>
            <h1>创作意图</h1>
            <p>{state.intent || brief.intent}</p>
            {state.workIntent && <p>整部作品　{state.workIntent}</p>}
            {brief.constraints.map(c=><p key={c}>{c}</p>)}
            {state.preserve.map(d=><article key={d.id}><h3>保留　{d.keep||d.text}</h3>{evidence(d.focus)}</article>)}
            <label>补充或纠正<select value={scope} onChange={e=>limit(e.target.value as Decision['scope'])}>
              <option value="shot">只在这一镜</option><option value="work">这部作品</option><option value="personal">个人偏好，可跨作品参考</option>
            </select><textarea value={intention} onChange={e=>explain(e.target.value)} rows={3} placeholder="用自己的话说就好"/></label>
            <button disabled={busy||!intention.trim()} onClick={()=>submit('intent',undefined,{text:intention,scope})}>记住这句话</button>
            <h2>下次试演的参考</h2>
            <p className="rr-sub">本镜意图优先。推测只用于尝试，可从记录撤回依据。</p>
            {t.references.map(r=><article key={r.project+r.evidence.id}>
              <h3>{r.work} · {fmtTime2(r.second)}</h3>
              <p>{r.scope==='shot' ? actions[r.evidence.kind]+' '+code(r.evidence.focus.take) : r.scope==='work'?'作品要求':'个人原话'}　{r.description}</p>
              {r.project===t.project ? <>{evidence(r.evidence.focus)}
                {r.scope==='shot' && <button className="rr-link" disabled={r.localOnly||busy}
                  onClick={()=>submit('local',r.evidence.focus,{target:r.evidence.id})}>{r.localOnly?'已限本作品':'仅用于本作品'}</button>}
                <button className="rr-link" onClick={()=>submit('undo',r.evidence.focus,{target:r.evidence.id})}>撤回依据</button></> :
                <a href={'/?trial='+encodeURIComponent(r.project)+'&decision='+r.evidence.id}>回原作核对或撤回 ↗</a>}
            </article>)}
            <h2>分析依据</h2><p>{brief.analysis}</p>
          </>}
        </section>
        <footer>
          {side==='watch' ? <>
            {phase==='等待接手' && job ? <>
              <p className="rr-wait">意见已保存，回到会话说「继续」即可。</p>
              <div className="rr-row">
                <button onClick={()=>locate(job.focus)}>回看标记</button>
                <button disabled={busy} onClick={()=>submit('undo',job.focus,{target:job.id})}>撤回这次请求</button>
              </div>
            </> : phase==='问清感受' ? <button className="rr-primary" onClick={()=>bind(job!.focus)}>说说新的方向</button> :
            candidate ? <button className="rr-primary" disabled={busy} onClick={()=>isAfter ? submit('accept') :
              locate({...job!.focus,take:candidate.id})}>{isAfter?'通过这一镜':'看改后'}</button> :
              <button className="rr-primary" disabled={busy} onClick={()=>{
                if (selected===active) setSide('write'); else void submit('choose');
              }}>{selected===active?'改这一镜':active==='base'?'保留原版':'采用方案 '+code(active)}</button>}
            {isAfter && job?.kind!=='neither' && <button disabled={busy} onClick={()=>submit('return')}>退回再改</button>}
            {((!job && !state.accepted) || (job?.kind==='neither' && isAfter)) &&
              <button disabled={busy} onClick={()=>submit('neither')}>{job?.kind==='neither'?'这个方向也不喜欢':'两案都不喜欢'}</button>}
          </> : side==='write' ? <>
            {mixed && <button className="rr-primary" disabled={busy} onClick={()=>submit('mix',anchor,{...form,main:selected})}>
              用 {code(selected)} 的整体，保留 {code(anchor.take)} 这里的动作</button>}
            <button className={mixed?'':'rr-primary'} disabled={busy} onClick={()=>submit('change',anchor,form)}>提交这一镜的意见</button></> :
            <button className="rr-primary" onClick={()=>setSide('watch')}>回到试演</button>}
        </footer>
      </aside>}
    </main>
    <AnimatePresence>
      {(notice || error) && (
        <motion.button
          key={error ? 'rr-error' : 'rr-notice'}
          className="rr-toast"
          role="status"
          initial={{ opacity: 0, y: 8, x: '-50%', scale: 0.97 }}
          animate={{ opacity: 1, y: 0, x: '-50%', scale: 1 }}
          exit={{ opacity: 0, y: 6, x: '-50%', scale: 0.97 }}
          transition={{ duration: 0.2, ease: UI_EASE_OUT }}
          onClick={() => { tell(''); setError(''); }}
        >
          {error || notice}
        </motion.button>
      )}
    </AnimatePresence>
  </div>;
}
