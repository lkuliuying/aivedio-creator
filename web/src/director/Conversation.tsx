import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight, ArrowUpLeft, Camera, ChatCircle, ClockCounterClockwise, DownloadSimple,
  FileAudio, FileText, FileVideo, FolderOpen, Note, Paperclip, PushPin, Trash, X,
} from '@phosphor-icons/react';
import {
  AGENT_EFFORTS,
  EFFORT_LABELS,
  MAX_ATTACHMENTS,
  type AgentId,
  type AgentInfo,
  type AppSettings,
  type AttachmentRef,
  type AttachmentType,
  type Job,
  type Mark,
  type Project,
  type ReasoningEffort,
  type Shot,
  type Version,
} from '../../../shared/desktop.ts';
import { INLINE_REVEAL_VARIANTS } from '../lib/motion.ts';
import { agents, jobLabel, running, sessionFor, states } from './model.ts';
import { Dialog, DialogCloseButton, IconButton, time, when } from './ui.tsx';

export type Pending = Omit<Mark, 'id' | 'text'>;
export type Draft = {
  text: string;
  marker?: Pending;
  targets: AgentId[];
  session?: string;
  fresh?: boolean;
  model?: string;
  effort?: ReasoningEffort;
  attachments: AttachmentRef[];
};

type Props = {
  project: Project;
  version?: Version;
  shot?: Shot;
  draft: Draft;
  change: (fields: Partial<Draft>) => void;
  settings: AppSettings;
  agentList: AgentInfo[];
  checkingAgents?: boolean;
  busy: boolean;
  staging?: boolean;
  submit: (kind: 'chat' | 'make' | 'save') => void;
  goTo: (mark: Mark) => void;
  deleteMark?: (id: string) => void;
  resume: (job: Job) => void;
  watch: (version: Version) => void;
  cancel: (job: Job) => void;
  onPickAttachments: () => Promise<void>;
  onStageFiles: (files: File[]) => Promise<void>;
  onSnapshotFrame?: () => Promise<void>;
  onOpenDir: () => void;
  onExportChat: () => void;
};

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

export function Conversation({
  project: p,
  version,
  shot,
  draft,
  change,
  settings,
  agentList,
  checkingAgents = false,
  busy,
  staging = false,
  submit,
  goTo,
  deleteMark,
  resume,
  watch,
  cancel,
  onPickAttachments,
  onStageFiles,
  onSnapshotFrame,
  onOpenDir,
  onExportChat,
}: Props) {
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<AttachmentRef>();
  const [capturing, setCapturing] = useState(false);
  const jobs = p.jobs.filter(j => j.agent);
  const marks = p.marks.filter(m => m.versionId === version?.id);
  const last = jobs.at(-1);
  const single = draft.targets.length === 1;
  const activeAgent = single ? draft.targets[0] : undefined;
  const activeDefaults = activeAgent ? settings.agentDefaults[activeAgent] : undefined;
  const activeInfo = activeAgent ? agentList.find(a => a.id === activeAgent) : undefined;
  const modelOptions = activeInfo?.models ?? [];
  const modelValue = draft.model !== undefined ? draft.model : (activeDefaults?.model ?? '');
  const effectiveModelId = modelValue.trim() || activeInfo?.defaultModel || '';
  const matchedModel = modelOptions.find(m => m.id === effectiveModelId);
  const effortOptions: readonly ReasoningEffort[] = activeAgent
    ? (matchedModel?.efforts?.length
        ? ['default', ...matchedModel.efforts.filter(e => e !== 'default')]
        : AGENT_EFFORTS[activeAgent])
    : [];
  const effortValue: ReasoningEffort = draft.effort ?? (activeDefaults?.effort ?? 'default');
  const modelPlaceholder = activeInfo?.defaultModel
    ? `CLI 默认（${activeInfo.defaultModel}）`
    : (checkingAgents ? '正在检测模型…' : 'CLI 默认模型');
  const session = draft.session ?? (!draft.fresh && single && sessionFor(p, draft.targets[0]));
  const other = draft.marker && draft.marker.versionId !== version?.id;
  const subject = shot ? '「' + shot.title + '」' : '这一镜';
  const blocked = busy || staging;
  const canAddMore = draft.attachments.length < MAX_ATTACHMENTS && !busy;
  const media = (ref: string) => window.studio!.media(p.id, ref);
  const starters = version ? [
    ['试另一种拍法', '保留' + subject + '的主体和时长，试一种不同的构图和运镜。'],
    ['调整动作节奏', '调整' + subject + '的动作节奏，保留原声和切镜时间。'],
  ] : [
    ['讨论故事方向', '围绕这部作品的创意，提出两个情绪明显不同的故事方向。'],
    ['试做有声样片', '选择最能体现故事氛围的一幕，先做一段有声样片。'],
  ];

  useEffect(() => {
    if (feed.current && (last || marks.length)) feed.current.scrollTop = feed.current.scrollHeight;
  }, [last?.id, last?.status, marks.length]);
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

  function removeAttachment(attId: string) {
    change({ attachments: draft.attachments.filter(a => a.id !== attId) });
  }

  return <>
    <div className="dd-feed" ref={feed}>
      <div className="dd-feed-title">
        <b>{jobs.length ? '制作记录' : '导演通讯台'}</b>
        <div className="dd-feed-tools">
          {session && <button type="button" className="dd-text" onClick={() => change({ session: undefined, fresh: true })}>
            <ChatCircle />新对话
          </button>}
          <IconButton title="打开记录目录" onClick={onOpenDir}><FolderOpen /></IconButton>
          <IconButton title={jobs.length ? '导出对话为 Markdown' : '暂无可导出的对话'} disabled={!jobs.length} onClick={onExportChat}>
            <DownloadSimple />
          </IconButton>
        </div>
      </div>

      {!jobs.length && <div className="dd-intent">
        <div className="dd-intent-head"><Note size={14} />创作简报</div>
        {p.brief ? <p>{p.brief}</p> : <p>{version
          ? '播放时按 D 键在画面框出需要修改的区域，或直接告诉团队你想保留的动作与节奏。'
          : '先和团队讨论故事方向与美术风格，也可以直接交办第一版样片。'}</p>}
        {!marks.length && !draft.text && !draft.marker && <section className="dd-starters">
          <small>{version ? '针对 ' + subject + ' 的快捷指令' : '从这里开始'}</small>
          {starters.map(([label, text]) => <button key={label} onClick={() => {
            change({ text }); input.current?.focus();
          }}><span>{label}</span><ArrowUpLeft /></button>)}
        </section>}
      </div>}

      {jobs.map(j => {
        const candidate = p.versions.find(v => v.id === j.versionId || v.jobId === j.id);
        const paramParts = [
          j.model ?? '',
          j.effort ? EFFORT_LABELS[j.effort] ?? j.effort : '',
        ].filter(Boolean);
        return <article className="dd-message" key={j.id}>
          <div className="dd-request-wrap">
            <div className="dd-request-meta">
              <span>导演要求</span>
              <time>{when(j.created)}</time>
            </div>
            <p className="dd-request">{j.prompt}</p>
            {!!j.attachments?.length && <div className="dd-att-list">
              {j.attachments.map(att => att.type === 'image' ? (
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
              ))}
            </div>}
          </div>
          <div className={'dd-dispatch ' + j.status}>
            <div className="dd-between">
              <div className="dd-dispatch-head">
                <strong>{jobLabel(j)}</strong>
                {paramParts.length > 0 && <code className="dd-job-model">{paramParts.join(' · ')}</code>}
              </div>
              <small title={when(j.created)} className={'dd-pill dd-state ' + j.status}>
                {running(j) && <span className="dd-live-dot" aria-hidden="true" />}
                {states[j.status]}
              </small>
            </div>
            <p>{j.reply || j.message || (running(j) ? '正在等待成员接单并读取工程…' : '')}</p>
            <div className="dd-row">
              {candidate && <button className="dd-adopt-inline" onClick={() => watch(candidate)}>查看交回版本<ArrowRight /></button>}
              {running(j) ? <button className="dd-text" onClick={() => cancel(j)}>取消任务</button>
                : <button className="dd-text" onClick={() => { resume(j); input.current?.focus(); }}>
                  <ClockCounterClockwise />{j.status === 'done' ? '接着聊' : '重新编辑'}
                </button>}
            </div>
          </div>
        </article>;
      })}

      {marks.length > 0 && <div className="dd-marks">
        <div className="dd-marks-head">
          <b>此版批注</b>
          <span className="dd-tab-count">{marks.length}</span>
        </div>
        {marks.map(m => <div key={m.id} className="dd-mark-row">
          <button className="dd-mark-jump" title="回到批注帧并显示框选" onClick={() => goTo(m)}>
            <time>{time(m.time)}</time>
            <span>{m.text}</span>
          </button>
          {deleteMark && <IconButton className="dd-mark-del" title="删除批注" onClick={() => deleteMark(m.id)}><Trash /></IconButton>}
        </div>)}
      </div>}
    </div>

    <div className="dd-compose">
      <div className="dd-recipients">
        {p.team.map(member => {
          const id = member.agent;
          const chosen = draft.targets.includes(id);
          return <button key={id} title={member.role + ' · 可多选并行制作'} aria-pressed={chosen}
            onClick={() => {
              const targets = chosen ? draft.targets.filter(x => x !== id) : [...draft.targets, id];
              if (targets.length) {
                change({ targets, session: undefined, fresh: false, model: undefined, effort: undefined });
              }
            }}>{agents[id]}</button>;
        })}
        {!single && <span className="dd-multi-hint">并行各做一版</span>}
      </div>

      <div className="dd-model-bar" aria-label="本轮模型与思考强度">
        {single && activeAgent ? <>
          <div className="dd-model-wrap">
            <input
              type="text"
              className="dd-model-input"
              list={`dd-model-list-${activeAgent}`}
              aria-label="本轮模型"
              title="本轮临时模型（留空使用 CLI 默认；清空后点击下拉查看全部可用模型）"
              placeholder={modelPlaceholder}
              maxLength={100}
              value={modelValue}
              disabled={busy}
              onChange={e => {
                const nextModel = e.target.value;
                const nextEffective = nextModel.trim() || activeInfo?.defaultModel || '';
                const nextMatched = modelOptions.find(m => m.id === nextEffective);
                const nextEfforts: readonly ReasoningEffort[] = nextMatched?.efforts?.length
                  ? ['default', ...nextMatched.efforts.filter(lv => lv !== 'default')]
                  : AGENT_EFFORTS[activeAgent];
                change(nextEfforts.includes(effortValue) ? { model: nextModel } : { model: nextModel, effort: 'default' });
              }}
            />
            {modelValue && !busy && (
              <button
                type="button"
                className="dd-model-clear"
                aria-label="清空模型"
                title="清空以查看全部模型或恢复 CLI 默认"
                onClick={() => {
                  const nextMatched = activeInfo?.defaultModel
                    ? modelOptions.find(m => m.id === activeInfo.defaultModel)
                    : undefined;
                  const nextEfforts: readonly ReasoningEffort[] = nextMatched?.efforts?.length
                    ? ['default', ...nextMatched.efforts.filter(lv => lv !== 'default')]
                    : AGENT_EFFORTS[activeAgent];
                  change(nextEfforts.includes(effortValue) ? { model: '' } : { model: '', effort: 'default' });
                }}
              >
                <X size={11} weight="bold" />
              </button>
            )}
          </div>
          <datalist id={`dd-model-list-${activeAgent}`}>
            {modelOptions.map(opt => (
              <option key={opt.id} value={opt.id}>{opt.label || opt.id}</option>
            ))}
          </datalist>
          <select
            className="dd-effort-select"
            aria-label="本轮思考强度"
            title="本轮思考强度"
            value={effortOptions.includes(effortValue) ? effortValue : 'default'}
            disabled={busy}
            onChange={e => change({ effort: e.target.value as ReasoningEffort })}
          >
            {effortOptions.map(level => (
              <option key={level} value={level}>{EFFORT_LABELS[level]}</option>
            ))}
          </select>
        </> : (
          <span className="dd-model-multi">并行按各成员默认模型执行</span>
        )}
      </div>

      <div
        className={'dd-input' + (dragOver ? ' is-dragover' : '')}
        onDragOver={handleDragOver}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
        onDrop={e => void handleDrop(e)}
      >
        <AnimatePresence initial={false}>
          {draft.marker && (
            <motion.div
              key="marker-pin"
              className="dd-pin"
              variants={INLINE_REVEAL_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <PushPin weight="fill" />
              <time>{time(draft.marker.time)}{draft.marker.end != null && ' – ' + time(draft.marker.end)}</time>
              <span>{other ? '先前版本' : draft.marker.rect ? '框选批注' : '时间批注'}</span>
              <IconButton title="取消标记" onClick={() => change({ marker: undefined })}><X /></IconButton>
            </motion.div>
          )}
        </AnimatePresence>

        {draft.attachments.length > 0 && (
          <div className="dd-att-strip" aria-label="待发送附件">
            {draft.attachments.map(att => (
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
                  onClick={() => removeAttachment(att.id)}
                >
                  <X size={11} weight="bold" />
                </button>
              </div>
            ))}
            <span className="dd-att-count">{draft.attachments.length} / {MAX_ATTACHMENTS}</span>
          </div>
        )}

        <textarea ref={input} rows={3} value={draft.text} aria-label="导演要求"
          disabled={busy} onChange={e => change({ text: e.target.value })}
          onPaste={e => void handlePaste(e)}
          onKeyDown={e => {
            if (e.key === 'Enter' && e.ctrlKey && !e.nativeEvent.isComposing && !blocked && draft.text.trim()) {
              e.preventDefault(); submit(draft.marker ? 'save' : single ? 'chat' : 'make');
            }
          }}
          placeholder={dragOver ? '松开鼠标添加参考附件…' : draft.marker ? '写下这里的修改意见，也可先保存批注…' : !single ? '同一份导演要求，所选成员将各自独立交片…' :
            session ? '继续讨论细节，或粘贴截图 / 拖入参考文件…' : '说说你的画面构想，可粘贴截图或拖入参考文件…'} />
        <div className="dd-submit">
          <div className="dd-compose-tools">
            <IconButton
              title={canAddMore ? `添加附件（最多 ${MAX_ATTACHMENTS} 个）` : `已达附件上限（${MAX_ATTACHMENTS} 个）`}
              disabled={!canAddMore}
              onClick={() => void onPickAttachments()}
            >
              <Paperclip />
            </IconButton>
            {version && onSnapshotFrame && (
              <IconButton
                title="截取当前视频帧作为附件"
                disabled={!canAddMore || capturing}
                onClick={() => void handleSnapshot()}
              >
                <Camera />
              </IconButton>
            )}
          </div>
          {draft.marker && <button className="dd-text" disabled={!draft.text.trim() || blocked} onClick={() => submit('save')}
            title="仅保存到此版本 · Ctrl + Enter">保存批注</button>}
          {single && <button className="dd-chat" disabled={!draft.text.trim() || blocked} onClick={() => submit('chat')}
            title="与所选成员讨论方案">讨论一下</button>}
          <button className="dd-primary" disabled={!draft.text.trim() || blocked || !draft.targets.length} onClick={() => submit('make')}>
            {busy ? '提交中…' : staging ? '附件处理中…' : single ? '直接交办' : '并行交办 × ' + draft.targets.length}<ArrowRight weight="bold" />
          </button>
        </div>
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
  </>;
}
