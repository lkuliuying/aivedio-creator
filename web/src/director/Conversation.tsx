import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { Menu } from '@base-ui/react/menu';
import { AnimatePresence, motion } from 'motion/react';
import {
  Aperture, ArrowRight, ArrowUp, ArrowUpRight, Camera, CaretDown, CaretRight, ChatCircle, Check, ClockCounterClockwise,
  Columns, DotsThree, DownloadSimple, Eye, FileAudio, FileText, FileVideo, FilmSlate, FolderOpen, FrameCorners,
  Plus, Selection, Trash, VideoCamera, Waveform, X,
} from '@phosphor-icons/react';
import {
  EFFORT_LABELS,
  MAX_ATTACHMENTS,
  type AgentInfo,
  type AppSettings,
  type AttachmentRef,
  type AttachmentType,
  type Job,
  type Mark,
  type Project,
  type Shot,
  type Version,
} from '../../../shared/desktop.ts';
import { approvalIntent } from '../../../shared/proposals.ts';
import { CrewBrief, type CrewActions } from '../features/crew/CrewBrief.tsx';
import { chooseMode, crewTarget, groupDispatches, proposalTarget, recipients, submitShortcut, workAction, type Action } from '../features/crew/dispatch.ts';
import crewStyles from '../features/crew/Crew.module.css';
import { directionRange, directionTime, removeAttachment, type DirectionTarget, type Draft } from '../features/notebook/direction.ts';
import styles from '../features/notebook/Conversation.module.css';
import { RecipientPicker, SaveState, WorkModes, type TeamActions } from '../features/notebook/ComposerControls.tsx';
import { makerFor, makerName, proposalName, proposalScope, ProposalActions, shortName } from '../features/notebook/ProposalActions.tsx';
import type { ComposerPreferences } from '../features/notebook/preferences.ts';
import { timecode } from '../features/player/timeScale.ts';
import { INLINE_REVEAL_VARIANTS } from '../lib/motion.ts';
import { useShortcuts } from '../lib/shortcuts.ts';
import menu from '../ui/ContextMenu/ContextMenu.module.css';
import { Markdown } from '../ui/Markdown/Markdown.tsx';
import { Popover } from '../ui/Popover/Popover.tsx';
import { DirectorNote } from './DirectorNote.tsx';
import { agents, currentShot, jobLabel, running, stamp, states } from './model.ts';
import { Dialog, DialogCloseButton, IconButton, time, when } from './ui.tsx';

export type { Draft, Pending } from '../features/notebook/direction.ts';

type Props = CrewActions & ComposerPreferences & TeamActions & {
  project: Project;
  version?: Version;
  shot?: Shot;
  position: number;
  board?: boolean;
  activeMarkId?: string;
  marksOpen?: boolean;
  onMarksChange?: (open: boolean) => void;
  target: DirectionTarget;
  onClearRange: () => void;
  onCompare: (base: Version, candidate: Version) => void;
  draft: Draft;
  change: (fields: Partial<Draft>) => void;
  settings: AppSettings;
  agentList: AgentInfo[];
  checkingAgents?: boolean;
  busy: boolean;
  staging?: boolean;
  submit: (kind: Action | { approve: string }) => void;
  focusJob?: Job;
  goTo: (mark: Mark) => void;
  deleteMark?: (id: string) => void;
  resume: (job: Job) => void;
  watch: (version: Version) => void;
  onPickAttachments: () => Promise<void>;
  onStageFiles: (files: File[]) => Promise<void>;
  onSnapshotFrame?: () => Promise<void>;
  onRetryDetect?: () => void;
};

export function ConversationTools({
  project, draft, change, onOpenDir, onExportChat,
}: Pick<Props, 'project' | 'draft' | 'change'> & { onOpenDir: () => void; onExportChat: () => void }) {
  const hasJobs = project.jobs.some(job => job.agent);
  const route = recipients(project, draft);
  return (
    <Menu.Root>
      <Menu.Trigger className="dd-icon" aria-label="对话操作" title="对话操作"><DotsThree size={20} weight="bold" /></Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4} style={{ zIndex: 80 }}>
          <Menu.Popup className={menu.popup}>
            <Menu.Item className={menu.item} disabled={!route.session && !route.reply && !route.stale && !hasJobs}
              onClick={() => change({ session: undefined, fresh: true, replyTo: null, proposalId: undefined, approvalTarget: undefined })}>
              <ChatCircle />新对话
            </Menu.Item>
            <Menu.Item className={menu.item} onClick={onOpenDir}><FolderOpen />打开记录目录</Menu.Item>
            <Menu.Item className={menu.item} disabled={!hasJobs} onClick={onExportChat}>
              <DownloadSimple />导出对话为 Markdown
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentIcon({ type }: { type: AttachmentType }) {
  if (type === 'audio') return <FileAudio size={14} />;
  if (type === 'video') return <FileVideo size={14} />;
  return <FileText size={14} />;
}

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });
const shortTime = (value: number) => time(value).replace(/\.00$/, '');
const two = (value: number) => String(value).padStart(2, '0');

function ShotGuide({ shot }: { shot: Shot }) {
  const rows = [
    { label: '构图', Icon: FrameCorners, value: shot.composition },
    { label: '运镜', Icon: VideoCamera, value: shot.camera },
    { label: '声音', Icon: Waveform, value: shot.sound },
  ].filter(row => row.value);
  if (!rows.length && !shot.description) return null;
  return (
    <section className={styles.guide}>
      <h3>镜头说明<time>{shortTime(shot.start)} – {shortTime(shot.end)}</time></h3>
      {rows.map(({ label, Icon, value }) => (
        <div key={label}><Icon size={17} /><span>{label}</span><p>{value}</p></div>
      ))}
      {!rows.length && <p>{shot.description}</p>}
    </section>
  );
}

function Notebook({
  project, version, shot, position, board, marksOpen, onMarksChange, activeMarkId, goTo, deleteMark,
}: Pick<Props, 'project' | 'version' | 'shot' | 'position' | 'board' | 'marksOpen' | 'onMarksChange' | 'activeMarkId' | 'goTo' | 'deleteMark'>) {
  const { label } = useShortcuts();
  const markHint = label('mark') ? `按 ${label('mark')} ` : '使用框选工具';
  const marks = project.marks.filter(mark => mark.versionId === version?.id);
  const active = marks.find(m => m.id === activeMarkId);
  const note = active ?? marks.findLast(m => !shot || (m.time >= shot.start && m.time < shot.end));
  const { index, shot: subject } = currentShot(project, version, note?.time ?? position);
  const openMark = (mark: Mark) => {
    onMarksChange?.(false);
    goTo(mark);
  };
  if (marksOpen) {
    return (
      <section className={`dd-marks ${styles.list}`} aria-label="作品批注">
        {!project.marks.length && <p>在时间轴上定位，{markHint}标出想修改的画面。</p>}
        {project.marks.map(mark => {
          const source = project.versions.find(v => v.id === mark.versionId);
          return (
            <div key={mark.id} className={styles.row}>
              <button
                type="button" className={styles.jump} aria-current={mark.id === activeMarkId}
                disabled={!source} onClick={() => openMark(mark)}
              >
                <span className={styles.byline}>
                  <time>{timecode(mark.time, source?.fps)}</time>
                  <span>{source?.label ?? '原版本已移除'}</span>
                </span>
                <span>{mark.text}</span>
              </button>
              {deleteMark && <IconButton title="删除批注" onClick={() => deleteMark(mark.id)}><Trash /></IconButton>}
            </div>
          );
        })}
      </section>
    );
  }
  const heading = { title: subject?.title ?? project.title, index: index + 1, scale: subject?.scale };
  return (
    <>
      {note ? (
        <div className="dd-marks">
          <button type="button" className={styles.pin} aria-current={!!active}
            title="回到批注帧并显示框选" onClick={() => openMark(note)}>
            <DirectorNote {...heading} jumpable label={`批注 ${two(marks.indexOf(note) + 1)}`}
              time={timecode(note.time, version?.fps)} text={note.text} />
          </button>
        </div>
      ) : (
        <DirectorNote {...heading} time={(subject || version) && timecode(position, version?.fps)}
          label={subject ? '分镜' : '创作简报'}
          text={subject?.description || project.brief || (version
            ? markHint + '标出想调整的画面，写下第一条批注。'
            : '想让观众记住哪个画面？写下第一幕，和团队聊聊。')}
        />
      )}
      {board && shot && (note || shot.composition || shot.camera || shot.sound) && <ShotGuide shot={shot} />}
    </>
  );
}

function ReturnPreview({
  project, version, watch, onCompare, candidate, job,
}: Pick<Props, 'project' | 'version' | 'watch' | 'onCompare'> & { candidate: Version; job: Job }) {
  const base = project.versions.find(v => v.id === (candidate.parent ?? job.base) && v.id !== candidate.id);
  const pair = base ? [base, candidate] : [candidate];
  // Both stills come from the same review around the handoff time. A general
  // version poster can be from an entirely different shot.
  const review = job.crew?.steps.findLast(step =>
    step.kind === 'review' && step.status === 'done' && step.inputs?.includes(candidate.jobId ?? ''))?.reviewPath;
  const posterFor = (item: Version) => review?.endsWith('/review.mp4')
    ? review.slice(0, -'review.mp4'.length) + 'attachments/crew/' + (item === base ? 'base-frames' : 'frames') + '/01.jpg'
    : item.poster;
  const format = stamp(candidate);
  return (
    <details className={styles.step}>
      <summary>
        <FilmSlate size={14} />
        <span>已生成预览稿{format && ' · ' + format}</span>
        <CaretRight size={12} />
      </summary>
      <section className={styles.review}>
        <div className={styles.pair}>
          {pair.map(item => (
            <button key={item.id} type="button" aria-current={version?.id === item.id}
              aria-label={item === candidate ? '查看交回版本' : '查看原版本'} title={item.label} onClick={() => watch(item)}>
              <span className={styles.poster}>
                {posterFor(item) ? <img src={window.studio!.media(project.id, posterFor(item)!)} alt="" loading="lazy" /> : <FilmSlate size={24} />}
                {base && <b>{item === base ? 'A' : 'B'}</b>}
              </span>
              <span className={styles.version}>
                <span>{item.label}</span>
                {version?.id === item.id ? <em><Eye size={14} />预览中</em> : <em>查看</em>}
              </span>
            </button>
          ))}
        </div>
        {base && (
          <button type="button" className={styles.compare} onClick={() => onCompare(base, candidate)}>
            <Columns size={17} />A/B 对照播放
          </button>
        )}
        {candidate.note && (job.crew || job.reply) && candidate.note !== job.reply && <Markdown content={candidate.note} />}
      </section>
    </details>
  );
}

function DirectionBar({ target, draft, change, onClearRange }: Pick<Props, 'target' | 'draft' | 'change' | 'onClearRange'>) {
  const { index, title, versionLabel, kind } = target;
  const disabled = directionRange(target, draft).time == null;
  const subject = index ? two(index) + ' ' + title : title;
  const range = directionTime(target);
  const description = `本次交办 · ${subject} · ${range.full} · ${versionLabel}`;
  function clear() {
    if (kind === 'mark') change({ marker: undefined });
    else if (kind === 'loop') onClearRange();
    else if (kind === 'snapshot') change({ snapshotMeta: undefined });
    else change({ omitTarget: true });
  }
  if (disabled) {
    return <button type="button" className={styles.restore} onClick={() => change({ omitTarget: false })}>
      <Selection size={15} />恢复交办范围
    </button>;
  }
  return (
    <div className={styles.scope} aria-label={description} title={description}>
      <span>{kind === 'mark' ? '批注' : kind === 'snapshot' ? '截帧' : '针对'}</span>
      <strong>{subject}</strong>
      <time>({kind === 'loop' || (kind === 'mark' && target.end != null) ? range.short : timecode(target.time, target.fps)})</time>
      <IconButton title={kind === 'mark' ? '取消标记' : '取消当前交办范围'} onClick={clear}><X size={13} /></IconButton>
    </div>
  );
}

export function Conversation({
  project: p,
  version,
  shot,
  position,
  board,
  activeMarkId,
  marksOpen,
  onMarksChange,
  target,
  onClearRange,
  onCompare,
  draft,
  change,
  settings,
  pendingPreferences,
  savePreferences,
  agentList,
  checkingAgents = false,
  busy,
  staging = false,
  submit,
  openCrew,
  crewAction,
  focusJob,
  goTo,
  deleteMark,
  resume,
  watch,
  cancel,
  onPickAttachments,
  onStageFiles,
  onSnapshotFrame,
  onRetryDetect,
  onAddMember,
  onOpenTeam,
}: Props) {
  const feed = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const shortcutsFor = useShortcuts();
  const { label, hint } = shortcutsFor;
  const input = useRef<HTMLTextAreaElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<AttachmentRef>();
  const [capturing, setCapturing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const jobs = groupDispatches(p.jobs);
  const last = jobs.at(-1)?.at(-1);
  const route = recipients(p, draft);
  const { mode, session, reply } = route;
  const replyTarget = reply && crewTarget(p, reply);
  const action = workAction(p, draft);
  const updating = new Set(p.jobs.filter(running).map(j => j.proposal?.previousId));
  const pending = p.jobs.filter(j => j.status === 'done' && j.proposal?.status === 'pending' && j.agent && j.reply?.trim()
    && !updating.has(j.id));
  const intent = action === 'chat' && !draft.replyTo && approvalIntent(draft.text);
  const selected = proposalTarget(p, draft, target);
  const maker = selected && makerFor(selected, draft);
  const staleProposal = !!draft.proposalId && !selected;
  const ambiguous = !!intent && !selected;
  const independent = () => change({ fresh: true, proposalId: undefined, approvalTarget: undefined, session: undefined, replyTo: null });

  const subject = shot ? '「' + shot.title + '」' : '这一镜';
  const blocked = busy || staging || capturing;
  const canAddMore = draft.attachments.length < MAX_ATTACHMENTS && !blocked;
  const media = (ref: string) => window.studio!.media(p.id, ref);
  const directLight = p.sample === 'mist' && version && version.id === p.versions[0]?.id && shot?.id === '4' && action === 'chat';
  const starters = directLight ? [
    ['她抬头时', '她抬头时，让灯塔亮起来，就当是海给她的回信。我们讨论一下这一镜的节奏。'],
    ['等她转身以后', '等她转身以后，灯塔才亮起来。怎样让观众感到她错过了这封回信？'],
  ] : version ? [
    ['试另一种拍法', '保留' + subject + '的主体和时长，试一种不同的构图和运镜。'],
    ['调整动作节奏', '调整' + subject + '的动作节奏，保留原声和切镜时间。'],
  ] : [
    ['讨论故事方向', '围绕这部作品的创意，提出两个情绪明显不同的故事方向。'],
    ['试做有声样片', '选择最能体现故事氛围的一幕，先做一段有声样片。'],
  ];

  useEffect(() => {
    if (feed.current) feed.current.scrollTop = 0;
  }, [activeMarkId, marksOpen, board, p.marks.length, version?.id]);
  useEffect(() => {
    if (last && following.current && !marksOpen && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [last?.id, last?.status, last?.crew?.steps.length, last?.crew?.decision?.id]);
  function locate(id: string) {
    const row = Array.from(feed.current?.querySelectorAll<HTMLElement>('article[data-job]') ?? [])
      .find(node => node.dataset.job === id);
    (row?.querySelector('.dd-crew,[data-proposal]') ?? row)?.scrollIntoView({ block: 'center' });
  }
  useEffect(() => { if (focusJob) locate(focusJob.id); }, [focusJob]);
  useEffect(() => {
    if (!marksOpen || !activeMarkId) return;
    feed.current?.querySelector('.dd-marks [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeMarkId, marksOpen]);
  useEffect(() => { if (draft.marker || draft.session) input.current?.focus(); }, [draft.marker, draft.session]);

  async function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!canAddMore) return;
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (!files.length) return;
    e.preventDefault();
    await onStageFiles(files);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = canAddMore ? 'copy' : 'none';
    if (!dragOver) setDragOver(true);
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    setDragOver(false);
    if (!canAddMore) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length) await onStageFiles(files);
  }

  async function handleSnapshot() {
    if (!onSnapshotFrame || !canAddMore || capturing) return;
    setCapturing(true);
    try {
      await onSnapshotFrame();
    } finally {
      setCapturing(false);
    }
  }

  const send = draft.replyTo ? '发送插话' : action === 'make' ? '开始制作'
    : selected && intent ? intent === 'amend' ? '确认并调整' : '同意并制作' : '发送讨论';
  const status = route.stale ? '本次协作已结束或受阻' : staleProposal ? '方案已更新或已确认'
    : reply ? draft.marker ? '请先保存批注' : '仅发送给本次协作的主创'
      : !route.canChat && !route.canMake ? '请至少选择两名比稿成员'
        : ambiguous ? pending.length ? '选择后再发送，尚未授权制作' : '没有匹配的待确认方案'
          : intent === 'amend' ? '若改变创意方向，将再次请你确认'
            : intent && maker ? '仅授权 ' + makerName(maker) + ' 制作这份方案'
              : action === 'make' ? mode === 'parallel' ? '每位成员各制作一版' : '发送后直接开始制作'
                : mode === 'parallel' ? '各自提案，选定后再制作' : '先出方案，等你同意后再制作';
  const shortcut = draft.marker ? label('save-mark') : label('send');
  const showDirection = (draft.marker || (!draft.replyTo && !selected)) &&
    (target.versionId || target.index || target.kind !== 'position');
  const canSend = !blocked && !pendingPreferences && !!draft.text.trim() && !staleProposal && !(reply && draft.marker)
    && (action === 'chat' ? route.canChat : route.canMake);
  function follow(job: Job) {
    if (!job.agent || !job.proposal) return;
    const mode = job.proposal.route === 'crew' && p.team[0]?.agent === job.agent ? 'crew' : 'single';
    if (p.workMode === 'make') savePreferences({ workMode: 'discuss' });
    change({ ...chooseMode(p, mode, [job.agent]), session: job.session, proposalId: job.id });
    setChoosing(false);
    input.current?.focus();
  }
  function dispatch(kind: Action) {
    if (blocked || !draft.text.trim()) return;
    if (kind !== 'save' && !canSend) return;
    if (kind === 'chat' && ambiguous && pending.length) { setChoosing(true); return; }
    following.current = true;
    submit(kind);
  }

  return (
    <>
      <div className={`dd-feed ${styles.feed}`} ref={feed}
        onScroll={({ currentTarget: el }) => { following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
        <Notebook project={p} {...{ version, shot, position, board, marksOpen, onMarksChange, activeMarkId, goTo, deleteMark }} />
        {!marksOpen && !jobs.length && (!board || !shot) && (
          <div className={styles.intent}>
            {p.brief && (shot || p.marks.length > 0) && <><h3><Aperture size={14} />创作简报</h3><p>{p.brief}</p></>}
            {!draft.text && !draft.marker && (
              <section className="dd-starters">
                <small>{directLight ? '你想让灯塔什么时候亮？' : version ? '针对 ' + subject + ' 的快捷指令' : '从这里开始'}</small>
                {starters.map(([label, text]) => (
                  <button key={label} onClick={() => { change({ text }); input.current?.focus(); }}>
                    <span>{label}</span>
                    <ArrowRight size={14} />
                  </button>
                ))}
              </section>
            )}
          </div>
        )}

        {jobs.flatMap(group => group.map((j, index) => {
          const candidate = p.versions.find((v) => v.id === j.versionId || v.jobId === j.id);
          const source = j.approvedProposalId && p.jobs.find(original => original.id === j.approvedProposalId);
          const previous = j.proposal?.previousId && p.jobs.find(original => original.id === j.proposal?.previousId);
          const attachments = j.attachments?.filter(file => !(previous && previous.attachments?.some(old => old.path === file.path)));
          const proposal = j.proposal && j.status === 'done';
          const model = [j.model, j.effort && EFFORT_LABELS[j.effort]].filter(Boolean).join(' ');
          const meta = [!proposal && j.agent && shortName(j.agent), model].filter(Boolean).join(' · ');
          const base = p.versions.find(v => v.id === j.base);
          const replyText = j.reply || candidate?.note || j.message || (running(j) ? '正在等待成员接单并读取工程…' : '');
          return (
            <article className="dd-message" key={j.id} data-job={j.id} hidden={marksOpen}>
              {!index && <div className="dd-user-turn">
                {group.length > 1 && <small>并行比稿 · {group.map(job => job.agent && agents[job.agent]).join('、')}</small>}
                {source ? <button type="button" className={styles.trace} onClick={() => locate(source.id)}>
                  已确认 {source.agent && agents[source.agent]} · {proposalName(p, source)}<ArrowUpRight />
                </button> : <p className="dd-request" title={when(j.created)}>{j.prompt}</p>}
                {!source && !!attachments?.length && (
                  <div className="dd-att-list">
                    {attachments.map((att) =>
                      att.type === 'image' ? (
                        <button
                          key={att.id}
                          type="button"
                          className="dd-att-thumb"
                          title={`放大查看 ${att.name}（${formatBytes(att.size)}）`}
                          onClick={() => setLightbox(att)}
                        >
                          <img src={media(att.path)} alt={att.name} loading="lazy" />
                          <span>{att.name}</span>
                        </button>
                      ) : (
                        <span key={att.id} className="dd-att-chip" title={`${att.name} · ${formatBytes(att.size)}`}>
                          <AttachmentIcon type={att.type} />
                          <b>{att.name}</b>
                          <small>{formatBytes(att.size)}</small>
                        </span>
                      ),
                    )}
                  </div>
                )}
              </div>}

              <div className={'dd-assistant-turn ' + j.status}>
                {j.crew ? (
                  <CrewBrief project={p} job={{ ...j, crew: j.crew }} {...{ cancel, crewAction, openCrew }}
                    reply={() => { change({ replyTo: j.id, proposalId: undefined, approvalTarget: undefined }); input.current?.focus(); }} />
                ) : !proposal && (
                  <details className={styles.step}>
                    <summary>
                      {j.status === 'done' ? <Check size={14} weight="bold" /> : <span className={'dd-step-dot ' + j.status} />}
                      <span>{jobLabel(j)} · {states[j.status]}</span>
                      <CaretRight size={12} />
                    </summary>
                    <div className={styles.stepInfo}>
                      <span>提交于 {when(j.created)}</span>
                      {base && <span>基于 {base.label}</span>}
                      {attachments?.length ? <span>参考附件 {attachments.length} 个</span> : null}
                      {j.message && j.message !== replyText && <span>{j.message}</span>}
                    </div>
                  </details>
                )}
                {candidate && <ReturnPreview project={p} version={version} candidate={candidate}
                  job={j} watch={watch} onCompare={onCompare} />}
                {!j.crew && !proposal && replyText && (
                  <div className="dd-reply-body">
                    {j.reply || candidate?.note ? <Markdown content={replyText} /> : <p className="dd-step-msg">{replyText}</p>}
                  </div>
                )}
                {proposal && (
                  <ProposalActions job={j} project={p} draft={draft} disabled={blocked || !!pendingPreferences}
                    change={change} follow={() => follow(j)} locate={locate}
                    approve={() => {
                      following.current = true;
                      submit({ approve: j.id });
                    }} />
                )}
                {(!j.crew || j.status === 'cancelled') && <div className="dd-turn-actions">
                  {meta && <span title={meta}>{meta}</span>}
                  <time title={when(j.created)}>{clock.format(j.created)}</time>
                  {!proposal && (running(j) ? (
                    <button className="dd-text" onClick={() => cancel(j)}>取消任务</button>
                  ) : (
                    <button className="dd-text" onClick={() => { resume(j); input.current?.focus(); }}>
                      <ClockCounterClockwise />{j.status === 'done' ? '接着聊' : '重新编辑'}
                    </button>
                  ))}
                </div>}
              </div>
            </article>
          );
        }))}
      </div>

      <div className={`dd-compose ${styles.compose}`}>
        <div
          ref={composer}
          className={`dd-input ${styles.input} ${dragOver ? styles.drag : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
          onDrop={(e) => void handleDrop(e)}
        >
          <AnimatePresence initial={false}>
            {(showDirection || pendingPreferences) && (
              <motion.div key="direction" className={styles.location} variants={INLINE_REVEAL_VARIANTS}
                initial="hidden" animate="visible" exit="exit">
                {showDirection && <DirectionBar {...{ target, draft, change, onClearRange }} />}
                {pendingPreferences ? <SaveState {...{ pendingPreferences, savePreferences }} /> :
                  shortcut && <kbd title={draft.marker ? '保存批注' : send}>{shortcut}</kbd>}
              </motion.div>
            )}
          </AnimatePresence>
          {reply && (
            <div className={crewStyles.to}>
              <button type="button" title={reply.prompt} onClick={() => openCrew(reply)}>
                <ChatCircle size={15} />
                <span>插话给 {reply.agent && agents[reply.agent]} · {replyTarget && replyTarget.versionLabel + ' · ' + directionTime(replyTarget).short + ' · '}{reply.prompt}</span>
              </button>
              <IconButton title="退出插话" onClick={independent}><X /></IconButton>
            </div>
          )}
          {(route.stale || staleProposal) && (
            <button type="button" className={styles.restore} onClick={independent}>
              {route.stale ? '本次协作已结束或受阻 · 退出插话' : '原方案已失效 · 退出讨论'}
            </button>
          )}
          {selected && (
            <div className={styles.anchor}>
              <button type="button" title={selected.prompt} onClick={() => locate(selected.id)}>
                <ChatCircle size={15} />
                <span className={styles.context}>
                  <b>{shortName(selected.agent)} · {proposalName(p, selected)}</b>
                  <small>{intent && maker ? status : proposalScope(p, selected)}</small>
                </span>
              </button>
              <button type="button" onClick={independent}>另行讨论</button>
            </div>
          )}
          {!selected && !staleProposal && !draft.replyTo && action === 'chat' && pending.length > 0 && (!draft.fresh || ambiguous) && (
            <div className={styles.anchor}>
              <Popover anchor={composer} open={choosing} onOpenChange={setChoosing} side="top" align="start"
                ariaLabel="待确认方案" className={styles.proposals}
                trigger={<button type="button" aria-label="选择方案"><ChatCircle size={15} />
                  <span>{ambiguous ? '请先选择要确认的方案' : '选择方案继续讨论 · ' + pending.length}</span><CaretDown size={12} />
                </button>}>
                <div className={styles.choices}>
                  {pending.slice().reverse().map(job => (
                    <button type="button" key={job.id} onClick={() => follow(job)}>
                      <strong>{job.agent && agents[job.agent]} · {proposalName(p, job)}</strong>
                      <small>{proposalScope(p, job)}</small>
                      <span>{(job.reply || job.prompt).replace(/(^|\n)#{1,6}\s+|\*\*|`/g, '')}</span>
                    </button>
                  ))}
                </div>
              </Popover>
              {!ambiguous && <button type="button" onClick={independent}>另行讨论</button>}
            </div>
          )}

          {draft.attachments.length > 0 && (
            <div className="dd-att-strip" aria-label="待发送附件">
              {draft.attachments.map((att) => (
                <div key={att.id} className={'dd-att-pending ' + att.type}>
                  {att.type === 'image' ? (
                    <button
                      type="button"
                      className="dd-att-pending-preview"
                      title={`预览 ${att.name}`}
                      onClick={() => setLightbox(att)}
                    >
                      <img src={media(att.path)} alt={att.name} />
                    </button>
                  ) : (
                    <span className="dd-att-pending-icon"><AttachmentIcon type={att.type} /></span>
                  )}
                  <span className="dd-att-pending-name" title={`${att.name} · ${formatBytes(att.size)}`}>{att.name}</span>
                  <button
                    type="button"
                    className="dd-att-remove"
                    aria-label={`移除附件 ${att.name}`}
                    title="移除附件"
                    onClick={() => change(removeAttachment(draft, att.id))}
                  >
                    <X size={11} weight="bold" />
                  </button>
                </div>
              ))}
              <span className="dd-att-count">{draft.attachments.length}/{MAX_ATTACHMENTS}</span>
            </div>
          )}

          <textarea
            ref={input}
            rows={2}
            value={draft.text}
            aria-label="导演要求"
            disabled={busy}
            onChange={(e) => change({ text: e.target.value })}
            onPaste={(e) => void handlePaste(e)}
            onKeyDown={event => submitShortcut(event, shortcutsFor, !!draft.marker, dispatch, action)}
            placeholder={
              dragOver ? '松开鼠标添加参考附件…'
                : draft.marker ? '写下这里的修改意见，也可先保存批注…'
                  : reply ? '补充要求或向主创提问…'
                    : selected ? '继续提问，或说「就按这版做」…'
                    : mode === 'parallel' ? action === 'make' ? '同一份要求，所选成员各交一版…' : '写下想法，所选成员分别提案…'
                      : session ? '继续讨论细节，或粘贴截图 / 拖入文件…'
                      : '有问题或修改想法尽管写，可粘贴截图或拖入文件…'
            }
          />

          <div className={`dd-submit ${styles.submit}`}>
            <div className={styles.files}>
              <IconButton title={canAddMore ? `添加附件（最多 ${MAX_ATTACHMENTS} 个）` : `已达附件上限（${MAX_ATTACHMENTS} 个）`}
                disabled={!canAddMore} onClick={() => void onPickAttachments()}>
                <Plus size={16} />
              </IconButton>
              {version && onSnapshotFrame && (
                <IconButton title={hint('截取当前画面帧作为附件', 'snapshot')}
                  disabled={!canAddMore || capturing} onClick={() => void handleSnapshot()}>
                  <Camera size={16} />
                </IconButton>
              )}
            </div>
            <RecipientPicker anchor={composer} maker={intent && selected && maker ? shortName(maker) : undefined}
              onAddMember={onAddMember} onOpenTeam={onOpenTeam}
              {...{ project: p, draft, change, busy, agentList, settings, pendingPreferences, savePreferences, checkingAgents, onRetryDetect }} />
            <WorkModes {...{ project: p, draft, change, savePreferences, busy }} />
            {draft.marker && (
              <button type="button" className={`dd-text ${styles.save}`} aria-label="保存批注" disabled={!draft.text.trim() || blocked}
                onClick={() => dispatch('save')} title={hint('仅保存到此版本', 'save-mark')}>保存批注</button>
            )}
            <button type="button" className={`dd-primary ${styles.send}`} disabled={!canSend} aria-label={send}
              onClick={() => dispatch(action)} title={draft.marker ? status : hint(status, 'send')}>
              <ArrowUp size={16} weight="bold" />
            </button>
          </div>
          {(!route.canChat && !route.canMake || ambiguous || (reply && draft.marker)) &&
            <small className={styles.notice} role="status">{status}</small>}
        </div>
      </div>
      {lightbox && (
        <Dialog title={lightbox.name} subtitle={`参考图片 · ${formatBytes(lightbox.size)}`} wide close={() => setLightbox(undefined)}>
          <div className="dd-lightbox">
            <img src={media(lightbox.path)} alt={lightbox.name} />
          </div>
          <footer>
            <span className="dd-help" style={{ marginRight: 'auto' }}>{lightbox.path}</span>
            <DialogCloseButton className="dd-primary">关闭</DialogCloseButton>
          </footer>
        </Dialog>
      )}
    </>
  );
}
