import { useState } from 'react';
import {
  ArrowClockwise, ArrowRight, Check, FilmSlate, FolderOpen, Plus, ShieldCheck, Star, X,
} from '@phosphor-icons/react';
import type { AgentInfo, Project, SyncPlan, Version } from '../../../shared/desktop.ts';
import type { Common } from './model.ts';
import { agents, kinds, linked, running, selected, stages, stamp } from './model.ts';
import { Dialog, IconButton, when } from './ui.tsx';

const studio = window.studio!;
const autonomy = {
  ask: ['逐步确认', '每一步制作都先交给你确认。'],
  key: ['关键节点确认', '创意方向、样片和最终成片由你确认。'],
  auto: ['连续制作', '连续推进至完整候选，最后由你验收。'],
} as const;

export function TeamPanel({project:p,patch,agents: available}: Common & { agents: AgentInfo[] }) {
  const [service, setService] = useState('');
  const [category, setCategory] = useState('');
  const [adding, toggle] = useState(false);
  return <>
    <div className="dd-between"><h3>制作团队</h3><small>{p.team.length} 名成员</small></div>
    <p className="dd-help">星标成员默认接单。交办时可临时选一人，或让多名成员各做一版。</p>
    <div>{Object.entries(agents).map(([id, name]) => {
      const index = p.team.findIndex(t => t.agent === id);
      const member = p.team[index];
      const info = available.find(a => a.id === id);
      return <div key={id} className="dd-member">
        <div className="dd-between">
          <b>{name}</b>
          {info && !info.available && <small>未检测到</small>}
          {member && <IconButton title={index === 0 ? '主 Agent' : '设为主 Agent'} aria-pressed={index===0}
            onClick={() => index > 0 && patch({team:[member,...p.team.filter(m => m !== member)]})}>
            <Star weight={index === 0 ? 'fill':'regular'}/></IconButton>}
          <IconButton title={member ? '移出团队' : '加入团队'} disabled={!!member && p.team.length === 1}
            onClick={() => patch({ team:member ? p.team.filter(m => m !== member)
              : [...p.team, { agent:id as keyof typeof agents,role:'制作' }] })}>{member ? <X/> : <Plus/>}</IconButton>
        </div>
        {member && <input key={member.role} aria-label={name+' 的职责'} placeholder="填写职责，如分镜、制作、评审"
          defaultValue={member.role} maxLength={100}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
          onBlur={e => {
            const role = e.currentTarget.value.trim();
            if (!role) e.currentTarget.value = member.role;
            if (role && role !== member.role) void patch({team:p.team.map(m => m === member ? {...m,role} : m)});
          }}/>}
      </div>;
    })}</div>
    <h3>自主程度</h3>
    <div className="dd-autonomy">{(Object.keys(autonomy) as Project['autonomy'][]).map(k =>
      <button key={k} aria-pressed={p.autonomy === k} onClick={() => patch({autonomy:k})}>
        <span><b>{autonomy[k][0]}</b><small>{autonomy[k][1]}</small></span>{p.autonomy === k && <Check/>}
      </button>)}</div>
    <hr/>
    <div className="dd-between"><h3>此作品的素材授权</h3>
      <IconButton title="登记授权" onClick={() => toggle(!adding)}><Plus/></IconButton></div>
    <p className="dd-help">只登记你同意额外在线服务接收的素材类型。登记不会上传文件或启用未验证的工具。</p>
    {adding && <form className="dd-grant" onSubmit={async e => {
      e.preventDefault();
      const next = {service:service.trim(), category:category.trim()};
      if (p.grants.some(g => g.service === next.service && g.category === next.category)) return;
      if (await patch({grants:[...p.grants,next]})) { setService(''); setCategory(''); toggle(false); }
    }}>
      <input placeholder="接收服务" aria-label="接收服务" value={service} onChange={e => setService(e.target.value)}/>
      <input placeholder="素材类型，例如对白文本" aria-label="素材类型" value={category} onChange={e => setCategory(e.target.value)}/>
      <button disabled={!service.trim() || !category.trim()}><ShieldCheck/>允许本作品使用</button>
    </form>}
    {p.grants.map(g => <div key={g.service+'-'+g.category} className="dd-between"><span>{g.service} · {g.category}</span>
      <button className="dd-text" onClick={() => patch({grants:p.grants.filter(x => x!==g)})}>撤销</button></div>)}
  </>;
}

export function Versions({project:p,run,patch,version,compare,watch,pair,adopt,revise}: Common & {
  version?:Version; compare?:Version; watch:(v:Version)=>void; pair:(v?:Version)=>void;
  adopt:(v:Version)=>void; revise:(versions:Version[])=>void;
}) {
  return <>
    <div className="dd-between"><h3>画面版本</h3>
      <button className="dd-text" disabled={p.jobs.some(j => j.type === 'preview' && running(j))}
        onClick={() => run(() => studio.preview(p.id),'预览任务已交给后台')}><FilmSlate/>生成预览</button></div>
    <button className="dd-text" title="选择可信的 JSON 制作稿，在本机绘制为独立候选" onClick={() => run(() => studio.receive(p.id))}>
      <FolderOpen/>导入本地制作稿</button>
    {p.versions.length === 0 && <p className="dd-help">有了素材后可生成一版预览。也可以交给团队制作，交回的版本会保留在这里。</p>}
    {compare && version && <div className="dd-note">
      <div className="dd-between"><b>同声对比</b><IconButton title="结束对比" onClick={() => pair()}><X/></IconButton></div>
      <p>A　{version.label}<br/>B　{compare.label}</p>
      <small>按 1、2 切换，按住 Q 暂看 B。保留 A 的时间与声音。</small>
      <div className="dd-row"><button onClick={() => watch(compare)}>交换 A / B</button>
        <button onClick={() => revise([version,compare])}>两版都退回</button></div>
    </div>}
    {p.versions.toSorted((a,b) => b.created-a.created).map(v => <article key={v.id} className="dd-version">
      <button className="dd-version-button" aria-pressed={v.id === version?.id} onClick={() => watch(v)}>
        {v.poster ? <img alt="" src={studio.media(p.id,v.poster)} /> : <FilmSlate size={27}/>}
        <span><strong>{v.label}</strong>
          <small>{v.id === p.selected ? '已采用' : v.id === compare?.id ? '对照 B' : '候选'}　{when(v.created)}</small></span>
      </button>
      <small>{stamp(v)}</small>
      {v.note && <details><summary>制作说明</summary><p>{v.note}</p></details>}
      <div className="dd-row">
        {v.id !== p.selected && <button onClick={() => adopt(v)}><Check/>采用</button>}
        {version && v.id !== version.id && <button aria-pressed={v.id===compare?.id} onClick={() => pair(v.id===compare?.id ? undefined : v)}>
          {v.id===compare?.id ? '取消对照' : '设为对照'}</button>}
        <button className="dd-text" onClick={() => revise([v])}>返修</button>
      </div>
    </article>)}
    <div className="dd-between"><h3>导演确认</h3><small>{stages[p.stage]}</small></div>
    <div className="dd-row">
      {p.stage === 'idea' && <button onClick={() => patch({stage:'sample'})}>方向通过，进入样片</button>}
      {p.stage === 'sample' && <button disabled={!p.selected} onClick={() => patch({stage:'film'})}>样片通过，进入全片</button>}
      {p.stage === 'film' && <button disabled={!p.selected || version?.id !== p.selected} onClick={() => patch({stage:'approved'})}>通过当前成片</button>}
      {p.stage !== 'idea' && <button className="dd-text" onClick={() => patch({stage:p.stage === 'approved' ? 'film' : p.stage === 'film' ? 'sample':'idea'})}>返回上一步</button>}
    </div>
  </>;
}

type Close = {close:()=>void};
export function ProjectDialog({project:p,close,patch,run,sync,update}: Common & Close & {sync:()=>void}) {
  const [title,rename] = useState(p.title);
  const [brief,write] = useState(p.brief);
  return <Dialog title="作品信息" close={close}>
    <div className="dd-form">
      <label>作品名称<input value={title} onChange={e=>rename(e.target.value)}/></label>
      <label>创作要求<textarea rows={4} value={brief} onChange={e=>write(e.target.value)}/></label>
      <div className="dd-between"><span>{kinds[p.kind]}　·　{stages[p.stage]}</span>
        <button onClick={() => run(() => studio.reveal(p.id))}><FolderOpen/>打开工作目录</button></div>
      {p.source && <p className="dd-path">{p.source}</p>}
      {!!p.missing?.length && <div className="dd-warning">缺失的素材或引用{p.missing.map(ref => <p key={ref}>{ref}</p>)}</div>}
      <div className="dd-row">
        {p.legacy && <button onClick={() => run(() => studio.legacy(p.id))}>打开兼容审片</button>}
        {linked(p) && <button onClick={() => update(() => studio.relink(p.id))}>重新定位</button>}
        {linked(p) && <button onClick={sync}>写回与恢复</button>}
      </div>
    </div>
    <footer><button onClick={close}>取消</button>
      <button className="dd-primary" disabled={!title.trim()} onClick={async () => {
        if (await patch({title:title.trim(), brief})) close();
      }}>保存</button></footer>
  </Dialog>;
}

export function SyncDialog({project:p,close,run}: Common & Close) {
  const [plan,result] = useState<SyncPlan>();
  const [restore,undo] = useState(false);
  const [busy,lock] = useState(false);
  const version = selected(p);
  const sync = async (apply:boolean) => {
    if (!version || busy) return;
    lock(true);
    const next = await run(() => studio.sync(p.id,version.id,apply));
    result(next);
    lock(false);
  };
  return <Dialog title={restore ? '恢复上次写回前的文件' : '写回原工程'} close={close} busy={busy}>
    <div className="dd-form">
      <p className="dd-path">{p.source}</p>
      {restore ? <p>将还原上次写回前的文件，撤销当时新增的文件。若写回后又有修改，恢复会暂停。</p> : <>
        <h3>{version?.label ?? '尚未采用画面版本'}</h3>
        <p className="dd-help">只同步采用版对原工程源码的改动。独立制作稿的绘制页、视频和混音留在作品库。共享文件可能影响其他镜头，请先核对清单。</p>
        {plan && <div className="dd-sync">
          {plan.backup ? <p className="dd-ok">已写回，备份保存在 {plan.backup}</p> :
          plan.conflicts.length ? <p className="dd-warning">原工程有独立改动，已停止写回。</p> :
          !plan.files.length ? <p>没有需要写回的文件。</p> : <h3>将写回 {plan.files.length} 个文件</h3>}
          {plan.files.map(file => <p key={file} className={plan.conflicts.includes(file) ? 'dd-warning':''}>{file}</p>)}
        </div>}
      </>}
    </div>
    <footer>
      <button className="dd-text" style={{marginRight:'auto'}} disabled={busy} onClick={() => undo(!restore)}>
        <ArrowClockwise/>{restore ? '返回写回' : '恢复上次备份'}</button>
      <button onClick={close} disabled={busy}>关闭</button>
      {restore ? <button disabled={busy} onClick={async () => {
        lock(true);
        if (await run(async () => { await studio.restore(p.id); return true; },'已恢复上一次备份')) close();
        lock(false);
      }}>确认恢复</button> : plan?.files.length && !plan.conflicts.length && !plan.backup ?
        <button className="dd-primary" disabled={busy} onClick={() => sync(true)}>确认写回</button> :
        <button disabled={!version?.jobId || busy} onClick={() => sync(false)}>检查改动</button>}
    </footer>
  </Dialog>;
}

export function ExportDialog({project:p,close,run,tasks}: Common & Close & {tasks:()=>void}) {
  const version = selected(p);
  const [fps,rate] = useState('');
  const [size,resize] = useState('');
  const [busy,lock] = useState(false);
  const count = p.tracks.filter(t => !t.muted && t.gain > 0).length;
  return <Dialog title="导出成片" close={close} busy={busy}>
    <div className="dd-form">
      {version ? <>
        <h3>{version.label}</h3>
        <p className="dd-help">{stamp(version)}<br/>{p.tracks.length ? count ? '混合 ' + count + ' 条启用的音轨' : '所有音轨均已关闭，将导出无声视频' : '保留视频原有声音'}</p>
        <label>画面尺寸<select value={size} onChange={e=>resize(e.target.value)}>
          <option value="">沿用画面尺寸</option>
          {['1920x1080','1280x720','3840x2160','1080x1920'].map(s => <option key={s} value={s}>{s.replace('x',' × ')}</option>)}
        </select></label>
        <label>帧率<select value={fps} onChange={e=>rate(e.target.value)}>
          <option value="">保持原帧率</option>{[24,25,30,50,60].map(f => <option key={f} value={f}>{f} fps</option>)}
        </select></label>
        <p className="dd-help">按此刻采用的版本和混音导出 MP4。导出期间可以继续工作，之后在「任务」中回看成片。</p>
      </> : <p>请先在「版本」里采用一版影片，再导出成片。</p>}
    </div>
    <footer><button onClick={close} disabled={busy}>取消</button>
      <button className="dd-primary" disabled={!version || busy} onClick={async () => {
        lock(true);
        const [width,height] = size.split('x').map(Number);
        const done = await run(() => studio.exportFilm(p.id, { ...(fps && {fps:Number(fps)}), ...(size && {width,height}) }));
        lock(false);
        if (done) {close();tasks();}
      }}>选择保存位置<ArrowRight/></button>
    </footer>
  </Dialog>;
}
