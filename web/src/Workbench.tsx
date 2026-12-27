// 一个作品的工作台：顶栏、预览舞台、批注面板、时间轴，以及快捷键（设计稿 2、4）。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Annotation, AnnotationEditInput, AnnotationStatus, Region } from '../../shared/annotation.ts';
import type { ProjectDetail, StillResult } from '../../shared/api.ts';
import { filesUrl, liveUrl as buildLiveUrl } from '../../shared/api.ts';
import type { PreviewSource } from '../../shared/studio-config.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import { AnnotationPanel } from './AnnotationPanel.tsx';
import type { Draft } from './AnnotationPanel.tsx';
import { ApiRequestError, api, shotUrl, subscribeEvents } from './api.ts';
import { PlaybackEngine } from './engine/PlaybackEngine.ts';
import { errText, useEngineTick } from './hooks.ts';
import type { ToastFn } from './hooks.ts';
import { applyFilter, byTime, draftInput, draftTarget, loopRangeOf, neighbor, upsert } from './lib/annotations.ts';
import type { AnnotationFilter } from './lib/annotations.ts';
import { buildTaskCard } from './lib/taskCard.ts';
import { fmtTime } from './lib/time.ts';
import { Stage } from './Stage.tsx';
import type { StageCapture, CompareView } from './Stage.tsx';
import type { CapturedShot } from './stage/capture.ts';
import { TimelinePanel } from './TimelinePanel.tsx';

const QUALITIES = [540, 720, 1080];
const DEFAULT_QUALITY = 1080; // D11

/** 从提示打开某条批注（可能来自另一个作品，App 切换作品后再交给新的工作台） */
export interface FocusRequest {
  projectId: string;
  annotationId: string;
  /** 每次点击都不同，同一条批注可以反复打开 */
  seq: number;
}

interface Props {
  project: ProjectDetail;
  timeline: TimelineData;
  /** 顶栏左侧的作品下拉框 */
  picker: ReactNode;
  /** 右上角提示（由 App 统一显示） */
  toast: ToastFn;
  focus: FocusRequest | null;
  /** 已打开 focus 指定的批注（App 收到后清掉这次请求） */
  onFocusHandled: (seq: number) => void;
}

export function Workbench(props: Props) {
  const { config } = props.project;
  const [engine, setEngine] = useState<PlaybackEngine | null>(null);
  const initial = useRef({ duration: config.duration, fps: config.fps, beats: props.timeline.beats });
  // 引擎只建一次；配置或时间轴变了就地更新（P2 设计稿 3.2），时间、播放状态、循环区间都保留
  useEffect(() => {
    const e = new PlaybackEngine(initial.current);
    setEngine(e);
    return () => e.dispose();
  }, []);
  useEffect(() => {
    engine?.updateMeta({ duration: config.duration, fps: config.fps, beats: props.timeline.beats });
  }, [engine, config.duration, config.fps, props.timeline.beats]);
  if (!engine) return <div className="wb"><header className="wb-top">{props.picker}</header></div>;
  return <WorkbenchInner {...props} engine={engine} />;
}

function firstVariant(src: PreviewSource): string | undefined {
  return src.type === 'live' ? src.variants?.options[0]?.value : undefined;
}

function hhmmss(d: Date): string {
  return d.toTimeString().slice(0, 8);
}

interface PendingDraft extends Draft {
  url: string;
  shot: Promise<CapturedShot | null>;
}

function WorkbenchInner({ project, timeline, picker, engine, toast, focus, onFocusHandled }: Props & { engine: PlaybackEngine }) {
  const cfg = project.config;
  useEngineTick(engine);

  // ---------- 预览来源 ----------
  const [previewId, setPreviewId] = useState(cfg.previews[0].id);
  const source = cfg.previews.find((p) => p.id === previewId) ?? cfg.previews[0];
  const [quality, setQuality] = useState(DEFAULT_QUALITY);
  const [variantState, setVariant] = useState(() => firstVariant(cfg.previews[0]));
  // 配置刷新后风格选项可能变了：选中的不在了就回到第一个
  const variant = source.type === 'live' && source.variants && !source.variants.options.some((o) => o.value === variantState)
    ? firstVariant(source)
    : variantState;
  const [reloadKey, setReloadKey] = useState(0);
  const [autoReloadedAt, setAutoReloadedAt] = useState<string | null>(null);
  const captureRef = useRef<StageCapture | null>(null);

  const liveUrl = source.type === 'live'
    ? buildLiveUrl(project.filesBase, source, cfg.frame, quality, variant,
        reloadKey ? { _studio_reload: String(reloadKey) } : undefined) // 刷新时让浏览器重新取页面
    : null;
  const videoUrl = source.type === 'video'
    ? filesUrl(project.filesBase, source.path) + (reloadKey ? `?_studio_reload=${reloadKey}` : '')
    : null;

  // 实时模式的音频（视频模式用视频自带的声音）
  const audioUrl = source.type === 'live' && cfg.audio ? filesUrl(project.filesBase, cfg.audio.path) : null;
  const { start: audioStart, end: audioEnd } = timeline.audioSpan;
  useEffect(() => {
    if (!audioUrl) return;
    const a = new Audio();
    a.preload = 'auto';
    a.src = audioUrl;
    engine.attachMedia(a, { start: audioStart, end: audioEnd });
    return () => {
      engine.detachMedia(a);
      a.removeAttribute('src');
      a.load();
    };
  }, [engine, audioUrl, audioStart, audioEnd]);

  useEffect(() => {
    engine.onMediaError = (m) => toast(m, 'error');
    return () => { engine.onMediaError = null; };
  }, [engine, toast]);

  const switchPreview = (id: string, wantVariant?: Record<string, string>) => {
    engine.pause();
    const next = cfg.previews.find((p) => p.id === id);
    if (next?.type === 'live' && next.variants) {
      const want = wantVariant?.[next.variants.param];
      if (want && next.variants.options.some((o) => o.value === want)) setVariant(want);
      else if (!next.variants.options.some((o) => o.value === variant)) setVariant(firstVariant(next));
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
  /** 正在对比的批注 id（P2 设计稿 4.1） */
  const [compareId, setCompareId] = useState<string | null>(null);
  const [peek, setPeek] = useState(false);

  const merge = useCallback((a: Annotation) => setAnnotations((list) => upsert(list, a)), []);

  const reloadList = useCallback(async () => {
    try {
      const list = await api.annotations(project.id);
      // 晚到的列表不能覆盖事件推送带来的更新：同一条保留 rev 更高的
      setAnnotations((prev) =>
        list.map((a) => prev.find((p) => p.id === a.id && p.rev > a.rev) ?? a).sort(byTime),
      );
      setListError(null);
    } catch (e) {
      setListError(errText(e));
    }
  }, [project.id]);

  // 作品文件变了（AI 改了代码）：实时模式走双缓冲刷新；视频模式只在当前视频文件变化时重新加载
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const onFilesChanged = useCallback((paths: string[]) => {
    const src = sourceRef.current;
    if (src.type === 'video' && paths.length > 0) {
      // Windows 上路径不区分大小写，斜杠方向也可能不同
      const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
      const target = norm(src.path);
      if (!paths.some((p) => norm(p) === target)) return;
    }
    setReloadKey((k) => k + 1);
    setAutoReloadedAt(hhmmss(new Date()));
  }, []);

  // 订阅当前作品：后端只在有这条订阅时监听作品文件（契约 events.ts）。
  // 配置和 git 的变化由 App 的全局订阅处理。
  useEffect(() => {
    void reloadList();
    let opened = false;
    return subscribeEvents(project.id, {
      onOpen: () => {
        if (opened) void reloadList(); // 断线重连后事件不补发，重新拉取；首次连上不必重复拉
        opened = true;
      },
      onEvent: (ev) => {
        if (ev.type === 'annotation.changed' && ev.projectId === project.id) merge(ev.annotation);
        if (ev.type === 'project.files_changed' && ev.projectId === project.id) onFilesChanged(ev.paths);
      },
    });
  }, [project.id, reloadList, merge, onFilesChanged]);

  const selected = annotations.find((a) => a.id === selectedId) ?? null;

  const select = useCallback((id: string) => {
    const a = annotations.find((x) => x.id === id);
    setDraft(null);
    setSelectedId(id);
    setCompareId((cur) => (cur === id ? cur : null));
    if (a) {
      engine.pause();
      engine.seek(a.time.start);
    }
  }, [annotations, engine]);

  // 从右上角提示打开批注：等列表里有了这一条再选中；当前筛选看不到它就切到“全部”
  const handledFocus = useRef(0);
  useEffect(() => {
    if (!focus || focus.seq === handledFocus.current) return;
    const a = annotations.find((x) => x.id === focus.annotationId);
    if (!a) return;
    handledFocus.current = focus.seq;
    if (!applyFilter([a], filter).length) setFilter('all');
    select(a.id);
    onFocusHandled(focus.seq);
  }, [focus, annotations, filter, select, onFocusHandled]);

  /** 先绑定可见帧和来源，松开指针只补位置。换页时绝不拿新页补旧截图。 */
  const beginDraft = () => {
    if (compareId) { toast('请先退出对比，再标记画面'); return null; }
    engine.pause();
    const cap = captureRef.current;
    const url = liveUrl ?? videoUrl!;
    const t = cap?.visibleTime(source.id, url);
    if (!cap || t == null || t < 0 || t > cfg.duration) {
      toast('目标画面尚未就绪，请等预览切换或定位完成后再标记', 'error');
      return null;
    }
    const target = draftTarget(source, variant, quality, t, engine.loopRange);
    return (region?: Region) => {
      if (cap !== captureRef.current || cap.visibleTime(source.id, url) !== t) {
        toast('框选期间画面已变化，请重新标记', 'error');
        return;
      }
      const shot = cap.capture(t).catch((e: unknown) => {
        toast(`截图失败：${errText(e)}（批注照样可以保存）`, 'error');
        return null;
      });
      const d: PendingDraft = { ...target, id: ++draftSeq.current, region, url, shot, shotState: 'pending' };
      setDraft(d);
      setSelectedId(null);
      void shot.then((s) =>
        setDraft((cur) => (cur && cur.id === d.id ? { ...cur, shotState: s ? 'ok' : 'failed' } : cur)),
      );
    };
  };
  const startDraft = () => beginDraft()?.();

  const saveDraft = async (text: string, linkLoop: boolean): Promise<boolean> => {
    const d = draft;
    if (!d) return false;
    const input = draftInput(d, text, linkLoop);
    let created: Annotation;
    try {
      created = await api.createAnnotation(project.id, input);
    } catch (e) {
      toast(`保存失败：${errText(e)}`, 'error');
      return false;
    }
    // 截图传完再交给编辑器，避免用户马上修改时撞上截图上传带来的 rev 变化
    let latestAnn = created;
    const shot = await d.shot;
    if (shot) {
      try {
        latestAnn = (await api.uploadShot(project.id, created.id, 'before', shot)).annotation; // rev 加 1
      } catch (e) {
        toast(`截图上传失败：${errText(e)}`, 'error');
      }
    }
    merge(latestAnn);
    if (draftSeq.current === d.id) {
      setSelectedId(created.id);
      setDraft(null);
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
    let updated: Annotation;
    try {
      const n = note?.trim();
      updated = await api.setStatus(project.id, a.id, { rev: a.rev, to, ...(n ? { note: n } : {}) });
      merge(updated);
    } catch (e) {
      await handleWriteError(a, e);
      return false;
    }
    if (to === 'accepted') {
      setCompareId(null);
      void saveAfterShot(updated);
    }
    return true;
  };

  /**
   * 通过后存一张“改后截图”留档（P2 设计稿 4.3）：截改前截图那一秒，没有改前截图就截起点。
   * 先通过、再截图；截图失败不影响通过。
   */
  const saveAfterShot = async (a: Annotation) => {
    const cap = captureRef.current;
    const t = a.shots.before?.t ?? a.source.markTime ?? a.time.start;
    if (!cap) { toast('已通过；当前画面无法截图，改后截图未保存', 'error'); return; }
    if (Math.abs(engine.time - t) > 0.02) { engine.pause(); engine.seek(t); }
    try {
      const shot = await cap.capture(t);
      if (!shot) throw new Error(engine.outsideMedia ? '超出视频范围' : '画面还没就绪');
      merge((await api.uploadShot(project.id, a.id, 'after', shot)).annotation);
      toast('已通过，改后截图已保存');
    } catch (e) {
      toast(`已通过，改后截图未保存：${errText(e)}`, 'error');
    }
  };

  // ---------- 改前改后对比（P2 设计稿 4.1） ----------
  const compareAnn = compareId ? annotations.find((x) => x.id === compareId) ?? null : null;
  const startCompare = (a: Annotation) => {
    const shot = a.shots.before;
    if (!shot) return;
    setDraft(null);
    engine.pause();
    engine.seek(shot.t);
    setPeek(false);
    setCompareId(a.id);
  };
  const exitCompare = useCallback(() => { setCompareId(null); setPeek(false); }, []);
  // 开始播放就退出对比
  const playing = engine.isPlaying;
  useEffect(() => { if (playing) exitCompare(); }, [playing, exitCompare]);
  // 按住 C 看改前；松开、窗口失焦都恢复
  useEffect(() => {
    if (!compareId) return;
    const down = (e: KeyboardEvent) => {
      if (keyCode(e) !== 'KeyC' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT')) return;
      e.preventDefault();
      if (!e.repeat) setPeek(true);
    };
    const up = (e: KeyboardEvent) => { if (keyCode(e) === 'KeyC') setPeek(false); };
    const blur = () => setPeek(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [compareId]);

  /** 批注时的预览和现在不同时的说明；可以一键切回 */
  const compareMismatch = (a: Annotation): { text: string; back: (() => void) | null } | null => {
    const src = a.source;
    const target = cfg.previews.find((x) => x.id === src.previewId);
    if (!target) return { text: '批注时的预览页已不在配置里', back: null };
    if (src.type !== target.type || (src.type === 'video' && target.type === 'video' &&
        (target.path !== src.path || (src.offset !== undefined && src.offset !== (target.offset ?? 0))))) {
      return { text: '批注来源或视频偏移已变，请核对原片', back: null };
    }
    if (src.previewId !== source.id) {
      return { text: `批注时用的是「${target.label}」，现在是「${source.label}」`, back: () => switchPreview(src.previewId, src.type === 'live' ? src.variant : undefined) };
    }
    if (src.type === 'live' && target.type === 'live' && target.variants) {
      const want = src.variant?.[target.variants.param] ?? target.variants.options[0]?.value;
      if (want && want !== variant) {
        const label = target.variants.options.find((o) => o.value === want)?.label ?? want;
        return { text: `批注时的风格是「${label}」`, back: () => setVariant(want) };
      }
    }
    return null;
  };

  let compareView: CompareView | null = null;
  if (compareAnn?.shots.before) {
    const mm = compareMismatch(compareAnn);
    compareView = {
      url: shotUrl(project.id, compareAnn.shots.before.file, compareAnn.rev),
      t: compareAnn.shots.before.t,
      peek,
      mismatch: mm?.text ?? null,
      onSwitchBack: mm?.back ?? null,
      onExit: exitCompare,
    };
  }

  // ---------- 高清静帧（P2 设计稿第 5、6 节） ----------
  const [still, setStill] = useState<{ state: 'busy' } | { state: 'ok'; r: StillResult } | null>(null);
  const renderStill = async () => {
    if (source.type !== 'live' || still?.state === 'busy') return;
    engine.pause();
    const t = engine.time;
    setStill({ state: 'busy' });
    try {
      const r = await api.renderStill(project.id, {
        t,
        previewId: source.id,
        ...(source.variants && variant ? { variant: { [source.variants.param]: variant } } : {}),
      });
      setStill({ state: 'ok', r });
    } catch (e) {
      setStill(null);
      toast(`高清静帧渲染失败：${errText(e)}`, 'error');
    }
  };
  useEffect(() => {
    if (still?.state !== 'ok') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setStill(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [still]);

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
  const [showHelp, setShowHelp] = useState(false);
  const [showWarn, setShowWarn] = useState(false);
  const latest = useRef({ engine, select, markIn, markOut, startDraft, filtered: [] as Annotation[], selected, draft, overlay: false, comparing: false });
  latest.current = {
    engine, select, markIn, markOut, startDraft, filtered: applyFilter(annotations, filter), selected, draft,
    overlay: showHelp || showWarn, comparing: compareId !== null,
  };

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
      switch (keyCode(e)) {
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
        case 'KeyN': s.startDraft(); break;
        case 'KeyM': eng.setMuted(!eng.isMuted); break;
        case 'Escape':
          if (s.overlay) { setShowHelp(false); setShowWarn(false); }
          else if (s.comparing) { setCompareId(null); setPeek(false); }
          else if (s.draft) setDraft(null);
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
          <select value={source.id} onChange={blurAfter(switchPreview)}>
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
        {source.type === 'live' && (
          <button onClick={() => void renderStill()} disabled={still?.state === 'busy'} title="用后端无头浏览器渲染当前时间的 1080p 静帧，与成片渲染环境一致">
            {still?.state === 'busy' ? '渲染中…' : '高清静帧'}
          </button>
        )}
        <button onClick={() => setReloadKey((k) => k + 1)} title="作品文件变化时会自动刷新；没刷新时点这里。时间位置和循环区间不变">刷新预览</button>
        {autoReloadedAt && <span className="muted small" title="AI 改了作品文件后自动刷新">自动刷新 {autoReloadedAt}</span>}
        {source.type === 'video' && (
          <span className="muted small" title="浏览器解码视频时按关键帧定位，逐帧可能要按几下才动一帧">视频模式：逐帧不一定精确到帧</span>
        )}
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
          draftRegion={draft && draft.url === (liveUrl ?? videoUrl) && draft.source.previewId === source.id &&
            Math.abs(engine.time - draft.t) < 1 / cfg.fps ? draft.region ?? null : null}
          captureRef={captureRef}
          beginDraft={beginDraft}
          onSelect={select}
          compare={compareView}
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
          comparingId={compareId}
          onCompare={(a) => (compareId === a.id ? exitCompare() : startCompare(a))}
        />
      </div>

      {still?.state === 'ok' && (
        <div className="lightbox" onClick={() => setStill(null)}>
          <div className="still-box">
            <img src={`${still.r.url}`} alt="高清静帧" />
            <span className="muted small">
              高清静帧 · {fmtTime(still.r.t)} · {still.r.width}×{still.r.height} · 用时 {(still.r.ms / 1000).toFixed(1)} 秒 · {still.r.path}
            </span>
          </div>
        </div>
      )}

      <TimelinePanel engine={engine} timeline={timeline} annotations={annotations} selectedId={selectedId} onSelect={select} />

    </div>
  );
}

/**
 * 物理按键名。正常键盘总有 e.code；个别虚拟键盘、远程桌面或自动化工具发来的标点键没有 code，
 * 这时按 e.key 推断（只覆盖用到的标点，字母键 code 为空时同理）。
 */
const KEY_TO_CODE: Record<string, string> = {
  ' ': 'Space', ',': 'Comma', '<': 'Comma', '.': 'Period', '>': 'Period',
  '[': 'BracketLeft', '{': 'BracketLeft', ']': 'BracketRight', '}': 'BracketRight', '\\': 'Backslash', '|': 'Backslash',
};
function keyCode(e: KeyboardEvent): string {
  if (e.code) return e.code;
  if (KEY_TO_CODE[e.key]) return KEY_TO_CODE[e.key];
  if (/^[a-z]$/i.test(e.key)) return `Key${e.key.toUpperCase()}`;
  return e.key;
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
  ['（对比时）按住 C', '看改前截图，松开回到当前画面'],
  ['（视频模式）', '逐帧受浏览器解码限制，不一定精确到帧；要逐帧细看请用实时模式'],
  ['画面上单击 / 拖框', '新建点批注 / 框批注'],
  ['Ctrl+回车 / Esc', '保存 / 取消（在文字框里）'],
  ['Esc', '关闭浮层或大图；取消新批注；取消选中'],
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
