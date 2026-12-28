// 右侧：批注列表 + 编辑器（广播监看分栏审定器）。
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Check, Copy, SplitHorizontal } from '@phosphor-icons/react';
import type { Actor, Annotation, AnnotationEditInput, AnnotationStatus, HistoryEntry, Region } from '../../shared/annotation.ts';
import type { ProjectDetail } from '../../shared/api.ts';
import type { PlaybackEngine } from './engine/PlaybackEngine.ts';
import { shotUrl } from './api.ts';
import { FILTER_LABELS, STATUS_LABELS, applyFilter, userActions } from './lib/annotations.ts';
import type { AnnotationFilter, draftTarget } from './lib/annotations.ts';
import { BACKDROP_VARIANTS, INLINE_REVEAL_VARIANTS, MODAL_VARIANTS } from './lib/motion.ts';
import { SlideThumb } from './lib/motionUi.tsx';
import { regionDirection } from './lib/taskCard.ts';
import { fmtTime } from './lib/time.ts';
import { STATUS_COLORS } from './timeline/TimelineView.ts';

export interface Draft extends ReturnType<typeof draftTarget> {
  id: number;
  region?: Region;
  shotState: 'pending' | 'ok' | 'failed';
}

interface Props {
  project: ProjectDetail;
  engine: PlaybackEngine;
  annotations: Annotation[];
  listError: string | null;
  filter: AnnotationFilter;
  onFilter: (f: AnnotationFilter) => void;
  selected: Annotation | null;
  onSelect: (id: string) => void;
  draft: Draft | null;
  onSaveDraft: (text: string, linkLoop: boolean) => Promise<boolean>;
  onCancelDraft: () => void;
  onEdit: (a: Annotation, input: Omit<AnnotationEditInput, 'rev'>) => Promise<boolean>;
  onStatus: (a: Annotation, to: AnnotationStatus, note?: string) => Promise<boolean>;
  onCopy: (a: Annotation) => void;
  copiedId?: string | null;
  taskPreview: { id: string; text: string } | null;
  /** 正在对比的批注 id */
  comparingId: string | null;
  onCompare: (a: Annotation) => void;
}

const fmtSpan = (time: Annotation['time']) =>
  time.end !== undefined ? `${fmtTime(time.start)}–${fmtTime(time.end)}` : fmtTime(time.start);

const actorName = (a: Actor) => (a.kind === 'user' ? '我' : a.name ?? 'AI');

function regionText(r: Region | undefined): string {
  if (!r) return '整个画面';
  return `${r.kind === 'point' ? '点' : '框'}·${regionDirection(r)}`;
}

/** Ctrl+回车保存，Esc 取消 */
function editorKeys(save: () => void, cancel: () => void) {
  return (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
  };
}

export function AnnotationPanel(p: Props) {
  const list = applyFilter(p.annotations, p.filter);
  const activeCount = applyFilter(p.annotations, 'active').length;
  const fixedCount = applyFilter(p.annotations, 'fixed').length;
  const totalCount = p.annotations.length;

  return (
    <aside className="side" aria-label="批注清单与返修审定">
      <div className="side-head">
        <LayoutGroup id="wb-ann-filter">
          <div className="side-filter-tabs" role="group" aria-label="批注快捷筛选">
            {([
              ['active', '待处理', activeCount],
              ['fixed', '待验收', fixedCount],
              ['all', '全部', totalCount],
            ] as const).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                aria-pressed={p.filter === key}
                onClick={() => p.onFilter(key)}
              >
                {p.filter === key && <SlideThumb layoutId="pill" className="wb-slide-pill" />}
                {label}
                <span>{count}</span>
              </button>
            ))}
          </div>
        </LayoutGroup>
        <select
          aria-label="更多状态筛选"
          value={p.filter}
          onChange={(e) => { p.onFilter(e.target.value as AnnotationFilter); e.currentTarget.blur(); }}
        >
          {(Object.keys(FILTER_LABELS) as AnnotationFilter[]).map((f) => (
            <option key={f} value={f}>{FILTER_LABELS[f]}</option>
          ))}
        </select>
      </div>
      <ul className="ann-list">
        {p.listError && <li className="error small">批注读取失败：{p.listError}</li>}
        {list.map((a) => (
          <li key={a.id}>
            <button className={a.id === p.selected?.id ? 'ann-item active' : 'ann-item'} onClick={() => p.onSelect(a.id)}>
              <span className="dot" style={{ background: STATUS_COLORS[a.status] }} title={STATUS_LABELS[a.status]} />
              <span className="mono small">{fmtSpan(a.time)}</span>
              <span className="ann-text">{a.text}</span>
              <span className="ann-status-pill" style={{ ['--tag-color' as string]: STATUS_COLORS[a.status] }}>
                {STATUS_LABELS[a.status]}
              </span>
            </button>
          </li>
        ))}
        {!p.listError && list.length === 0 && (
          <li className="muted small hint">没有{p.filter === 'all' ? '' : FILTER_LABELS[p.filter]}批注。在画面上点一下或框一块，就能新建。</li>
        )}
      </ul>
      <div className="editor">
        {p.draft ? (
          <DraftEditor key={p.draft.id} draft={p.draft} onSave={p.onSaveDraft} onCancel={p.onCancelDraft} />
        ) : p.selected ? (
          <AnnotationEditor key={p.selected.id} {...p} a={p.selected} />
        ) : (
          <p className="muted small hint">
            在画面上单击（点批注）或拖出一个框（框批注），也可以按 N 新建针对整个画面的批注。
            <br />选中一条批注可以修改、改状态、复制为任务书。
          </p>
        )}
      </div>
    </aside>
  );
}

function DraftEditor(props: { draft: Draft; onSave: Props['onSaveDraft']; onCancel: () => void }) {
  const { draft } = props;
  const [text, setText] = useState('');
  const [linkLoop, setLinkLoop] = useState(true);
  const [saving, setSaving] = useState(false);
  const { loop, source } = draft;

  const save = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    const ok = await props.onSave(text, linkLoop);
    if (!ok) setSaving(false);
  };

  const shotLabel = { pending: '截图中…', ok: '已截图', failed: '截图失败' }[draft.shotState];

  return (
    <div className="editor-body">
      <div className="editor-title">
        <strong>新批注</strong>
        <span className="mono small">{loop && linkLoop ? `${fmtTime(loop.start)}–${fmtTime(loop.end)}` : fmtTime(draft.t)}</span>
        <span className="muted small">{regionText(draft.region)} · {shotLabel}</span>
      </div>
      <div className="muted small">
        标记于 {fmtTime(draft.t)} · {source.previewId}
        {source.type === 'live' && source.variant && ' · ' + Object.values(source.variant).join(' / ')}
      </div>
      {loop && (
        <label className="check small">
          <input type="checkbox" checked={linkLoop} onChange={(e) => setLinkLoop(e.target.checked)} />
          关联循环区间 {fmtTime(loop.start)}–{fmtTime(loop.end)}
        </label>
      )}
      <textarea
        autoFocus
        value={text}
        placeholder="写下问题，例如：雾太浓，把后面的角色剪影遮住了"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={editorKeys(() => void save(), props.onCancel)}
        rows={5}
      />
      <div className="row">
        <button className="primary" disabled={!text.trim() || saving} onClick={() => void save()}>
          {saving ? '保存中…' : '保存（Ctrl+回车）'}
        </button>
        <button onClick={props.onCancel}>取消（Esc）</button>
      </div>
    </div>
  );
}

function AnnotationEditor(props: Props & { a: Annotation }) {
  const { a, engine, project } = props;
  const [text, setText] = useState(a.text);
  const baseText = useRef(a.text);
  const [newTime, setNewTime] = useState<Annotation['time'] | null>(null);
  const [clearRegion, setClearRegion] = useState(false);
  const [saving, setSaving] = useState(false);
  const [returning, setReturning] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);

  // 别人（AI）改了文字，而我还没动过文字框：跟着更新
  useEffect(() => {
    setText((cur) => (cur === baseText.current ? a.text : cur));
    baseText.current = a.text;
  }, [a.text]);

  // AI 改了状态（不再是“AI 已改”），打回输入框就收起
  useEffect(() => {
    if (a.status !== 'fixed') setReturning(null);
  }, [a.status]);

  // 改出来的时间和原来一样，不算修改（否则后端会拒绝“没有改动”）
  const timeChanged = newTime !== null && (newTime.start !== a.time.start || newTime.end !== a.time.end);
  // 大图打开时 Esc 只关大图，不传给全局快捷键
  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setLightbox(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [lightbox]);

  const dirty = text.trim() !== a.text || timeChanged || clearRegion;

  const save = async () => {
    if (!dirty || saving || !text.trim()) return;
    const input: Omit<AnnotationEditInput, 'rev'> = {};
    if (text.trim() !== a.text) input.text = text.trim();
    if (newTime && timeChanged) input.time = newTime;
    if (clearRegion) input.region = null;
    setSaving(true);
    const ok = await props.onEdit(a, input);
    setSaving(false);
    if (ok) { setNewTime(null); setClearRegion(false); baseText.current = text.trim(); }
  };

  const revert = () => { setText(a.text); setNewTime(null); setClearRegion(false); };

  const snap = (t: number) => Math.min(engine.duration, Math.max(0, Math.round(t * engine.fps) / engine.fps));
  const loop = engine.loopRange;
  const shown = newTime ?? a.time;
  const actions = userActions(a.status);
  const fix = fixedEntry(a);

  const srcText = a.source.type === 'live'
    ? `实时${a.source.variant ? ' · ' + Object.values(a.source.variant).join(' · ') : ''} · ${a.source.quality}p`
    : `视频 · ${a.source.path}`;

  return (
    <div className="editor-body">
      <div className="editor-title">
        <span className="status-chip" style={{ borderColor: STATUS_COLORS[a.status], color: STATUS_COLORS[a.status] }}>
          {STATUS_LABELS[a.status]}
        </span>
        <span className="mono small">{fmtSpan(shown)}{timeChanged && ' *'}</span>
        <span className="muted small">{actorName(a.author)} · {srcText}</span>
      </div>

      {(a.shots.before || a.shots.after) && (
        <div className="shots">
          {(['before', 'after'] as const).map((slot) => {
            const s = a.shots[slot];
            if (!s) return null;
            const url = shotUrl(project.id, s.file, a.rev);
            return (
              <figure key={slot} onClick={() => setLightbox(url)}>
                <img src={url} alt={slot === 'before' ? '改前截图' : '改后截图'} />
                <figcaption className="muted small">{slot === 'before' ? '改前' : '改后'} · {fmtTime(s.t)}</figcaption>
              </figure>
            );
          })}
        </div>
      )}

      <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={editorKeys(() => void save(), revert)} rows={4} />

      <div className="row small">
        <button onClick={() => setNewTime({ start: snap(engine.time) })}>改到当前时间</button>
        {loop && <button onClick={() => setNewTime({ start: snap(loop.start), end: snap(loop.end) })}>改为循环区间</button>}
        {shown.end !== undefined && <button onClick={() => setNewTime({ start: shown.start })}>去掉区间（只留起点）</button>}
        {a.region && (
          <button onClick={() => setClearRegion(!clearRegion)}>
            {clearRegion ? '保留画面位置' : `清除画面位置（${regionText(a.region)}）`}
          </button>
        )}
      </div>
      {dirty && (
        <div className="row">
          <button className="primary" disabled={saving || !text.trim()} onClick={() => void save()}>
            {saving ? '保存中…' : '保存修改（Ctrl+回车）'}
          </button>
          <button onClick={revert}>撤销（Esc）</button>
        </div>
      )}

      <div className="row">
        <button className="primary" onClick={() => props.onCopy(a)}>
          <span className="label-stack">
            <span data-hidden={props.copiedId === a.id ? 'true' : 'false'}>
              <Copy size={13} />复制为任务书
            </span>
            <span data-hidden={props.copiedId === a.id ? 'false' : 'true'}>
              <Check size={13} />已复制
            </span>
          </span>
        </button>
        {a.shots.before && (
          <button
            className={props.comparingId === a.id ? 'active' : undefined}
            onClick={() => props.onCompare(a)}
            title="改前截图盖在当前画面上，拖动分界线对比；按住 C 看改前"
          >
            <SplitHorizontal size={13} />
            <span className="label-stack">
              <span data-hidden={props.comparingId === a.id ? 'true' : 'false'}>对比改前</span>
              <span data-hidden={props.comparingId === a.id ? 'false' : 'true'}>退出对比</span>
            </span>
          </button>
        )}
      </div>

      {fix && (
        <div className="fix-note">
          <div className="small muted">{actorName(fix.actor)} 的改动说明 · {whenText(fix.at)}</div>
          <div className="fix-text">{fix.note?.trim() || '（没有写说明）'}</div>
          {!!fix.files?.length && (
            <div className="small"><span className="muted">改动文件：</span>{fix.files.join('、')}</div>
          )}
          {!!fix.commits?.length && (
            <div className="small">
              <span className="muted">提交：</span>
              {fix.commits.map((c, i) => <code key={i} title={c}>{c.slice(0, 7)}</code>)}
            </div>
          )}
        </div>
      )}

      <div className="row">
        {actions.map((act) => {
          const cls = act.to === 'accepted' ? 'btn-ok' : act.to === 'returned' ? 'btn-danger' : act.to === 'fixed' ? 'primary' : undefined;
          return act.askNote ? (
            <button key={act.to} className={cls} onClick={() => setReturning('')}>{act.label}</button>
          ) : (
            <button key={act.to} className={cls} onClick={() => void props.onStatus(a, act.to)}>{act.label}</button>
          );
        })}
      </div>
      <AnimatePresence initial={false}>
        {returning !== null && (
          <motion.div
            key="return-box"
            className="return-box"
            variants={INLINE_REVEAL_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
          >
            <textarea
              autoFocus
              rows={2}
              placeholder="打回理由（可以不写），例如：还是太浓"
              value={returning}
              onChange={(e) => setReturning(e.target.value)}
              onKeyDown={editorKeys(
                () => void props.onStatus(a, 'returned', returning).then((ok) => ok && setReturning(null)),
                () => setReturning(null),
              )}
            />
            <div className="row">
              <button className="primary" onClick={() => void props.onStatus(a, 'returned', returning).then((ok) => ok && setReturning(null))}>
                确认打回
              </button>
              <button onClick={() => setReturning(null)}>取消</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {props.taskPreview?.id === a.id && (
        <details className="task-preview" open>
          <summary className="small">任务书预览（已复制）</summary>
          <pre>{props.taskPreview.text}</pre>
        </details>
      )}

      <details className="history">
        <summary className="small muted">历史记录（{a.history.length}）</summary>
        <ol>
          {a.history.map((h, i) => (
            <li key={i} className="small">{historyText(h)}</li>
          ))}
        </ol>
      </details>

      <AnimatePresence>
        {lightbox && (
          <motion.div
            key="ann-lightbox"
            className="lightbox"
            variants={BACKDROP_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={() => setLightbox(null)}
          >
            <motion.img
              src={lightbox}
              alt="截图"
              variants={MODAL_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="exit"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** 批注是“已改”时，把它标为已改的那条历史（最近一条），用来在通过/打回按钮上方显示说明 */
function fixedEntry(a: Annotation): HistoryEntry | null {
  if (a.status !== 'fixed') return null;
  for (let i = a.history.length - 1; i >= 0; i--) {
    const h = a.history[i];
    if (h.action === 'status' && h.to === 'fixed') return h;
  }
  return null;
}

function whenText(at: string): string {
  return new Date(at).toLocaleString('zh-CN', { hour12: false });
}

function historyText(h: HistoryEntry): string {
  const when = whenText(h.at);
  const who = actorName(h.actor);
  let what: string;
  if (h.action === 'created') what = '新建';
  else if (h.action === 'edited') what = '修改了内容';
  else what = `${h.from ? STATUS_LABELS[h.from] : '?'} → ${h.to ? STATUS_LABELS[h.to] : '?'}`;
  const note = h.note ? `：${h.note}` : '';
  const files = h.files?.length ? `（文件：${h.files.join('、')}）` : '';
  const commits = h.commits?.length ? `（提交：${h.commits.map((c) => c.slice(0, 7)).join('、')}）` : '';
  return `${when} ${who} ${what}${note}${files}${commits}`;
}
