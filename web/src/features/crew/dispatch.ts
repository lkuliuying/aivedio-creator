import type { AgentId, AgentInfo, AppSettings, Job, Project, Proposal, TaskInput } from '../../../../shared/desktop.ts';
import type { Crew } from '../../../../shared/crew.ts';
import { approvalIntent } from '../../../../shared/proposals.ts';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { createShortcuts } from '../../lib/shortcuts.ts';
import { agents, currentShot, running } from '../../director/model.ts';
import { resolveModelCapabilities } from '../agents/modelCapability.ts';
import { directionRange, resolveDirectionTarget, type DirectionTarget, type Draft } from '../notebook/direction.ts';

export type Mode = NonNullable<Draft['mode']>;
export type Action = 'save' | 'chat' | 'make';
export type CrewJob = Job & { crew: Crew };
export const modes = { crew: '剧组协作', single: '单独交办', parallel: '并行比稿' } as const;
export function workAction(project: Project, draft: Draft): 'chat' | 'make' {
  if (draft.replyTo || draft.proposalId) return 'chat';
  return project.workMode === 'make' ? 'make' : 'chat';
}

export function submitShortcut(event: KeyboardEvent | ReactKeyboardEvent, keys: ReturnType<typeof createShortcuts>,
  marked: boolean, send: (kind: Action) => void, action: 'chat' | 'make' = 'chat') {
  if (!keys.matchesChord(event, marked ? 'save-mark' : 'send')) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) send(marked ? 'save' : action);
}
export function activeCrew(job: Job): job is CrewJob & { status: 'queued' | 'running' | 'waiting' } {
  return !!job.crew && (running(job) || job.status === 'waiting');
}

export function recipients(project: Project, draft: Draft) {
  const team = project.team.map(t => t.agent);
  const mode = team.length < 2 ? 'single' : draft.mode ?? 'crew';
  const chosen = [...new Set(draft.targets)].filter(agent => team.includes(agent));
  const agent = mode === 'parallel' ? undefined : mode === 'crew' ? team[0] : chosen[0] ?? team[0];
  const targets = agent ? [agent] : chosen;
  const live = project.jobs.filter(activeCrew);
  const reply = live.find(job => job.id === draft.replyTo);
  const stale = !!draft.replyTo && !reply;
  const ready = mode === 'parallel' ? targets.length > 1 : !!agent;
  return {
    mode, targets, agent, live, reply, stale,
    names: targets.map(id => agents[id]).join('、'),
    canMake: ready && !draft.replyTo && !draft.proposalId,
    canChat: !stale && (!!reply || ready),
    session: agent && !draft.fresh ? draft.session : undefined,
  };
}

export function chooseMode(project: Project, mode: Mode, targets?: AgentId[]): Partial<Draft> {
  const team = project.team.map(t => t.agent);
  return {
    mode, targets: targets ?? (mode === 'parallel' ? team : team.slice(0, 1)),
    replyTo: null, proposalId: undefined, approvalTarget: undefined, session: undefined, fresh: false,
  };
}

type ProposalJob = Job & { proposal: Proposal; agent: AgentId };
function isPending(job: Job): job is ProposalJob {
  return job.type === 'chat' && job.status === 'done' && !!job.agent && !!job.reply?.trim() && job.proposal?.status === 'pending';
}

/** A contest always needs an explicit selection, even after one author has been approved. */
export function proposalTarget(project: Project, draft: Draft, target: DirectionTarget): ProposalJob | undefined {
  if (workAction(project, draft) !== 'chat' || draft.replyTo) return;
  if (draft.proposalId) {
    if (project.jobs.some(job => running(job) && job.proposal?.previousId === draft.proposalId)) return;
    return project.jobs.find((job): job is ProposalJob => job.id === draft.proposalId && isPending(job));
  }
  const { mode, agent } = recipients(project, draft);
  if (!agent || draft.fresh || draft.marker || draft.approvalTarget === null) return;
  const range = directionRange(target, draft);
  const source = project.versions.find(v => v.id === range.versionId);
  if (range.versionId && !source) return;
  const matches = project.jobs.filter(job => {
    const proposal = job.proposal;
    if (!proposal || (!running(job) && job.status !== 'done') ||
        proposal.route !== mode || job.agent !== agent || job.base !== range.versionId) return false;
    if (draft.session && job.session !== draft.session) return false;
    if (range.time === proposal.time && range.end === proposal.end) return true;
    if (range.time == null || proposal.time == null || target.index === 0 || target.kind === 'loop') return false;
    return currentShot(project, source, proposal.time).index + 1 === target.index;
  });
  const pending = matches.filter(isPending);
  if (pending.length !== 1 || pending[0] !== matches.at(-1)) return;
  if (draft.approvalTarget && draft.approvalTarget !== pending[0].id) return;
  return pending[0];
}

type Input = {
  project: Project;
  draft: Draft;
  target: DirectionTarget;
  agentList: AgentInfo[];
  settings: Pick<AppSettings, 'agentDefaults'>;
};

const notice = (message: string) => ({ type: 'notice' as const, message });

/** A card selects the proposal explicitly, but must never discard unsent conditions. */
export function confirmProposal(project: Project, draft: Draft, jobId: string) {
  if (draft.replyTo || (draft.proposalId && draft.proposalId !== jobId) ||
      (draft.approvalTarget && draft.approvalTarget !== jobId)) {
    return notice('输入框正在回复其他任务或方案，请先结束回复。');
  }
  if (!project.jobs.some(j => j.id === jobId && isPending(j)) ||
      project.jobs.some(j => running(j) && j.proposal?.previousId === jobId)) {
    return notice('方案正在修订或已失效，请确认最新方案。');
  }
  if (draft.marker || draft.attachments.length) {
    return notice('确认前请先处理框选批注和新附件，或带上它们继续讨论。');
  }
  const text = draft.text.trim();
  if (text && !approvalIntent(text)) return notice('还有未发送的意见，请先讨论修改，或清空输入框后确认。');
  return { type: 'approve' as const, jobId, text: text || undefined };
}

/** Plan once from the visible draft. Clicks and shortcuts share this exact dispatch path. */
export function submission(action: Action, { project, draft, target, agentList, settings }: Input) {
  const prompt = draft.text.trim();
  if (!prompt) return;
  const mark = draft.marker && { ...draft.marker, text: prompt, id: crypto.randomUUID() };
  if (action === 'save') return mark ? { type: 'save' as const, mark } : undefined;
  if (action !== workAction(project, draft)) return;
  const route = recipients(project, draft);
  const files = draft.attachments.length ? { attachments: draft.attachments } : {};
  let revision: ProposalJob | undefined;
  if (action === 'chat') {
    if (!route.canChat) return;
    if (route.reply) {
      if (draft.proposalId) return notice('请先选择继续讨论方案或向剧组插话。');
      if (mark) return notice('请先保存框选批注，再向主创插话。');
      return {
        type: 'note' as const, jobId: route.reply.id, action: { type: 'note' as const, text: prompt, ...files },
      };
    }
    const intent = approvalIntent(prompt);
    if ((intent || draft.proposalId) && mark) return notice('继续原方案时请先保存框选批注，或另行讨论新框选。');
    revision = proposalTarget(project, draft, target);
    if (revision && intent) return confirmProposal(project, draft, revision.id);
    if (!revision && (intent || draft.proposalId || (!mark && draft.approvalTarget))) {
      return notice('请在要确认的最新方案上选择「继续讨论」，再发送这条消息。');
    }
    if (revision && !project.team.some(member => member.agent === revision?.agent)) {
      return notice('方案作者已不在制作班底，请重新选择成员。');
    }
  } else if (!route.canMake) return;

  const dispatchId = !revision && route.mode === 'parallel' ? crypto.randomUUID() : undefined;
  const scope = revision
    ? { versionId: revision.base, time: revision.proposal.time, end: revision.proposal.end, rect: revision.proposal.rect }
    : { ...directionRange(target, draft), ...(mark?.rect && { rect: mark.rect }) };
  const session = revision ? revision.session : route.session;
  const tasks: TaskInput[] = [];
  for (const agent of revision ? [revision.agent] : route.targets) {
    const model = project.agentModels?.[agent];
    const cap = resolveModelCapabilities(
      agent, agentList.find(a => a.id === agent), settings.agentDefaults[agent],
      model ? model.model ?? '' : undefined, model ? model.effort ?? 'default' : undefined,
    );
    if (cap.error) return notice(agents[agent] + ' · ' + cap.error);
    tasks.push({
      type: action, prompt, agent, ...files, ...scope,
      ...(dispatchId && { dispatchId }),
      ...(action === 'make' && route.mode === 'crew' && { mode: 'crew' as const }),
      ...(action === 'chat' && { discussion: revision?.proposal.route ?? route.mode }),
      ...(action === 'chat' && session && { session }),
      ...(revision && { proposalId: revision.id, proposedMaker: draft.assignees?.[revision.id] }),
      ...(cap.submitModel !== undefined && { model: cap.submitModel }),
      ...(cap.submitEffort !== undefined && { effort: cap.submitEffort }),
    });
  }
  return { type: 'start' as const, mark, tasks };
}

export function crewTarget(project: Project, { crew, base }: CrewJob) {
  if (crew.time == null) return;
  const source = project.versions.find(v => v.id === base);
  const target = resolveDirectionTarget({
    project: { ...project, shots: crew.shots, selected: base },
    version: source, position: crew.time,
  });
  return { ...target, end: crew.end };
}

export function briefExcerpt(text: string) {
  const summary = text.trim();
  const first = summary.split(/[\r\n]/, 1)[0].trimEnd();
  return first === summary && first.length <= 140 ? first : first.slice(0, 139) + '…';
}

export function groupDispatches(jobs: Job[]) {
  const groups = new Map<string, Job[]>();
  for (const job of jobs) {
    if (!job.agent) continue;
    const key = job.dispatchId ?? job.id;
    const group = groups.get(key);
    if (group) group.push(job);
    else groups.set(key, [job]);
  }
  return [...groups.values()];
}
