import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { approvalIntent } from '../shared/proposals.ts';
import type { AgentInfo, AppSettings, Job, TaskInput } from '../shared/desktop.ts';
import { stageAttachmentFromBytes } from './attachments.ts';
import type { AgentOptions } from './agents.ts';
import { Library } from './library.ts';
import { Jobs } from './jobs.ts';

const models:AgentInfo[]=[{id:'agy',name:'AGY',available:true,models:[
  {id:'gemini-4-neon-high',label:'Gemini Neon (High)'},{id:'gemini-4-neon-low',label:'Gemini Neon (Low)'},
]}];
const make={type:'make',agent:'codex',prompt:'先做一版',mode:'crew',time:7.2} as const;
async function fixture(t:TestContext,answer:(opts:AgentOptions)=>string|Promise<string> = ()=>'完整方案') {
  const root=await mkdtemp(join(tmpdir(),'framecraft-discuss-'));
  const lib=new Library(root);
  const {id}=await lib.create({title:'灯塔',kind:'idea'});
  await lib.patch(id,{team:[{agent:'codex',role:'主创'},{agent:'agy',role:'画面'}]});
  const defaults:AppSettings['agentDefaults']={agy:{model:'gemini-4-neon',effort:'low'},codex:{model:'studio',effort:'high'}};
  const calls:AgentOptions[]=[];
  const engine=()=>new Jobs(lib,{draw:async()=>assert.fail('无需绘制'),projectScene:async()=>assert.fail('无需预览')},
    {changed(){},notify(){}},async opts=>{
      calls.push(opts);
      if(opts.mode==='make')throw Error('只核对交接参数');
      return {text:await answer(opts),session:opts.session??randomUUID()};
    },async()=>structuredClone(defaults),()=>models);
  const jobs=engine();
  const read=()=>lib.get(id);
  const wait=async (predicate:(j:Job[])=>boolean)=>{
    for(let n=0;n<500;n++){
      const p=await read();
      if(predicate(p.jobs))return p.jobs;
      await delay(10);
    }
    throw Error('超时 '+JSON.stringify((await read()).jobs.map(j=>[j.status,j.message])));
  };
  const discuss=async (overrides:Partial<TaskInput>={})=>{
    const p=await jobs.start(id,{task:{type:'chat',discussion:'single',prompt:'灯塔晚半秒亮',agent:'codex',...overrides}});
    const job=p.jobs.at(-1)!;
    const done=await wait(rows=>rows.some(j=>j.id===job.id&&j.status==='done'));
    return done.find(j=>j.id===job.id)!;
  };
  t.after(async()=>{
    jobs.stop();
    for(let n=0;n<200&&jobs.count;n++)await delay(10);
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });
  return {id,jobs,lib,read,wait,calls,discuss,defaults,engine};
}

test('批准只认明确的导演原话，否定、疑问、引述与待定意见保持讨论',()=>{
  for(const text of ['同意','同意并制作','我同意这个方案','确认执行','可以，就按这个方案做。','就按这版做吧！','好的，开始制作'])
    assert.equal(approvalIntent(text),'approve',text);
  for(const text of ['就按这版做，但灯晚一秒亮','同意，改成她已经走远','可以，就按这个方案做，但把半秒改成一秒'])
    assert.equal(approvalIntent(text),'amend',text);
  for(const text of ['好','先别做','不同意','同意吗？','这个不错，能再看看吗','我说过「同意」','同意，但先不要制作','按这版做之前，再讨论灯光','灯晚一秒亮'])
    assert.equal(approvalIntent(text),undefined,text);
});

test('作品设置完整覆盖、跟随与独立恢复，拒绝无效设置',async t=>{
  const {lib,id,discuss,defaults}=await fixture(t);
  const other=await lib.create({title:'海面',kind:'idea'});
  const saved=await lib.patch(id,{agentModels:{codex:{model:'',effort:'default'},agy:{model:'gemini-4-neon',effort:'high'}},workMode:'make'});
  const restored=await new Library(lib.root).get(id);
  assert.deepEqual(restored.agentModels,saved.agentModels);
  assert.equal(restored.workMode,'make');
  assert.equal((await lib.get(other.id)).workMode??'discuss','discuss');
  assert.equal((await lib.get(other.id)).agentModels,undefined);
  assert.equal((await discuss()).model,undefined);
  assert.equal((await discuss({agent:'agy'})).model,'gemini-4-neon-high');
  await lib.patch(id,{agentModels:{}});
  assert.equal((await discuss()).model,defaults.codex?.model);
  await assert.rejects(lib.patch(id,{workMode:'other' as 'make'}),/讨论/);
  await assert.rejects(lib.patch(id,{agentModels:{agy:{model:'--bad'}}}),/模型/);
  await assert.rejects(lib.patch(id,{agentModels:{codex:{effort:'none'}}}),/模型/);
});

test('批准只消费一次，重启可重读原任务，未选提案与旧版本不进入交接',async t=>{
  const {lib,id,jobs,discuss,calls,wait,engine}=await fixture(t,o=>o.agent==='agy'?'乙案'+'。'.repeat(2300)+'尾部要求':'甲案独有内容');
  const attachment=await stageAttachmentFromBytes(lib.dir(id),{name:'云.txt',data:Buffer.from('低云')});
  const pair={discussion:'parallel',dispatchId:randomUUID()} as const;
  const a=await discuss(pair);
  let b=await discuss({...pair,agent:'agy',attachments:[attachment],time:0,end:2,rect:{x:0,y:0,w:.3,h:.4}});
  const original=b;
  for(let i=0;i<7;i++)b=await discuss({agent:'agy',proposalId:b.id,discussion:'parallel',prompt:'补充意见'+i});
  assert.equal(b.proposal?.revision,8);
  assert.deepEqual(b.scope,{time:0,end:2,rect:{x:0,y:0,w:.3,h:.4}});
  assert.equal(calls.every(c=>c.mode==='chat'),true);
  await assert.rejects(jobs.approve(id,original.id),/失效/);
  await assert.rejects(jobs.approve(id,b.id,'claude'),/不可用/);
  await assert.rejects(jobs.approve(id,b.id,undefined,'不同意'),/明确/);
  await Promise.all([jobs.approve(id,b.id,'codex'),jobs.approve(id,b.id,'codex','同意')]);
  const rows=await wait(entries=>entries.some(j=>j.type==='make'&&j.status==='error'));
  const production=rows.at(-1)!;
  assert.deepEqual(production.scope,b.scope);
  assert.equal(production.agent,'codex');
  assert.equal(production.approvedProposalId,b.id);
  assert.equal(production.attachments?.[0].id,attachment.id);
  assert.equal(rows.find(j=>j.id===a.id)?.proposal?.status,'pending');
  const after=await engine().approve(id,b.id);
  assert.equal(after.jobs.filter(j=>j.type==='make').length,1);
  const handoff=calls.at(-1)!;
  assert.equal(handoff.mode,'make');
  assert.match(handoff.prompt,/灯塔晚半秒亮/);
  assert.match(handoff.prompt,/补充意见6/);
  assert.match(handoff.prompt,/尾部要求/);
  assert.match(handoff.prompt,/"时刻":0,"出点":2,"框选"/);
  assert.doesNotMatch(handoff.prompt,/甲案独有内容/);
});

test('主创判断获批修改，细节直接交原作者，创意变化先给修订案',async t=>{
  const {id,jobs,discuss,wait,calls}=await fixture(t,o=>o.prompt.includes('仅评估改动')
    ? JSON.stringify({decision:o.prompt.includes('本轮导演意见：同意，但要改结局')?'revise':'detail',reason:'时间影响',plan:'最新完整方案'})
    : '保留希望的结尾');
  const first=await discuss({agent:'agy'});
  await jobs.approve(id,first.id,undefined,'同意，但要改结局');
  const revised=(await wait(rows=>!jobs.count&&rows.length===2)).at(-1)!;
  assert.equal(revised.proposal?.status,'pending');
  assert.match(revised.reply!,/最新完整方案/);
  assert.equal(calls.at(-1)?.agent,'codex');
  await jobs.approve(id,revised.id,undefined,'按这版做，但把半秒改成一秒');
  const all=await wait(rows=>!jobs.count&&rows.length===4);
  assert.equal(all.at(-1)?.agent,'agy');
  assert.equal(all.at(-2)?.proposal?.status,'approved');
  assert.equal(calls.filter(c=>c.mode==='make').length,1);
});

test('提案人离开后改派制作，附加意见由现任主创评估，保留原作者身份',async t=>{
  const {id,jobs,lib,discuss,wait,calls}=await fixture(t,opts=>opts.prompt.includes('仅评估改动')
    ? JSON.stringify({decision:'revise',reason:'结局改变',plan:'新结局'}) : '原结局');
  const first=await discuss({agent:'agy'});
  await lib.patch(id,{team:[{agent:'codex',role:'主创'}]});
  await jobs.approve(id,first.id,'codex','同意，但要改结局');
  const revised=(await wait(rows=>!jobs.count&&rows.length===2)).at(-1)!;
  assert.equal(revised.status,'done');
  assert.equal(revised.proposal?.reviewer,'codex');
  assert.equal(revised.agent,'agy');
  assert.equal(revised.model,'studio');
  assert.equal(calls.at(-1)?.agent,'codex');
  assert.equal(calls.at(-1)?.session,undefined);
});

test('并行方案改派后，主创修订、作者再讨论、重新打开仍保留所选制作人',async t=>{
  const {id,jobs,discuss,wait,engine}=await fixture(t,o=>o.prompt.includes('仅评估改动')
    ? JSON.stringify({decision:'revise',reason:'结局变化',plan:'完整修订方案'}) : '讨论结果');
  const first=await discuss({agent:'agy',discussion:'parallel'});
  await jobs.approve(id,first.id,'codex','同意，但要改结局');
  const revised=(await wait(rows=>!jobs.count&&rows.length===2)).at(-1)!;
  assert.equal(revised.proposal?.status,'pending');
  assert.equal(revised.proposal?.assignedTo,'codex');
  const next=await discuss({agent:'agy',discussion:'parallel',proposalId:revised.id});
  assert.equal(next.proposal?.assignedTo,'codex');
  const reopened=engine();
  await reopened.approve(id,next.id);
  const all=await wait(rows=>!reopened.count&&rows.length===4);
  assert.equal(all.at(-1)?.agent,'codex');
  assert.equal(all.at(-1)?.approvedProposalId,next.id);
});

test('协作任务锁定成员配置，独立讨论不插话，明确批准才交给原主创协调',async t=>{
  const {id,jobs,lib,discuss,wait,defaults}=await fixture(t,o=>o.prompt.includes('这是导演对同一次交办的插话')
    ? JSON.stringify({action:'answer',summary:'记下了'})
    :o.prompt.includes('你是本作品主创') ? JSON.stringify({summary:'待拍板',picture:{agent:'agy',instruction:'调整灯塔'},
      decision:{question:'谁先离开？',options:['甲','乙'],recommendation:'甲'}}):'灯塔可不亮');
  const crew=(await jobs.start(id,{task:make})).jobs[0];
  await wait(rows=>rows[0].status==='waiting');
  defaults.agy!.effort='high';
  await lib.patch(id,{agentModels:{agy:{model:'gemini-4-neon',effort:'high'}}});
  const source=await discuss({discussion:'crew',time:7.2});
  assert.equal(crew.crew?.agentModels?.agy?.model,'gemini-4-neon-low');
  assert.equal((await lib.get(id)).jobs[0].crew?.steps.some(s=>s.kind==='note'),false);
  await Promise.all([jobs.approve(id,source.id),jobs.approve(id,source.id)]);
  const rows=await wait(entries=>entries[0].crew!.steps.some(s=>s.kind==='note'&&s.status==='done'));
  assert.equal(rows[0].crew!.steps.filter(s=>s.kind==='note').length,1);
  assert.equal(rows[1].proposal!.productionId,crew.id);
  assert.equal(rows.length,2);
});

test('未批准的比稿不混入剧组制作，改派只给当前班底',async t=>{
  const {id,jobs,discuss,wait,calls}=await fixture(t,o=>o.agent==='agy'?'只要雾':'只要海');
  await discuss({discussion:'parallel',dispatchId:'group'});
  const b=await discuss({discussion:'parallel',dispatchId:'group',agent:'agy'});
  await jobs.approve(id,b.id,'crew');
  const rows=await wait(entries=>entries.at(-1)?.status==='error');
  assert.equal(rows[2].crew?.team.length,2);
  assert.equal(rows[2].agent,'codex');
  assert.match(calls.at(-1)!.prompt,/只要雾/);
  assert.doesNotMatch(calls.at(-1)!.prompt,/只要海/);
});
