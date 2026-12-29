import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { CrewStep } from '../shared/crew.ts';
import type { Job, Project } from '../shared/desktop.ts';
import { stageAttachmentFromBytes } from './attachments.ts';
import { assemble, CrewMedia } from './crewMedia.ts';
import { Jobs } from './jobs.ts';
import { Library } from './library.ts';
import { ffmpeg, probe } from './media.ts';

const quiet = () => {};
const step = (kind:CrewStep['kind'], agent:CrewStep['agent']='codex'):CrewStep => ({
  id:randomUUID(),kind,agent,instruction:'保留原声',revision:1,status:'running',created:Date.now(),
});
function assignment(p:Pick<Project,'selected'|'team'|'stage'|'tracks'|'shots'>):Job {
  return {id:randomUUID(),type:'make',prompt:'让灯晚半秒亮',created:Date.now(),status:'running',base:p.selected,
    crew:{team:p.team,revision:1,summary:'',phase:'produce',batch:[],steps:[],retries:0,stage:p.stage,tracks:p.tracks,shots:p.shots,time:7.4}};
}

// 只替换外部模型与浏览器绘制，文件交接、声轨生成、画面解码与合成均走实际媒体路径。
async function fixture(t:TestContext, withPreview=false) {
  const dir = await mkdtemp(join(tmpdir(),'framecraft-crew-media-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const library = new Library(dir);
  let notify!: () => void;
  const ready = new Promise<void>(done=>{ notify=done; });
  const jobs = new Jobs(library,{
    projectScene:async()=>({entry:'index.html',width:96,height:54,duration:9,fps:24}),
    async draw(root,scene,out,signal) {
      const src = await readFile(join(root,scene.entry),'utf8');
      const delay = /t-([\d.]+)\)\/.55/.exec(src)?.[1];
      assert.ok(delay);
      await ffmpeg(['-f','lavfi','-i','color=c=black:s=96x54:r=24:d=9',
        '-vf',"drawbox=t=fill:c=white:enable='gt(t,"+delay+")'",'-an','-c:v','libx264',out],signal);
    },
  },{changed:quiet,notify},async()=>assert.fail('不得唤起 CLI'));
  const media = new CrewMedia({library,voice:jobs.voice.bind(jobs),finish:jobs.finish.bind(jobs)});
  let project = await library.create({title:'雾海来信',kind:'linked',file:resolve(import.meta.dirname,'demo'),copy:true});
  if(withPreview) {
    await jobs.start(project.id,{preview:true});
    await ready;
    const pending = await library.get(project.id);
    assert.equal(pending.jobs[0].status,'done',pending.jobs[0].message);
    project = await library.patch(project.id,{selected:pending.versions[0].id});
  }
  const job = assignment(project);
  const crew = job.crew!;
  const controller = new AbortController();
  async function run(s:CrewStep,call:Parameters<CrewMedia['run']>[3]) {
    const result = await media.run(project,job,s,call,controller.signal,quiet);
    Object.assign(s,result,{status:'done'});
    crew.steps.push(s);
    if(s.kind==='picture') crew.pictureId=s.id;
    if(s.kind==='sound') crew.soundId=s.id;
    return s;
  }
  return {run,library,project,crew,controller,job};
}

test('画面在独立副本中接力，合成预览保留原声和新增音轨，中间稿不进入候选库',async t=>{
  const {run,library,project,crew,job}=await fixture(t,true);
  const dir=library.dir(project.id);
  const attachment=await stageAttachmentFromBytes(dir,{name:'对白.txt',data:Buffer.from('回复')});
  job.attachments=[attachment];
  const initial = await run(step('picture','agy'),async({cwd,mode,prompt})=>{
    assert.equal(mode,'make');
    assert.match(prompt,/对白\.txt/);
    const entry=join(cwd,'index.html');
    const code=await readFile(entry,'utf8');
    await writeFile(entry,code.replace('t-6.85','t-7.25'));
    return {text:'改好了灯光'};
  });
  assert.deepEqual(initial.version?.tracks,project.tracks);
  const revision = await run(step('picture'),async({cwd,prompt,images,mode})=>{
    assert.equal(mode,'chat');
    assert.equal(images?.length,5);
    assert.match(prompt,/t-7\.25/);
    assert.match(await readFile(join(cwd,'index.html'),'utf8'),/t-7\.25/);
    assert.equal((await probe(join(cwd,'attachments/crew/reference.mp4'))).fps,24);
    return {text:JSON.stringify({summary:'修正提前的灯光',replace:[{from:'t-7.25',to:'t-7.35'}]})};
  });
  const source = (id:string)=>readFile(join(dir,'jobs',id,'work','index.html'),'utf8');
  assert.match(await source(initial.id),/t-7\.25/);
  assert.match(await source(revision.id),/t-7\.35/);
  assert.match(await readFile(join(project.source!,'index.html'),'utf8'),/t-6\.85/);
  assert.deepEqual(assemble(job).version.tracks,project.tracks);
  const sound = await run(step('sound'),async({mode,cwd})=>{
    assert.equal(mode,'chat');
    assert.deepEqual(await readFile(join(cwd,'attachments/crew/track-0.wav')),await readFile(join(project.source!,'wind.wav')));
    return {text:JSON.stringify({summary:'增添敲击',cues:[{kind:'effect',text:'敲击',start:7,duration:0.3,gain:.23}]})};
  });
  assert.equal(sound.tracks?.[0].gain,.23);
  assert.equal(sound.tracks?.[0].start,7);
  const review = await run(step('review'),async({cwd,mode,prompt,images})=>{
    assert.equal(mode,'chat');
    assert.match(prompt,/t-7\.35/);
    assert.ok((await readFile(join(cwd,'attachments/crew/source.html'),'utf8')).includes('t-7.35'));
    assert.equal((await probe(join(cwd,'attachments/crew/track-1.wav'))).audio,true);
    assert.equal(images?.length,10);
    for (const frame of images!) assert.equal((await readFile(frame))[0],0xff);
    return {text:'{"ok":true}'};
  });
  assert.equal(review.reply,'{"ok":true}');
  const preview=await probe(await library.resolve(project.id,review.reviewPath!));
  assert.equal(preview.audio,true);
  assert.equal(preview.fps,24);
  async function firstLit(path:string) {
    const gray=join(dir,randomUUID()+'.gray');
    await ffmpeg(['-i',await library.resolve(project.id,path),'-map','0:v:0','-vf','scale=1:1,format=gray','-f','rawvideo','-n',gray]);
    const frames=await readFile(gray);
    assert.equal(frames.length,216);
    return frames.findIndex(value=>value>127);
  }
  assert.equal(await firstLit(project.versions[0].path),165);
  assert.equal(await firstLit(initial.version!.path),175);
  assert.equal(await firstLit(review.reviewPath!),177);
  const {version,assets}=assemble(job);
  assert.equal(version.jobId,revision.id);
  assert.deepEqual(version.tracks,[...project.tracks,...sound.tracks!]);
  assert.deepEqual(assets,sound.assets);
  assert.deepEqual((await library.get(project.id)).versions,project.versions);
  assert.equal(project.tracks.length,1);
  assert.equal(crew.steps.length,4);

  // 此处模拟主创发布待审版本后由创作者手动采用，只检查写回预览，原工程不修改。
  await library.update(project.id,p=>{p.versions.push(version);p.assets.push(...assets)});
  await library.patch(project.id,{selected:version.id});
  assert.deepEqual(await library.sync(project.id,version.id,false),{files:['index.html'],conflicts:[]});
});

test('不能复用失效步骤或把有歧义的替换写回入口',async t=>{
  const {run,library,project,crew,job}=await fixture(t);
  const s = step('picture');
  await assert.rejects(run(s,async()=>({text:JSON.stringify({
    replace:[{from:'t-6.85',to:'t-7.35'},{from:'const ',to:'let '}],
  })})),/不唯一匹配/);
  assert.match(await readFile(join(library.dir(project.id),'jobs',s.id,'work/index.html'),'utf8'),/t-6\.85/);
  crew.steps.push({...s,status:'cancelled'});
  crew.pictureId=s.id;
  assert.throws(()=>assemble(job),/尚未完成/);
  await assert.rejects(run(step('review'),async()=>assert.fail()),/尚未完成/);
});

test('新增音轨校验与中止发生在合成前',async t=>{
  const {run,controller}=await fixture(t);
  await assert.rejects(run(step('sound'),async()=>({text:'{"cues":[{"kind":"effect","text":"敲击","start":0,"gain":3}]}'})),/音量/);
  await assert.rejects(run(step('sound'),async()=>{
    controller.abort();
    return {text:'{"cues":[]}'};
  }),{name:'AbortError'});
});

test('有声画面叠轨时只保留一份原声，换过的声音步骤不会再次加入',()=>{
  const job=assignment({team:[],shots:[],tracks:[],stage:'film'});
  const picture=step('picture'),oldSound=step('sound'),sound=step('sound');
  picture.version={id:'v',label:'成片',path:'p.mp4',hasAudio:true,created:1,tracks:[]};
  picture.assets=[{id:'original',name:'成片',path:'p.mp4',hasAudio:true,type:'video'}];
  oldSound.assets=[{id:'old',name:'旧',path:'old.wav',type:'audio'}];
  sound.assets=[{id:'new',name:'新',path:'new.wav',type:'audio'}];
  sound.tracks=[{id:'new',assetId:'new',start:1,muted:false,gain:.4,kind:'voice'}];
  job.crew!.steps=[picture,oldSound,sound].map(s=>({...s,status:'done'}));
  job.crew!.pictureId=picture.id;
  job.crew!.soundId=sound.id;
  for(let i=0;i<2;i++) {
    const {version,assets}=assemble(job);
    assert.deepEqual(assets.map(a=>a.id),['original','new']);
    assert.deepEqual(version.tracks?.map(t=>t.assetId),['original','new']);
    assert.deepEqual(picture.version.tracks,[]);
  }
});
