import { ArrowUpRight, CaretDown, Check } from '@phosphor-icons/react';
import type { AgentId, Job, Project } from '../../../../shared/desktop.ts';
import { agents, running } from '../../director/model.ts';
import { Markdown } from '../../ui/Markdown/Markdown.tsx';
import { directionTime, type Draft } from './direction.ts';
import card from './ActionCard.module.css';
import styles from './Proposal.module.css';

type Maker = AgentId | 'crew';
export const makerName = (maker: Maker) => maker === 'crew' ? '剧组协作' : agents[maker];
export const shortName = (maker: Maker) => maker === 'agy' ? 'AGY' : maker === 'claude' ? 'Claude' : makerName(maker);
export const makerFor = (job: Job, draft: Draft) =>
  (job.proposal?.status === 'pending' ? draft.assignees?.[job.id] : undefined)
  ?? job.proposal?.assignedTo ?? (job.proposal?.route === 'crew' ? 'crew' : job.agent);

export function proposalName(project: Project, job: Job) {
  let first = job;
  while (first.proposal?.previousId) {
    const prev = project.jobs.find(j => j.id === first.proposal?.previousId);
    if (!prev?.proposal || prev.proposal.revision >= first.proposal.revision) break;
    first = prev;
  }
  const group = first.dispatchId && project.jobs.filter(j => j.dispatchId === first.dispatchId);
  const letter = group && group.length > 1 ? ' ' + String.fromCharCode(65 + group.indexOf(first)) : '';
  return '方案' + letter + (job.proposal?.revision && job.proposal.revision > 1 ? ' · 第 ' + job.proposal.revision + ' 版' : '');
}

export function proposalScope(project: Project, job: Job) {
  const source = project.versions.find(v => v.id === job.base);
  const label = source?.label ?? (job.base ? '原版本不可用' : '分镜规划');
  const scope = job.proposal;
  return scope?.time == null ? label : label + ' · ' + directionTime({ time: scope.time, end: scope.end, fps: source?.fps }).short;
}

function ProposalHistory({ project, job, maker, locate }: {
  project: Project; job: Job; maker: Maker; locate: (id: string) => void;
}) {
  if (job.proposal?.status === 'approved') {
    const production = job.proposal.productionId;
    return (
      <small className={styles.previous}>
        <Check size={14} />已同意 · 交给 {makerName(maker)} 制作
        {production && <button className="dd-text" onClick={() => locate(production)}>查看任务<ArrowUpRight /></button>}
      </small>
    );
  }
  if (job.proposal?.status === 'superseded') {
    const newer = project.jobs.findLast(j => j.proposal?.previousId === job.id && j.status === 'done');
    return (
      <small className={styles.previous}>
        已修订
        {newer && <button className="dd-text" onClick={() => locate(newer.id)}>查看新方案<ArrowUpRight /></button>}
      </small>
    );
  }
  return <small>正在修订，请等待新方案</small>;
}

export function ProposalActions({ project, job, draft, disabled, change, approve, follow, locate }: {
  project: Project; job: Job; draft: Draft; disabled: boolean;
  change: (values: Partial<Draft>) => void; approve: () => void; follow: () => void; locate: (id: string) => void;
}) {
  const { proposal, agent } = job;
  const maker = makerFor(job, draft);
  if (!proposal || !agent || !maker) return null;
  const member = (id: AgentId) => project.team.some(row => row.agent === id);
  const available = maker === 'crew' ? project.team.length >= 2 : member(maker);
  const selected = draft.proposalId === job.id;
  const name = proposalName(project, job);
  const scope = proposalScope(project, job);
  const author = proposal.reviewer ? shortName(proposal.reviewer) + ' 评估' : agents[agent];
  const pending = proposal.status === 'pending' && !project.jobs.some(j => j.proposal?.previousId === job.id && running(j));
  return (
    <section className={card.card} data-proposal={pending ? job.id : undefined} aria-label={name}>
      <div className={card.heading}>
        <span className={`dd-step-line ${styles.title}`}><strong>{name} · {author}</strong></span>
        {pending && <span className={card.badge}>待确认</span>}
      </div>
      <span className={styles.scope} title={scope}>{scope}</span>
      {job.reply ? <Markdown content={job.reply} /> : job.message && <p>{job.message}</p>}
      {!pending ? <ProposalHistory {...{ project, job, maker, locate }} /> : (
        <>
          <label className={styles.maker}>制作人
            <span className={card.field}>
              <select aria-label="制作人" disabled={disabled} value={maker}
                onChange={e => change({ assignees: { ...draft.assignees, [job.id]: e.target.value as Maker } })}>
                {!available && <option disabled value={maker}>{makerName(maker)} · 不可用</option>}
                {project.team.map(({ agent: id }) => (
                  <option key={id} value={id}>{agents[id]}{id === agent ? ' · 提案人' : ''}</option>
                ))}
                {project.team.length > 1 && <option value="crew">剧组协作 · {agents[project.team[0].agent]}</option>}
              </select>
              <CaretDown size={12} />
            </span>
          </label>
          {!available && <small>原制作人已不在班底中，请重新选择。</small>}
          {proposal.relatedCrewId && maker === 'crew' && <small>确认后由主创协调在制任务。</small>}
          <div className={card.actions}>
            <button type="button" className={card.secondary} disabled={disabled || !member(agent)} aria-pressed={selected} onClick={follow}
              title={member(agent) ? '就这份方案继续提问或修改' : '提案人已离开班底'}>
              继续讨论
            </button>
            <button type="button" className="dd-primary" disabled={disabled || !available} onClick={approve}>
              <Check size={13} />同意并制作
            </button>
          </div>
        </>
      )}
    </section>
  );
}
