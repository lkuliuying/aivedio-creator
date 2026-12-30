import { randomUUID } from 'node:crypto';
import { mkdir, copyFile, constants, unlink, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { atomicWrite, exists, serialized } from '../server/storage.ts';
import { validRegion } from '../server/validation.ts';
import { mistNote } from '../shared/mist.ts';
import { appendMainTrack, copyLyricsToWorkDir, Library } from './library.ts';
import type { AgentId, AgentInfo, AppSettings, Asset, Job, LocalSound, OutputOptions, Project, Shot, TaskInput, Track, Version } from '../shared/desktop.ts';
import { approvalIntent } from '../shared/proposals.ts';
import { assignmentModel } from './assignment.ts';
import {
  acceptProposal, amendmentPrompt, approvedTask, pendingProposal, prepareDiscussion, proposalContext,
  readAmendment, type Approval, type Assignee,
} from './proposals.ts';
import { copyAttachmentsToWorkDir, validateAttachmentRefs } from './attachments.ts';
import { mix, freezeInputs, probe, poster, type Reporter } from './media.ts';
import { runAgent } from './agents.ts';
import { brief, parseDelivery, scenePage } from './brief.ts';
import { checked, manifest, segment } from './library-files.ts';
import { synthesize } from './voice.ts';
import type { Scene } from './render.ts';
import { abortRuns, CrewDirector, missingProject, recoverCrew, type ProjectRun } from './crew.ts';
import { CrewMedia } from './crewMedia.ts';

type Renderer = {
  draw: (root:string,scene:Scene,file:string,signal:AbortSignal,report:Reporter)=>Promise<void>;
  projectScene: (root:string)=>Promise<Scene>;
};
type JobResult = {reply?:string;session?:string;version?:Version;assets?:Asset[];output?:string;detail?:boolean};
type Action = {task:TaskInput;approval?:Approval;amendment?:Assignee}|{output:string;options:OutputOptions}|{preview:true}|{delivery:string};
type Events = {changed:(id:string)=>void; notify:(id:string,title:string,message:string,jobId?:string)=>void};
const active=(j:Job)=>j.status==='running'||j.status==='queued';
const validAgents:AgentId[]=['codex','claude','agy'];
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);

function setJobScope(job: Job, {time, end, rect}: TaskInput) {
  if ([time,end].some(t => t !== undefined && (!Number.isFinite(t) || t < 0)) ||
      (end !== undefined && end < (time ?? 0))) throw Error('交办时间范围无效');
  if (rect !== undefined && !validRegion({...rect, kind:'box'})) throw Error('交办框选范围无效');
  if (time === undefined && end === undefined && rect === undefined) {
    delete job.scope;
    return;
  }
  job.scope = {
    ...(time !== undefined && {time}), ...(end !== undefined && {end}),
    ...(rect && {rect:structuredClone(rect)}),
  };
}

export class Jobs {
  readonly library:Library;
  readonly crew:CrewDirector;
  private render:Renderer;
  private events:Events;
  private runner:typeof runAgent;
  private getDefaults:()=>Promise<AppSettings['agentDefaults']>;
  private agentInfo:()=>AgentInfo[];
  private running=new Map<string,ProjectRun>();
  constructor(
    library:Library,
    render:Renderer,
    events:Events,
    runner=runAgent,
    getDefaults:()=>Promise<AppSettings['agentDefaults']>=async()=>({}),
    agentInfo:()=>AgentInfo[]=()=>[],
  ) {
    this.library=library; this.render=render; this.events=events; this.runner=runner; this.getDefaults=getDefaults;
    const media = new CrewMedia({library,finish:this.finish.bind(this),voice:this.voice.bind(this)});
    this.agentInfo=agentInfo;
    this.crew = new CrewDirector({library,events,runner,getDefaults,agentInfo,media});
  }
  get count(){return this.running.size+this.crew.count}
  hasActive(projectId:string){
    return [...this.running.values()].some(run=>run.id===projectId)||this.crew.hasActive(projectId);
  }
  async abortProject(projectId:string,timeoutMs=3000){
    await Promise.all([
      abortRuns(this.running.values(),projectId,timeoutMs),
      this.crew.abortProject(projectId,timeoutMs),
    ]);
  }
  async recover(projectId?:string){
    const unfinished=(j:Job)=>active(j)||(j.status==='waiting'&&j.crew?.steps.some(s=>s.status==='running'||s.status==='queued'));
    const projects=projectId===undefined?await this.library.list():[await this.library.get(projectId)];
    for(const p of projects) if(p.jobs.some(unfinished)) {
      await this.library.update(p.id,state=>{
        for(const j of state.jobs.filter(unfinished)){
          if(j.crew)recoverCrew(j.crew,'interrupted');
          j.status='interrupted';
          j.message=projectId?'移除作品未完成，任务已中断。':'上次运行已中断，请核对外部会话后再重试。';
        }
      });
    }
  }
  cancel(id:string,jobId:string) {
    const run=this.running.get(jobId);
    if(run?.id===id) run.controller.abort();
    else if(!run) return this.crew.cancel(id,jobId);
  }
  stop(){for(const run of this.running.values())run.controller.abort();this.crew.stop()}
  async voice(projectId:string,cue:LocalSound,start:number,signal:AbortSignal) {
    signal.throwIfAborted();
    const id=randomUUID();
    const path='media/'+id+'.wav';
    await mkdir(join(this.library.dir(projectId),'media'),{recursive:true});
    const dest=await checked(this.library.dir(projectId),path);
    await synthesize(dest,cue,signal);
    const {duration}=await probe(dest);
    const asset:Asset={id,path,type:'audio',name:cue.text.slice(0,26),duration,hasAudio:true};
    const track:Track={id:randomUUID(),assetId:id,kind:cue.kind,gain:cue.kind==='voice'?1:.55,start,muted:false};
    return {asset,track};
  }
  private track<T>(id:string,work:(signal:AbortSignal)=>Promise<T>){
    const controller=new AbortController(), token=randomUUID();
    const done=work(controller.signal).finally(()=>{
      this.running.delete(token);this.events.changed(id);
    });
    this.running.set(token,{controller,id,done});
    return done;
  }
  sound(id:string,cue:LocalSound){
    return this.track(id,async signal=>{
      const project=await this.library.get(id);
      signal.throwIfAborted();
      const {asset,track}=await this.voice(id,cue,0,signal);
      signal.throwIfAborted();
      const result=await this.library.update(id,p=>{
        signal.throwIfAborted();
        p.assets.push(asset);
        if(p.selected!==project.selected)return;
        appendMainTrack(p,track);
      });
      if(!signal.aborted)this.events.notify(id,project.title,'已生成声音素材');
      return result;
    });
  }
  approve(id:string,jobId:string,assignee?:Assignee,text?:string):Promise<Project> {
    return this.track(id,signal=>serialized('approve:'+id+':'+jobId,async()=>{
      signal.throwIfAborted();
      const intent=text===undefined?'approve':approvalIntent(text);
      if(!intent)throw Error('请先明确同意当前方案');
      const p=await this.library.get(id);
      signal.throwIfAborted();
      const job=p.jobs.find(j=>j.id===jobId);
      if(job?.proposal?.status==='approved')return p;
      const source=pendingProposal(p,jobId);
      const target=assignee??source.proposal.assignedTo??(source.proposal.route==='crew'?'crew':source.agent);
      const task=approvedTask(p,source,target);
      if(intent==='amend'){
        return this.start(id,{task:{type:'chat',agent:source.agent,prompt:text!,proposalId:jobId,
          discussion:source.proposal.route,proposedMaker:target},amendment:target});
      }
      const approval={id:jobId,assignee:target};
      const activeId=source.proposal.relatedCrewId;
      const related=activeId && p.jobs.find(j=>j.id===activeId&&j.crew&&['queued','running','waiting'].includes(j.status));
      if(target==='crew' && related && related.agent===task.agent){
        return this.crew.act(id,related.id,{type:'note',text:task.prompt,attachments:task.attachments},approval);
      }
      return this.start(id,{task,approval});
    }));
  }
  async start(id:string, action:Action) {
    const task='task' in action?action.task:undefined;
    if(task&&(!validAgents.includes(task.agent)||!['chat','make'].includes(task.type)||!task.prompt.trim()))
      throw new Error('请选择团队成员并输入任务');
    if(task?.mode!==undefined && (task.mode!=='crew'||task.type!=='make'||task.session))
      throw new Error('请选择有效的协作方式');
    if(task && task.type!=='chat'&&(task.proposalId||task.discussion))throw Error('制作不能携带讨论指令');
    const approval='task' in action?action.approval:undefined;
    const job:Job={id:randomUUID(),created:Date.now(),type:task?.type??('output' in action?'export':'delivery' in action?'make':'preview'),
      agent:task?.agent,prompt:task?.prompt??('output' in action?'导出成片':'delivery' in action?'导入本地制作稿':'生成预览'),status:'queued',
      ...(approval && {approvedProposalId:approval.id})};
    if(task)setJobScope(job,task);
    if(task?.mode==='crew')return this.crew.start(id,job,task,approval);
    if(task?.dispatchId && typeof task.dispatchId==='string')job.dispatchId=task.dispatchId.slice(0,80);
    const controller=new AbortController();
    const queued=(async()=>{
      const defaults=task?await this.getDefaults():{};
      controller.signal.throwIfAborted();
      return this.library.update(id,async state=>{
        controller.signal.throwIfAborted();
        job.base=task?.versionId??state.selected;
        if(task){
          prepareDiscussion(state,job,task,'amendment' in action && !!action.amendment);
          // 续议时以原方案的范围为准，不能跟随当前播放头。
          if(task.proposalId)setJobScope(job,task);
          const actor=job.proposal?.reviewer ?? task.agent;
          Object.assign(job,assignmentModel(state,actor,defaults,this.agentInfo(),task));
          if(approval)acceptProposal(state,approval,job);
        }
        if(job.base&&!state.versions.some(v=>v.id===job.base))throw new Error('所选版本不存在');
        if(task?.session&&!state.jobs.some(j=>j.agent===task.agent&&j.session===task.session&&j.type==='chat'))
          throw new Error('会话不属于此作品或成员');
        if('output' in action&&!job.base)throw new Error('请先采用一个版本再导出');
        if(task?.attachments?.length){
          const validAttachments=await validateAttachmentRefs(this.library.dir(id),task.attachments);
          if(validAttachments.length)job.attachments=validAttachments;
        }
        controller.signal.throwIfAborted();
        state.jobs.push(job);
      });
    })();
    const run:ProjectRun={id,controller,done:queued};
    this.running.set(job.id,run);
    try{
      const p=await queued;
      if(run.discard)throw controller.signal.reason;
      this.events.changed(id);
      run.done=this.execute(p,job,action,run).catch(async e=>{
        if(!run.discard&&!await missingProject(e,p))console.error('任务状态保存失败',e);
      });
      return p;
    }catch(e){this.running.delete(job.id);throw e}
  }
  private async execute(p:Project,job:Job,action:Action,run:ProjectRun) {
    const {signal}=run.controller;
    const update=async(fn:(j:Job,proj:Project)=>void,allowCancelled=false)=>{
      if(!allowCancelled||run.discard)signal.throwIfAborted();
      await this.library.update(p.id,proj=>{
        if(!allowCancelled||run.discard)signal.throwIfAborted();
        const j=proj.jobs.find(j=>j.id===job.id);
        if(j&&active(j))fn(j,proj);
      });
      this.events.changed(p.id);
    };
    let last=0;
    const report=(message:string)=>{
      if(Date.now()-last<650||signal.aborted)return;
      last=Date.now();
      void update(j=>{j.message=message.slice(0,350)}).catch(async e=>{
        if(!signal.aborted&&!await missingProject(e,p))console.error(e);
      });
    };
    let notice='';
    try{
      await update(j=>{j.status='running'; j.message='准备工作副本'});
      signal.throwIfAborted();
      const result='task' in action ? await this.agent(p,job,action.task,signal,report)
        : 'output' in action ? await this.export(p,job,action,signal,report)
        : 'delivery' in action ? await this.receive(p,job,action.delivery,signal,report)
        : await this.preview(p,job,signal,report);
      // 普通取消仍需记录已发布的成片，移除作品则跳过所有写回。
      if(!result.output||run.discard)signal.throwIfAborted();
      notice=result.version?'新版本已交回，请审阅':result.output?'成片已导出':'收到新的回复';
      await update((j,state)=>{
        if(j.proposal){
          if(!result.reply?.trim())throw Error('未收到有效方案，请重试');
          if(j.proposal.previousId){
            const prior=state.jobs.find(entry=>entry.id===j.proposal!.previousId);
            if(prior?.proposal?.status!=='pending')throw Error('原方案已失效，请重新讨论');
            prior.proposal.status='superseded';
          }
          notice=result.detail?'主创确认仅调整细节，准备制作':'已收到方案，等待你确认';
        }
        j.status='done';j.message=notice;j.reply=result.reply;j.session=result.session;j.output=result.output;
        if(result.version){
          state.assets.push(...(result.assets??[]));
          if (state.sample === 'mist' && j.type === 'preview' && !state.versions.length) {
            result.version.label = '初版样片 v1';
            state.marks.push({id: randomUUID(), versionId: result.version.id, ...structuredClone(mistNote)});
          }
          state.versions.push(result.version);
          j.versionId=result.version.id;
        }
      },!!result.output);
      if(result.detail && 'amendment' in action && action.amendment && !signal.aborted){
        try {await this.approve(p.id,job.id,action.amendment);}
        catch(error){
          if(signal.aborted||await missingProject(error,p)){notice='';return}
          notice='修订方案已保留，未能开工：'+errorText(error);
          await this.library.update(p.id,state=>{
            signal.throwIfAborted();
            const j=state.jobs.find(item=>item.id===job.id);
            if(j?.proposal?.status==='pending')j.message=notice;
          });
        }
      }
    }catch(e){
      if(run.discard||await missingProject(e,p)){notice='';return}
      notice=signal.aborted?'已取消任务':errorText(e).slice(0,1500);
      await update(j=>{j.status=signal.aborted?'cancelled':'error';j.message=notice},true);
    }finally{
      this.running.delete(job.id);
      this.events.changed(p.id);
      if(notice&&!run.discard)this.events.notify(p.id,p.title,notice.slice(0,160),job.id);
    }
  }
  private async agent(p:Project,job:Job,task:TaskInput,signal:AbortSignal,report:Reporter):Promise<JobResult>{
    const chat=task.type==='chat';
    const amend=job.proposal?.reviewer;
    if(amend)task={...task,agent:amend,session:undefined};
    const projectDir=this.library.dir(p.id);
    let chatRelDir='';
    if(chat){
      if(task.session){
        const rootJob=p.jobs.find(j=>j.type==='chat'&&j.agent===task.agent&&j.session===task.session);
        const sessionDir=rootJob ? 'discussions/'+segment(task.agent)+'/sessions/'+segment(rootJob.id) : '';
        if(sessionDir && await exists(await checked(projectDir,sessionDir))){
          chatRelDir=sessionDir;
        }else{
          // Preserve compatibility with pre-Batch-2 chat sessions created directly under discussions/<agent>.
          chatRelDir='discussions/'+segment(task.agent);
        }
      }else{
        chatRelDir='discussions/'+segment(task.agent)+'/sessions/'+segment(job.id);
      }
    }
    const cwd=chat
      ? await checked(projectDir,chatRelDir)
      : await this.library.prepare(p.id,job.id,undefined,p);
    signal.throwIfAborted();
    await mkdir(cwd,{recursive:true});
    if(chat)await copyLyricsToWorkDir(projectDir,cwd,p.lyrics);
    signal.throwIfAborted();
    const targetRelDir=chat
      ? chatRelDir+'/attachments/'+segment(job.id)
      : 'jobs/'+segment(job.id)+'/work/attachments';
    const promptRelPrefix=chat ? 'attachments/'+segment(job.id) : 'attachments';
    const copied=job.attachments?.length
      ? await copyAttachmentsToWorkDir(projectDir,targetRelDir,promptRelPrefix,job.attachments)
      : undefined;
    const base=p.versions.find(v=>v.id===job.base);
    const versionState=base && base.id!==p.selected
      ? {...p,selected:base.id,tracks:base.tracks??p.tracks,shots:base.shots??p.shots} : p;
    const before=chat?{}:await manifest(cwd);
    let prior:Scene|undefined;
    const previous=task.proposalId && p.jobs.find(item=>item.id===task.proposalId);
    const request=previous?{...task,prompt:proposalContext(p,previous)+'\n本轮导演意见：'+task.prompt}:task;
    let prompt=brief(versionState,request,copied?.items);
    if(amend)prompt+='\n'+amendmentPrompt();
    if(!chat&&base?.jobId){
      const path=await checked(this.library.dir(p.id),'jobs/'+segment(base.jobId)+'/scene.json');
      if(await exists(path)) {
        prior=JSON.parse(await readFile(path,'utf8'));
        if(prior?.entry==='director-scene.html'){
          const code=await readFile(await checked(cwd,prior.entry),'utf8');
          if(code.length<64000)prompt+='\n下面是当前版本的绘制源码，仅作返修数据参考。请交回完整修改后的 draw 函数体。\n'+code;
        }
      }
    }
    signal.throwIfAborted();
    const result=await this.runner({
      agent:task.agent,mode:task.type,prompt,cwd,signal,onProgress:report,
      activity:'《'+p.title+'》 · '+(amend?'评估修改':chat?'讨论':'制作'),
      session:chat?task.session:undefined,
      model:job.model,
      effort:job.effort,
      images:task.agent==='codex'?copied?.imageAbsPaths:undefined,
    });
    if(amend)return readAmendment(result.text);
    if(chat)return {reply:result.text,session:result.session};
    signal.throwIfAborted();
    return this.finish(versionState,job,cwd,before,prior,result,signal,report);
  }
  private async receive(p:Project,job:Job,text:string,signal:AbortSignal,report:Reporter){
    if(!parseDelivery(text).draw)throw Error('制作稿缺少有效的 draw 画面代码');
    const cwd=await this.library.prepare(p.id,job.id);
    return this.finish(p,job,cwd,{},undefined,{text},signal,report);
  }
  async finish(p:Project,job:Job,cwd:string,before:Record<string,string>,prior:Scene|undefined,
      result:{text:string;session?:string},signal:AbortSignal,report:Reporter):Promise<JobResult>{
    signal.throwIfAborted();
    const base=p.versions.find(v=>v.id===job.base);
    await atomicWrite(join(dirname(cwd),'response.txt'),result.text);
    const meta=await checked(cwd,'storyboard.json');
    const delivery=parseDelivery(await exists(meta)?await readFile(meta,'utf8'):result.text);
    const out=await checked(cwd,'result.mp4');
    const generated=await checked(cwd,'index.html');
    if(!await exists(out)){
      let scene:Scene;
      if(delivery.draw) {
        const path=await checked(cwd,'director-scene.html');
        signal.throwIfAborted();
        await atomicWrite(path,scenePage(delivery));
        const {duration,width,height,fps}=delivery;
        scene={duration,width,height,fps,entry:'director-scene.html'};
      }else{
        const after=await manifest(cwd);
        if(!Object.entries(after).some(([ref,hash])=>before[ref]!==hash)){
          const msg=delivery.summary.trim().startsWith('{')?'交回的 JSON 格式不完整。':delivery.summary.slice(0,260);
          throw new Error('没有收到新的绘制源码或视频。'+msg+' 原始回复已保存在任务目录。');
        }
        if(prior&&after[prior.entry]!==before[prior.entry])scene=prior;
        else if(after['index.html']!==before['index.html']&&await exists(generated)&&p.live!=='index.html'){
          const {duration,width,height,fps}=delivery;
          scene={duration,width,height,fps,entry:'index.html'};
        }else if(prior)scene=prior;
        else if(p.live)scene=await this.render.projectScene(cwd);
        else throw new Error('请交回包含 renderFrame 的 index.html 或 result.mp4');
      }
      signal.throwIfAborted();
      await atomicWrite(join(dirname(cwd),'scene.json'),JSON.stringify(scene));
      await this.render.draw(cwd,scene,out,signal,report);
    }
    signal.throwIfAborted();
    const version=await this.candidate(p,job,out,delivery.shots,delivery.summary,signal);
    const assets:Asset[]=[],tracks:Track[]=[...p.tracks];
    if(!tracks.length&&base&&!version.hasAudio){
      let original=p.assets.find(a=>a.path===base.path);
      if(!original){
        const info=await probe(await this.library.resolve(p.id,base.path));
        if(info.audio){
          original={id:randomUUID(),name:base.label+' · 原声',path:base.path,type:'video',hasAudio:true,duration:info.duration};
          assets.push(original);
        }
      }
      if(original?.hasAudio)tracks.push({id:randomUUID(),assetId:original.id,kind:'original',start:0,gain:1,muted:false});
    }
    if (!tracks.length && version.hasAudio) {
      const original:Asset={id:randomUUID(),name:version.label+' · 原声',path:version.path,type:'video',hasAudio:true,duration:version.duration};
      assets.push(original);
      if (delivery.cues.length) tracks.push({id:randomUUID(),assetId:original.id,kind:'original',start:0,gain:1,muted:false});
    }
    for(const cue of delivery.cues) {
      signal.throwIfAborted();
      report('制作声音 · '+cue.text.slice(0,24));
      const {asset,track}=await this.voice(p.id,cue,cue.start,signal);
      assets.push(asset);tracks.push(track);
    }
    version.tracks=tracks;
    if(assets.some(a=>(tracks.find(t=>t.assetId===a.id)?.start??0)+(a.duration??0)>(version.duration??0)+.05))
      version.note=delivery.summary+' · 有声音超出镜头结尾，请重排时长后再定稿。';
    return {version,assets,reply:delivery.summary,session:result.session};
  }
  private async candidate(p:Project,job:Job,file:string,shots:Shot[],note:string,signal:AbortSignal):Promise<Version>{
    const info=await probe(file);
    signal.throwIfAborted();
    if(!info.width||!info.height||!info.duration)throw new Error('交回的文件缺少有效画面');
    const folder='jobs/'+job.id+'/work/';
    const v:Version={id:randomUUID(),jobId:job.id,path:folder+'result.mp4',created:Date.now(),parent:job.base,reviewStatus:'pending',
      label:(job.agent||(job.type==='make'?'本地制作稿':'预览'))+' · '+new Date(job.created).toLocaleTimeString('zh-CN',{hour12:false}),
      duration:info.duration,width:info.width,height:info.height,fps:info.fps,hasAudio:info.audio,note,
      shots:shots.length?shots:p.shots,tracks:p.tracks};
    const jpg='jobs/'+job.id+'/cover.jpg';
    try{await poster(file,join(this.library.dir(p.id),jpg),info.duration);v.poster=jpg}catch{/* optional */}
    return v;
  }
  private async preview(p:Project,job:Job,signal:AbortSignal,report:Reporter):Promise<JobResult>{
    const root=await this.library.prepare(p.id,job.id);
    signal.throwIfAborted();
    const out=join(root,'result.mp4');
    const v=p.versions.find(v=>v.id===job.base);
    const resolve=(ref:string)=>this.library.resolve(p.id,ref);
    if(p.live&&!v) {
      const scene=await this.render.projectScene(root);
      signal.throwIfAborted();
      await atomicWrite(join(dirname(root),'scene.json'),JSON.stringify(scene));
      await this.render.draw(root,scene,out,signal,report);
    }else{
      const asset=p.assets.find(a=>a.type==='video'||a.type==='image');
      const ref=v?.path??asset?.path;
      if(!ref)throw new Error('请添加图片、视频，或先交办一个画面任务');
      const duration=!v&&asset?.type==='image'?Math.max(5,...p.assets.map(a=>a.duration||0)):undefined;
      await mix(p,await resolve(ref),resolve,out,{},signal,report,duration);
      // 混音只替换声音。仅在基准确实来自绘制任务并且入口仍在副本中时继承场景。
      if(v?.jobId) {
        const prior=await checked(this.library.dir(p.id),'jobs/'+segment(v.jobId)+'/scene.json');
        if(await exists(prior)) {
          const scene:Scene=JSON.parse(await readFile(prior,'utf8'));
          if(await exists(await checked(root,scene.entry))) {
            signal.throwIfAborted();
            await atomicWrite(join(dirname(root),'scene.json'),JSON.stringify(scene));
          }
        }
      }
    }
    signal.throwIfAborted();
    const version=await this.candidate(p,job,out,v?.shots??p.shots,'本机预览',signal);
    const assets:Asset[]=[];
    if (!p.tracks.length && version.hasAudio) {
      assets.push({id:randomUUID(),name:version.label+' · 原声',path:version.path,type:'video',hasAudio:true,duration:version.duration});
    }
    return {version,assets};
  }
  private async export(p:Project,job:Job,action:{output:string;options:OutputOptions},signal:AbortSignal,report:Reporter):Promise<JobResult>{
    const version=p.versions.find(v=>v.id===job.base);
    if(!version)throw new Error('找不到待导出版本');
    const dir=join(this.library.dir(p.id),'jobs',job.id);
    const resolve=await freezeInputs(p,ref=>this.library.resolve(p.id,ref),join(dir,'inputs'));
    signal.throwIfAborted();
    await atomicWrite(join(dir,'export.json'),JSON.stringify({version,tracks:p.tracks,assets:p.assets,options:action.options},null,2));
    const temp=join(dirname(action.output),'.'+job.id+'.mp4');
    try{
      await mix(p,await resolve(version.path),resolve,temp,action.options,signal,report);
      signal.throwIfAborted();
      // Publishing must never replace an existing file, even if it appeared while rendering.
      await copyFile(temp,action.output,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE);
      return {output:action.output};
    }finally{await unlink(temp).catch(()=>{})}
  }
}
