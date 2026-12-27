import type { Region } from './annotation.ts';
import type { TimelineData } from './timeline.ts';

/** frame 为片段内 0 基帧号，range 为片段内秒，右开。 */
export interface Focus { take: string; frame: number; range: [number, number]; region?: Region }
export interface Media { path: string; sha256: string }
export interface Take extends Media {
  id: string;
  label: string;
  note: string;
  strip: string;
  poster: string;
  /** 返修绑定的请求编号。旧请求的回片仅供回看。 */
  request?: number;
  parent?: string;
  archived?: boolean;
}
export interface Brief {
  work: string;
  shot: string;
  intent: string;
  constraints: string[];
  analysis: string;
  source: Media;
  audio: Media;
  /** snapshots 为相对本试演目录的路径模板，{take} 代表入库版本 ID。 */
  production?: { snapshots:string; entry:string; renderer:string };
  /** 本轮只做原曲的一段连续摘录。 */
  offset: number;
  cuts: {start:number; label:string}[];
  review: {frame:number; fact:string; interpretation:string};
  question?: { prompt:string; options:string[] };
}
export const actions = {
  like: '喜欢这里', change: '这里不对', keep: '保留这里', choose: '采用', mix: '组合两版',
  neither: '都不喜欢', accept: '通过这一镜', return: '退回再改', intent: '创作意图', undo: '撤回', local:'仅用于本作品',
} as const;
export type Action = keyof typeof actions;
export interface Decision {
  id: number;
  at: string;
  kind: Action;
  focus: Focus;
  text: string;
  keep: string;
  /** mix 用 main 的整体表演，保留 focus 所在版本的局部动作。 */
  main?: string;
  rejected?: string[];
  target?: number;
  scope: 'shot' | 'work' | 'personal';
}
export interface Session {
  rev: number;
  focus: Focus;
  takes: Take[];
  history: Decision[];
}
export interface Trial extends Session {
  project: string;
  title: string;
  brief: Brief;
  timeline: TimelineData;
  references: Reference[];
}
export interface Reference {
  project: string;
  work: string;
  shot: string;
  second: number;
  evidence: Decision;
  media: Media;
  description: string;
  scope: Decision['scope'];
  localOnly: boolean;
}

export function effective(history: Decision[]) {
  const undone = new Set(history.filter(d => d.kind === 'undo').map(d => d.target));
  return history.filter(d => d.kind !== 'undo' && !undone.has(d.id));
}

/** 单镜试演。后来重选会替代之前的方向，撤回后再投影。 */
export function direction(session: Session) {
  const decisions = effective(session.history);
  const last = decisions.findLast(d => ['choose','change','mix','neither','accept','return'].includes(d.kind));
  const accepted = last?.kind === 'accept' ? last.focus.take : undefined;
  const choice = decisions.findLast(d => ['choose','mix','neither','accept'].includes(d.kind));
  const selected = choice?.kind === 'neither' ? undefined : choice?.main ?? choice?.focus.take;
  const request = last && ['change','mix','neither','return'].includes(last.kind) ? last : undefined;
  // 撤回新请求时，曾经晚到的回片重新属于当前请求。
  const candidate = request && session.takes.find(t => t.request === request.id);
  const retry = request?.kind === 'neither' && !!session.takes.find(t => t.id === request.focus.take && t.request &&
    decisions.some(d => d.id === t.request && d.kind === 'neither'));
  const phase = accepted ? '已通过' : candidate ? '待验收' : retry ? '问清感受' : request ? '等待接手' : selected ? '已采用' : '试演中';
  return { selected, accepted, request, candidate, phase,
    intent: decisions.findLast(d => d.kind === 'intent' && d.scope === 'shot')?.text,
    workIntent: decisions.findLast(d => d.kind === 'intent' && d.scope === 'work')?.text,
    preserve: decisions.filter(d => d.kind === 'keep' || d.kind === 'mix' || d.keep),
    likes: decisions.filter(d => d.kind === 'like') };
}

/** 单次选择只产生有出处的试演提示，不生成永久风格禁令。 */
export function references(project: string, brief: Brief, s: Session, fps: number): Reference[] {
  const use = effective(s.history);
  const choice = use.findLast(d => ['choose','neither','mix','accept'].includes(d.kind));
  const local = new Set(use.filter(d=>d.kind==='local').map(d=>d.target));
  const workIntent = use.findLast(d => d.kind === 'intent' && d.scope === 'work');
  return use.filter(d => d.kind === 'like' || (d === choice && d.kind !== 'neither') ||
    d.scope === 'personal' || d === workIntent).map(d => {
    const take = s.takes.find(v => v.id === d.focus.take)!;
    return { project, work:brief.work, shot:brief.shot, second:brief.offset + d.focus.frame / fps,
      evidence:d, media:{path:take.path,sha256:take.sha256}, scope:d.scope, localOnly:local.has(d.id),
      description: d.scope !== 'shot' ? d.text : d.kind === 'mix' ?
        '本人选择了「' + s.takes.find(v => v.id === d.main)!.label + '」的整体和「' + take.label +
        '」标记处的动作。可参考局部处理，不能推断喜欢整版。' :
        '推测，尚不清楚喜欢的原因。下次可试一次「' + take.label + '」的处理，并保留不同方向。依据为' + take.note };
  });
}
