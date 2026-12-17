// 一个作品的工作台：顶栏、预览舞台、批注面板、时间轴，以及快捷键（设计稿 2、4）。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Annotation, AnnotationCreateInput, AnnotationEditInput, AnnotationSource, AnnotationStatus, Region } from '../../shared/annotation.ts';
import type { ProjectDetail } from '../../shared/api.ts';
import { filesUrl } from '../../shared/api.ts';
import type { LivePreviewSource, PreviewSource } from '../../shared/studio-config.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import { AnnotationPanel } from './AnnotationPanel.tsx';
import type { Draft } from './AnnotationPanel.tsx';
import { ApiRequestError, api, subscribeEvents } from './api.ts';
import { PlaybackEngine } from './engine/PlaybackEngine.ts';
import { errText, useEngineTick, useToasts } from './hooks.ts';
import { applyFilter, byTime, loopRangeOf, neighbor, upsert } from './lib/annotations.ts';
import type { AnnotationFilter } from './lib/annotations.ts';
import { buildTaskCard } from './lib/taskCard.ts';
import { fmtTime } from './lib/time.ts';
import { Stage } from './Stage.tsx';
import type { CaptureFn } from './Stage.tsx';
import type { CapturedShot } from './stage/capture.ts';
import { TimelinePanel } from './TimelinePanel.tsx';

const QUALITIES = [540, 720, 1080];
const DEFAULT_QUALITY = 1080; // D11

interface Props {
  project: ProjectDetail;
  timeline: TimelineData;
  /** 顶栏左侧的作品下拉框 */
  picker: ReactNode;
}

export function Workbench(props: Props) {
  const { config } = props.project;
  const [engine, setEngine] = useState<PlaybackEngine | null>(null);
  useEffect(() => {
    const e = new PlaybackEngine({ duration: config.duration, fps: config.fps, beats: props.timeline.beats });
    setEngine(e);
    return () => e.dispose();
  }, [config.duration, config.fps, props.timeline]);
  if (!engine) return <div className="wb"><header className="wb-top">{props.picker}</header></div>;
  return <WorkbenchInner {...props} engine={engine} />;
}

function firstVariant(src: PreviewSource): string | undefined {
  return src.type === 'live' ? src.variants?.options[0]?.value : undefined;
}

function buildLiveUrl(project: ProjectDetail, src: LivePreviewSource, quality: number, variant: string | undefined, reloadKey: number): string {
  const { width, height } = project.config.frame;
  const q = new URLSearchParams(src.query ?? {});
  q.set(src.sizeParams.width, String(Math.round((quality * width) / height)));
  q.set(src.sizeParams.height, String(quality));
  if (src.variants && variant) q.set(src.variants.param, variant);
  if (reloadKey) q.set('_studio_reload', String(reloadKey)); // 刷新预览时让浏览器重新取页面
  return `${filesUrl(project.filesBase, src.page)}?${q.toString()}`;
}

interface PendingDraft extends Draft {
  shot: Promise<CapturedShot | null>;
}

function WorkbenchInner({ project, timeline, picker, engine }: Props & { engine: PlaybackEngine }) {
  const cfg = project.config;
  useEngineTick(engine);
  const toasts = useToasts();
  const toast = toasts.push;

  // ---------- 预览来源 ----------
  const [previewId, setPreviewId] = useState(cfg.previews[0].id);
  const source = cfg.previews.find((p) => p.id === previewId) ?? cfg.previews[0];
  const [quality, setQuality] = useState(DEFAULT_QUALITY);
  const [variant, setVariant] = useState(() => firstVariant(cfg.previews[0]));
  const [reloadKey, setReloadKey] = useState(0);
  const captureRef = useRef<CaptureFn | null>(null);

  const liveUrl = source.type === 'live' ? buildLiveUrl(project, source, quality, variant, reloadKey) : null;
  const videoUrl = source.type === 'video'
    ? filesUrl(project.filesBase, source.path) + (reloadKey ? `?_studio_reload=${reloadKey}` : '')
    : null;

  // 实时模式的音频（视频模式用视频自带的声音）
  const audioUrl = source.type === 'live' && cfg.audio ? filesUrl(project.filesBase, cfg.audio.path) : null;
  useEffect(() => {
    if (!audioUrl) return;
    const a = new Audio();
    a.preload = 'auto';
    a.src = audioUrl;
    engine.attachMedia(a, timeline.audioSpan);
    return () => {
      engine.detachMedia(a);
      a.removeAttribute('src');
      a.load();
    };
  }, [engine, audioUrl, timeline.audioSpan]);

  useEffect(() => {
    engine.onMediaError = (m) => toast(m, 'error');
    return () => { engine.onMediaError = null; };
  }, [engine, toast]);

  const switchPreview = (id: string) => {
    engine.pause();
    const next = cfg.previews.find((p) => p.id === id);
    if (next?.type === 'live' && next.variants && !next.variants.options.some((o) => o.value === variant)) {
      setVariant(firstVariant(next));
    }
    setPreviewId(id);
  };

  // ---------- 批注 ----------
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AnnotationFilter>('active');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PendingDraft | null>(null);
  const [taskPreview, setTaskPreview] = useState<{ id: string; text: string } | null>(null);
  const draftSeq = useRef(0);

  const merge = useCallback((a: Annotation) => setAnnotations((list) => upsert(list, a)), []);

  const reloadList = useCallback(async () => {
    try {
      const list = await api.annotations(project.id);
      setAnnotations(list.slice().sort(byTime));
      setListError(null);
    } catch (e) {
      setListError(errText(e));
    }
  }, [project.id]);

  useEffect(() => {
    void reloadList();
    return subscribeEvents(project.id, {
      onOpen: () => void reloadList(), // 断线重连后事件不补发，重新拉取
      onEvent: (ev) => {
        if (ev.type === 'annotation.changed' && ev.projectId === project.id) merge(ev.annotation);
      },
    });
  }, [project.id, reloadList, merge]);

  const selected = annotations.find((a) => a.id === selectedId) ?? null;

  const select = useCallback((id: string) => {
    const a = annotations.find((x) => x.id === id);
    setDraft(null);
    setSelectedId(id);
    if (a) {
      engine.pause();
      engine.seek(a.time.start);
    }
  }, [annotations, engine]);

  const annotationSource = (): AnnotationSource =>
    source.type === 'live'
      ? {
          type: 'live',
          previewId: source.id,
          ...(source.variants && variant ? { variant: { [source.variants.param]: variant } } : {}),
          quality,
        }
      : { type: 'video', previewId: source.id, path: source.path };

  /** 新建批注：定住画面、立即截图暂存（设计稿 3.3、4.2） */
  const startDraft = (region?: Region) => {
    engine.pause();
    const t = engine.frame / cfg.fps;
    engine.seek(t);
    const cap = captureRef.current;
    const shot = cap
      ? cap(t).catch((e: unknown) => {
          toast(`截图失败：${errText(e)}（批注照样可以保存）`, 'error');
          return null;
        })
      : Promise.resolve(null);
    const d: PendingDraft = { id: ++draftSeq.current, region, t, shot, shotState: cap ? 'pending' : 'none' };
    setDraft(d);
    setSelectedId(null);
    void shot.then((s) =>
      setDraft((cur) => (cur && cur.id === d.id ? { ...cur, shotState: s ? 'ok' : cap ? 'failed' : 'none' } : cur)),
    );
  };

  const saveDraft = async (text: string, linkLoop: boolean): Promise<boolean> => {
    const d = draft;
    if (!d) return false;
    const snap = (x: number) => Math.round(x * cfg.fps) / cfg.fps;
    const loop = engine.loopRange;
    let time: AnnotationCreateInput['time'] = { start: d.t };
    if (linkLoop && loop) {
      const s = snap(loop.start), e = Math.min(snap(loop.end), cfg.duration);
      time = e > s ? { start: s, end: e } : { start: s };
    }
    const input: AnnotationCreateInput = { time, text: text.trim(), source: annotationSource() };
    if (d.region) input.region = d.region;
    let created: Annotation;
    try {
      created = await api.createAnnotation(project.id, input);
    } catch (e) {
      toast(`保存失败：${errText(e)}`, 'error');
      return false;
    }
    merge(created);
    setSelectedId(created.id);
    setDraft(null);
    const shot = await d.shot;
    if (shot) {
      try {
        const r = await api.uploadShot(project.id, created.id, 'before', shot);
        merge(r.annotation); // rev 加 1
      } catch (e) {
        toast(`截图上传失败：${errText(e)}`, 'error');
      }
    }
    return true;
  };

  const handleWriteError = async (a: Annotation, e: unknown) => {
    if (e instanceof ApiRequestError && e.code === 'CONFLICT') {
      try { merge(await api.annotation(project.id, a.id)); } catch { /* 下次刷新再说 */ }
      toast('这条批注刚被修改过，已重新读取，请再操作一次', 'error');
    } else {
      toast(errText(e), 'error');
    }
  };

  const editAnnotation = async (a: Annotation, input: Omit<AnnotationEditInput, 'rev'>) => {
    try {
      merge(await api.editAnnotation(project.id, a.id, { ...input, rev: a.rev }));
      toast('已保存');
      return true;
    } catch (e) {
      await handleWriteError(a, e);
      return false;
    }
  };

  const changeStatus = async (a: Annotation, to: AnnotationStatus, note?: string) => {
    try {
      const n = note?.trim();
      merge(await api.setStatus(project.id, a.id, { rev: a.rev, to, ...(n ? { note: n } : {}) }));
      return true;
    } catch (e) {
      await handleWriteError(a, e);
      return false;
    }
  };

  const copyTask = async (a: Annotation) => {
    const text = buildTaskCard({ annotation: a, project, timeline });
    setTaskPreview({ id: a.id, text });
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = copyFallback(text);
    }
    if (ok) toast('任务书已复制，可以直接粘贴给 AI');
    else toast('无法写入剪贴板，请从下方预览里手动复制', 'error');
  };

  // ---------- 循环区间 ----------
  const pendingIn = useRef<number | null>(null);
  const markIn = () => {
    const t = engine.time, loop = engine.loopRange;
    if (loop && t < loop.end - 1 / cfg.fps) { engine.setLoop(t, loop.end); return; }
    pendingIn.current = t;
    engine.clearLoop();
    toast(`循环起点 ${fmtTime(t)}，按 ] 设终点`);
  };
  const markOut = () => {
    const t = engine.time, loop = engine.loopRange;
    if (loop && t > loop.start + 1 / cfg.fps) { engine.setLoop(loop.start, t); return; }
    if (pendingIn.current !== null && t > pendingIn.current) {
      engine.setLoop(pendingIn.current, t);
      pendingIn.current = null;
      return;
    }
    toast('先按 [ 设循环起点');
  };

  // ---------- 快捷键（设计稿 4.1） ----------
  const latest = useRef({ engine, select, markIn, markOut, startDraft, filtered: [] as Annotation[], selected, draft });
  latest.current = { engine, select, markIn, markOut, startDraft, filtered: applyFilter(annotations, filter), selected, draft };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const el = e.target as HTMLElement | null;
      if (el) {
        const tag = el.tagName;
        const typing = el.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT' ||
          (tag === 'INPUT' && !['checkbox', 'range', 'button', 'radio'].includes((el as HTMLInputElement).type));
        if (typing) return;
      }
      if (e.altKey || e.metaKey) return;
      const arrow = e.code === 'ArrowLeft' || e.code === 'ArrowRight';
      if (e.ctrlKey && !arrow) return; // 不拦截 Ctrl+C 等浏览器快捷键
      const s = latest.current;
      const eng = s.engine;
      const gotoNeighbor = (dir: 1 | -1) => {
        const n = neighbor(s.filtered, eng.time, dir);
        if (n) s.select(n.id);
      };
      switch (e.code) {
        case 'Space': eng.toggle(); break;
        case 'Comma': if (e.shiftKey) gotoNeighbor(-1); else eng.step(-1); break;
        case 'Period': if (e.shiftKey) gotoNeighbor(1); else eng.step(1); break;
        case 'ArrowLeft': if (e.ctrlKey) eng.jumpBeat(-1); else eng.jump(e.shiftKey ? -5 : -1); break;
        case 'ArrowRight': if (e.ctrlKey) eng.jumpBeat(1); else eng.jump(e.shiftKey ? 5 : 1); break;
        case 'BracketLeft': s.markIn(); break;
        case 'BracketRight': s.markOut(); break;
        case 'Backslash': eng.clearLoop(); break;
        case 'KeyL': {
          if (!s.selected) break;
          const r = loopRangeOf(s.selected);
          eng.setLoop(r.start, r.end);
          eng.seek(Math.max(0, r.start));
          break;
        }
        case 'KeyN': s.startDraft(undefined); break;
        case 'KeyM': eng.setMuted(!eng.isMuted); break;
        case 'Escape':
          if (s.draft) setDraft(null);
          else setSelectedId(null);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    // 点完按钮、勾选框、滑块后交还焦点，保证空格始终是播放
    const onClick = () => {
      const a = document.activeElement;
      if (a instanceof HTMLButtonElement || (a instanceof HTMLInputElement && (a.type === 'checkbox' || a.type === 'range'))) {
        a.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick, true);
    };
  }, []);

  // ---------- 界面 ----------
  const [showHelp, setShowHelp] = useState(false);
  const [showWarn, setShowWarn] = useState(false);
  const blurAfter = (fn: (v: string) => void) => (e: { target: HTMLSelectElement }) => {
    fn(e.target.value);
    e.target.blur();
  };

  return (
    <div className="wb">
      <header className="wb-top">
        {picker}
        <label>
          预览
          <select value={previewId} onChange={blurAfter(switchPreview)}>
            {cfg.previews.map((p) => (
              <option key={p.id} value={p.id}>{p.label}（{p.type === 'live' ? '实时' : '视频'}）</option>
            ))}
          </select>
        </label>
        {source.type === 'live' && source.variants && (
          <label>
            风格
            <select value={variant} onChange={blurAfter(setVariant)}>
              {source.variants.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        )}
        {source.type === 'live' && (
          <label>
            画质
            <select value={quality} onChange={blurAfter((v) => setQuality(Number(v)))}>
              {QUALITIES.map((q) => <option key={q} value={q}>{q}p</option>)}
            </select>
          </label>
        )}
        <button onClick={() => setReloadKey((k) => k + 1)} title="AI 改完代码后点这里，时间位置和循环区间不变">刷新预览</button>
        <span className="spacer" />
        {project.git && (
          <span className="muted small mono" title="作品当前的 git 版本">
            {project.git.branch ?? ''} {project.git.head}{project.git.dirty ? ' *' : ''}
          </span>
        )}
        {timeline.warnings.length > 0 && (
          <button className="warn-badge" onClick={() => setShowWarn((v) => !v)} title="时间轴数据转换时的提示">
            ⚠ {timeline.warnings.length}
          </button>
        )}
        <button onClick={() => setShowHelp((v) => !v)}>快捷键</button>
      </header>

      {showWarn && (
        <div className="popover" onClick={() => setShowWarn(false)}>
          <strong>时间轴数据提示</strong>
          <ul>{timeline.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}
      {showHelp && <HelpPanel onClose={() => setShowHelp(false)} />}

      <div className="wb-main">
        <Stage
          engine={engine}
          aspect={cfg.frame.width / cfg.frame.height}
          source={source}
          liveUrl={liveUrl}
          videoUrl={videoUrl}
          mediaKey={reloadKey}
          annotations={annotations}
          selectedId={selectedId}
          draftRegion={draft?.region ?? null}
          captureRef={captureRef}
          onPickRegion={(r) => startDraft(r)}
          onSelect={select}
        />
        <AnnotationPanel
          project={project}
          engine={engine}
          annotations={annotations}
          listError={listError}
          filter={filter}
          onFilter={setFilter}
          selected={selected}
          onSelect={select}
          draft={draft}
          onSaveDraft={saveDraft}
          onCancelDraft={() => setDraft(null)}
          onEdit={editAnnotation}
          onStatus={changeStatus}
          onCopy={(a) => void copyTask(a)}
          taskPreview={taskPreview}
        />
      </div>

      <TimelinePanel engine={engine} timeline={timeline} annotations={annotations} selectedId={selectedId} onSelect={select} />

      <div className="toasts">
        {toasts.items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => toasts.dismiss(t.id)}>{t.text}</div>
        ))}
      </div>
    </div>
  );
}

/** 剪贴板接口被拒绝时（例如页面没有焦点）的退路：用隐藏文字框 + 复制命令 */
function copyFallback(text: string): boolean {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

const HELP: [string, string][] = [
  ['空格', '播放 / 暂停'],
  [', / .', '逐帧后退 / 前进'],
  ['← → / Shift+← →', '跳 1 秒 / 跳 5 秒'],
  ['Ctrl+← / Ctrl+→', '跳到上一拍 / 下一拍'],
  ['[ / ] / \\', '设循环起点 / 终点 / 取消循环'],
  ['L', '循环当前选中的批注'],
  ['N', '新建整帧批注'],
  ['Shift+, / Shift+.', '上一条 / 下一条批注'],
  ['M', '静音'],
  ['画面上单击 / 拖框', '新建点批注 / 框批注'],
  ['Ctrl+回车 / Esc', '保存 / 取消（在文字框里）'],
  ['时间轴刻度', '拖动搓画面；Shift+拖动选循环区间'],
  ['段落块', '单击跳到开头；双击设为循环区间'],
  ['Ctrl+滚轮', '缩放时间轴'],
];

function HelpPanel({ onClose }: { onClose: () => void }) {
  return (
    <div className="popover help" onClick={onClose}>
      <strong>快捷键</strong>（中文输入法开着也有效；在文字框里打字时不生效）
      <table>
        <tbody>
          {HELP.map(([k, v]) => (
            <tr key={k}><td className="mono">{k}</td><td>{v}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
