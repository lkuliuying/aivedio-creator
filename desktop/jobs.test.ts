import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Job } from '../shared/desktop.ts';
import { mistDefaults, mistNote, mistShots } from '../shared/mist.ts';
import { Jobs } from './jobs.ts';
import { Library } from './library.ts';
import { ffmpeg, probe } from './media.ts';
import { formatChatMarkdown, stageAttachmentFromBytes } from './attachments.ts';
import { manifest } from './library-files.ts';

type Runner = NonNullable<ConstructorParameters<typeof Jobs>[3]>;
type Renderer = ConstructorParameters<typeof Jobs>[1];

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return {release, wait};
}

async function until(test: () => boolean, message: string) {
  const start = Date.now();
  while (!test()) {
    if (Date.now() - start > 15000) assert.fail(message);
    await delay(10);
  }
}

// 测试中永远注入替身，不查找用户的 CLI，不启动 Electron。
async function fixture(t: TestContext, runner: Runner = async () => assert.fail('不应调用 Agent'), render?: Renderer) {
  const root = await mkdtemp(join(tmpdir(),'videocut-jobs-'));
  const lib = new Library(join(root,'library'));
  const notices: string[] = [];
  const jobs = new Jobs(lib, render ?? {
    draw: async () => assert.fail('不应绘制画面'),
    projectScene: async () => assert.fail('不应读取画面入口'),
  }, {changed() {}, notify(_id,_title,message) { notices.push(message); }}, runner);
  const idle = () => until(() => !jobs.count, '任务未退出');
  t.after(async () => {
    jobs.stop();
    await idle();
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });
  return {root, lib, jobs, notices, idle};
}

async function clip(path: string, width = 64, audio = true) {
  await ffmpeg(['-f','lavfi','-i','color=c=navy:s=' + width + 'x48:r=12:d=1',
    ...(audio ? ['-f','lavfi','-i','anoisesrc=c=pink:a=0.01:d=1','-c:a','aac'] : ['-an']),
    '-c:v','libx264',path]);
}

test('交办范围保留零时刻、单独终点和框选，拒绝非有限、倒置或越界输入', async t => {
  const {lib, jobs, idle} = await fixture(t,async () => ({text:'收到'}));
  const {id} = await lib.create({title:'雨天',kind:'idea'});
  const task = {type:'chat',agent:'codex',prompt:'调整雨声'} as const;
  const rect = {x:0,y:.25,w:1,h:.75 + 1e-12};
  for (const bad of [{time:-1},{time:NaN},{time:2,end:1},{end:Infinity},
    ...[{x:-.1},{x:.1},{y:.5},{w:0},{h:-1},{x:NaN},{y:Infinity}].map(change => ({rect:{...rect,...change}}))]) {
    await assert.rejects(jobs.start(id,{task:{...task,...bad}}), /范围无效/);
  }
  assert.equal((await lib.get(id)).jobs.length,0);
  for (const scope of [{},{time:0},{end:0},{rect},{time:0,end:1,rect}]) {
    const saved = await jobs.start(id,{task:{...task,...scope}});
    if ('rect' in scope) assert.notEqual(saved.jobs.at(-1)!.scope?.rect,rect);
    await idle();
  }
  const rows = (await new Library(lib.root).get(id)).jobs;
  assert.ok(!Object.hasOwn(rows[0],'scope'));
  assert.deepEqual(rows.map(j => j.scope),[undefined,{time:0},{end:0},{rect},{time:0,end:1,rect}]);
});

test('雾海来信首版预览保持示例片名与批注，作为待审候选交回', async t => {
  const {lib,jobs,idle} = await fixture(t,undefined,{
    async projectScene() { return {width:64,height:48,fps:12,entry:'index.html',duration:1}; },
    async draw(_work,_scene,file) { await clip(file); },
  });
  const {id} = await lib.create({kind:'linked',...mistDefaults,file:join(import.meta.dirname,'demo'),copy:true});
  await lib.update(id,p => { p.sample='mist'; p.shots=structuredClone(mistShots); });
  await jobs.start(id,{preview:true});
  await idle();
  const p = await lib.get(id);
  assert.equal(p.jobs[0].status,'done',p.jobs[0].message);
  assert.equal(p.versions[0].label,'初版样片 v1');
  assert.equal(p.versions[0].reviewStatus,'pending');
  assert.deepEqual(p.versions[0].shots,mistShots);
  assert.equal(p.selected,undefined);
  assert.deepEqual(p.marks,[{id:p.marks[0].id,versionId:p.versions[0].id,...mistNote}]);
});

test('讨论、比稿、制作及剧组每一步都能按提示词相对路径读取同一份歌词', async t => {
  const raw = '[offset:+500]\n[00:00.80]Rain\n[00:00.80]雨声';
  const calls: string[] = [];
  const {root, lib, jobs, idle} = await fixture(t, async ({cwd, prompt, mode}) => {
    const context = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"片名"') && line.includes('"歌词"'))!);
    assert.deepEqual(context.歌词, {
      文件名:'雨.lrc', 相对路径:project.lyrics!.path, 格式:'lrc', 带时间轴:true, 句数:1, 内容:'[00:00.30] Rain / 雨声',
    });
    assert.equal(await readFile(join(cwd, context.歌词.相对路径), 'utf8'), raw);
    calls.push(cwd);
    if (prompt.includes('你是本作品主创')) return {text: JSON.stringify({
      summary:'按时间轴分工', picture:{agent:'claude', instruction:'制作画面'},
      sound:{agent:'codex', instruction:'保留原声'}, review:{agent:'codex', instruction:'复核字幕'},
    })};
    if (prompt.includes('核对实际合成画面')) return {text:'{"summary":"已复核","verdict":"approve"}'};
    if (prompt.includes('只交新增的配音')) return {text:'{"summary":"保留原声","cues":[]}'};
    if (mode === 'make') await clip(join(cwd, 'result.mp4'), 96, false);
    return {text:'按雨声的起点切镜。'};
  });
  const lyricsFile = join(root, '雨.lrc');
  await writeFile(lyricsFile, raw);
  const project = await lib.create({kind:'music', title:'雨', file:join(import.meta.dirname,'demo/wind.wav'), lyricsFile});
  const {id} = project;
  await lib.patch(id, {autonomy:'auto', team:[{agent:'codex', role:'主创'}, {agent:'claude', role:'画面'}]});
  const base = {agent:'codex', prompt:'按歌词安排镜头'} as const;
  await jobs.start(id, {task:{...base, type:'chat'}});
  await Promise.all((['codex','claude'] as const).map(agent =>
    jobs.start(id, {task:{...base, agent, type:'chat', discussion:'parallel'}})));
  await idle();
  await jobs.start(id, {task:{...base, type:'make'}});
  await idle();
  const scope = {time:0,end:.8,rect:{x:.1,y:0,w:.5,h:.6}};
  await jobs.start(id, {task:{...base, type:'make', mode:'crew', ...scope}});
  await idle();
  const saved = await new Library(lib.root).get(id);
  for (const job of saved.jobs) assert.equal(job.status, 'done', job.message);
  assert.deepEqual(saved.jobs.at(-1)?.scope,scope);
  assert.deepEqual(saved.versions.map(v => v.reviewStatus),['pending','pending']);
  assert.equal(new Set(calls).size, 8);
});

test('讨论记录与会话可继续，换成员或换作品不能沿用原会话', async t => {
  const session = randomUUID();
  const calls: Parameters<Runner>[0][] = [];
  const {lib, jobs, idle, notices} = await fixture(t,async input => {
    calls.push(input);
    return {text:input.session ? '可以，保留雨声。' : '先拍树叶。',session};
  });
  const {id} = await lib.create({title:'雨天',kind:'idea',brief:'清晨林间避雨'});
  const task = {type:'chat',agent:'codex',prompt:'先拍什么？'} as const;
  await jobs.start(id,{task});
  await idle();
  const [first] = (await new Library(lib.root).get(id)).jobs;
  assert.equal(first.status,'done');
  assert.equal(first.reply,'先拍树叶。');
  assert.equal(first.session,session);
  assert.equal(calls[0].mode,'chat');
  assert.match(calls[0].prompt,/清晨林间避雨/);
  assert.doesNotMatch(calls[0].prompt, /"歌词":/);
  await jobs.start(id,{task:{...task,session,prompt:'雨声保留吗？'}});
  await idle();
  assert.equal(calls[1].session,session);
  assert.match(calls[1].prompt,/先拍树叶/);
  assert.equal((await lib.get(id)).jobs[1].reply,'可以，保留雨声。');
  const other = await lib.create({title:'雨天',kind:'idea'});
  await assert.rejects(jobs.start(id,{task:{...task,agent:'claude',session}}),/会话/);
  await assert.rejects(jobs.start(other.id,{task:{...task,session}}),/会话/);
  assert.equal(jobs.count,0);
  assert.equal(notices.length,2);
  assert.equal(calls.length,2);
});

test('两名成员从同一基准制作，后交办先交回，采用 B 后 A 完成也不改选或改原件', async t => {
  const pending = gate();
  const paths = new Map<string,string>();
  const {lib, jobs, root, notices, idle} = await fixture(t, async ({agent, cwd, signal}) => {
    const label = agent === 'codex' ? 'A' : 'B';
    paths.set(label,cwd);
    await writeFile(join(cwd,'src/index.html'),label);
    if (label === 'A') await pending.wait;
    signal.throwIfAborted();
    const shots = [{title:label,start:0,end:1}];
    if (label === 'B') await writeFile(join(cwd,'storyboard.json'),JSON.stringify({summary:label,shots}));
    return {text:JSON.stringify({summary:label,shots:label === 'B' ? [] : shots})};
  }, {
    async projectScene(work) {
      await readFile(join(work,'studio/studio.json'));
      return {width:64,height:48,fps:12,entry:'src/index.html',duration:1};
    },
    async draw(work,scene,file) {
      const label = await readFile(join(work,scene.entry),'utf8');
      assert.ok(label === 'A' || label === 'B');
      await copyFile(join(work,'full.mp4'),file);
    },
  });
  const file = join(root,'测试工程');
  await cp(resolve(import.meta.dirname,'../fixtures/demo-project'),file,{recursive:true});
  await clip(join(file,'full.mp4'));
  const config = join(file,'studio/studio.json');
  const json = JSON.parse(await readFile(config,'utf8'));
  json.previews.push({type:'video',id:'base',label:'全片',path:'full.mp4'});
  await writeFile(config,JSON.stringify(json));
  const before = await readFile(join(file,'src/index.html'));
  const {id,selected} = await lib.create({kind:'linked',file,title:'测试工程'});
  assert.ok(selected);
  try {
    await jobs.start(id,{task:{type:'make',agent:'codex',prompt:'方案甲',versionId:selected}});
    await jobs.start(id,{task:{type:'make',agent:'claude',prompt:'方案乙',versionId:selected}});
    await until(() => paths.has('A') && notices.length > 0, '等待 B 交回超时');
    const interim = await lib.get(id);
    assert.equal(interim.jobs[1].status,'done',interim.jobs[1].message);
    assert.equal(interim.jobs[0].status,'running');
    assert.equal(interim.selected,selected);
    assert.notEqual(paths.get('A'),paths.get('B'));
    await lib.patch(id,{selected:interim.jobs[1].versionId});
  } finally { pending.release(); }
  await idle();
  const p = await lib.get(id);
  assert.equal(p.jobs[0].status,'done',p.jobs[0].message);
  assert.equal(p.selected,p.jobs[1].versionId);
  assert.equal(p.versions.length,3);
  assert.deepEqual(p.versions.slice(1).map(v => v.shots?.[0].title),['B','A']);
  assert.deepEqual(p.versions.slice(1).map(v => v.reviewStatus),['reviewed','pending']);
  assert.deepEqual(p.versions.slice(1).map(v => v.parent),[selected,selected]);
  assert.deepEqual(await readFile(join(file,'src/index.html')),before);
  assert.equal(await readFile(join(paths.get('B')!,'src/index.html'),'utf8'),'B');
  assert.equal(await readFile(join(paths.get('A')!,'src/index.html'),'utf8'),'A');
});

test('取消只影响本作品的任务，重启只标记遗留运行中和排队的任务，不会再次请求制作', async t => {
  let active: AbortSignal | undefined;
  let runs = 0;
  const {lib, jobs, idle} = await fixture(t,async ({signal}) => {
    runs++;
    active = signal;
    await delay(30000,undefined,{signal});
    return {text:'不会交回'};
  });
  const {id} = await lib.create({title:'夜色',kind:'idea'});
  const queued = await jobs.start(id,{task:{type:'make',agent:'agy',prompt:'制作'}});
  await until(() => !!active, '没有启动制作');
  jobs.cancel('other',queued.jobs[0].id);
  assert.equal(active?.aborted,false);
  jobs.cancel(id,queued.jobs[0].id);
  await idle();
  const cancelled = await lib.get(id);
  assert.equal(cancelled.jobs[0].status,'cancelled');
  assert.equal(cancelled.versions.length,0);
  await lib.update(id,p => {
    for (const status of ['queued','running','done','waiting'] as Job['status'][]) {
      p.jobs.push({id:randomUUID(),status,created:1,type:'make',prompt:'测试'});
    }
  });
  await jobs.recover();
  const after = await new Library(lib.root).get(id);
  assert.deepEqual(after.jobs.map(j => j.status),['cancelled','interrupted','interrupted','done','waiting']);
  assert.equal(runs,1);
  assert.equal(jobs.count,0);
});

test('按作品同时中止单任务、声音和剧组，等待收尾且不打断另一部作品', async t => {
  const signals:AbortSignal[]=[];
  const other=gate(),cleanup=gate();
  let untouched:AbortSignal|undefined;
  const {lib,jobs,idle,notices}=await fixture(t,async ({signal,agent})=>{
    if(agent==='agy'){
      untouched=signal;
      await other.wait;
      return {text:'继续完成'};
    }
    signals.push(signal);
    await cleanup.wait;
    return {text:'延迟交回'};
  });
  jobs.voice=async (_id,_cue,_start,signal)=>{
    signals.push(signal);
    await cleanup.wait;
    signal.throwIfAborted();
    assert.fail('声音任务没有被中止');
  };
  const {id}=await lib.create({kind:'idea',title:'待删除'});
  const kept=await lib.create({kind:'idea',title:'保留'});
  await lib.patch(id,{team:[{agent:'codex',role:'主创'},{agent:'claude',role:'画面'}]});
  try{
    await jobs.start(kept.id,{task:{type:'chat',agent:'agy',prompt:'继续讨论'}});
    await jobs.start(id,{task:{type:'chat',agent:'claude',prompt:'讨论'}});
    await jobs.start(id,{task:{type:'make',agent:'codex',mode:'crew',prompt:'剧组制作'}});
    const sound=assert.rejects(jobs.sound(id,{kind:'effect',text:'敲门'}),{name:'AbortError'});
    await until(()=>signals.length===3&&!!untouched,'等待任务启动超时');
    assert.ok(jobs.crew.hasActive(id)&&jobs.hasActive(id)&&jobs.hasActive(kept.id));
    const before=await lib.get(id);
    let finished=false;
    const stopped=jobs.abortProject(id).then(()=>{finished=true});
    assert.ok(signals.every(s=>s.aborted));
    assert.equal(untouched?.aborted,false);
    await delay(10);
    assert.equal(finished,false);
    cleanup.release();
    await stopped;
    await sound;
    assert.equal(jobs.hasActive(id),false);
    assert.equal(jobs.crew.hasActive(id),false);
    assert.equal(jobs.hasActive(kept.id),true);
    assert.deepEqual(await lib.get(id),before);
    assert.deepEqual(notices,[]);
    // 回收失败时只恢复目标作品的运行记录。
    await jobs.recover(id);
    const recovered=await lib.get(id);
    assert.deepEqual(recovered.jobs.map(j=>j.status),['interrupted','interrupted']);
    assert.equal(recovered.jobs.find(j=>j.crew)?.crew?.steps[0].status,'interrupted');
    assert.equal((await lib.get(kept.id)).jobs[0].status,'running');
  }finally{cleanup.release();other.release()}
  await idle();
  assert.equal((await lib.get(kept.id)).jobs[0].reply,'继续完成');
});

test('中止达到期限后及时返回，迟到的结果与进度不会写回作品', async t => {
  const hold=gate();
  let active:AbortSignal|undefined;
  const {lib,jobs,idle,notices}=await fixture(t,async ({signal,onProgress})=>{
    active=signal;
    await hold.wait;
    onProgress('迟到的进度');
    return {text:'迟到的结果'};
  });
  const {id}=await lib.create({kind:'idea',title:'超时退出'});
  try{
    await jobs.start(id,{task:{type:'chat',agent:'codex',prompt:'先讨论'}});
    await until(()=>!!active,'没有启动讨论');
    const before=await lib.get(id);
    const deadline=setTimeout(hold.release,1000);
    try{await jobs.abortProject(id,20)}finally{clearTimeout(deadline)}
    assert.ok(active?.aborted&&jobs.hasActive(id));
    hold.release();
    await idle();
    assert.deepEqual(await lib.get(id),before);
    assert.deepEqual(notices,[]);
  }finally{hold.release()}
});

test('作品中止也覆盖排队中的单任务与剧组，阻止首次写入和启动',async t=>{
  const {jobs,lib}=await fixture(t);
  const {id}=await lib.create({kind:'idea',title:'尚未开工'});
  await lib.patch(id,{team:[{agent:'codex',role:'主创'},{agent:'claude',role:'画面'}]});
  const task={agent:'codex',type:'make',prompt:'制作'} as const;
  const pending=[
    assert.rejects(jobs.start(id,{task}),{name:'AbortError'}),
    assert.rejects(jobs.start(id,{task:{...task,mode:'crew'}}),{name:'AbortError'}),
  ];
  assert.ok(jobs.hasActive(id)&&jobs.crew.hasActive(id));
  await jobs.abortProject(id);
  await Promise.all(pending);
  assert.equal(jobs.hasActive(id),false);
  assert.deepEqual((await lib.get(id)).jobs,[]);
});

test('作品目录已经移走时，交回失败不会再次落盘或发送成功通知',async t=>{
  const hold=gate();
  let entered=false;
  const {lib,jobs,idle,notices,root}=await fixture(t,async ()=>{
    entered=true;
    await hold.wait;
    return {text:'已完成'};
  });
  const {id}=await lib.create({kind:'idea',title:'移走的作品'});
  try{
    await jobs.start(id,{task:{type:'chat',agent:'codex',prompt:'讨论'}});
    await until(()=>entered,'没有启动讨论');
    await rename(lib.dir(id),join(root,'已移走'));
    const update=lib.update.bind(lib);
    let writes=0;
    lib.update=(id,fn)=>{writes++;return update(id,fn)};
    hold.release();
    await idle();
    assert.equal(writes,1);
    assert.deepEqual(notices,[]);
  }finally{hold.release()}
});

test('作品仍在时，缺失外部文件产生的 ENOENT 仍会记录为任务错误',async t=>{
  const {lib,jobs,idle}=await fixture(t,async ()=>{
    throw Object.assign(Error('外部工具不存在'),{code:'ENOENT'});
  });
  const {id}=await lib.create({kind:'idea',title:'缺少工具'});
  await jobs.start(id,{task:{type:'chat',agent:'codex',prompt:'讨论'}});
  await idle();
  const [job]=(await lib.get(id)).jobs;
  assert.equal(job.status,'error');
  assert.equal(job.message,'外部工具不存在');
});

test('导出途中改选不会改变已锁定的影片；发布时目标被占用不覆盖文件', async t => {
  const {lib, jobs, root, idle} = await fixture(t);
  const a = join(root,'甲.mp4'), b = join(root,'乙.mp4'), output = join(root,'输出.mp4');
  await clip(a,64);
  await clip(b,96);
  const {id,selected} = await lib.create({kind:'video',title:'片段',file:a});
  const other = await lib.addAsset(id,b);
  const next = randomUUID();
  await lib.update(id,p => { p.versions.push({id:next,label:'备选',path:other.path,created:Date.now()}); });
  // 暂停导出读取输入的确切步骤，避免依靠编码速度或调度时序触发改选。
  const initial = lib.resolve.bind(lib);
  let readStarted = false;
  const gateRead = gate();
  lib.resolve = async (id,ref) => {
    readStarted = true;
    await gateRead.wait;
    return initial(id,ref);
  };
  try {
    await jobs.start(id,{output,options:{}});
    await until(() => readStarted,'未开始读取导出输入');
    await lib.patch(id,{selected:next});
  } finally { gateRead.release(); }
  await idle();
  const p = await lib.get(id);
  const [job] = p.jobs;
  assert.equal(job.status,'done',job.message);
  assert.equal(job.base,selected);
  assert.equal(job.output,output);
  assert.equal(p.selected,next);
  const info = await probe(output);
  assert.equal(info.width,64);
  assert.equal(info.audio,true);
  const frozen = JSON.parse(await readFile(join(lib.dir(id),'jobs',job.id,'export.json'),'utf8'));
  assert.equal(frozen.version.id,selected);

  const bytes = await readFile(output);
  await jobs.start(id,{output,options:{}});
  await idle();
  const conflict = (await lib.get(id)).jobs[1];
  assert.equal(conflict.status,'error');
  assert.equal(conflict.output,undefined);
  assert.deepEqual(await readFile(output),bytes);
  assert.ok(!(await readdir(root)).includes('.' + conflict.id + '.mp4'));
});

test('有声原片只重绘画面时延续基准原声；新片自带声音时不再混入旧音轨', async t => {
  const {lib, jobs, root, idle} = await fixture(t, async ({cwd,agent}) => {
    if (agent === 'claude') {
      await clip(join(cwd,'result.mp4'),96);
      return {text:'已完成有声返修'};
    }
    return {text:JSON.stringify({draw:'ctx.fillRect(0,0,w,h)',duration:1,width:64,height:48,fps:12})};
  }, {
    projectScene:async () => assert.fail('单视频没有工程入口'),
    draw:async (_work,_scene,file) => clip(file,64,false),
  });
  const file = join(root,'有声原片.mp4');
  await clip(file);
  const source = await lib.create({kind:'video',title:'雨声',file});
  const {id, selected:versionId} = source;
  assert.deepEqual(source.tracks,[]);
  for (const agent of ['codex','claude'] as const) {
    await jobs.start(id,{task:{agent,type:'make',prompt:'修正画面',versionId}});
    await idle();
  }
  const p = await lib.get(id);
  for (const j of p.jobs) assert.equal(j.status,'done',j.message);
  const [,silent,voiced] = p.versions;
  assert.equal((await probe(await lib.resolve(id,silent.path))).audio,false);
  assert.equal(silent.tracks?.length,1);
  assert.equal(silent.tracks?.[0].kind,'original');
  assert.equal(silent.tracks?.[0].assetId,source.assets[0].id);
  assert.equal((await probe(await lib.resolve(id,voiced.path))).audio,true);
  assert.deepEqual(voiced.tracks,[]);
  assert.deepEqual(p.tracks,[]);
  await lib.patch(id,{selected:silent.id});
  const output = join(root,'新画面和原声.mp4');
  await jobs.start(id,{output,options:{}});
  await idle();
  const job = (await lib.get(id)).jobs.at(-1)!;
  assert.equal(job.status,'done',job.message);
  assert.equal((await probe(output)).audio,true);
});

test('已采用甲版，指定乙版返修且没有新分镜时，继续沿用乙版的分镜和混音', async t => {
  const {lib, jobs, root, idle} = await fixture(t, async ({cwd,prompt}) => {
    assert.match(prompt,/雨后天晴/);
    await clip(join(cwd,'result.mp4'),64,false);
    return {text:JSON.stringify({summary:'改了光线',shots:[]})};
  });
  const a = join(root,'甲.mp4'), b = join(root,'乙.mp4');
  await clip(a);
  await clip(b);
  const original = await lib.create({kind:'video',file:a,title:'两种拍法'});
  const {id} = original;
  const other = await lib.addAsset(id,b);
  const trackA = {id:'trackA',assetId:original.assets[0].id,kind:'original' as const,gain:1,start:0,muted:false};
  const trackB = {...trackA,id:'trackB',assetId:other.id,gain:.42,start:.1};
  const shotA = {id:'shotA',title:'雨前',start:0,end:1};
  const shotB = {...shotA,id:'shotB',title:'雨后天晴'};
  await lib.patch(id,{tracks:[trackA],shots:[shotA]});
  const versionId = randomUUID();
  await lib.update(id,p => {
    p.versions.push({id:versionId,label:'乙',path:other.path,created:Date.now(),shots:[shotB],tracks:[trackB]});
  });
  await jobs.start(id,{task:{type:'make',agent:'codex',versionId,prompt:'改一下光线'}});
  await idle();
  const p = await lib.get(id);
  assert.equal(p.jobs[0].status,'done',p.jobs[0].message);
  const candidate = p.versions.at(-1)!;
  assert.equal(candidate.parent,versionId);
  assert.deepEqual(candidate.shots,[shotB]);
  assert.deepEqual(candidate.tracks,[trackB]);
  assert.equal(p.selected,original.selected);
  assert.deepEqual(p.tracks,[trackA]);
  assert.deepEqual(p.shots,[shotA]);
});

test('连续返修重绘上一版实际入口，只有文字回复且没有改文件时不发布旧画面', async t => {
  const scenes: string[] = [];
  const {lib, jobs, root, idle} = await fixture(t, async ({agent,cwd}) => {
    if (agent === 'agy') return {text:'尚未修改，请补充光线要求'};
    if (agent === 'codex') return {text:JSON.stringify({
      draw:"ctx.fillStyle='#123456';ctx.fillRect(0,0,w,h)",duration:1,width:64,height:48,fps:12,
    })};
    const entry = join(cwd,'director-scene.html');
    const src = await readFile(entry,'utf8');
    assert.match(src,/#123456/);
    await writeFile(entry,src.replace('#123456','#00ccff'));
    return {text:'已经修改已有场景代码'};
  }, {
    projectScene:async () => ({entry:'src/index.html',width:1920,height:1080,fps:30,duration:12}),
    async draw(work,scene,file) {
      scenes.push(scene.entry);
      assert.equal(scene.entry,'director-scene.html');
      assert.deepEqual([scene.duration,scene.width,scene.height,scene.fps],[1,64,48,12]);
      const src = await readFile(join(work,scene.entry),'utf8');
      assert.match(src,scenes.length === 1 ? /#123456/ : /#00ccff/);
      await clip(file,64,false);
    },
  });
  const file = join(root,'含有原画面的工程');
  await cp(resolve(import.meta.dirname,'../fixtures/demo-project'),file,{recursive:true});
  const {id} = await lib.create({kind:'linked',file,title:'连续改画面'});
  for (const agent of ['codex','claude'] as const) {
    await jobs.start(id,{task:{type:'make',agent,prompt:'调整颜色'}});
    await idle();
    const p = await lib.get(id);
    const job = p.jobs.at(-1)!;
    assert.equal(job.status,'done',job.message);
    assert.ok(job.versionId);
    await lib.patch(id,{selected:job.versionId});
  }
  assert.deepEqual(scenes,['director-scene.html','director-scene.html']);
  await jobs.start(id,{task:{type:'make',agent:'agy',prompt:'再改一下'}});
  await idle();
  const final = await lib.get(id);
  assert.equal(final.versions.length,2);
  assert.equal(final.jobs.at(-1)?.versionId,undefined);
  assert.equal(scenes.length,2);
});

test('工程已选择有声视频时，混音预览沿用所选画面与原声，不套用同工程的实时入口', async t => {
  const {lib,jobs,root,idle} = await fixture(t);
  const file = join(root,'有声作品');
  await cp(resolve(import.meta.dirname,'../fixtures/demo-project'),file,{recursive:true});
  await clip(join(file,'已选.mp4'),96);
  const config = join(file,'studio/studio.json');
  const data = JSON.parse(await readFile(config,'utf8'));
  data.previews.push({type:'video',id:'active',label:'已选视频',path:'已选.mp4'});
  await writeFile(config,JSON.stringify(data));
  const p = await lib.create({kind:'linked',file,title:'多预览源'});
  assert.ok(p.live && p.selected);
  let base = p.selected;
  // 先从导入的视频生成一版，再从这份没有绘制源码的预览生成下一版。
  for (let i=0; i<2; i++) {
    await jobs.start(p.id,{preview:true});
    await idle();
    const current = await lib.get(p.id);
    const job = current.jobs.at(-1)!;
    assert.equal(job.status,'done',job.message);
    const v = current.versions.at(-1)!;
    assert.equal(v.parent,base);
    const info = await probe(await lib.resolve(p.id,v.path));
    assert.equal(info.width,96);
    assert.equal(info.audio,true);
    assert.ok(!(await readdir(join(lib.dir(p.id),'jobs',job.id))).includes('scene.json'));
    await lib.patch(p.id,{selected:v.id});
    base = v.id;
  }
});

test('采用混音预览后，继续返修仍能用基准版本的绘制入口与画幅', async t => {
  const frames: string[] = [];
  const {lib,jobs,idle} = await fixture(t,async ({cwd}) => {
    const page = join(cwd,'director-scene.html');
    const code = await readFile(page,'utf8');
    await writeFile(page,code.replace('#133377','#227799'));
    return {text:'改好了颜色'};
  },{
    projectScene:async () => assert.fail('应继承上版场景'),
    async draw(work,scene,file) {
      assert.deepEqual([scene.entry,scene.width,scene.height,scene.fps,scene.duration],['director-scene.html',64,48,12,1]);
      frames.push(await readFile(join(work,scene.entry),'utf8'));
      await clip(file,64,false);
    },
  });
  const {id} = await lib.create({kind:'idea',title:'蓝色海岸'});
  const delivery = JSON.stringify({draw:"ctx.fillStyle='#133377';ctx.fillRect(0,0,w,h)",width:64,height:48,fps:12,duration:1});
  for (const action of [{delivery},{preview:true}] as const) {
    await jobs.start(id,action);
    await idle();
    const job = (await lib.get(id)).jobs.at(-1)!;
    assert.equal(job.status,'done',job.message);
    assert.ok(job.versionId);
    await lib.patch(id,{selected:job.versionId});
  }
  assert.equal(frames.length,1);
  await jobs.start(id,{task:{type:'make',agent:'codex',prompt:'改一下海的颜色'}});
  await idle();
  const revision = (await lib.get(id)).jobs.at(-1)!;
  assert.equal(revision.status,'done',revision.message);
  assert.equal(frames.length,2);
  assert.match(frames[0],/#133377/);
  assert.match(frames[1],/#227799/);
});

test('inherits defaults, overrides model/effort, copies attachments safely, excludes from sync manifest, and exports markdown', async t => {
  const calls: Parameters<Runner>[0][] = [];
  const root = await mkdtemp(join(tmpdir(), 'videocut-batch2-'));
  const lib = new Library(join(root, 'library'));
  const jobs = new Jobs(lib, {
    draw: async () => assert.fail('不应绘制画面'),
    projectScene: async () => assert.fail('不应读取画面入口'),
  }, { changed() {}, notify() {} }, async input => {
    calls.push(input);
    return { text: '收到参考图与文案。', session: randomUUID() };
  }, async () => ({ codex: { model: 'gpt-5', effort: 'medium' } }));
  t.after(async () => {
    jobs.stop();
    await until(() => !jobs.count, '任务未退出');
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });

  const { id } = await lib.create({ kind: 'idea', title: '海岸来信', brief: '黄昏灯塔' });
  const workDir = lib.dir(id);
  const imgAtt = await stageAttachmentFromBytes(workDir, {
    name: '参考帧.png',
    mime: 'image/png',
    data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  const txtAtt = await stageAttachmentFromBytes(workDir, {
    name: '歌词.lrc',
    data: Buffer.from('[00:01.00] 潮汐渐远', 'utf8'),
  });

  // Path traversal attachment must be rejected
  await assert.rejects(
    jobs.start(id, {
      task: {
        type: 'chat',
        agent: 'codex',
        prompt: '越界测试',
        attachments: [{ ...imgAtt, path: 'discussions/attachments/../../project.json' }],
      },
    }),
    /路径无效或越界/,
  );

  // First chat inherits default model/effort and copies attachments
  await jobs.start(id, {
    task: { type: 'chat', agent: 'codex', prompt: '参考这两个文件', attachments: [imgAtt, txtAtt] },
  });
  await until(() => !jobs.count, '任务未退出');
  assert.equal(calls[0].model, 'gpt-5');
  assert.equal(calls[0].effort, 'medium');
  assert.equal(calls[0].images?.length, 1);
  assert.match(calls[0].prompt, /attachments\/.*\.png/);
  assert.match(calls[0].prompt, /参考帧\.png/);
  assert.match(calls[0].prompt, /歌词\.lrc/);
  assert.equal((await manifest(calls[0].cwd))['attachments/' + imgAtt.path.split('/').pop()], undefined);

  // Second chat resumes first session: keeps same cwd for native CLI resume compatibility
  const firstSession = (await lib.get(id)).jobs[0].session!;
  await jobs.start(id, {
    task: { type: 'chat', agent: 'codex', session: firstSession, prompt: '继续讨论', model: 'gpt-5-codex', effort: 'high' },
  });
  await until(() => !jobs.count, '任务未退出');
  assert.equal(calls[1].model, 'gpt-5-codex');
  assert.equal(calls[1].effort, 'high');
  assert.equal(calls[1].cwd, calls[0].cwd);

  // Third chat starts fresh: must get an isolated cwd without previous session attachments
  await jobs.start(id, {
    task: { type: 'chat', agent: 'codex', prompt: '全新对话' },
  });
  await until(() => !jobs.count, '任务未退出');
  assert.notEqual(calls[2].cwd, calls[0].cwd);
  assert.ok(!(await readdir(calls[2].cwd)).includes('attachments'));

  const updated = await lib.get(id);
  const md = formatChatMarkdown(updated);
  assert.match(md, /# 海岸来信 · 对话与制作记录/);
  assert.match(md, /gpt-5/);
  assert.match(md, /gpt-5-codex/);
  assert.match(md, /参考帧\.png/);
  assert.match(md, /收到参考图与文案。/);

  // Verify symlink/junction at discussions/claude blocks attachment write outside project
  const outsideDir = join(root, 'outside');
  await mkdir(outsideDir, { recursive: true });
  await mkdir(join(workDir, 'discussions'), { recursive: true });
  await symlink(outsideDir, join(workDir, 'discussions', 'claude'), 'junction');
  await jobs.start(id, {
    task: { type: 'chat', agent: 'claude', prompt: '联接逃逸测试', attachments: [txtAtt] },
  });
  await until(() => !jobs.count, '任务未退出');
  const escapedJob = (await lib.get(id)).jobs.at(-1)!;
  assert.equal(escapedJob.status, 'error');
  assert.match(escapedJob.message ?? '', /目录联接|符号链接/);
  assert.deepEqual(await readdir(outsideDir), []);
});
