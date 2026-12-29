import type { AgentId, Job, Project, Proposal, TaskInput } from '../shared/desktop.ts';

export type Assignee = AgentId|'crew';
export type Approval = {id:string; assignee:Assignee};
type Source = Job & {agent:AgentId;reply:string;proposal:Proposal};

export function pendingProposal(p:Project,id:string) {
  const j=p.jobs.find(item=>item.id===id);
  if(!j?.proposal || j.type!=='chat'|| j.status!=='done'||!j.reply?.trim()|| !j.agent || j.proposal.status!=='pending')
    throw Error('方案已失效或已确认，请选择最新方案');
  if(p.jobs.some(other=>other.proposal?.previousId===id && ['queued','running'].includes(other.status)))
    throw Error('正在修订方案，请等待新方案');
  if(j.base && !p.versions.some(v=>v.id===j.base))throw Error('方案引用的版本已失效，请重新讨论');
  return j as Source;
}

function sameShot(task:TaskInput,j:Job) {
  const c=j.crew!;
  if(c.time===undefined||task.time===undefined)return c.time===task.time;
  if(c.time===task.time)return true;
  return c.shots.some(s=>s.start<=task.time! && task.time!<s.end && s.start<=c.time! && c.time!<s.end);
}

/** Preserve the original cut even if the playhead moves during the discussion. */
export function prepareDiscussion(p:Project,job:Job,task:TaskInput,review=false) {
  if(!task.discussion&&!task.proposalId)return;
  const reviewer=review ? p.team[0]?.agent : undefined;
  if(task.type!=='chat'||!task.discussion||!['single','crew','parallel'].includes(task.discussion)||
    !p.team.some(m=>m.agent===(reviewer??task.agent)))throw Error('请选择当前作品的讨论成员');
  const previous=task.proposalId ? pendingProposal(p,task.proposalId) : undefined;
  if(previous){
    if(previous.agent!==task.agent || previous.proposal.route!==task.discussion)
      throw Error('请向原提案成员继续讨论');
    const prior=previous.proposal;
    job.base=previous.base;
    task.versionId=job.base;
    task.time=prior.time; task.end=prior.end; task.rect=prior.rect;
    task.attachments=[...new Map([...(previous.attachments??[]),...(task.attachments??[])].map(a=>[a.path,a])).values()];
    task.session=reviewer ? undefined : previous.session;
    if(task.proposedMaker && task.proposedMaker!=='crew' && !p.team.some(m=>m.agent===task.proposedMaker))
      throw Error('制作成员已不可用，请重新指定制作人');
  }
  const related=task.discussion==='crew' && !previous ? p.jobs.filter(j=>j.crew && j.base===job.base &&
    j.agent===task.agent && ['running','waiting','queued'].includes(j.status) && sameShot(task,j)) : [];
  job.proposal={route:task.discussion,status:'pending',revision:(previous?.proposal.revision??0)+1,
    assignedTo:previous && (task.proposedMaker ?? previous.proposal.assignedTo),
    previousId:previous?.id, reviewer, time:task.time,end:task.end,rect:task.rect,
    relatedCrewId:previous?.proposal.relatedCrewId ?? (related.length===1 ? related[0].id : undefined)};
}

export function approvedTask(p:Project, source:Source, assignee:Assignee):TaskInput {
  const agent=assignee==='crew'?p.team[0]?.agent:assignee;
  if(!agent || !p.team.some(m=>m.agent===agent) || (assignee==='crew' && p.team.length<2))
    throw Error('制作成员已不可用，请重新指定制作人');
  const {time,end,rect}=source.proposal;
  return {agent,type:'make',...(assignee==='crew'?{mode:'crew'}:{}),time,end,rect,
    versionId:source.base,attachments:source.attachments,
    prompt:['导演已确认以下方案，按此版本制作。',proposalContext(p,source)].join('\n')};
}

/** Read the chosen branch by ID. Neighbouring proposals and recent unrelated chats never enter it. */
export function proposalContext(p:Project,source:Job) {
  const jobs=new Map(p.jobs.map(j=>[j.id,j]));
  const requests:string[]=[];
  let j:Job|undefined=source;
  while(j){
    requests.push(j.prompt);
    jobs.delete(j.id);
    if(!j.proposal?.previousId)break;
    j=jobs.get(j.proposal.previousId);
    if(!j)throw Error('找不到原始提案，请重新讨论');
  }
  return ['导演要求（按时间顺序）',...requests.reverse(),'完整方案',source.reply].join('\n');
}

/** Called inside the same Library.update that registers the job or the crew instruction. */
export function acceptProposal(p:Project,approval:Approval,job:Job) {
  const source=pendingProposal(p,approval.id);
  if(source.base!==job.base || !p.team.some(m=>m.agent===job.agent) ||
      (approval.assignee==='crew' && p.team[0]?.agent!==job.agent))throw Error('作品或制作班底已变更，请重新确认');
  Object.assign(source.proposal,{status:'approved',productionId:job.id,assignedTo:approval.assignee});
}

export function amendmentPrompt() {
  return [
    '你是主创。导演明确同意但附带了修改。仅评估改动并给出完整修订方案，不能制作。',
    '只有明确同意且只改执行细节，情节、情绪、结局、风格均不变时，才选择 detail。',
    '涉及方向变化、附加条件、否定、授权不明确或无法确认影响，必须选 revise 并说明差异，等待导演重新同意。',
    '仅返回 JSON {"decision":"detail 或 revise","reason":"影响说明","plan":"完整修订方案"}。',
  ].join('\n');
}

export function readAmendment(text:string) {
  let value;
  try {value=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));}
  catch { throw Error('主创未明确说明修改影响，未开工，请继续讨论'); }
  if(!value || !['detail','revise'].includes(value.decision)||typeof value.reason!=='string'||!value.reason.trim()||
     typeof value.plan!=='string'||!value.plan.trim())throw Error('修订方案不完整，未开工，请继续讨论');
  return {reply:value.reason.trim()+'\n\n'+value.plan.trim(),detail:value.decision==='detail'};
}
