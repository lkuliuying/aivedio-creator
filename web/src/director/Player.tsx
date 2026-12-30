import {
  useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo,
  useReducer, useRef, useState, type CSSProperties, type PointerEvent, type Ref,
} from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  ArrowsIn, ArrowsOutSimple, Camera, CaretLeft, CaretRight, Columns, FilmSlate,
  MagnifyingGlassMinus, MagnifyingGlassPlus, Pause, Play, Repeat,
  SelectionPlus, SkipBack, SkipForward, SpeakerHigh, SpeakerSlash, SquareHalf, X,
} from '@phosphor-icons/react';
import type { Mark, Project, Version } from '../../../shared/desktop.ts';
import { PlaybackEngine } from '../engine/PlaybackEngine.ts';
import { UI_EASE_OUT } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { clamp, fmtTime2 } from '../lib/time.ts';
import { isShortcutBlocked } from '../lib/shortcutScope.ts';
import { useShortcuts } from '../lib/shortcuts.ts';
import { ReviewTimeline } from '../features/player/ReviewTimeline.tsx';
import {
  clampViewport, followViewport, isTimelineZoomed, minTimelineSpan, timecode, zoomViewport, type TimeRange,
} from '../features/player/timeScale.ts';
import { currentShot, kinds, message, running } from './model.ts';
import {
  containRect, follow, onFrame, rectangle, resolveCaptureTarget, resolveVersionLoop, resolveVersionSeek,
  type CaptureViewMode, type Point, type Rect, type VersionSeek,
} from './playback.ts';
import { resumeMix, Stem, usePeaks } from './playerAudio.tsx';
import { IconButton, ordinal } from './ui.tsx';
import './player.css';

export type PlayerHandle = {
  seek(time: number): void;
  seekVersion(versionId: string, time: number, loop?: readonly [number, number]): void;
  setLoop(start: number, end: number): void;
  clearLoop(): void;
  pause(): void;
  time(): number;
  duration(): number;
  mark(): void;
  range(): [number, number] | undefined;
  snapshot(): Promise<{ data: Uint8Array; name: string; time: number; versionId: string; viewed: CaptureViewMode } | null>;
};
type PendingMark = Omit<Mark, 'id' | 'text'>;
type Props = {
  ref?: Ref<PlayerHandle>;
  project: Project;
  version?: Version;
  compare?: Version;
  liveGains?: Record<string, number>;
  immersive?: boolean;
  compact?: boolean;
  board?: boolean;
  poster?: string;
  startAt?: number;
  marker?: PendingMark & { id?: string };
  onRangeChange?(range?: [number, number]): void;
  onGoToMark?(mark: Mark): void;
  onSnapshot?(): void;
  onEnterCinema?(): void;
  onPosition(time: number, playing: boolean): void;
  onDuration?(seconds: number): void;
  onMark(value: PendingMark): void;
  onExit?(): void;
  onIdle?(idle: boolean): void;
};

const pct = (value: number) => value * 100 + '%';
function point(e: PointerEvent): Point {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
    y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
  };
}
function bounds(box: Rect) {
  return { left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h) };
}

function TitleFrame({ project, audio, progress, bars }: { project: Project; audio?: string; progress: number; bars: number[] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = busy || project.jobs.some(job => job.type === 'preview' && running(job));
  const preview = async () => {
    setBusy(true);
    setError('');
    try { await window.studio!.preview(project.id); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  return <div className="dp-title">
    <div className="dp-opening">
      <span>{kinds[project.kind]}</span>
      <h2>{project.title}</h2>
      {project.brief.trim() && project.brief.trim() !== project.title && <p>{project.brief}</p>}
      {bars.length > 0 && <div className="dp-wave" aria-label="原声音频波形">
        {bars.map((bar, i) => <i key={i} style={{ height: pct(bar) }} className={i / bars.length <= progress ? 'past' : ''} />)}
      </div>}
      {project.live ? <button type="button" onClick={preview} disabled={working}>
        <FilmSlate size={14} />{working ? '正在生成预览…' : '生成工程预览'}</button>
        : <small>{audio ? '播放原声，选一段开始构思画面' : '在右侧对话中构思第一幕，或直接交给团队试拍'}</small>}
      {error && <div role="alert">{error}</div>}
    </div>
  </div>;
}

type Mode = CaptureViewMode;
type Drag = { type: 'mark'; from: Point; time: number; playing: boolean } | { type: 'wipe' } | { type: 'scrub' };

export function Player({ ref, project, version, compare, liveGains, compact, immersive, marker, board = false, poster, startAt,
  onPosition, onDuration, onMark, onExit, onIdle, onGoToMark, onRangeChange, onSnapshot, onEnterCinema }: Props) {
  const media = (path: string) => window.studio!.media(project.id, path);
  const source = version && media(version.path);
  const other = version && compare?.id !== version.id ? compare : undefined;
  const otherSource = other && media(other.path);
  const baseTracks = version?.id !== project.selected && version?.tracks ? version.tracks : project.tracks;
  const tracks = useMemo(() => (
    liveGains ? baseTracks.map(t => liveGains[t.id] !== undefined ? { ...t, gain: liveGains[t.id] } : t) : baseTracks
  ), [baseTracks, liveGains]);
  const stems = tracks.flatMap(track => {
    const asset = project.assets.find(item => item.id === track.assetId);
    return asset ? [{ track, asset, url: media(asset.path) }] : [];
  });
  const original = stems.find(stem => stem.track.kind === 'original') ?? stems[0];
  const [lengths, setLengths] = useState<Record<string, number>>({});
  const onLength = useCallback((id: string, length: number) => {
    if (Number.isFinite(length) && length > 0) setLengths(current => current[id] === length ? current : { ...current, [id]: length });
  }, []);
  const duration = version ? lengths[version.id] || version.duration || 0
    : Math.max(0, ...stems.map(({ track, asset }) => track.start + (lengths[asset.id] || asset.duration || 0)));
  const audioSource = original?.url ?? (!tracks.length && version?.hasAudio ? source : undefined);
  const audioLength = original ? lengths[original.asset.id] || original.asset.duration || duration : duration;
  const audioLabel = original?.asset.name ?? (audioSource ? '片中原声' : '无独立音轨');
  const peaks = usePeaks(audioSource, audioLength);
  const titlePeaks = useMemo(() => peaks.filter((_, i) => i % 8 === 0), [peaks]);
  const fps = version?.fps || 30;
  const otherDuration = other && (lengths[other.id] || other.duration);
  const engine = useMemo(() => new PlaybackEngine({ duration, fps }), [project.id]);
  const [, update] = useReducer(n => n + 1, 0);
  const [mode, setMode] = useState<Mode>('single');
  const [hold, setHold] = useState(false);
  const shortcuts = useShortcuts();
  const heldKey = useRef('');
  const [divider, setDivider] = useState(.5);
  const [draw, setDraw] = useState<Rect>();
  const [armed, setArmed] = useState(false);
  const [idle, setIdle] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [aspect, setAspect] = useState<{ url: string; ratio: number }>();
  const [presented, setPresented] = useState<string>();
  const [wiping, setWiping] = useState(false);
  const [error, setError] = useState('');
  const [tip, setTip] = useState('');
  const viewportKey = `${project.id}:${version?.id ?? ''}:${duration}`;
  const [viewState, setViewState] = useState<{ key: string; range: TimeRange }>(() => ({ key: viewportKey, range: [0, duration] }));
  const tipTimer = useRef(0), idleTimer = useRef(0);
  const drag = useRef<Drag>(null);
  const primary = useRef<HTMLVideoElement>(null), secondary = useRef<HTMLVideoElement>(null);
  const initialized = useRef(false);
  const pendingSeek = useRef<VersionSeek>(null);
  const clock = useRef<HTMLTimeElement>(null);
  const time = engine.time;
  const loop = engine.loopRange;
  const paused = !engine.isPlaying;
  const viewed: Mode = !other ? 'single' : hold ? 'other' : mode;
  const short = otherDuration !== undefined && otherDuration < duration - .5 / fps;
  const beyond = short && time >= otherDuration;
  const ratio = aspect?.url === source && aspect ? aspect.ratio :
    version?.width && version?.height ? version.width / version.height : 16 / 9;
  const box = draw ?? (paused && marker && version?.id === marker.versionId &&
    Math.abs(time - marker.time) < .6 / fps ? marker.rect : undefined);

  const report = useEffectEvent(() => {
    update();
    if (initialized.current) onPosition(engine.time, engine.isPlaying);
  });
  const reportDuration = useEffectEvent(() => onDuration?.(duration));
  useEffect(() => reportDuration(), [duration]);
  const reportRange = useEffectEvent(() => {
    const range = engine.loopRange;
    onRangeChange?.(range ? [range.start, range.end] : undefined);
  });
  useLayoutEffect(() => reportRange(), [engine, loop?.start, loop?.end]);
  useLayoutEffect(() => {
    const display = clock.current;
    if (!display) return;
    const tick = (t: number) => {
      const text = timecode(t, version?.fps);
      if (display.textContent !== text) display.textContent = text;
    };
    tick(engine.time);
    return engine.onFrame(tick);
  }, [engine, version?.fps, duration, !!version, immersive]);
  useLayoutEffect(() => {
    engine.onMediaError = setError;
    const off = engine.onSlow(report);
    return () => { off(); engine.dispose(); };
  }, [engine]);
  useLayoutEffect(() => {
    engine.updateMeta({ duration, fps });
    if (duration && !initialized.current) {
      initialized.current = true;
      engine.seek(onFrame(startAt ?? project.position, fps, duration));
    }
  }, [engine, duration, fps]);
  const setViewRange = useCallback((next: TimeRange | ((prev: TimeRange) => TimeRange)) => {
    setViewState(prev => {
      const base = prev.key === viewportKey && prev.range[1] > prev.range[0] ? prev.range : ([0, duration] as TimeRange);
      const resolved = typeof next === 'function' ? next(base) : next;
      return { key: viewportKey, range: resolved };
    });
  }, [viewportKey, duration]);
  const activeRange = useMemo<TimeRange>(() => {
    if (duration <= 0) return [0, 0];
    if (viewState.key !== viewportKey || viewState.range[1] <= viewState.range[0] || viewState.range[1] > duration + 1e-4) {
      return [0, duration];
    }
    return clampViewport(viewState.range[0], viewState.range[1], duration, minTimelineSpan(duration, fps));
  }, [viewState, viewportKey, duration, fps]);
  const zoomed = !board && isTimelineZoomed(activeRange, duration);
  const canZoomIn = duration > minTimelineSpan(duration, fps) + 1e-4 && (activeRange[1] - activeRange[0]) > minTimelineSpan(duration, fps) + 1e-4;
  const zoomRatio = zoomed && (activeRange[1] - activeRange[0]) > 0 ? duration / (activeRange[1] - activeRange[0]) : 1;
  const zoomBy = useCallback((factor: number) => {
    if (!duration) return;
    setViewRange(prev => zoomViewport(prev, duration, engine.time, factor, fps));
  }, [duration, engine, fps, setViewRange]);
  const fitTimeline = useCallback(() => setViewRange([0, duration]), [duration, setViewRange]);
  useEffect(() => {
    if (!zoomed || !engine.isPlaying || drag.current) return;
    const next = followViewport(activeRange, duration, engine.time);
    if (next !== activeRange) setViewRange(next);
  }, [time, zoomed, engine, activeRange, duration, setViewRange]);

  const flushSeek = useCallback(() => {
    const video = primary.current;
    if (!video || !version || !source) return;
    const pending = pendingSeek.current;
    const target = resolveVersionSeek(pending, version.id, source, video, fps);
    if (target === undefined) return;
    const loopBounds = resolveVersionLoop(pending, version.id, video.duration);
    pendingSeek.current = null;
    initialized.current = true;
    engine.pause();
    if (engine.duration !== video.duration) engine.updateMeta({ duration: video.duration, fps });
    engine.seek(target);
    if (loopBounds) engine.setLoop(loopBounds[0], loopBounds[1]);
    else engine.clearLoop();
  }, [engine, source, version?.id, fps]);

  // The first version remains the sole clock and soundtrack while previewing B.
  useLayoutEffect(() => {
    const video = primary.current;
    if (engine.loopRange) engine.clearLoop();
    if (pendingSeek.current?.versionId !== version?.id) pendingSeek.current = null;
    setPresented(undefined);
    setError('');
    setArmed(false);
    setHold(false);
    setDraw(undefined);
    drag.current = null;
    if (!video || !source) return;
    const metadata = () => {
      if (primary.current !== video || video.currentSrc !== source) return;
      onLength(version!.id, video.duration);
      if (video.videoHeight) setAspect({ url: source, ratio: video.videoWidth / video.videoHeight });
      engine.updateMediaSpan({ start: 0, end: video.duration });
      flushSeek();
    };
    engine.attachMedia(video, { start: 0, end: version?.duration || engine.duration });
    const frame = () => {
      if (video === primary.current && video.currentSrc === source && video.readyState >= 2) setPresented(source);
    };
    video.addEventListener('loadedmetadata', metadata);
    video.addEventListener('loadeddata', frame);
    if (video.readyState >= 1) metadata();
    if (video.readyState >= 2) frame();
    return () => {
      video.removeEventListener('loadedmetadata', metadata);
      video.removeEventListener('loadeddata', frame);
      engine.detachMedia(video);
    };
  }, [engine, source, version?.id, onLength, flushSeek]);

  const hasMix = tracks.length > 0;
  useLayoutEffect(() => {
    const video = primary.current;
    if (!video) return;
    video.playbackRate = speed;
    video.muted = hasMix || engine.isMuted;
    return engine.onSlow(() => { video.muted = hasMix || engine.isMuted; });
  }, [engine, source, version?.id, speed, hasMix]);

  useLayoutEffect(() => {
    const video = secondary.current;
    if (!video || !otherSource) return;
    let failed = false;
    function fail() { failed = true; setError('对照版本无法播放，请检查源文件。'); }
    const sync = () => {
      if (!failed) follow(video, engine.time, 0, engine.isPlaying, engine.fps, fail);
    };
    video.playbackRate = speed;
    const offFrame = engine.onFrame(sync), offSlow = engine.onSlow(sync);
    video.addEventListener('loadedmetadata', sync);
    sync();
    return () => {
      offFrame(); offSlow();
      video.removeEventListener('loadedmetadata', sync);
      video.pause();
    };
  }, [engine, otherSource, speed]);
  useLayoutEffect(() => {
    setHold(false);
    setArmed(false);
    setMode(otherSource ? 'split' : 'single');
  }, [otherSource]);

  function notify(value: string) {
    clearTimeout(tipTimer.current);
    setTip(value);
    tipTimer.current = window.setTimeout(() => setTip(''), 2400);
  }
  function wake() {
    setIdle(false);
    clearTimeout(idleTimer.current);
    if (immersive) idleTimer.current = window.setTimeout(() => {
      if (!drag.current) setIdle(true);
    }, 2400);
  }
  useEffect(() => { wake(); return () => clearTimeout(idleTimer.current); }, [immersive]);
  const reportIdle = useEffectEvent(() => onIdle?.(idle));
  useEffect(() => { if (immersive) reportIdle(); }, [idle, immersive]);
  useEffect(() => () => clearTimeout(tipTimer.current), []);

  function seek(value: number) {
    pendingSeek.current = null;
    engine.pause();
    engine.seek(onFrame(value, fps, duration));
  }
  function seekVersion(versionId: string, at: number, loopRange?: readonly [number, number]) {
    engine.pause();
    pendingSeek.current = { versionId, time: at, ...(loopRange && { loop: loopRange }) };
    flushSeek();
  }
  function toggle() {
    if (!duration) return;
    setArmed(false);
    if (engine.isPlaying) engine.pause();
    else { resumeMix(); engine.play(); }
  }
  function mark() {
    if (!version || !duration) return;
    const wasOther = !!other && viewed === 'other';
    const wasComparing = !!other && viewed !== 'single';
    setHold(false);
    setMode('single');
    engine.pause();
    setArmed(!armed);
    if (!armed && wasOther) notify('已切回当前版 A 框选批注；如需标记 B 请先交换 A / B');
    else if (!armed && wasComparing) notify('已切回单画面 A 框选批注');
  }
  function changeMode(next: Mode) {
    setMode(next);
    setArmed(false);
    setHold(false);
  }
  function toggleLoop() {
    if (engine.loopRange) engine.clearLoop();
    else {
      const { shot } = currentShot(project, version, engine.time);
      engine.setLoop(shot?.start ?? 0, shot?.end ?? duration);
    }
  }
  async function snapshot(): Promise<{ data: Uint8Array; name: string; time: number; versionId: string; viewed: CaptureViewMode } | null> {
    const ready = (v: HTMLVideoElement | null): v is HTMLVideoElement =>
      !!v && !v.seeking && !v.error && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0;
    const secondaryReady = !!other && !beyond && ready(secondary.current);
    const target = resolveCaptureTarget(
      viewed,
      primary.current,
      secondary.current,
      version?.id,
      other?.id,
      secondaryReady,
    );
    if (!target) {
      notify(viewed === 'other' || viewed === 'split' || viewed === 'wipe' ? '对照版本当前画面未就绪' : '等待画面帧就绪后再截取');
      return null;
    }

    const maxW = 1920;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Read presented frame timestamp synchronously from the exact video being drawn before any async encoding.
    const drawnVideo = target.kind === 'single' ? target.video : target.primary;
    if (!ready(drawnVideo)) {
      notify('等待画面帧就绪后再截取');
      return null;
    }
    const at = Number.isFinite(drawnVideo.currentTime) ? drawnVideo.currentTime : engine.time;
    const mins = String(Math.floor(at / 60)).padStart(2, '0');
    const secs = (at % 60).toFixed(2).padStart(5, '0');
    const versionId = target.kind === 'single' ? target.versionId : target.primaryVersionId;
    const name = target.kind === 'single' && target.source === 'secondary'
      ? `frame-B-${mins}-${secs}.png`
      : target.kind === 'composite'
        ? `frame-AB-${target.mode}-${mins}-${secs}.png`
        : `frame-${mins}-${secs}.png`;

    try {
      if (target.kind === 'single') {
        const scale = target.video.videoWidth > maxW ? maxW / target.video.videoWidth : 1;
        canvas.width = Math.max(1, Math.round(target.video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(target.video.videoHeight * scale));
        ctx.drawImage(target.video, 0, 0, canvas.width, canvas.height);
      } else {
        if (!ready(target.primary) || !ready(target.secondary)) {
          notify('等待对比画面均就绪后再截取');
          return null;
        }
        if (target.mode === 'split') {
          const halfW = Math.max(1, Math.min(960, target.primary.videoWidth));
          const halfH = Math.max(1, Math.round(halfW * (target.primary.videoHeight / target.primary.videoWidth)));
          canvas.width = halfW * 2;
          canvas.height = halfH;
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const leftBox = containRect(target.primary.videoWidth, target.primary.videoHeight, halfW, halfH);
          const rightBox = containRect(target.secondary.videoWidth, target.secondary.videoHeight, halfW, halfH);
          ctx.drawImage(target.primary, leftBox.x, leftBox.y, leftBox.w, leftBox.h);
          ctx.drawImage(target.secondary, halfW + rightBox.x, rightBox.y, rightBox.w, rightBox.h);
          ctx.fillStyle = 'rgba(255,255,255,0.45)';
          ctx.fillRect(halfW - 1, 0, 2, halfH);
        } else {
          // Use the visible screen element aspect ratio when available so wipe divider maps accurately onto letterboxed content.
          const screenEl = primary.current?.closest('.dp-screen');
          const screenRect = screenEl?.getBoundingClientRect();
          const canvasW = screenRect && screenRect.width > 0
            ? Math.min(maxW, Math.round(screenRect.width * (window.devicePixelRatio || 1)))
            : Math.min(maxW, target.primary.videoWidth);
          const canvasH = screenRect && screenRect.width > 0 && screenRect.height > 0
            ? Math.max(1, Math.round(canvasW * (screenRect.height / screenRect.width)))
            : Math.max(1, Math.round(canvasW * (target.primary.videoHeight / target.primary.videoWidth)));
          canvas.width = Math.max(1, canvasW);
          canvas.height = Math.max(1, canvasH);
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const boxA = containRect(target.primary.videoWidth, target.primary.videoHeight, canvas.width, canvas.height);
          const boxB = containRect(target.secondary.videoWidth, target.secondary.videoHeight, canvas.width, canvas.height);
          const splitX = Math.round(canvas.width * divider);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, splitX, canvas.height);
          ctx.clip();
          ctx.drawImage(target.primary, boxA.x, boxA.y, boxA.w, boxA.h);
          ctx.restore();
          ctx.save();
          ctx.beginPath();
          ctx.rect(splitX, 0, canvas.width - splitX, canvas.height);
          ctx.clip();
          ctx.drawImage(target.secondary, boxB.x, boxB.y, boxB.w, boxB.h);
          ctx.restore();
          ctx.fillStyle = '#f4f6fa';
          ctx.fillRect(Math.max(0, splitX - 1), 0, 2, canvas.height);
        }
      }
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return null;
      const data = new Uint8Array(await blob.arrayBuffer());
      return { data, name, time: at, versionId, viewed };
    } catch {
      notify('无法截取当前画面帧');
      return null;
    }
  }
  function step(delta: number) { seek(engine.time + delta / fps); }
  useImperativeHandle(ref, () => ({
    seek, seekVersion, setLoop: (start: number, end: number) => engine.setLoop(start, end), clearLoop: () => engine.clearLoop(),
    pause: () => engine.pause(), time: () => engine.time, duration: () => duration, mark,
    range: () => engine.loopRange ? [engine.loopRange.start, engine.loopRange.end] : undefined,
    snapshot,
  }));

  function toggleMute() {
    if (!engine.currentVolume) engine.setVolume(1);
    engine.setMuted(!!volume);
  }

  const keydown = useEffectEvent((event: KeyboardEvent) => {
    const action = shortcuts.action(event, 'review');
    const escape = event.key === 'Escape' && !event.repeat && !isShortcutBlocked(event);
    if (!action && !escape) return;
    wake();
    if (drag.current) return;
    if (escape && armed) setArmed(false);
    else if (escape && immersive) onExit?.();
    else if (!duration) return;
    else if (action === 'play') toggle();
    else if (action === 'previous' || action === 'previous-alt') step(-1);
    else if (action === 'next' || action === 'next-alt') step(1);
    else if (action === 'back') step(-fps);
    else if (action === 'forward') step(fps);
    else if (action === 'zoom-in' && !board) zoomBy(0.75);
    else if (action === 'zoom-out' && !board) zoomBy(1 / 0.75);
    else if (action === 'zoom-fit' && !board) fitTimeline();
    else if (action === 'mute') toggleMute();
    else if (action === 'mark' && !board) mark();
    else if (action === 'snapshot' && version && !board && onSnapshot) onSnapshot();
    else if (action === 'loop') toggleLoop();
    else if (action === 'replay') { seek(loop?.start ?? 0); toggle(); }
    else if (action === 'peek' && other) {
      heldKey.current = event.code || event.key.toLowerCase();
      setHold(true);
    }
    else if (action === 'compare-a' && other) changeMode('single');
    else if (action === 'compare-b' && other) changeMode('other');
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    // Release the original physical key, even if a modifier or the binding changed first.
    const release = () => { heldKey.current = ''; setHold(false); };
    const up = (e: KeyboardEvent) => { if (heldKey.current === (e.code || e.key.toLowerCase())) release(); };
    document.addEventListener('keydown', keydown);
    document.addEventListener('keyup', up, true);
    window.addEventListener('blur', release);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', release);
    };
  }, []);

  function startMark(e: PointerEvent<HTMLDivElement>) {
    if (!version || e.button !== 0 || !duration || viewed !== 'single') return;
    const video = primary.current;
    if (!video || video.readyState < 2 || video.seeking || video.error) return notify('等待这一帧就绪后再标记');
    const at = video.currentTime;
    const playing = engine.isPlaying;
    engine.pause();
    if (Math.abs(engine.time - at) > .5 / fps) seek(at);
    drag.current = { type: 'mark', from: point(e), time: engine.time, playing };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function finishMark(e: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.type !== 'mark' || !version) return;
    drag.current = null;
    setDraw(undefined);
    const rect = rectangle(active.from, point(e));
    if (rect.w < .006 || rect.h < .006) {
      if (armed) notify('按住鼠标拖出一个区域');
      else if (!active.playing) toggle();
      return;
    }
    setArmed(false);
    const end = loop && loop.start <= active.time && active.time < loop.end ? loop.end : undefined;
    onMark({ versionId: version.id, time: active.time, rect, end });
  }
  function releaseDrag() {
    drag.current = null;
    setDraw(undefined);
    setWiping(false);
    wake();
  }

  const volume = engine.isMuted ? 0 : engine.currentVolume;
  const muted = !volume || !!original?.track.muted || original?.track.gain === 0;
  const marks = project.marks.filter(m => m.versionId === version?.id && m.time <= duration);
  const markIndex = marks.findIndex(m => m.id === marker?.id);
  const waiting = poster && (!source || source !== presented) && !error &&
    (source || project.jobs.findLast(j => j.type === 'preview')?.status !== 'error');
  const { shots: timelineShots } = currentShot(project, version, time);
  const pending = armed && !draw && '框选批注模式 · 在画面上拖动框出区域，Esc 取消';
  const overlay = immersive && idle && !armed;

  return <div className={'dp-player' + (board ? ' board' : '') + (immersive ? ' cinema' : '') + (compact ? ' compact' : '') + (overlay ? ' idle' : '')}
    onPointerMove={wake} onPointerDown={wake} onFocus={wake} onPointerCancel={releaseDrag}>
    {stems.map(stem => <Stem key={stem.track.id + stem.asset.id} {...stem} primary={!version && original === stem} engine={engine}
      speed={speed} onError={setError} onLength={onLength} />)}
    <div className="dp-stage">
      <div className={'dp-screen ' + viewed} style={{ '--dp-ratio': viewed === 'split' ? ratio * 2 : ratio } as CSSProperties}>
        {!version && !waiting && <TitleFrame project={project} audio={original?.url} bars={titlePeaks} progress={duration ? time / duration : 0} />}
        {waiting && <div className="dp-waiting">
          <img src={poster} alt="所选示例静帧" />
          <span role="status">{source ? '正在加载画面…' : '正在生成预览…'}</span>
        </div>}
        {version && <div className="dp-cell first">
          <div className={'dp-image' + (armed ? ' marking' : '')}
            style={{ aspectRatio: String(ratio), width: 'min(100cqw, ' + ratio * 100 + 'cqh)' }}
            onPointerDown={startMark} onPointerUp={finishMark}
            onPointerMove={e => { if (drag.current?.type === 'mark') setDraw(rectangle(drag.current.from, point(e))); }}>
            <video key={version.id} ref={primary} src={source} poster={poster} playsInline preload="auto" aria-label={version.label} />
            {!board && viewed === 'single' && box && <span className="dp-rect" data-drawing={!!draw} style={bounds(box)}>
              {!draw && <span className="dp-rect-tag" style={{ [box.y < .12 ? 'top' : 'bottom']: 'calc(100% + var(--vc-space-1))',
                [box.x > .8 ? 'right' : 'left']: 0 }}>
                {ordinal(markIndex >= 0 ? markIndex : marks.length)} · 批注
              </span>}
            </span>}
          </div>
        </div>}
        {other && <div className="dp-cell second" style={{ clipPath: viewed === 'wipe' ? 'inset(0 0 0 ' + pct(divider) + ')' : '' }}>
          <video ref={secondary} src={otherSource} muted playsInline preload="auto" aria-label={other.label}
            onLoadedMetadata={e => onLength(other.id, e.currentTarget.duration)}
            onError={() => setError('对照版本无法播放，请检查源文件。')} />
          {beyond && <div className="dp-end">对照版本已结束</div>}
        </div>}
        {viewed === 'wipe' && <div className="dp-divider" role="slider" tabIndex={0} aria-label="A/B 卷帘分界线"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(divider * 100)}
          aria-valuetext={`${Math.round(divider * 100)}%`}
          data-dragging={wiping ? 'true' : undefined} style={{ left: pct(divider) }}
          onKeyDown={e => {
            const delta = e.shiftKey ? 0.1 : 0.02;
            if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); setDivider(v => clamp(v - delta, 0, 1)); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); setDivider(v => clamp(v + delta, 0, 1)); }
            else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); setDivider(0); }
            else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); setDivider(1); }
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); }
          }}
          onPointerDown={e => { drag.current = { type: 'wipe' }; setWiping(true); e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => {
            if (drag.current?.type !== 'wipe') return;
            const rect = e.currentTarget.parentElement!.getBoundingClientRect();
            setDivider(clamp((e.clientX - rect.left) / rect.width, 0, 1));
          }} onPointerUp={releaseDrag}><span><CaretLeft size={12} weight="bold" /><CaretRight size={12} weight="bold" /></span></div>}
        {other && <div className="dp-labels">
          {viewed !== 'other' && <span className="dp-tag-a">A · {version?.label}</span>}
          {viewed !== 'single' && <span className="dp-tag-b">
            <span>B · {other.label}{short && ' · 至 ' + fmtTime2(otherDuration)}</span>（声音 A）
          </span>}
        </div>}
        <AnimatePresence>
          {(error || tip || pending) && (
            <motion.div
              key={error ? 'error' : tip ? 'tip' : 'pending'}
              role="status"
              className={'dp-toast' + (error ? ' error' : '')}
              initial={{ opacity: 0, y: 6, x: '-50%', scale: 0.97 }}
              animate={{ opacity: 1, y: 0, x: '-50%', scale: 1 }}
              exit={{ opacity: 0, y: 4, x: '-50%', scale: 0.97 }}
              transition={{ duration: 0.18, ease: UI_EASE_OUT }}
            >
              {error || tip || pending}{error && <button title="关闭提示" onClick={() => setError('')}><X size={14} /></button>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
    {(duration > 0 || version || immersive) && <div className="dp-controls" data-comparing={!!other && !board}>
      <div className="dp-tools">
        <div className="dp-info">
          <time className="dp-tc-now" ref={clock} />
          <span className="dp-tc-sep">/</span>
          <time className="dp-tc-total">{timecode(duration, version?.fps)}</time>
          {other && !board && <LayoutGroup id="dp-compare">
            <div className="dp-compare" role="group" aria-label="同声对比">
              <button className="dp-cmp-a" title={shortcuts.hint('只看当前版本 · ' + version?.label, 'compare-a')} aria-pressed={viewed === 'single'} onClick={() => changeMode('single')}>
                {viewed === 'single' && <SlideThumb layoutId="cmp" className="dp-slide-cmp" />}
                A
              </button>
              <button className="dp-cmp-b" title={shortcuts.hint('只看对照版 · ' + other.label, 'compare-b') +
                (shortcuts.label('peek') ? '　按住 ' + shortcuts.label('peek') + ' 暂看' : '')} aria-pressed={viewed === 'other'} onClick={() => changeMode('other')}>
                {viewed === 'other' && <SlideThumb layoutId="cmp" className="dp-slide-cmp is-b" />}
                B
              </button>
              <button title="并排对比" aria-label="并排对比" aria-pressed={viewed === 'split'} onClick={() => changeMode('split')}>
                {viewed === 'split' && <SlideThumb layoutId="cmp" className="dp-slide-cmp" />}
                <Columns size={16} />
              </button>
              <button title="卷帘对比" aria-label="卷帘对比" aria-pressed={viewed === 'wipe'} onClick={() => changeMode('wipe')}>
                {viewed === 'wipe' && <SlideThumb layoutId="cmp" className="dp-slide-cmp" />}
                <SquareHalf size={16} />
              </button>
            </div>
          </LayoutGroup>}
        </div>
        <div className="dp-transport">
          <IconButton title={shortcuts.hint(loop ? '清除循环' : '循环当前镜头', 'loop')} onClick={toggleLoop} disabled={!duration} aria-pressed={!!loop}>
            <Repeat size={16} />
          </IconButton>
          <IconButton title={shortcuts.hint('上一帧', 'previous', 'previous-alt')} disabled={!duration} onClick={() => step(-1)}><SkipBack size={16} weight="fill" /></IconButton>
          <IconButton className="dp-toggle" title={shortcuts.hint(paused ? '播放' : '暂停', 'play')} disabled={!duration} onClick={toggle}>
            {paused ? <Play size={14} weight="fill" /> : <Pause size={14} weight="fill" />}
          </IconButton>
          <IconButton title={shortcuts.hint('下一帧', 'next', 'next-alt')} disabled={!duration} onClick={() => step(1)}><SkipForward size={16} weight="fill" /></IconButton>
          <div className="dp-sound">
            <IconButton title={shortcuts.hint(volume ? '静音' : '开启声音', 'mute')} onClick={toggleMute}>
              {volume ? <SpeakerHigh size={16} /> : <SpeakerSlash size={16} />}
            </IconButton>
            <input type="range" aria-label="播放音量" min={0} max={1} step={.01} value={volume}
              style={{ '--vol': pct(volume) } as CSSProperties}
              onChange={e => { engine.setVolume(e.currentTarget.valueAsNumber); engine.setMuted(false); }} />
          </div>
        </div>
        <div className="dp-options">
          {duration > 0 && !board && (
            <div className="dp-zoom" role="group" aria-label="时间轴缩放">
              <IconButton title={shortcuts.hint('缩小时间轴', 'zoom-out')} disabled={!zoomed} onClick={() => zoomBy(1 / 0.75)}>
                <MagnifyingGlassMinus size={15} />
              </IconButton>
              {zoomed && (
                <button type="button" className="dp-zoom-reset" title={shortcuts.hint('适配全片时间轴', 'zoom-fit')}
                  onClick={fitTimeline}>{zoomRatio >= 10 ? Math.round(zoomRatio) : zoomRatio.toFixed(1)}×</button>
              )}
              <IconButton title={shortcuts.hint('放大时间轴', 'zoom-in')} disabled={!canZoomIn} onClick={() => zoomBy(0.75)}>
                <MagnifyingGlassPlus size={15} />
              </IconButton>
            </div>
          )}
          <button className="dp-rate" title="切换播放速度" onClick={() => {
            const speeds = [1, 1.25, 1.5, 2, .25, .5, .75];
            setSpeed(speeds[(speeds.indexOf(speed) + 1) % speeds.length]);
          }}>{Number.isInteger(speed) ? speed.toFixed(1) : speed}×</button>
          {version && !board && <>
            {onSnapshot && <IconButton className="dp-snap" title={shortcuts.hint('截取当前画面', 'snapshot')} onClick={onSnapshot}><Camera size={16} /></IconButton>}
            <IconButton title={shortcuts.hint('框选批注', 'mark')} aria-pressed={armed} onClick={mark}><SelectionPlus size={16} /></IconButton>
          </>}
          {immersive && onExit && <IconButton title="退出放映　Esc" onClick={onExit}><ArrowsIn size={16} /></IconButton>}
          {!immersive && !board && onEnterCinema && <IconButton title={shortcuts.hint('进入放映', 'cinema')} onClick={onEnterCinema}><ArrowsOutSimple size={16} /></IconButton>}
        </div>
      </div>
      {duration > 0 && <ReviewTimeline engine={engine} duration={duration} fps={version?.fps} time={time}
        projectId={project.id} source={source} saved={timelineShots} marks={marks} board={board}
        audio={audioLabel} peaks={peaks} start={original?.track.start ?? 0} length={audioLength} muted={muted}
        viewRange={board ? [0, duration] : activeRange} onViewRangeChange={board ? undefined : setViewRange}
        seek={seek} onJump={m => onGoToMark ? onGoToMark(m) : seek(m.time)}
        onScrubbing={active => { if (active) drag.current = { type: 'scrub' }; else releaseDrag(); }} />}
    </div>}
  </div>;
}
