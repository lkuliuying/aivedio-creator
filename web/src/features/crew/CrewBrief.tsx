import { useRef, useState, type ReactNode } from 'react';
import { CaretDown, CaretRight, ChatsCircle, Check } from '@phosphor-icons/react';
import type { CrewAction, CrewDecision, CrewKind, CrewPhase, CrewStep } from '../../../../shared/crew.ts';
import { blockedSteps } from '../../../../shared/crew.ts';
import type { AgentId, Job, Project } from '../../../../shared/desktop.ts';
import { agents, states } from '../../director/model.ts';
import { when } from '../../director/ui.tsx';
import { Markdown } from '../../ui/Markdown/Markdown.tsx';
import card from '../notebook/ActionCard.module.css';
import { directionTime } from '../notebook/direction.ts';
import { activeCrew, briefExcerpt, crewTarget, type CrewJob } from './dispatch.ts';
import styles from './Crew.module.css';

export type CrewActions = {
  openCrew: (job: Job) => void;
  crewAction: (job: Job, action: CrewAction) => Promise<Project | undefined>;
  cancel: (job: Job) => Promise<void>;
};

const phases: Record<CrewPhase, string> = {
  plan: '安排分工', discuss: '讨论方向', direct: '确定方案', produce: '制作镜头与声音', review: '审片', publish: '整理回片',
};
const steps: Record<CrewKind, string> = {
  plan: '分工', discuss: '讨论', direct: '主创安排', picture: '画面', sound: '声音',
  review: '审片', note: '导演插话', decision: '导演决定',
};
const notes = {
  queued: '已记录', running: '已转交主创', done: '已处理',
  error: '判断受阻', cancelled: '已取消', interrupted: '待重试',
};

function Decision({ decision, decide, busy, origin, actions }: {
  decision: CrewDecision;
  decide: (text: string) => void;
  busy: boolean;
  origin: ReactNode;
  actions: ReactNode;
}) {
  const [choice, select] = useState<number>();
  const [text, write] = useState('');
  const answer = choice == null ? text.trim() : decision.options[choice];
  return (
    <section className={card.card} aria-label="待拍板">
      <div className={card.heading}>
        <span className={card.badge}>{decision.kind === 'creative' ? '待导演拍板' : '请导演确认'}</span>
        {origin}
      </div>
      <p className={styles.prompt}>{decision.question}</p>
      {decision.options.map((option, index) => (
        <button type="button" key={index} className={styles.option} aria-pressed={choice === index}
          disabled={busy} onClick={() => select(index)}>
          <span>{String.fromCharCode(65 + index)}.</span><span>{option}</span>
        </button>
      ))}
      {decision.recommendation && <p className={styles.recommend}>主创建议 · {decision.recommendation}</p>}
      {decision.kind === 'creative'
        ? <textarea className={styles.custom} rows={1} aria-label="我的处理方式" value={text} disabled={busy}
            placeholder="也可写下你的处理方式…"
            onFocus={() => select(undefined)} onChange={e => { select(undefined); write(e.target.value); }} />
        : <small>如需修改，请向主创插话。</small>}
      <div className={card.actions}>
        {actions}
        <button className="dd-primary" type="button" disabled={busy || !answer}
          onClick={() => decide(answer)}><Check size={13} />确认决定</button>
      </div>
    </section>
  );
}

function Materials({ project, step }: { project: Project; step: CrewStep }) {
  const media = (path: string) => window.studio!.media(project.id, path);
  const movie = step.reviewPath ?? step.version?.path;
  return (
    <>
      {movie && (
        <figure>
          <figcaption>{step.reviewPath ? '审片预览 · 含混音' : '中间画面'} · r{step.revision}</figcaption>
          <video controls preload="metadata" poster={step.version?.poster && media(step.version.poster)} src={media(movie)} />
        </figure>
      )}
      {step.assets?.filter(asset => asset.path !== movie).map(asset => {
        const track = step.tracks?.find(t => t.assetId === asset.id);
        return (
          <figure key={asset.id}>
            <figcaption>{asset.name}{track && ` · ${track.start}s · ${track.muted ? '静音' : Math.round(track.gain * 100) + '%'}`}</figcaption>
            {asset.type === 'audio' ? <audio preload="none" controls src={media(asset.path)} />
              : asset.type === 'video' ? <video controls preload="none" src={media(asset.path)} />
                : <img src={media(asset.path)} loading="lazy" alt={asset.name} />}
          </figure>
        );
      })}
      {step.attachments?.map(file => file.type === 'image'
        ? <img key={file.id} src={media(file.path)} alt={file.name} loading="lazy" />
        : <small key={file.id}>{file.name}</small>)}
    </>
  );
}

function Discussion({ project, job, open, toggle }: {
  project: Project; job: CrewJob; open: boolean; toggle: () => void;
}) {
  const list = job.crew.steps;
  if (!list.length) return null;
  return (
    <section className={styles.thread}>
      <button type="button" aria-label={open ? '收起剧组讨论' : '查看剧组讨论'} aria-expanded={open}
        onClick={toggle}>
        <span>剧组讨论 · {list.length} 条记录{activeCrew(job) && job.crew.decision?.kind === 'creative' && ' · 发现创意分歧'}</span>
        <CaretRight size={12} />
      </button>
      {open && list.map(step => (
        <section key={step.id} className={styles.step}>
          <div className={styles.byline}>
            <strong>{steps[step.kind]}</strong>{step.agent && agents[step.agent]}<code>r{step.revision}</code>
            <small>{step.kind === 'note' ? notes[step.status] : states[step.status]}</small>
          </div>
          {step.instruction && step.instruction !== job.prompt && <p>{step.instruction}</p>}
          {step.reply && <Markdown content={step.reply} />}
          <Materials project={project} step={step} />
        </section>
      ))}
    </section>
  );
}

function Resume({ job, project, busy, retry }: {
  job: CrewJob; project: Project; busy: boolean; retry: (agent?: AgentId) => void;
}) {
  const [agent, assign] = useState<AgentId>();
  const affected = blockedSteps(job.crew);
  const failed = affected.find(step => step.id === job.crew.failedStep) ?? affected[0];
  const choices = failed && ['picture', 'sound', 'review', 'discuss'].includes(failed.kind)
    ? job.crew.team.filter(member => member.agent !== failed.agent && project.team.some(t => t.agent === member.agent)) : [];
  const next = choices.find(member => member.agent === agent)?.agent;
  return (
    <div className={styles.resume}>
      {failed && <p>{steps[failed.kind]}{failed.agent ? ' · ' + agents[failed.agent] : ''} 受阻</p>}
      {job.message && <p>{job.message}</p>}
      <div className={card.actions}>
        {!!choices.length && (
          <span className={card.field}>
            <select aria-label="改派成员" value={next ?? ''} disabled={busy}
              onChange={e => assign(e.target.value as AgentId)}>
              <option value="">原成员</option>
              {choices.map(member => <option key={member.agent} value={member.agent}>{agents[member.agent]}</option>)}
            </select>
            <CaretDown size={12} />
          </span>
        )}
        <button className="dd-primary" type="button" disabled={busy} onClick={() => retry(next)}>
          {next ? '改派并重试' : '重试'}
        </button>
      </div>
    </div>
  );
}

export function CrewBrief({
  project, job, crewAction, openCrew, cancel, reply,
}: CrewActions & { project: Project; job: CrewJob; reply: () => void }) {
  const { crew } = job;
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [open, setOpen] = useState(false);
  const pending = useRef(false);
  const stop = useRef(false);
  const active = activeCrew(job);
  const source = project.versions.find(v => v.id === job.base);
  const target = crewTarget(project, job);
  const note = crew.steps.findLast(step => step.kind === 'note');
  const reviewer = crew.steps.findLast(step => step.kind === 'review' && step.status === 'done')?.agent;
  const decision = active ? crew.decision : undefined;
  const retry = job.status === 'error' || job.status === 'interrupted';
  const summaryInThread = crew.steps.some(step => step.reply?.includes(crew.summary));
  const showSummary = open ? !summaryInThread : !(decision && summaryInThread) && crew.summary !== note?.reply;

  async function act(action: CrewAction) {
    if (pending.current || stop.current) return;
    pending.current = true;
    setBusy(true);
    try { await crewAction(job, action); }
    finally { pending.current = false; setBusy(false); }
  }
  async function stopNow() {
    if (stop.current) return;
    stop.current = true;
    setStopping(true);
    try { await cancel(job); }
    finally { stop.current = false; setStopping(false); }
  }

  const version = source?.label ?? (job.base ? '原版本不可用' : '分镜规划');
  const shot = target?.index ? String(target.index).padStart(2, '0') + ' ' : '';
  const origin = (
    <button type="button" className={styles.origin} title={version + ' · ' + when(job.created)} onClick={() => openCrew(job)}>
      <span>{target ? shot + target.title : version}</span>
      {target && <time>· {directionTime(target).short}</time>}
    </button>
  );
  const actions = (
    <>
      {active && <button type="button" className={styles.reply} aria-label="向主创插话" title="向主创插话"
        disabled={stopping} onClick={reply}><ChatsCircle size={14} />插话</button>}
      <button type="button" className={card.secondary} aria-label="叫停本次协作" disabled={stopping} onClick={() => void stopNow()}>
        {stopping ? '正在停止' : '叫停协作'}
      </button>
    </>
  );
  return (
    <section className={`dd-crew ${styles.brief}`} data-job={job.id} aria-label="主创简报">
      {!decision && <div className={styles.byline}>
        <strong>{job.agent && agents[job.agent]}</strong>
        {origin}
        <small>{stopping ? '正在停止' : active ? phases[crew.phase] : states[job.status]}</small>
      </div>}
      <Discussion project={project} job={job} open={open} toggle={() => setOpen(!open)} />
      {reviewer && reviewer !== job.agent && <small>{agents[reviewer]} 审片</small>}
      {job.status === 'cancelled' ? <p>本次协作已叫停，讨论和已完成的素材仍可查看。</p>
        : showSummary && crew.summary && <Markdown content={open ? crew.summary : briefExcerpt(crew.summary)} />}
      {!open && note && (
        <div className={styles.latest}>
          <small>导演插话 · {notes[note.status]}</small>
          <p>{note.instruction}</p>
          {note.reply && <Markdown content={briefExcerpt(note.reply)} />}
        </div>
      )}
      {decision && (
        <Decision key={decision.id} decision={decision} origin={origin} actions={actions}
          busy={busy || stopping || job.status !== 'waiting'}
          decide={text => void act({ type: 'decide', decisionId: decision.id, text })} />
      )}
      {retry && <Resume key={crew.failedStep} project={project} job={job} busy={busy || stopping}
        retry={agent => void act({ type: 'retry', agent })} />}
      {!decision && (active || job.status === 'error') && <div className={card.actions}>{actions}</div>}
    </section>
  );
}
