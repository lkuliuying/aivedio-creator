import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { sampleTeam, type CrewStep } from '../shared/crew.ts';
import type { Job, Project } from '../shared/desktop.ts';
import { CrewDirector } from './crew.ts';
import { Library } from './library.ts';
import { Jobs } from './jobs.ts';
import { formatChatMarkdown } from './attachments.ts';

test('示例只加入已就绪成员，优先 Codex 主创，无可用成员时保留默认班底', () => {
  const codex = { id: 'codex', available: true } as const;
  const claude = { id: 'claude', available: true } as const;
  const agy = { id: 'agy', available: true } as const;
  assert.deepEqual(sampleTeam([claude, codex, agy]), [
    { agent: 'codex', role: '主创' }, { agent: 'claude', role: '画面' }, { agent: 'agy', role: '分镜' },
  ]);
  assert.deepEqual(sampleTeam([{ ...codex, available: false }, agy, claude]), [
    { agent: 'agy', role: '主创' }, { agent: 'claude', role: '画面' },
  ]);
  assert.deepEqual(sampleTeam([claude]), [{ agent: 'claude', role: '主创' }]);
  assert.deepEqual(sampleTeam([{ ...claude, available: false }]), [{ agent: 'codex', role: '主创' }]);
});

const plan = {summary:'分开完成画面与声音',picture:{agent:'agy',instruction:'灯光延后'},
  sound:{agent:'codex',instruction:'添加脚步声'},review:{agent:'codex',instruction:'确认灯亮的时点'}};
const decision={question:'灯光何时亮？',options:['走之前','离开后'],recommendation:'她离开后更有遗憾感'};
const approve={summary:'确认修改在正确的镜头内',verdict:'approve'};
function deferred(){
  let resolve!:()=>void;
  const promise=new Promise<void>(r=>{resolve=r});
  return {promise,resolve};
}
const noop=()=>{};
const events={notify:noop,changed:noop};
type Media = (step:CrewStep,job:Job,signal:AbortSignal)=>Promise<Partial<CrewStep>|void>;
async function fixture(t:TestContext,chat:(prompt:string)=>unknown=()=>plan,media?:Media,autonomy:Project['autonomy']='auto') {
  const root=await mkdtemp(join(tmpdir(),'framecraft-team-'));
  const library=new Library(root);
  const {id}=await library.create({title:'接力',kind:'idea'});
  await library.update(id,p=>{
    p.team=[{agent:'codex',role:'主创'},{agent:'agy',role:'美术'}];p.autonomy=autonomy;
    p.versions=['v1','v2'].map(id=>({id,label:id,created:1,path:id+'.mp4'}));p.selected='v1';
  });
  const calls:CrewStep[]=[];
  const crew=new CrewDirector({library,events,getDefaults:async()=>({}),runner:async opts=>{
    const answer=await chat(opts.prompt);
    return {text:typeof answer==='string'?answer:JSON.stringify(answer)};
  },media:{async run(p,j,s,_call,signal){
    assert.equal(p.selected,'v1');
    calls.push(s);
    const result=await media?.(s,j,signal);
    if(result)return result;
    if(s.kind==='picture')return {version:{id:s.id,label:'样片',created:1,path:s.id+'.mp4'},reply:'已调光'};
    if(s.kind==='sound')return {assets:[{id:s.id,path:s.id+'.wav',type:'audio',name:'脚步'}],
      tracks:[{id:'track',assetId:s.id,kind:'effect',muted:false,gain:0.6,start:1}],reply:'声音已交回'};
    return {reply:JSON.stringify(approve)};
  }}});
  t.after(async()=>{crew.stop();for(let k=0;k<50&&crew.count;k++)await pause(10);await rm(root,{recursive:true,force:true,maxRetries:3})});
  const start=async(jid='team')=>crew.start(id,{id:jid,agent:'codex',type:'make',status:'queued',prompt:'亮灯推迟',created:1},
    {agent:'codex',type:'make',mode:'crew',prompt:'亮灯推迟',time:7.4,versionId:'v1'});
  const wait=async(test:(j:Job)=>boolean,jid='team')=>{
    const until=Date.now()+8000;
    let j:Job;
    do{
      j=(await library.get(id)).jobs.find(j=>j.id===jid)!;
      if(test(j))return j;
      await pause(15);
    }while(Date.now()<until);
    throw Error('协作未达到预期状态 '+JSON.stringify(j));
  };
  const decide=(j:Job,text='确认继续')=>crew.act(id,j.id,{type:'decide',decisionId:j.crew!.decision!.id,text});
  const note=(text:string)=>crew.act(id,'team',{type:'note',text});
  return {crew,library,id,start,calls,wait,decide,note};
}

test('主创先讨论再分工，两份成果并行，审片仅返修误差两帧的画面，切换观看版本不改变交接',async t=>{
  const barrier=deferred();
  let revision=0,discussion=false;
  const f=await fixture(t,prompt=>{
    if(prompt.includes('只给出你负责'))return '可以先让她离开';
    if(prompt.includes('敲定制作任务')){discussion=prompt.includes('可以先让她离开');return plan}
    return {summary:'先听美术意见',discussions:[{agent:'agy',instruction:'如何处理灯光'}]};
  },async(s,j)=>{
    if(s.kind==='picture'&&s.revision===1)await barrier.promise;
    if(s.kind==='sound')barrier.resolve();
    if(s.kind==='review'){
      assert.deepEqual(s.inputs,[j.crew!.pictureId,j.crew!.soundId]);
      if(!revision++)return {reply:JSON.stringify({summary:'还早了两帧',verdict:'revise',target:'picture',instruction:'再延后两帧'})};
    }
  });
  await f.start();
  await f.library.patch(f.id,{selected:'v2'});
  const j=await f.wait(j=>j.status==='done');
  assert.ok(discussion);
  assert.equal(j.crew!.revision,2);
  const pictures=f.calls.filter(s=>s.kind==='picture');
  assert.equal(pictures.length,2);
  assert.match(pictures[1].instruction,/两帧/);
  assert.ok(pictures[1].inputs?.includes(pictures[0].id));
  assert.equal(f.calls.filter(s=>s.kind==='sound').length,1);
  const p=await f.library.get(f.id);
  assert.equal(p.selected,'v2');assert.equal(p.versions.length,3);assert.equal(p.versions[2].parent,'v1');
  assert.equal(p.versions[2].tracks![0].assetId,j.crew!.soundId);
  assert.equal(j.versionId,pictures[1].id);assert.match(formatChatMarkdown(p),/剧组讨论/);
});

test('主创只能指派班底成员，不接受班底外改派，失联的步骤可改派并复用另一份成果',async t=>{
  let invalid=true;
  const f=await fixture(t,()=>invalid?{...plan,picture:{agent:'claude',instruction:'未授权'}}:plan,
    async s=>{if(s.agent==='agy')throw Error('成员离线')});
  await f.start();
  const first=await f.wait(j=>j.status==='error');
  assert.match(first.message!,/班底/);assert.equal(f.calls.length,0);
  invalid=false;
  await f.crew.act(f.id,'team',{type:'retry'});
  const second=await f.wait(j=>j.status==='error');
  assert.match(second.message!,/离线/);
  await assert.rejects(f.crew.act(f.id,'team',{type:'retry',agent:'claude'}),/班底/);
  await f.crew.act(f.id,'team',{type:'retry',agent:'codex'});
  await f.wait(j=>j.status==='done');
  assert.equal(f.calls.filter(s=>s.kind==='sound').length,1);
});

test('重大分歧只等待相关画面，保留声音和导演决定，重复确认无效',async t=>{
  const f=await fixture(t,prompt=>prompt.includes('这是导演对同一次交办')?{action:'answer',summary:'让观众看见遗憾'}:
    {...plan,decision:{...decision,target:'picture'}});
  await f.start();
  const j=await f.wait(j=>j.status==='waiting'&&!!j.crew?.soundId);
  assert.deepEqual(f.calls.map(s=>s.kind),['sound']);
  await f.note('为什么？');
  await f.wait(j=>j.status==='waiting');
  await f.decide(j,'离开后');
  await assert.rejects(f.decide(j),/失效|停止/);
  const end=await f.wait(j=>j.status==='done');
  assert.equal(end.crew!.steps.filter(s=>s.kind==='decision').length,1);
  assert.equal(f.calls.filter(s=>s.kind==='sound').length,1);
});

test('逐步确认与关键节点确认分别控制交接，确认之前没有候选',async t=>{
  for(const autonomy of ['ask','key'] as const){
    const f=await fixture(t,()=>plan,undefined,autonomy);
    await f.start();
    for(const phase of autonomy==='ask'?['produce','review','publish']:['produce']){
      const j=await f.wait(j=>j.status==='waiting');
      assert.equal(j.crew?.phase,phase);
      assert.equal((await f.library.get(f.id)).versions.length,2);
      await f.decide(j);
    }
    await f.wait(j=>j.status==='done');
  }
});

test('合并连续插话，主创中断旧画面并复用声音，迟到的旧稿不能发布',async t=>{
  const first=deferred(), answer=deferred();
  let aborted=false;
  const prompts:string[]=[];
  const f=await fixture(t,async prompt=>{
    if(!prompt.includes('这是导演对同一次交办'))return plan;
    prompts.push(prompt);
    if(prompts.length===1){await answer.promise;return {action:'answer',summary:'原声不动'}}
    return {action:'interrupt',target:'picture',summary:'重新绘制回头动作'};
  },async(s,_j,signal)=>{
    if(s.kind==='picture'&&s.revision===1){signal.addEventListener('abort',()=>{aborted=true});await first.promise}
  });
  await f.start();
  await f.wait(j=>!!j.crew?.soundId);
  await f.note('保留原声吗');await f.note('让她回头');await f.note('动作缓慢些');
  answer.resolve();
  const j=await f.wait(j=>j.status==='done');
  first.resolve();await pause(50);
  assert.ok(aborted);assert.equal(prompts.length,2);assert.match(prompts[1],/让她回头.*动作缓慢些/);
  assert.equal(f.calls.filter(s=>s.kind==='sound').length,1);
  const p=await f.library.get(f.id);
  assert.equal(p.versions.length,3);assert.equal(p.versions[2].id,j.crew!.pictureId);
  assert.notEqual(j.versionId,f.calls.find(s=>s.kind==='picture')!.id);
});

test('插话判断失败会拦住交片，重试只重发插话，普通提问不启动新制作',async t=>{
  let fail=true;
  const finish=deferred();
  const f=await fixture(t,prompt=>{
    if(!prompt.includes('这是导演对同一次交办'))return plan;
    if(fail)throw Error('主创暂不可用');
    return {action:'answer',summary:'保留原声'};
  },async s=>{if(s.kind==='review')await finish.promise});
  await f.start();await f.wait(j=>j.crew?.phase==='review');
  await f.note('原声还在吗？');finish.resolve();
  await f.wait(j=>j.status==='error');assert.equal((await f.library.get(f.id)).versions.length,2);
  fail=false;await f.crew.act(f.id,'team',{type:'retry'});
  const published=await f.wait(j=>j.status==='done');
  assert.equal(published.reply,approve.summary);
  assert.equal(f.calls.filter(s=>s.kind==='review').length,1);
});

test('叫停按交办隔离，迟到回复与重启均不得重新派发；应用退出后的运行中任务要求手动重试',async t=>{
  const hold=deferred();
  const f=await fixture(t,()=>plan,async(s,j)=>{if(j.id!=='other'&&s.kind==='picture')await hold.promise});
  await f.start();await f.start('other');await f.start('shutdown');
  await f.wait(j=>!!j.crew?.soundId);
  await f.crew.cancel(f.id,'team');await f.crew.cancel(f.id,'team');
  await f.wait(j=>j.status==='done','other');
  f.crew.stop();hold.resolve();
  const jobs=new Jobs(f.library,{draw:async()=>{},projectScene:async()=>assert.fail()},events,async()=>assert.fail());
  await jobs.recover();
  const p=await f.library.get(f.id);
  assert.equal(p.jobs[0].status,'cancelled');
  assert.equal(p.jobs[2].status,'interrupted');
  assert.equal(p.jobs[2].crew!.steps.some(s=>s.status==='running'),false);
  assert.equal(p.versions.length,3);assert.equal(jobs.count,0);
});

test('先完成独立画面，再拍板声音，插话引出的第二个决定不会替换第一项',async t=>{
  const f=await fixture(t,prompt=>prompt.includes('这是导演对同一次交办')
    ?{action:'decide',summary:'再确认雨声',decision:{...decision,question:'增加雨声吗？',target:'sound'}}
    :{...plan,sound:null,decision:{...decision,target:'sound'}});
  await f.start();
  const first=await f.wait(j=>j.status==='waiting'&&!!j.crew?.pictureId);
  await f.note('是否加雨声');
  const still=await f.wait(j=>j.status==='waiting');
  assert.equal(still.crew!.decision!.id,first.crew!.decision!.id);
  await f.decide(still,'离开后');
  const second=await f.wait(j=>j.status==='waiting');
  assert.equal(second.crew?.decision?.question,'增加雨声吗？');
  await f.decide(second,'加');
  await f.wait(j=>j.status==='done');
  assert.deepEqual(f.calls.map(s=>s.kind),['picture','sound','review']);
});

test('逐步确认中增加声音与审片返修均需要确认正确的下一步',async t=>{
  let revise=true;
  const f=await fixture(t,prompt=>prompt.includes('这是导演对同一次交办')
    ?{action:'append',target:'sound',summary:'加雨声'}:{...plan,sound:null},async s=>{
    if(s.kind==='review'&&revise){
      revise=false;
      return {reply:JSON.stringify({summary:'未对齐',verdict:'revise',target:'picture',instruction:'推迟两帧'})};
    }
  },'ask');
  await f.start();
  await f.wait(j=>j.status==='waiting');
  await f.note('加雨声');
  await f.decide(await f.wait(j=>j.status==='waiting'));
  const first=await f.wait(j=>j.status==='waiting');
  assert.ok(first.crew!.soundId);
  await f.decide(first);
  const stopped=await f.wait(j=>j.status==='waiting');
  assert.match(stopped.crew!.decision!.question,/返修/);
  assert.equal(f.calls.filter(s=>s.kind==='picture').length,1);
  await f.decide(stopped);
  const next=await f.wait(j=>j.status==='waiting');
  assert.equal(f.calls.filter(s=>s.kind==='picture').length,2);
  assert.equal(next.crew!.soundId,first.crew!.soundId);
  await f.crew.cancel(f.id,'team');
});

test('并发审片和插话的分轨要求都能送达',async t=>{
  const finish=deferred(),note=deferred();
  const f=await fixture(t,async prompt=>{
    if(!prompt.includes('这是导演对同一次交办'))return plan;
    await note.promise;
    return {action:'append',summary:'添加雨声',target:'sound'};
  },async s=>{
    if(s.kind==='review'&&s.revision===1){
      await finish.promise;
      return {reply:JSON.stringify({summary:'画面需调整',verdict:'revise',target:'picture',instruction:'灯高一点，晚三帧'})};
    }
  });
  await f.start();
  await f.wait(j=>j.crew?.phase==='review');
  await f.note('增加雨声');finish.resolve();
  await f.wait(j=>j.crew?.steps.some(s=>s.kind==='review'&&s.status==='done')===true);
  note.resolve();
  const j=await f.wait(j=>j.status==='done');
  assert.match(f.calls.filter(s=>s.kind==='picture')[1].instruction,/晚三帧/);
  assert.match(f.calls.filter(s=>s.kind==='sound')[1].instruction,/增加雨声/);
  assert.equal(j.reply,approve.summary);
});

test('自动返修到达限制时停下来，导演可以只看当前版本，不自动再做一版',async t=>{
  const f=await fixture(t,()=>({...plan,sound:null}),async s=>{
    if(s.kind==='review')return {reply:JSON.stringify({summary:'仍需调整',verdict:'revise',target:'picture',instruction:'修正亮度'})};
  });
  await f.start();
  const first=await f.wait(j=>j.status==='waiting');
  assert.equal(first.crew?.decision?.kind,'limit');
  assert.equal(f.calls.filter(s=>s.kind==='picture').length,3);
  await f.decide(first,first.crew!.decision!.options[1]);
  const j=await f.wait(j=>j.status==='done');
  assert.equal(j.versionId,first.crew?.pictureId);
  assert.equal(f.calls.filter(s=>s.kind==='picture').length,3);
});

test('在暂停的交办中提出新修改须更新确认问题，过期的确认不能批准返修',async t=>{
  const f=await fixture(t,prompt=>prompt.includes('这是导演对同一次交办')?
    {action:'append',target:'picture',summary:'重新调色'}:plan,undefined,'ask');
  await f.start();
  await f.decide(await f.wait(j=>j.status==='waiting'));
  const first=await f.wait(j=>j.status==='waiting');
  await f.note('请调色');
  const changed=await f.wait(j=>j.status==='waiting');
  assert.notEqual(changed.crew!.decision!.id,first.crew!.decision!.id);
  await assert.rejects(f.decide(first),/失效/);
  await f.decide(changed);
  await f.wait(j=>j.status==='waiting');
  assert.equal(f.calls.filter(s=>s.kind==='picture').length,2);
  assert.equal(f.calls.filter(s=>s.kind==='sound').length,1);
});

test('正在分工时导演要求全部中断，由主创重排并交齐两条轨道',async t=>{
  const old=deferred(),started=deferred();
  let plans=0;
  const f=await fixture(t,async prompt=>{
    if(prompt.includes('这是导演对同一次交办'))return {action:'interrupt',target:'both',summary:'改成晴天'};
    if(!plans++){started.resolve();await old.promise}
    return plan;
  });
  await f.start();
  await started.promise;
  await f.note('改成晴天，去掉风声');
  const job=await f.wait(j=>j.status==='done');
  old.resolve();
  assert.equal(plans,2);
  assert.equal(job.crew!.steps[0].status,'cancelled');
  assert.ok(job.crew!.pictureId && job.crew!.soundId && job.versionId);
  assert.ok(f.calls.filter(s=>s.kind!=='review').every(s=>s.instruction.includes('晴天')));
});

test('关键节点确认优先于分轨执行，自拟意见不能冒充批准',async t=>{
  const f=await fixture(t,()=>({...plan,decision:{...decision,target:'picture'}}),undefined,'key');
  await f.start();
  const j=await f.wait(j=>j.status==='waiting');
  assert.equal(f.calls.length,0);
  await f.decide(j,'留下背影，灯光从画外照过来');
  const checkpoint=await f.wait(j=>j.status==='waiting');
  assert.equal(checkpoint.crew!.decision?.kind,'checkpoint');
  await assert.rejects(f.decide(checkpoint,'先不交回，把灯塔改亮'),/插话/);
  assert.equal(f.calls.length,0);
  await f.decide(checkpoint);
  await f.wait(j=>j.status==='done');
});

test('恢复中断制作时只改派中断成员，不恢复之前已被插话撤销的画面',async t=>{
  const f=await fixture(t);
  await f.start();
  const j=await f.wait(j=>j.status==='done');
  await f.library.update(f.id,p=>{
    const job=p.jobs[0],c=job.crew!;
    const old=c.steps.find(s=>s.kind==='picture')!,sound=c.steps.find(s=>s.kind==='sound')!;
    old.status='cancelled';sound.status='interrupted';c.phase='produce';
    c.batch=[old.id,sound.id];c.pictureId=c.soundId=undefined;c.pendingChange='picture';
    job.status='interrupted';job.versionId=undefined;
    p.versions=p.versions.filter(v=>v.id!==j.versionId);p.assets=[];
  });
  const before=f.calls.length;
  await f.crew.act(f.id,'team',{type:'retry',agent:'agy'});
  await f.wait(j=>j.status==='done');
  assert.deepEqual(f.calls.slice(before).map(s=>[s.kind,s.agent]),[['sound','agy'],['picture','agy'],['review','codex']]);
});
