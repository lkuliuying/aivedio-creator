import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { exists } from '../server/storage.ts';
import type { AgentInfo, AppSettings, Job, Project, TaskInput } from '../shared/desktop.ts';
import { assignmentModel } from './assignment.ts';
import { acceptProposal, type Approval } from './proposals.ts';
import type { Assignment, Crew, CrewAction, CrewStep } from '../shared/crew.ts';
import { blockedSteps } from '../shared/crew.ts';
import { copyLyricsToWorkDir, type Library } from './library.ts';
import type { runAgent } from './agents.ts';
import { checked, segment } from './library-files.ts';
import { validateAttachmentRefs, copyAttachmentsToWorkDir } from './attachments.ts';
import { applyResponse, checkMember, checkpoint, crewPrompt, ensureSound, phases } from './crewPlan.ts';
import { assemble, type CrewMedia } from './crewMedia.ts';

type Services = {
  library: Library;
  events: {changed:(id:string)=>void;notify:(id:string,title:string,message:string,jobId?:string)=>void};
  runner:typeof runAgent;
  getDefaults:()=>Promise<AppSettings['agentDefaults']>;
  agentInfo?:()=>AgentInfo[];
  media:Pick<CrewMedia,'run'>;
};
type Edit = (j:Job,c:Crew,p:Project)=>void|Promise<void>;
const pending = (s:CrewStep)=>s.status==='running'||s.status==='queued';
const failed = (e:unknown)=>(e instanceof Error?e.message:String(e)).slice(0,1000);
const stepLabels = {
  plan:'拟定方案',discuss:'剧组讨论',direct:'安排分工',picture:'制作画面',sound:'制作声音',
  review:'审片',note:'处理插话',decision:'处理决定',
};
const nextId = ()=>({id:randomUUID(),created:Date.now()});

export type ProjectRun = {id:string;controller:AbortController;done:Promise<unknown>;discard?:boolean};
export async function missingProject(e:unknown,p:Project){
  // 缺少素材或外部命令也会报 ENOENT，这些错误仍需在原作品中显示。
  return (e as NodeJS.ErrnoException)?.code==='ENOENT' && (!p.location||!await exists(join(p.location,'project.json')));
}

// 删除时所有步骤同时停止，共用一个等待期限。超时后仍保留跟踪，直到执行真正退出。
export async function abortRuns(runs:Iterable<ProjectRun>,projectId:string,timeoutMs:number) {
  const targets=[...runs].filter(run=>run.id===projectId);
  if(!targets.length)return;
  for(const run of targets){
    run.discard=true;
    run.controller.abort();
  }
  let timer:NodeJS.Timeout|undefined;
  try{
    await Promise.race([
      Promise.allSettled(targets.map(run=>run.done)),
      new Promise<void>(resolve=>{timer=setTimeout(resolve,timeoutMs)}),
    ]);
  }finally{clearTimeout(timer)}
}

export function recoverCrew(c:Crew,status:'cancelled'|'interrupted'='cancelled') {
  for(const step of c.steps)if(pending(step))step.status=status;
}
function add(c:Crew,kind:CrewStep['kind'],a:Assignment) {
  const step:CrewStep={...nextId(),kind,...a,status:'running',revision:c.revision,
    inputs:[c.pictureId,c.soundId].filter((v):v is string=>!!v)};
  c.steps.push(step);
  c.batch.push(step.id);
}
function assignMedia(c:Crew,kind:'picture'|'sound') {
  const a=c[kind]!;
  add(c,kind,{...a,instruction:[a.instruction,...c.feedback?.[kind]??[]].join('\n')});
  if(c.feedback)delete c.feedback[kind];
}
function dispatch(c:Crew) {
  const agent=c.team[0].agent;
  switch(c.phase){
    case 'plan': case 'direct':
      add(c,c.phase,{agent,instruction:phases[c.phase]});break;
    case 'discuss':
      for(const a of c.discussions!)add(c,'discuss',a);
      break;
    case 'produce': {
      for(const kind of ['picture','sound'] as const) {
        const a=c[kind];
        if(!a || (c.redo && c.redo!=='both' && c.redo!==kind))continue;
        assignMedia(c,kind);
      }
      c.redo=undefined;c.feedback=undefined;
      break;
    }
    case 'review': add(c,'review',c.review!);break;
  }
}
function advance(j:Job,c:Crew,p:Project) {
  if(j.status==='cancelled'||j.status==='done'||j.status==='interrupted')return;
  const group=c.steps.filter(s=>c.batch.includes(s.id));
  const notes=c.steps.filter(s=>s.kind==='note');
  const queued=notes.filter(s=>s.status==='queued');
  if(queued.length && !notes.some(s=>s.status==='running'||s.status==='error')){
    for(const n of queued)n.status='running';
  }
  const issue=[...group,...notes].find(s=>s.status==='error');
  if(issue&&!group.some(pending)&&!notes.some(s=>s.status==='running')){
    c.failedStep=issue.id;j.status='error';j.message=issue.reply;return;
  }
  if(notes.some(pending)){j.status='running';j.message='主创正在处理插话';return}
  if(group.some(pending)){
    j.status=c.decision?'waiting':'running';
    j.message=c.decision?.question??phases[c.phase];return;
  }
  if(group.length){
    const last=c.phase;
    c.batch=[];
    if(last==='plan'||last==='direct')c.phase=c.discussions?.length?'discuss':'produce';
    if(last==='discuss')c.phase='direct';
    if(last==='produce')c.phase='review';
    if(last==='review')c.phase='publish';
    const gate=p.autonomy==='ask'||(p.autonomy==='key'&&
       ((c.stage==='idea'&&c.phase==='produce')||(c.stage==='sample'&&last==='produce')));
    if(gate&&c.decision?.kind!=='limit'){
      const next=c.pendingChange?'返修画面与声音':phases[c.phase];
      const approval=checkpoint('是否继续'+next+'？',group.map(s=>s.reply).filter(Boolean).join('\n').slice(0,800));
      if(!c.decision)c.decision=approval;
      else (c.decisions??=[]).push(approval);
    }
    // A scoped creative decision may hold the picture while sound is already being made.
    const target=c.decision?.target;
    if(c.phase==='produce'&&target && target!=='both'&&!gate&&!c.decisions?.length){
      if(target==='sound')ensureSound(c);
      const other=target==='picture'?'sound':'picture';
      if(c[other]){assignMedia(c,other);c.pendingChange=target}
    }
  }
  if(c.decision){j.status='waiting';j.message=c.decision.question;return}
  if(c.pendingChange){
    if(c.pendingChange!=='picture')ensureSound(c);
    c.phase='produce';c.redo=c.pendingChange;c.pendingChange=undefined;
  }
  if(c.phase==='publish'){
    const {version,assets}=assemble(j);
    version.label='剧组候选 · '+new Date(version.created).toLocaleTimeString('zh-CN',{hour12:false});
    version.note=c.summary;
    version.reviewStatus='pending';
    p.assets.push(...assets);
    p.versions.push(version);
    j.versionId=version.id;j.status='done';j.reply=c.summary;j.message='剧组已交回一版候选，请审阅';
    return;
  }
  dispatch(c);
  j.status='running';j.message=phases[c.phase];
}

export class CrewDirector {
  private services:Services;
  private running=new Map<string,ProjectRun & {jid:string}>();
  private closing=false;
  constructor(services:Services){this.services=services}
  get count(){return this.running.size}
  hasActive(projectId:string){return [...this.running.values()].some(run=>run.id===projectId)}
  abortProject(projectId:string,timeoutMs=3000){return abortRuns(this.running.values(),projectId,timeoutMs)}
  stop(){this.closing=true;for(const run of this.running.values())run.controller.abort()}
  private track<T>(id:string,jid:string,key:string,work:(signal:AbortSignal)=>Promise<T>){
    const controller=new AbortController();
    const done=work(controller.signal).finally(()=>{this.running.delete(key)});
    this.running.set(key,{id,jid,controller,done});
    return done;
  }
  start(id:string,job:Job,task:TaskInput,approval?:Approval){
    return this.track(id,job.id,job.id,signal=>this.begin(id,job,task,signal,approval));
  }
  private async begin(id:string,job:Job,task:TaskInput,signal:AbortSignal,approval?:Approval){
    const {library,events}=this.services;
    const defaults=await this.services.getDefaults();
    signal.throwIfAborted();
    const p=await library.update(id,async state=>{
      signal.throwIfAborted();
      if(this.closing)throw Error('应用正在关闭');
      if(state.team.length<2||new Set(state.team.map(t=>t.agent)).size!==state.team.length||state.team[0].agent!==job.agent)
        throw Error('请为作品设置主创和至少一位不同的协作成员');
      job.base=task.versionId??state.selected;
      if(approval)acceptProposal(state,approval,job);
      const models:AppSettings['agentDefaults']={};
      const info=this.services.agentInfo?.()??[];
      for(const {agent} of state.team)
        models[agent]=assignmentModel(state,agent,defaults,info,agent===job.agent?task:undefined);
      Object.assign(job,models[job.agent]);
      const v=state.versions.find(v=>v.id===job.base);
      if(job.base&&!v)throw Error('所选版本不存在');
      if([task.time,task.end].some(t=>t!==undefined&&(!Number.isFinite(t)||t<0))||
        (task.end!==undefined&&task.end<(task.time??0)))throw Error('交办时间范围无效');
      if(task.attachments?.length)job.attachments=await validateAttachmentRefs(library.dir(id),task.attachments);
      signal.throwIfAborted();
      const viewing=v&&v.id!==state.selected?v:state;
      job.crew={team:structuredClone(state.team),agentModels:models,time:task.time,end:task.end,rect:task.rect,stage:state.stage,
        revision:1,summary:phases.plan,phase:'plan',steps:[],batch:[],retries:0,
        tracks:structuredClone(viewing.tracks??state.tracks),shots:structuredClone(viewing.shots??state.shots)};
      state.jobs.push(job);
      advance(job,job.crew,state);
    });
    signal.throwIfAborted();
    this.launch(p,job);events.changed(id);return p;
  }
  async cancel(id:string,jid:string){
    const {library,events}=this.services;
    await library.update(id,p=>{
      const j=p.jobs.find(j=>j.id===jid);
      if(!j?.crew||!['running','waiting','error'].includes(j.status))return;
      j.status='cancelled';j.message='本次协作已叫停';j.crew.decision=undefined;
      recoverCrew(j.crew);
    });
    for(const run of this.running.values())if(run.id===id&&run.jid===jid)run.controller.abort();
    events.changed(id);
  }
  act(id:string,jid:string,action:CrewAction,approval?:Approval){
    return this.track(id,jid,randomUUID(),signal=>this.change(id,jid,signal,async(j,c,p)=>{
      if(action.type==='retry'){
        if(j.status!=='error'&&j.status!=='interrupted')throw Error('当前步骤不能重试');
        const affected=blockedSteps(c);
        if(!affected.length)throw Error('未找到受阻步骤');
        for(const old of affected){
          const agent=action.agent&&old.id===(c.failedStep??affected[0].id)?action.agent:old.agent;
          checkMember(p,c,agent);
          if(agent!==old.agent&&['note','plan','direct'].includes(old.kind))throw Error('请由本次主创处理分工与插话');
          old.status='cancelled';
          const step:CrewStep={...nextId(),kind:old.kind,agent,instruction:old.instruction,inputs:old.inputs,
            revision:c.revision,status:old.kind==='note'?'queued':'running',attachments:old.attachments};
          c.steps.push(step);
          c.batch=c.batch.map(key=>key===old.id?step.id:key);
          if(step.kind==='picture'||step.kind==='sound'||step.kind==='review')c[step.kind]={agent,instruction:step.instruction};
        }
        c.failedStep=undefined;j.status='running';return;
      }
      if(!['running','waiting'].includes(j.status))throw Error('本次协作已停止或受阻');
      const text=typeof action.text==='string'?action.text.trim():'';
      if(!text)throw Error('请填写导演意见');
      if(action.type==='decide'){
        const d=c.decision;
        if(!d||d.id!==action.decisionId||j.status!=='waiting')throw Error('本次决定已失效');
        if(d.kind!=='creative'&&!d.options.includes(text))throw Error('请明确选择是否继续。需要修改时，请向主创插话。');
        c.steps.push({...nextId(),kind:'decision',revision:c.revision,status:'done',instruction:d.question,reply:text});
        c.decision=c.decisions?.shift();j.status='running';
        if(d.kind==='limit'){
          c.retries=0;
          if(text===d.options[1]){c.pendingChange=undefined;c.phase='publish'}
        }
        return;
      }
      if(action.type!=='note')throw Error('未知协作操作');
      if(approval)acceptProposal(p,approval,j);
      const attachments=await validateAttachmentRefs(this.services.library.dir(id),action.attachments);
      c.steps.push({...nextId(),kind:'note',agent:c.team[0].agent,instruction:text,revision:c.revision,status:'queued',attachments});
    }));
  }

  // A single project transaction accepts a result and determines all of its successors.
  // Only committed, still-running step ids may start work or submit a candidate.
  private async change(id:string,jid:string,signal:AbortSignal,edit:Edit) {
    const {library,events}=this.services;
    let notice='';
    const p=await library.update(id,async state=>{
      signal.throwIfAborted();
      const j=state.jobs.find(job=>job.id===jid);
      if(!j?.crew)throw Error('未找到本次剧组协作');
      const before=j.status;
      await edit(j,j.crew,state);
      signal.throwIfAborted();
      if(!this.closing)advance(j,j.crew,state);
      if(before!==j.status&&['waiting','error','done'].includes(j.status))notice=j.message??'';
    });
    signal.throwIfAborted();
    const j=p.jobs.find(job=>job.id===jid)!;
    this.launch(p,j);
    events.changed(id);
    if(notice)events.notify(id,p.title,notice.slice(0,160),jid);
    return p;
  }
  private launch(p:Project,j:Job) {
    if(this.closing)return;
    const c=j.crew!;
    const notes=c.steps.filter(s=>s.kind==='note'&&s.status==='running');
    for(const s of c.steps) {
      const active=this.running.get(s.id);
      if(s.status!=='running'){active?.controller.abort();continue}
      if(active||(s.kind==='note'&&s!==notes[0]))continue;
      const group=s.kind==='note'?notes:[s];
      void this.track(p.id,j.id,s.id,signal=>this.execute(p,j,s,group,signal).catch(async e=>{
        if(!signal.aborted&&!await missingProject(e,p))console.error('保存协作进展失败',e);
      })).finally(()=>this.services.events.changed(p.id));
    }
  }
  private async execute(p:Project,j:Job,s:CrewStep,group:CrewStep[],signal:AbortSignal){
    const {library,runner,getDefaults,media,events}=this.services;
    const c=j.crew!;
    let last=0;
    const report=(msg:string)=>{
      if(signal.aborted||Date.now()-last<800)return;
      last=Date.now();
      void library.update(p.id,state=>{
        signal.throwIfAborted();
        const job=state.jobs.find(x=>x.id===j.id);
        if(job?.status==='running'&&job.crew?.steps.some(x=>x.id===s.id&&x.status==='running'))job.message=msg.slice(0,350);
      }).then(()=>events.changed(p.id)).catch(async e=>{
        if(!signal.aborted&&!await missingProject(e,p))console.error(e);
      });
    };
    let result:Partial<CrewStep>={},error='';
    try {
      const agent=s.agent!;
      checkMember(p,c,agent);
      const defaults=c.agentModels?.[agent]??(agent===j.agent?j:(await getDefaults())[agent]);
      signal.throwIfAborted();
      const step=group.length===1?s:{...s,instruction:group.map(n=>n.instruction).join('\n')};
      const intro=crewPrompt(p,j,step);
      const call=async(args:{cwd:string;prompt:string;images?:string[];mode:'chat'|'make'})=>{
        const current=await library.get(p.id);
        signal.throwIfAborted();
        checkMember(current,c,agent);
        if(!current.jobs.find(q=>q.id===j.id)?.crew?.steps.some(x=>x.id===s.id&&x.status==='running'))throw Error('步骤已失效');
        const prompt=s.kind==='review'?args.prompt+'\n'+intro:intro+'\n'+args.prompt;
        return runner({...args,agent,prompt,activity:'《'+p.title+'》 · '+stepLabels[s.kind],
          model:defaults?.model,effort:defaults?.effort,signal,onProgress:report});
      };
      if(s.kind==='picture'||s.kind==='sound'||s.kind==='review'){
        result=await media.run({...p,selected:j.base,tracks:c.tracks,shots:c.shots},j,s,call,signal,report);
      }else{
        const dir=library.dir(p.id);
        const root='discussions/crew/'+segment(s.id);
        const cwd=await checked(dir,root);
        signal.throwIfAborted();
        await mkdir(cwd,{recursive:true});
        await copyLyricsToWorkDir(dir,cwd,p.lyrics);
        const images:string[]=[],files:string[]=[];
        for(const item of [j,...c.steps.filter(t=>t.kind==='note'&&(t.status==='done'||group.includes(t)))]) {
          if(!item.attachments?.length)continue;
          const rel='attachments/'+segment(item.id);
          const copy=await copyAttachmentsToWorkDir(dir,root+'/'+rel,rel,item.attachments);
          images.push(...copy.imageAbsPaths);files.push(JSON.stringify(copy.items));
        }
        const reply=await call({cwd,images,prompt:files.length?'参考附件 '+files.join('\n'):'',mode:'chat'});
        result={reply:reply.text,session:reply.session};
      }
    }catch(e){
      if(await missingProject(e,p))return;
      error=failed(e);
    }
    if(this.closing||signal.aborted)return;
    await this.change(p.id,j.id,signal,(job,crew,state)=>{
      const step=crew.steps.find(x=>x.id===s.id);
      if(!step||step.status!=='running'||!['running','waiting'].includes(job.status))return;
      try{
        if(error)throw Error(error);
        Object.assign(step,result);
        applyResponse(state,job,step);
        if(s.kind==='picture')crew.pictureId=s.id;
        if(s.kind==='sound')crew.soundId=s.id;
        step.status='done';
      }catch(e){
        step.reply=failed(e);step.status='error';
      }
      for(const other of group.slice(1)){
        const member=crew.steps.find(x=>x.id===other.id)!;
        member.status=step.status;member.reply=step.status==='done'?'已合并转交主创':step.reply;
      }
    });
  }
}
