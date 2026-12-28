import {
  useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo,
  useReducer, useRef, useState, type CSSProperties, type PointerEvent, type Ref,
} from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  ArrowsIn, CaretLeft, CaretRight, Columns, FilmSlate, Pause, Play, Repeat, Selection,
  SpeakerHigh, SpeakerSlash, SquareHalf, X,
} from '@phosphor-icons/react';
import type { Mark, Project, Version } from '../../../shared/desktop.ts';
import { PlaybackEngine } from '../engine/PlaybackEngine.ts';
import { UI_EASE_OUT } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { clamp, fmtTime2 } from '../lib/time.ts';
import { selection } from '../rehearsal/playerTime.ts';
import { currentShot, kinds, message, running } from './model.ts';
import { follow, onFrame, rectangle, type Point, type Rect } from './playback.ts';
import { resumeMix, Stem, usePeaks } from './playerAudio.tsx';
import { frameOf, IconButton } from './ui.tsx';
import './player.css';

export type PlayerHandle = {
  seek(time: number): void;
  pause(): void;
  time(): number;
  duration(): number;
  mark(): void;
  range(): [number, number] | undefined;
  snapshot(): Promise<{ data: Uint8Array; name: string; time: number } | null>;
};
type PendingMark = Omit<Mark, 'id' | 'text'>;
type Props = {
  ref?: Ref<PlayerHandle>;
  project: Project;
  version?: Version;
  compare?: Version;
  immersive?: boolean;
  compact?: boolean;
  marker?: PendingMark;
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

function TitleFrame({ project, audio, progress }: { project: Project; audio?: string; progress: number }) {
  const bars = usePeaks(audio);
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
    <div aria-hidden className="dp-lights" />
    <div aria-hidden className="dp-gate-corners" />
    <div className="dp-opening">
      <span>{kinds[project.kind]}</span>
      <h2>{project.title}</h2>
      {project.brief.trim() && project.brief.trim() !== project.title && <p>{project.brief}</p>}
      {bars.length > 0 && <div className="dp-wave" aria-label="原声音频波形">
        {bars.map((bar, i) => <i key={i} style={{ height: pct(bar) }} className={i / bars.length <= progress ? 'past' : ''} />)}
      </div>}
      {project.live ? <button type="button" onClick={preview} disabled={working}>
        <FilmSlate size={17} />{working ? '正在生成预览…' : '生成工程预览'}</button>
        : <small>{audio ? '播放原声，选一段开始构思画面' : '在右侧对话中构思第一幕，或直接交给团队试拍'}</small>}
      {error && <div role="alert">{error}</div>}
    </div>
  </div>;
}

type Mode = 'single' | 'split' | 'wipe' | 'other';
type Drag = { type: 'mark'; from: Point; time: number; playing: boolean } | { type: 'wipe' } |
  { type: 'scrub'; from: number; select: boolean };

export function Player({ ref, project, version, compare, compact, immersive, marker, onPosition, onDuration, onMark, onExit, onIdle }: Props) {
  const media = (path: string) => window.studio!.media(project.id, path);
  const source = version && media(version.path);
  const other = version && compare?.id !== version.id ? compare : undefined;
  const otherSource = other && media(other.path);
  const tracks = version?.id !== project.selected && version?.tracks ? version.tracks : project.tracks;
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
  const fps = version?.fps || 30;
  const otherDuration = other && (lengths[other.id] || other.duration);
  const engine = useMemo(() => new PlaybackEngine({ duration, fps }), [project.id]);
  const [, update] = useReducer(n => n + 1, 0);
  const [mode, setMode] = useState<Mode>('single');
  const [hold, setHold] = useState(false);
  const [divider, setDivider] = useState(.5);
  const [draw, setDraw] = useState<Rect>();
  const [armed, setArmed] = useState(false);
  const [idle, setIdle] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [aspect, setAspect] = useState<{ url: string; ratio: number }>();
  const [hover, setHover] = useState<number>();
  const [scrubbing, setScrubbing] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [error, setError] = useState('');
  const [tip, setTip] = useState('');
  const tipTimer = useRef(0), idleTimer = useRef(0);
  const drag = useRef<Drag>(null);
  const primary = useRef<HTMLVideoElement>(null), secondary = useRef<HTMLVideoElement>(null);
  const initialized = useRef(false);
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
  useLayoutEffect(() => {
    engine.onMediaError = setError;
    const off = engine.onSlow(report);
    return () => { off(); engine.dispose(); };
  }, [engine]);
  useLayoutEffect(() => {
    engine.updateMeta({ duration, fps });
    if (duration && !initialized.current) {
      initialized.current = true;
      engine.seek(onFrame(project.position, fps, duration));
    }
  }, [engine, duration, fps]);

  // The first version remains the sole clock and soundtrack, even when the viewer holds Q.
  useLayoutEffect(() => {
    const video = primary.current;
    setError('');
    setArmed(false);
    setHold(false);
    setDraw(undefined);
    drag.current = null;
    if (!video || !source) return;
    const metadata = () => {
      onLength(version!.id, video.duration);
      if (video.videoHeight) setAspect({ url: source, ratio: video.videoWidth / video.videoHeight });
      engine.updateMediaSpan({ start: 0, end: video.duration });
    };
    engine.attachMedia(video, { start: 0, end: version?.duration || engine.duration });
    video.addEventListener('loadedmetadata', metadata);
    if (video.readyState >= 1) metadata();
    return () => {
      video.removeEventListener('loadedmetadata', metadata);
      engine.detachMedia(video);
    };
  }, [engine, source, version?.id, onLength]);

  const hasMix = tracks.length > 0;
  useLayoutEffect(() => {
    const video = primary.current;
    if (!video) return;
    video.playbackRate = speed;
    video.muted = hasMix || engine.isMuted;
    return engine.onSlow(() => { video.muted = hasMix || engine.isMuted; });
  }, [engine, source, speed, hasMix]);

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
    engine.pause();
    engine.seek(onFrame(value, fps, duration));
  }
  function toggle() {
    if (!duration) return;
    setArmed(false);
    if (engine.isPlaying) engine.pause();
    else { resumeMix(); engine.play(); }
  }
  function mark() {
    if (!version || !duration) return;
    setHold(false);
    setMode('single');
    engine.pause();
    setArmed(!armed);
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
  async function snapshot(): Promise<{ data: Uint8Array; name: string; time: number } | null> {
    const video = primary.current;
    if (!video || !version || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      notify('等待画面帧就绪后再截取');
      return null;
    }
    const maxW = 1920;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return null;
      const data = new Uint8Array(await blob.arrayBuffer());
      const at = engine.time;
      const mins = String(Math.floor(at / 60)).padStart(2, '0');
      const secs = (at % 60).toFixed(2).padStart(5, '0');
      return { data, name: `frame-${mins}-${secs}.png`, time: at };
    } catch {
      notify('无法截取当前画面帧');
      return null;
    }
  }
  function step(delta: number) { seek(engine.time + delta / fps); }
  useImperativeHandle(ref, () => ({
    seek, pause: () => engine.pause(), time: () => engine.time, duration: () => duration, mark,
    range: () => engine.loopRange ? [engine.loopRange.start, engine.loopRange.end] : undefined,
    snapshot,
  }));

  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey ||
        document.querySelector('dialog[open]') || (event.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')) return;
    wake();
    if (drag.current) return;
    const key = event.key.toLowerCase();
    if (event.repeat && !['arrowleft', 'arrowright', ',', '.'].includes(key)) return;
    if (key === 'escape' && armed) setArmed(false);
    else if (key === 'escape' && immersive) onExit?.();
    else if (!duration) return;
    else if (key === ' ') toggle();
    else if (key === 'arrowleft' || key === ',') step(event.shiftKey ? -fps : -1);
    else if (key === 'arrowright' || key === '.') step(event.shiftKey ? fps : 1);
    else if (key === 'm') engine.setMuted(!engine.isMuted);
    else if (key === 'd') mark();
    else if (key === 'l') toggleLoop();
    else if (key === 'r') { seek(loop?.start ?? 0); toggle(); }
    else if (key === 'q' && other) setHold(true);
    else if (key === '1' && other) changeMode('single');
    else if (key === '2' && other) changeMode('other');
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const release = () => setHold(false);
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'q') release(); };
    document.addEventListener('keydown', keydown);
    document.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('keyup', up);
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
  function timeline(e: PointerEvent<HTMLDivElement>) {
    const at = point(e).x * duration;
    setHover(at);
    const active = drag.current;
    if (!active || active.type !== 'scrub') return;
    if (active.select) {
      const range = selection(active.from, at, undefined, [0, duration], fps, duration);
      if (range) { engine.setLoop(...range); seek(range[0]); }
    } else seek(at);
  }
  function releaseDrag() {
    drag.current = null;
    setDraw(undefined);
    setScrubbing(false);
    setWiping(false);
    wake();
  }

  const volume = engine.isMuted ? 0 : engine.currentVolume;
  const marks = project.marks.filter(m => m.versionId === version?.id && m.time <= duration);
  const { shots: timelineShots } = currentShot(project, version, time);
  const shotCuts = duration > 0
    ? timelineShots.map(s => s.start).filter(t => t > 0.02 && t < duration - 0.02)
    : [];
  const pending = armed && !draw && '框选批注模式 · 在画面上拖动框出区域，Esc 取消';
  const labels = viewed !== 'single' && other;
  const overlay = immersive && idle && !armed;

  return <div className={'dp-player' + (immersive ? ' cinema' : '') + (compact ? ' compact' : '') + (overlay ? ' idle' : '')}
    onPointerMove={wake} onPointerDown={wake} onFocus={wake} onPointerCancel={releaseDrag}>
    {stems.map(stem => <Stem key={stem.track.id + stem.asset.id} {...stem} primary={!version && original === stem} engine={engine}
      speed={speed} onError={setError} onLength={onLength} />)}
    <div className={'dp-screen ' + viewed}>
      {!version && <TitleFrame project={project} audio={original?.url} progress={duration ? time / duration : 0} />}
      {version && <div className="dp-cell first">
        <div className={'dp-image' + (armed ? ' marking' : '')}
          style={{ aspectRatio: String(ratio), width: 'min(100cqw, ' + ratio * 100 + 'cqh)' }}
          onPointerDown={startMark} onPointerUp={finishMark}
          onPointerMove={e => { if (drag.current?.type === 'mark') setDraw(rectangle(drag.current.from, point(e))); }}>
          <video ref={primary} src={source} playsInline preload="auto" aria-label={version.label} />
          {viewed === 'single' && box && <span className="dp-rect" style={bounds(box)} />}
        </div>
      </div>}
      {other && <div className="dp-cell second" style={{ clipPath: viewed === 'wipe' ? 'inset(0 0 0 ' + pct(divider) + ')' : '' }}>
        <video ref={secondary} src={otherSource} muted playsInline preload="auto" aria-label={other.label}
          onLoadedMetadata={e => onLength(other.id, e.currentTarget.duration)}
          onError={() => setError('对照版本无法播放，请检查源文件。')} />
        {beyond && <div className="dp-end">对照版本已结束</div>}
      </div>}
      {viewed === 'wipe' && <div className="dp-divider" data-dragging={wiping ? 'true' : undefined} style={{ left: pct(divider) }}
        onPointerDown={e => { drag.current = { type: 'wipe' }; setWiping(true); e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => {
          if (drag.current?.type !== 'wipe') return;
          const rect = e.currentTarget.parentElement!.getBoundingClientRect();
          setDivider(clamp((e.clientX - rect.left) / rect.width, 0, 1));
        }} onPointerUp={releaseDrag}><span><CaretLeft weight="bold" /><CaretRight weight="bold" /></span></div>}
      {labels && <div className="dp-labels">
        {viewed !== 'other' && <span className="dp-tag-a"><i>A</i>{version?.label}</span>}
        <span className="dp-tag-b"><i>B</i>{other.label}{short && ' · 至 ' + fmtTime2(otherDuration)}</span>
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
            {error || tip || pending}{error && <button title="关闭提示" onClick={() => setError('')}><X /></button>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    {(duration > 0 || version || immersive) && <div className="dp-controls">
      {duration > 0 && <div className="dp-time" data-scrubbing={scrubbing ? 'true' : undefined} role="slider" tabIndex={0} aria-label="播放位置" aria-valuenow={time}
        aria-valuemin={0} aria-valuemax={duration} aria-valuetext={fmtTime2(time)} title="拖动定位，按住 Shift 拖动设置循环区间"
        onPointerDown={e => {
          if (e.button !== 0) return;
          drag.current = { type: 'scrub', from: point(e).x * duration, select: e.shiftKey };
          setScrubbing(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          timeline(e);
        }} onPointerMove={timeline} onPointerUp={releaseDrag} onPointerLeave={() => setHover(undefined)}>
        <div className="dp-rail">
          {shotCuts.map((cut, idx) => <b key={idx} className="dp-cut" style={{ left: pct(cut / duration) }} />)}
          {loop && <span className="dp-span" style={{ left: pct(loop.start / duration), width: pct((loop.end - loop.start) / duration) }} />}
          <div className="dp-elapsed" style={{ width: pct(time / duration) }} />
          {marks.map(m => <i key={m.id} title={fmtTime2(m.time) + ' · ' + m.text} style={{ left: pct(m.time / duration) }} />)}
        </div>
        {hover !== undefined && <time style={{ left: 'clamp(52px, ' + pct(hover / duration) + ', 100% - 52px)' }}>
          {fmtTime2(hover)}<span>{frameOf(hover, fps)}</span>
        </time>}
      </div>}
      <div className="dp-tools">
        <div className="dp-info">
          <time className="dp-tc-now">{fmtTime2(time)}</time>
          <span className="dp-tc-sep">/</span>
          <time className="dp-tc-total">{fmtTime2(duration)}</time>
          {duration > 0 && <em className="dp-frame">{frameOf(time, fps)}</em>}
          {other && <LayoutGroup id="dp-compare">
            <div className="dp-compare" role="group" aria-label="同声对比">
              <button className="dp-cmp-a" title={'只看当前版本 · 1　' + version?.label} aria-pressed={viewed === 'single'} onClick={() => changeMode('single')}>
                {viewed === 'single' && <SlideThumb layoutId="cmp" className="dp-slide-cmp" />}
                A
              </button>
              <button className="dp-cmp-b" title={'只看对照版 · 2　按住 Q 暂看　' + other.label} aria-pressed={viewed === 'other'} onClick={() => changeMode('other')}>
                {viewed === 'other' && <SlideThumb layoutId="cmp" className="dp-slide-cmp is-b" />}
                B
              </button>
              <button title="并排对比" aria-label="并排对比" aria-pressed={viewed === 'split'} onClick={() => changeMode('split')}>
                {viewed === 'split' && <SlideThumb layoutId="cmp" className="dp-slide-cmp" />}
                <Columns />
              </button>
              <button title="卷帘对比" aria-label="卷帘对比" aria-pressed={viewed === 'wipe'} onClick={() => changeMode('wipe')}>
                {viewed === 'wipe' && <SlideThumb layoutId="cmp" className="dp-slide-cmp" />}
                <SquareHalf />
              </button>
            </div>
          </LayoutGroup>}
        </div>
        <div className="dp-transport">
          <IconButton title="上一帧　←" disabled={!duration} onClick={() => step(-1)}><CaretLeft weight="bold" /></IconButton>
          <IconButton className="dp-toggle" title={paused ? '播放　空格' : '暂停　空格'} disabled={!duration} onClick={toggle}>
            {paused ? <Play weight="fill" /> : <Pause weight="fill" />}
          </IconButton>
          <IconButton title="下一帧　→" disabled={!duration} onClick={() => step(1)}><CaretRight weight="bold" /></IconButton>
        </div>
        <div className="dp-options">
          <IconButton title={loop ? '清除循环　L' : '循环当前镜头　L'} onClick={toggleLoop} disabled={!duration} aria-pressed={!!loop}>
            <Repeat weight="bold" />
          </IconButton>
          {version && <IconButton title="框选批注　D" aria-pressed={armed} onClick={mark}><Selection /></IconButton>}
          <button className="dp-rate" title="切换播放速度" onClick={() => {
            const speeds = [1, 1.25, 1.5, 2, .25, .5, .75];
            setSpeed(speeds[(speeds.indexOf(speed) + 1) % speeds.length]);
          }}>{speed}×</button>
          <div className="dp-sound">
            <IconButton title={volume ? '静音　M' : '开启声音　M'} onClick={() => {
              if (!engine.currentVolume) engine.setVolume(1);
              engine.setMuted(!!volume);
            }}>{volume ? <SpeakerHigh /> : <SpeakerSlash />}</IconButton>
            <input type="range" aria-label="播放音量" min={0} max={1} step={.01} value={volume}
              style={{ '--vol': pct(volume) } as CSSProperties}
              onChange={e => { engine.setVolume(e.currentTarget.valueAsNumber); engine.setMuted(false); }} />
          </div>
          {immersive && onExit && <IconButton title="退出放映　Esc" onClick={onExit}><ArrowsIn /></IconButton>}
        </div>
      </div>
    </div>}
  </div>;
}
