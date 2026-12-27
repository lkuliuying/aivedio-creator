import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Actor, TimelineData } from '../shared/index.ts';
import type { Action, Brief, Decision, Focus, Session, Trial } from '../shared/rehearsal.ts';
import { actions, direction, effective, references } from '../shared/rehearsal.ts';
import { isObject, finite, readConfig, readJson } from './config.ts';
import { badRequest, forbidden, HttpError, invalid, isMissing, notFound } from './errors.ts';
import { findProject, type Project } from './projects.ts';
import { resolveFile, validSegment } from './paths.ts';
import { atomicWrite, serialized } from './storage.ts';
import { validRegion } from './validation.ts';
import { contactSheet, digest, importTake, takeSnapshot, verified } from './take.ts';

export interface RecordFile extends Session {
  brief: Brief;
  /** 锁定本次交接使用的标准化时间轴，避免重新分析改写旧决定。 */
  timeline: TimelineData;
}

async function load(project:Project) {
  const config = await readConfig(project.configFile.path);
  if (config.rehearsal !== true) notFound();
  const file = await resolveFile(project.root, ['studio','rehearsal.json']);
  const s = await readJson(file.path, '试演记录') as RecordFile;
  if (!s?.brief || !Array.isArray(s?.takes) || !Array.isArray(s?.history) ||
      s.timeline?.duration !== config.duration || s.timeline.fps !== config.fps ||
      !s.takes.some(t => t.id === s.focus?.take)) invalid('试演记录与作品配置不符');
  return {config, s};
}

async function memory(project:Project, s:RecordFile) {
  const result = references(project.id, s.brief, s, s.timeline.fps);
  const root = dirname(project.root);
  for (const entry of await readdir(root, {withFileTypes:true})) {
    if (!entry.isDirectory() || entry.name === project.id) continue;
    try {
      const peer = await findProject(root, entry.name);
      const {s:other} = await load(peer);
      const refs = references(peer.id, other.brief, other, other.timeline.fps)
        .filter(r => r.work === s.brief.work || (r.scope !== 'work' && !r.localOnly));
      if (refs.length) {
        await check(peer,other);
        result.push(...refs);
      }
    } catch (error) {
      if (!isMissing(error)) console.warn('无法读取试演参考', entry.name, (error as Error).message);
    }
  }
  return result;
}

async function check(project:Project, s:RecordFile) {
  for (const media of [s.brief.audio, ...s.takes]) await verified(project.root, media);
}

export async function rehearsal(project:Project, context:boolean): Promise<Trial | object> {
  const {config, s} = await load(project);
  await check(project,s);
  const trial:Trial = {...s, project:project.id, title:config.title, references:await memory(project,s)};
  if (!context) return trial;
  const production = trial.brief.production;
  // 旧项目入库时只写了首轮三版。交接时按当前版本查找，不改写历史记录。
  if (production?.snapshots === 'snapshots/{base,a,b}') production.snapshots = 'snapshots/{take}';
  const takes = production ? await Promise.all(s.takes.map(async take => ({
    ...take, snapshot:await takeSnapshot(project.root,production,take,s.takes.find(t=>t.id===take.parent)),
  }))) : s.takes;
  const active = direction(s);
  const focus = active.request?.focus ?? s.focus;
  const take = s.takes.find(t => t.id === focus.take)!;
  const {fps,duration} = config;
  const {offset,cuts} = s.brief;
  const locate = (f:Focus) => {
    const t = f.frame / fps;
    const i = cuts.findLastIndex(c => c.start <= t);
    return {...f, localSeconds:t, songSeconds:offset + t, songRange:f.range.map(x => x + offset),
      previous:cuts[i-1], shot:cuts[i], next:cuts[i+1]};
  };
  const file = await verified(project.root,take);
  const {frames,sheet} = await contactSheet(file, focus.frame, fps, Math.round(duration*fps));
  const related = [];
  const main = active.request?.main;
  const other = [
    ...(main ? [{reason:'组合主版',focus:{...focus,take:main,region:undefined}}] : []),
    ...active.preserve.map(d => ({reason:'保留要求 #' + d.id,focus:d.focus})),
    ...(active.request?.rejected ?? []).map(id=>({reason:'已否决',focus:{...focus,take:id}})),
    {reason:'正在观看',focus:s.focus},
  ];
  const seen = new Set([focus.take + '/' + focus.frame]);
  for (const item of other) {
    const f = item.focus;
    const key = f.take + '/' + f.frame;
    if (seen.has(key)) continue;
    seen.add(key);
    const source = s.takes.find(t => t.id === f.take)!;
    const motion = await verified(project.root,source);
    related.push({reason:item.reason,focus:locate(f),motion,
      ...await contactSheet(motion,f.frame,fps,Math.round(duration*fps))});
    // 限制单次图像量，其余定位与文件仍保留在 active 和 takes 里。
    if (related.length === 3) break;
  }
  return {...trial, takes, rootDir:project.root, timeline:{...s.timeline,envelope:undefined}, related,
    viewing:locate(s.focus), target:locate(focus), active, motion:file, audio:await verified(project.root,s.brief.audio),
    frames, sheet, handoff:'时间轴与帧号从本片段零开始，原曲秒 = brief.offset + frame / fps。history 含已撤回记录，只按 active、references 及有效原话制作。' +
      (active.accepted ? '创作者已通过 ' + active.accepted + '，没有待处理的返修。后续修改须保留 active.preserve 标记。' :
       active.phase === '问清感受' ? '第二个方向仍未打动创作者。停止出片，先问一个具体的感受对比。' :
       active.request && !active.candidate ? '新片交到 incoming/。使用 studio_deliver_take，parent 取目标 sha256。' : '等待创作者决定。'),
    current:effective(s.history), parent:take.sha256,
  };
}

function validateFocus(value:unknown, s:RecordFile): asserts value is Focus {
  if (!isObject(value) || !s.takes.some(t => t.id === value.take) || !finite(value.frame) ||
      !Number.isInteger(value.frame) || value.frame < 0 || value.frame >= Math.round(s.timeline.duration*s.timeline.fps) ||
      !Array.isArray(value.range) || value.range.length !== 2 || !value.range.every(finite) ||
      value.range[0] < 0 || value.range[0] >= value.range[1] || value.range[1] > s.timeline.duration ||
      (value.region !== undefined && !validRegion(value.region))) badRequest('版本、帧号、标记或选区无效');
}

function wording(text:unknown, required=false) {
  if (typeof text !== 'string' || (required && !text.trim()) || text.length > 4000) badRequest('请检查文字内容');
  return text;
}

function decide(s:RecordFile, data:Record<string,unknown>, focus:Focus) {
  const kind = data.kind as Action;
  if (typeof kind !== 'string' || !Object.hasOwn(actions, kind)) badRequest('不支持的操作');
  const scope = data.scope ?? 'shot';
  if (scope !== 'shot' && !(kind === 'intent' && (scope === 'work' || scope === 'personal'))) badRequest('适用范围无效');
  const entry:Decision = { id:s.rev+1, kind, focus, text:wording(data.text ?? '', kind==='intent'),
    keep:wording(data.keep ?? ''), at:new Date().toISOString(), scope };
  const active = direction(s);
  if (kind === 'undo' || kind === 'local') {
    const prior = effective(s.history).find(d => d.id === data.target);
    if (!prior) badRequest('这条决定已撤回或不存在');
    if (kind === 'local' && !['like','choose','accept','mix'].includes(prior.kind)) badRequest('请选择一条偏好依据');
    entry.target = Number(data.target);
  }
  if (kind === 'mix') {
    if (typeof data.main !== 'string' || data.main === focus.take || !s.takes.some(t => t.id === data.main)) badRequest('需要不同的整体与局部来源');
    entry.main = data.main;
  }
  if ((kind === 'accept' || kind === 'return') && active.candidate?.id !== focus.take) forbidden('只能验收当前交回的版本');
  if (kind === 'neither') {
    if (active.phase === '问清感受' || (active.request?.kind === 'neither' && active.candidate?.id !== focus.take)) {
      badRequest('请先观看新方向，或补充一个具体感受');
    }
    entry.rejected = active.request?.kind === 'neither' ? [focus.take] :
      s.takes.filter(t => !t.request && t.id !== 'base').map(t => t.id);
  }
  s.history.push(entry);
}

async function deliver(p:Project, {s,config}:Awaited<ReturnType<typeof load>>, data:Record<string,unknown>) {
  const request = s.history.find(d => d.id === data.request);
  const parent = s.takes.find(t => t.id === request?.focus.take);
  if (!request || !parent || !['mix','change','neither','return'].includes(request.kind) ||
      data.parent !== parent.sha256) badRequest('回片和原请求的版本不匹配');
  if (s.takes.some(t => t.request === request.id)) badRequest('这一张修改单已经有回片');
  const current = direction(s);
  if (request.kind==='neither' && request.rejected?.length===1 && parent.request &&
      s.history.some(d=>d.id===parent.request && d.kind==='neither')) {
    forbidden('新方向已试过，请先让创作者确认感受');
  }
  const name = data.file;
  if (typeof name !== 'string' || !validSegment(name) || !name.endsWith('.mp4')) badRequest('请提供 incoming 下的 MP4 文件名');
  const file = await resolveFile(p.root,['incoming',name], true);
  if (dirname(file.path) !== join(p.root, 'incoming')) forbidden('回片应放在 incoming 内');
  const sha = digest(await readFile(file.path));
  if (s.takes.some(t => t.sha256 === sha)) badRequest('回片和已有版本完全相同');
  const take = await importTake(p.root,file.path,config,'r' + request.id,wording(data.label,true),wording(data.note,true),request.focus.frame);
  if (sha !== take.sha256) badRequest('回片文件仍在变化，请等待渲染结束');
  take.request = request.id;
  take.parent = parent.id;
  take.archived = current.request?.id !== request.id;
  s.takes.push(take);
  return take;
}

export async function revise(p:Project, actor:Actor, endpoint:string, input:unknown) {
  if (!isObject(input)) badRequest('缺少试演参数');
  const path = join(p.root,'studio','rehearsal.json');
  return serialized(path, async () => {
    const record = await load(p);
    const {s} = record;
    if (!(await lstat(dirname(path))).isDirectory() || !(await lstat(path)).isFile()) forbidden('试演记录不能使用链接');
    let result;
    if (endpoint === 'deliver') {
      if (actor.kind !== 'ai') forbidden('回片需要 Agent 身份');
      await check(p,s);
      result = await deliver(p,record,input);
    } else {
      if (actor.kind !== 'user') forbidden('只有创作者可以操作或验收');
      if (input.rev !== s.rev) throw new HttpError(409,'CONFLICT','试演已更新，请刷新后重看',{currentRev:s.rev});
      validateFocus(input.focus,s);
      const focus = input.focus;
      const take = s.takes.find(t => t.id === focus.take)!;
      if (take.sha256 !== input.sha256) badRequest('请重新打开正确的版本');
      if (endpoint === 'decide') {
        await check(p,s);
        decide(s,input,focus);
      } else if (endpoint !== 'focus') notFound();
      if (endpoint === 'focus' || !['undo','local'].includes(String(input.kind))) {
        const viewing = input.viewing ?? focus;
        validateFocus(viewing,s);
        s.focus = viewing;
      }
    }
    if (endpoint !== 'focus') s.rev++;
    await atomicWrite(path,JSON.stringify(s,null,2) + '\n');
    return {rev:s.rev, take:result};
  });
}
