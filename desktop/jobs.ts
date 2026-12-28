import { randomUUID } from 'node:crypto';
import { mkdir, copyFile, constants, unlink, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { atomicWrite, exists } from '../server/storage.ts';
import { Library } from './library.ts';
import { AGENT_EFFORTS, MODEL_NAME_RE, appendTrack } from '../shared/desktop.ts';
import type { AgentId, AppSettings, Asset, Job, LocalSound, OutputOptions, Project, ReasoningEffort, Shot, TaskInput, Track, Version } from '../shared/desktop.ts';
import { copyAttachmentsToWorkDir, validateAttachmentRefs } from './attachments.ts';
import { mix, freezeInputs, probe, poster, type Reporter } from './media.ts';
import { runAgent } from './agents.ts';
import { brief, parseDelivery, scenePage } from './brief.ts';
import { checked, manifest, segment } from './library-files.ts';
import { synthesize } from './voice.ts';
import type { Scene } from './render.ts';

type Renderer = {
  draw: (root:string,scene:Scene,file:string,signal:AbortSignal,report:Reporter)=>Promise<void>;
  projectScene: (root:string)=>Promise<Scene>;
};
type JobResult = {reply?:string;session?:string;version?:Version;assets?:Asset[];output?:string};
type Action = {task:TaskInput}|{output:string;options:OutputOptions}|{preview:true}|{delivery:string};
type Events = {changed:(id:string)=>void; notify:(id:string,title:string,message:string,jobId?:string)=>void};
const active=(j:Job)=>j.status==='running'||j.status==='queued';
const validAgents:AgentId[]=['codex','claude','agy'];
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);

export class Jobs {
  readonly library:Library;
  private render:Renderer;
  private events:Events;
  private runner:typeof runAgent;
  private getDefaults:()=>Promise<AppSettings['agentDefaults']>;
  private running=new Map<string,{id:string;controller:AbortController}>();
  constructor(
    library:Library,
    render:Renderer,
    events:Events,
    runner=runAgent,
    getDefaults:()=>Promise<AppSettings['agentDefaults']>=async()=>({}),
  ) {
    this.library=library; this.render=render; this.events=events; this.runner=runner; this.getDefaults=getDefaults;
  }
  get count(){return this.running.size}
  async recover(){
    for(const p of await this.library.list()) if(p.jobs.some(active)) {
      await this.library.update(p.id,state=>{
        for(const j of state.jobs.filter(active)){
          j.status='interrupted'; j.message='上次运行已中断，请核对外部会话后再重试。';
        }
      });
    }
  }
  cancel(id:string,jobId:string) {
    const run=this.running.get(jobId);
    if(run?.id===id) run.controller.abort();
  }
  stop(){for(const run of this.running.values())run.controller.abort()}
  private async voice(projectId:string,cue:LocalSound,start:number,signal:AbortSignal) {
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
  async sound(id:string,cue:LocalSound){
    const project=await this.library.get(id);
    const controller=new AbortController(), token=randomUUID();
    this.running.set(token,{controller,id});
    try{
      const {asset,track}=await this.voice(id,cue,0,controller.signal);
      const result=await this.library.update(id,p=>{
        p.assets.push(asset);
        if(p.selected!==project.selected)return;
        p.tracks=appendTrack(p,track);
      });
      this.events.notify(id,project.title,'已生成声音素材');
      return result;
    }finally{this.running.delete(token);this.events.changed(id)}
  }
  async start(id:string, action:Action) {
    const task='task' in action?action.task:undefined;
    if(task&&(!validAgents.includes(task.agent)||!['chat','make'].includes(task.type)||!task.prompt.trim()))
      throw new Error('请选择团队成员并输入任务');
    let resolvedModel:string|undefined;
    let resolvedEffort:ReasoningEffort|undefined;
    if(task){
      const defaults=await this.getDefaults();
      const agentDefault=defaults?.[task.agent];
      const rawModel=task.model!==undefined?task.model.trim():(agentDefault?.model??'').trim();
      if(rawModel){
        if(!MODEL_NAME_RE.test(rawModel))throw new Error('模型名称格式无效，请检查后重试。');
        resolvedModel=rawModel;
      }
      if(task.effort!==undefined){
        if(!AGENT_EFFORTS[task.agent].includes(task.effort))throw new Error('所选成员不支持该思考强度：'+task.effort);
        if(task.effort!=='default')resolvedEffort=task.effort;
      }else if(agentDefault?.effort&&agentDefault.effort!=='default'&&AGENT_EFFORTS[task.agent].includes(agentDefault.effort)){
        resolvedEffort=agentDefault.effort;
      }
    }
    const job:Job={id:randomUUID(),created:Date.now(),type:task?.type??('output' in action?'export':'delivery' in action?'make':'preview'),
      agent:task?.agent,prompt:task?.prompt??('output' in action?'导出成片':'delivery' in action?'导入本地制作稿':'生成预览'),status:'queued',
      ...(resolvedModel?{model:resolvedModel}:{}),
      ...(resolvedEffort?{effort:resolvedEffort}:{})};
    const controller=new AbortController();
    this.running.set(job.id,{id,controller});
    let p:Project;
    try {
      p=await this.library.update(id,async state=>{
        job.base=task?.versionId??state.selected;
        if(job.base&&!state.versions.some(v=>v.id===job.base))throw new Error('所选版本不存在');
        if(task?.session&&!state.jobs.some(j=>j.agent===task.agent&&j.session===task.session&&j.type==='chat'))
          throw new Error('会话不属于此作品或成员');
        if('output' in action&&!job.base)throw new Error('请先采用一个版本再导出');
        if(task?.attachments?.length){
          const validAttachments=await validateAttachmentRefs(this.library.dir(id),task.attachments);
          if(validAttachments.length)job.attachments=validAttachments;
        }
        state.jobs.push(job);
      });
    } catch(e){ this.running.delete(job.id); throw e }
    this.events.changed(id);
    void this.execute(p,job,action,controller.signal).catch(e=>console.error('任务状态保存失败',e));
    return p;
  }
  private async execute(p:Project,job:Job,action:Action,signal:AbortSignal) {
    const update=async(fn:(j:Job,proj:Project)=>void)=>{
      await this.library.update(p.id,proj=>{
        const j=proj.jobs.find(j=>j.id===job.id);
        if(j&&active(j))fn(j,proj);
      });
      this.events.changed(p.id);
    };
    let last=0;
    const report=(message:string)=>{
      if(Date.now()-last<650||signal.aborted)return;
      last=Date.now();
      void update(j=>{j.message=message.slice(0,350)}).catch(console.error);
    };
    let notice='';
    try{
      await update(j=>{j.status='running'; j.message='准备工作副本'});
      signal.throwIfAborted();
      const result='task' in action ? await this.agent(p,job,action.task,signal,report)
        : 'output' in action ? await this.export(p,job,action,signal,report)
        : 'delivery' in action ? await this.receive(p,job,action.delivery,signal,report)
        : await this.preview(p,job,signal,report);
      if(!result.output)signal.throwIfAborted();
      notice=result.version?'新版本已交回，请审阅':result.output?'成片已导出':'收到新的回复';
      await update((j,state)=>{
        j.status='done';j.message=notice;j.reply=result.reply;j.session=result.session;j.output=result.output;
        if(result.version){
          state.assets.push(...(result.assets??[]));
          state.versions.push(result.version);
          j.versionId=result.version.id;
        }
      });
    }catch(e){
      notice=signal.aborted?'已取消任务':errorText(e).slice(0,1500);
      await update(j=>{j.status=signal.aborted?'cancelled':'error';j.message=notice});
    }finally{
      this.running.delete(job.id);
      this.events.changed(p.id);
      this.events.notify(p.id,p.title,notice.slice(0,160),job.id);
    }
  }
  private async agent(p:Project,job:Job,task:TaskInput,signal:AbortSignal,report:Reporter):Promise<JobResult>{
    const chat=task.type==='chat';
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
      : await this.library.prepare(p.id,job.id);
    await mkdir(cwd,{recursive:true});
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
    let prompt=brief(versionState,task,copied?.items);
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
    const result=await this.runner({
      agent:task.agent,mode:task.type,prompt,cwd,signal,onProgress:report,
      session:chat?task.session:undefined,
      model:job.model,
      effort:job.effort,
      images:task.agent==='codex'?copied?.imageAbsPaths:undefined,
    });
    if(chat)return {reply:result.text,session:result.session};
    signal.throwIfAborted();
    return this.finish(versionState,job,cwd,before,prior,result,signal,report);
  }
  private async receive(p:Project,job:Job,text:string,signal:AbortSignal,report:Reporter){
    if(!parseDelivery(text).draw)throw Error('制作稿缺少有效的 draw 画面代码');
    const cwd=await this.library.prepare(p.id,job.id);
    return this.finish(p,job,cwd,{},undefined,{text},signal,report);
  }
  private async finish(p:Project,job:Job,cwd:string,before:Record<string,string>,prior:Scene|undefined,
      result:{text:string;session?:string},signal:AbortSignal,report:Reporter):Promise<JobResult>{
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
      await atomicWrite(join(dirname(cwd),'scene.json'),JSON.stringify(scene));
      await this.render.draw(cwd,scene,out,signal,report);
    }
    signal.throwIfAborted();
    const version=await this.candidate(p,job,out,delivery.shots,delivery.summary);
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
  private async candidate(p:Project,job:Job,file:string,shots:Shot[],note:string):Promise<Version>{
    const info=await probe(file);
    if(!info.width||!info.height||!info.duration)throw new Error('交回的文件缺少有效画面');
    const folder='jobs/'+job.id+'/work/';
    const v:Version={id:randomUUID(),jobId:job.id,path:folder+'result.mp4',created:Date.now(),parent:job.base,
      label:(job.agent||(job.type==='make'?'本地制作稿':'预览'))+' · '+new Date(job.created).toLocaleTimeString('zh-CN',{hour12:false}),
      duration:info.duration,width:info.width,height:info.height,fps:info.fps,hasAudio:info.audio,note,
      shots:shots.length?shots:p.shots,tracks:p.tracks};
    const jpg='jobs/'+job.id+'/cover.jpg';
    try{await poster(file,join(this.library.dir(p.id),jpg),info.duration);v.poster=jpg}catch{/* optional */}
    return v;
  }
  private async preview(p:Project,job:Job,signal:AbortSignal,report:Reporter):Promise<JobResult>{
    const root=await this.library.prepare(p.id,job.id);
    const out=join(root,'result.mp4');
    const v=p.versions.find(v=>v.id===job.base);
    const resolve=(ref:string)=>this.library.resolve(p.id,ref);
    if(p.live&&!v) {
      const scene=await this.render.projectScene(root);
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
            await atomicWrite(join(dirname(root),'scene.json'),JSON.stringify(scene));
          }
        }
      }
    }
    const version=await this.candidate(p,job,out,v?.shots??p.shots,'本机预览');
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
