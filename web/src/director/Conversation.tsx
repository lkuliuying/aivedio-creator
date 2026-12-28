import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight, ArrowUpLeft, ChatCircle, ClockCounterClockwise, Note, PushPin, Trash, X,
} from '@phosphor-icons/react';
import type { AgentId, Job, Mark, Project, Shot, Version } from '../../../shared/desktop.ts';
import { INLINE_REVEAL_VARIANTS } from '../lib/motion.ts';
import { agents, jobLabel, running, sessionFor, states } from './model.ts';
import { IconButton, time, when } from './ui.tsx';

export type Pending = Omit<Mark, 'id' | 'text'>;
export type Draft = {
  text: string; marker?: Pending; targets: AgentId[]; session?: string; fresh?: boolean;
};

type Props = {
  project: Project; version?: Version; shot?: Shot; draft: Draft; change: (fields: Partial<Draft>) => void;
  busy: boolean; submit: (kind: 'chat' | 'make' | 'save') => void; goTo: (mark: Mark) => void;
  deleteMark?: (id: string) => void;
  resume: (job: Job) => void; watch: (version: Version) => void; cancel: (job: Job) => void;
};

export function Conversation({
  project: p, version, shot, draft, change, busy, submit, goTo, deleteMark, resume, watch, cancel,
}: Props) {
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const jobs = p.jobs.filter(j => j.agent);
  const marks = p.marks.filter(m => m.versionId === version?.id);
  const last = jobs.at(-1);
  const single = draft.targets.length === 1;
  const session = draft.session ?? (!draft.fresh && single && sessionFor(p, draft.targets[0]));
  const other = draft.marker && draft.marker.versionId !== version?.id;
  const subject = shot ? '「' + shot.title + '」' : '这一镜';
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

  return <>
    <div className="dd-feed" ref={feed}>
      <div className="dd-feed-title">
        <b>{jobs.length ? '制作记录' : '导演通讯台'}</b>
        {session && <button className="dd-text" onClick={() => change({ session: undefined, fresh: true })}>
          <ChatCircle />新对话
        </button>}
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
        return <article className="dd-message" key={j.id}>
          <div className="dd-request-wrap">
            <div className="dd-request-meta">
              <span>导演要求</span>
              <time>{when(j.created)}</time>
            </div>
            <p className="dd-request">{j.prompt}</p>
          </div>
          <div className={'dd-dispatch ' + j.status}>
            <div className="dd-between">
              <strong>{jobLabel(j)}</strong>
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
              if (targets.length) change({ targets, session: undefined, fresh: false });
            }}>{agents[id]}</button>;
        })}
        {!single && <span className="dd-multi-hint">并行各做一版</span>}
      </div>

      <div className="dd-input">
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
        <textarea ref={input} rows={3} value={draft.text} aria-label="导演要求"
          disabled={busy} onChange={e => change({ text: e.target.value })}
          onKeyDown={e => {
            if (e.key === 'Enter' && e.ctrlKey && !e.nativeEvent.isComposing && !busy && draft.text.trim()) {
              e.preventDefault(); submit(draft.marker ? 'save' : single ? 'chat' : 'make');
            }
          }}
          placeholder={draft.marker ? '写下这里的修改意见，也可先保存批注…' : !single ? '同一份导演要求，所选成员将各自独立交片…' :
            session ? '继续讨论细节，或直接交办下一步…' : '说说你的画面构想，或给当前镜头提要求…'} />
        <div className="dd-submit">
          {draft.marker && <button className="dd-text" disabled={!draft.text.trim() || busy} onClick={() => submit('save')}
            title="仅保存到此版本 · Ctrl + Enter">保存批注</button>}
          {single && <button className="dd-chat" disabled={!draft.text.trim() || busy} onClick={() => submit('chat')}
            title="与所选成员讨论方案">讨论一下</button>}
          <button className="dd-primary" disabled={!draft.text.trim() || busy || !draft.targets.length} onClick={() => submit('make')}>
            {busy ? '提交中…' : single ? '直接交办' : '并行交办 × ' + draft.targets.length}<ArrowRight weight="bold" />
          </button>
        </div>
      </div>
    </div>
  </>;
}
