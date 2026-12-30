import {
  memo, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState,
  type ComponentPropsWithoutRef, type PointerEvent, type Ref,
} from 'react';
import type { Focus } from '../../../shared/rehearsal.ts';
import type { Region } from '../../../shared/annotation.ts';
import { clamp, fmtTime2 } from '../lib/time.ts';
import { PlayerTime, selection } from './playerTime.ts';
import './Player.css';

export type PlayerHandle = {
  capture(): Focus | null;
  seek(focus: Focus): void;
  mark(): void;
  playContext(): void;
};

type Mode = 'single' | 'split' | 'wipe';
type Props = {
  ref: Ref<PlayerHandle>;
  takes: {id: string; label: string; url: string; strip: string}[];
  audio: string; fps: number; duration: number; offset: number; peaks: number[];
  active: string; pair: [string, string]; mode: Mode;
  initial: Focus; marker?: Focus; markable?: boolean;
  onMode(mode: Mode): void; onActive(id: string): void;
  onMark(focus: Focus): void; onPosition(focus: Focus): void;
  onContextChange?(running: boolean): void;
};

const paths = {
  replay: 'M3 5v6h6M3 11a9 9 0 119 10 9 9 0 01-7-3.5',
  prev: 'M5 5v14M19 6 9.5 12 19 18Z', next: 'M19 5v14M5 6l9.5 6L5 18Z',
  play: 'M6 3.8 20 12 6 20.2Z', pause: 'M6.5 4.5h3v15h-3zM14.5 4.5h3v15h-3z',
  repeat: 'M17 2.5 21 6l-4 3.5M21 6H7a4 4 0 00-4 4v1M7 21.5 3 18l4-3.5M3 18h14a4 4 0 004-4v-1',
  volume: 'M3 9h4l5-4v14l-5-4H3ZM15.5 8a6 6 0 010 8M18.5 5a10 10 0 010 14',
  muted: 'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6M22 9l-6 6',
  expand: 'M3 9V4h6M15 4h6v5M21 15v5h-6M9 20H3v-5',
  shrink: 'M9 4v5H3M21 9h-6V4M15 20v-5h6M3 15h6v5',
  range: 'M8 4H5v16h3M16 4h3v16h-3M9 12h6',
  film: 'M3 4h18v16H3ZM7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4',
  music: 'M9 17V5l11-2v12M9 9l11-2M9 17a3 2.6 0 11-6 0 3 2.6 0 116 0M20 15a3 2.6 0 11-6 0 3 2.6 0 116 0',
  timeline: 'M3 4h18v6H3zM3 14h18v6H3zM8 4v6m6-6v6',
  folded: 'M3 17h18M7 11l5-5 5 5', slide: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  box: 'M8 3H4a1 1 0 00-1 1v4M16 3h4a1 1 0 011 1v4M3 16v4a1 1 0 001 1h4M21 16v4a1 1 0 01-1 1h-4M8 12h8M12 8v8',
};

function icon(name: keyof typeof paths) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" fill={name === 'play' || name === 'pause' ? 'currentColor' : 'none'}>
    <path d={paths[name]} />
  </svg>;
}

function keyOf(id: string) { return id === 'base' ? '0' : id.toUpperCase(); }
const pct = (n: number) => n * 100 + '%';
type Point = {x: number; y: number};
function point(e: PointerEvent): Point {
  const box = e.currentTarget.getBoundingClientRect();
  return {
    x: clamp((e.clientX - box.left) / box.width, 0, 1),
    y: clamp((e.clientY - box.top) / box.height, 0, 1),
  };
}

function region(a: Point, b: Point): Region {
  const w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
  if (w < .012 || h < .02) return {kind: 'point', ...a};
  return {kind: 'box', x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w, h};
}

// 画面轨与波形随素材、尺寸和主题变化重绘，播放时只移动游标。
const Tracks = memo(function Tracks({strip, peaks, offset, duration}: Pick<Props, 'peaks'|'offset'|'duration'> & {strip: string}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const film = useRef<HTMLDivElement>(null);
  const [tiles, setTiles] = useState(14);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = canvas.current!;
    function paint() {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      setWidth(w);
      const filmHeight = film.current!.clientHeight;
      if (filmHeight) setTiles(clamp(Math.floor(w / (filmHeight * 16 / 9)), 1, 14));
      const scale = window.devicePixelRatio || 1;
      el.width = w * scale;
      el.height = h * scale;
      const ctx = el.getContext('2d')!;
      ctx.scale(scale, scale);
      ctx.fillStyle = getComputedStyle(el).color || 'currentColor';
      const bars = Math.floor(w / 3);
      for (let i = 0; i < bars; ++i) {
        const start = Math.floor(peaks.length * i / bars);
        const end = Math.max(start + 1, Math.floor(peaks.length * (i + 1) / bars));
        let sum = 0;
        for (let j = start; j < end; ++j) sum += peaks[j] ?? 0;
        const size = clamp(Math.round(sum / (end - start) * h), 2, h - 2);
        ctx.fillRect(Math.round(i * w / bars), (h - size) / 2, 2, size);
      }
    }
    const resize = new ResizeObserver(paint);
    resize.observe(el);
    resize.observe(film.current!);
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { resize.disconnect(); theme.disconnect(); };
  }, [peaks]);
  const step = [1, 2, 3, 4, 5, 10].find(v => v * width / duration > 65) ?? 10;
  const ticks = [];
  for (let i = Math.ceil(offset * 4 / step); i * step / 4 < offset + duration; i++) {
    const at = i * step / 4, fraction = (at - offset) / duration;
    const big = i % 4 === 0 && Math.min(fraction, 1 - fraction) * width > 19;
    ticks.push(<span key={i} style={{left: pct(fraction)}} className={big ? 'rp-big' : ''}>
      {big && <time>{fmtTime2(at).slice(0, -3)}</time>}
    </span>);
  }
  return <>
    <div className="rp-ruler">{ticks}</div>
    <div className="rp-strip" ref={film}>
      {Array.from({length: tiles}, (_, i) => {
        const tile = Math.floor((i + .5) * 14 / tiles);
        return <span key={i} style={{backgroundImage: 'url(' + JSON.stringify(strip) + ')',
          backgroundPosition: pct(tile / 13) + ' center'}} />;
      })}
    </div>
    <canvas className="rp-wave" ref={canvas} />
  </>;
});

type Drag =
  | {type: 'mark'; start: Point; focus: Focus}
  | {type: 'wipe'}
  | {type: 'track'; from: number; wave: boolean; edge?: 'in' | 'out'; selected: boolean};

function TakeVideo({clock, take, ...props}: ComponentPropsWithoutRef<'video'> & {clock?: PlayerTime; take: string}) {
  const ref = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => clock?.attach(take, ref.current!), [clock, take]);
  return <video ref={ref} data-take={take} muted playsInline preload="auto" {...props} />;
}

export function Player(props: Props) {
  const {ref, audio, takes, mode, active, pair, marker, markable = true, initial, offset, duration,
    fps, peaks, onActive, onMode, onPosition, onMark} = props;
  const sound = useRef<HTMLAudioElement>(null);
  const [clock, setClock] = useState<PlayerTime>();
  const [, redraw] = useReducer(n => n + 1, 0);
  const [held, setHeld] = useState<string>();
  const [wipe, setWipe] = useState(.5);
  const [marking, setMarking] = useState(false);
  const [drawing, setDrawing] = useState<Region>();
  const [hover, setHover] = useState<number>();
  const [immersed, setImmersed] = useState(false);
  const [idle, setIdle] = useState(false);
  const [compact, setCompact] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState('');
  const [tip, setTip] = useState('');
  const drag = useRef<Drag | null>(null);
  const plainClick = useRef(false);
  const savePosition = useRef(false);
  const defaultRange = useRef(initial.range);
  const previousTake = useRef(active);
  const clickTimer = useRef(0), idleTimer = useRef(0), tipTimer = useRef(0);
  const visible = held ?? active;
  const take = takes.find(t => t.id === visible);
  const shown = mode === 'single' ? [visible] : pair;
  const frame = clock?.frame ?? initial.frame;
  const range = clock?.range ?? initial.range;
  const running = clock?.resume != null;
  const playing = !!clock?.playing;
  const ready = clock?.ready(...shown);
  const seekPending = !playing && !ready;
  const aligning = seekPending && (mode !== 'single' || !!held);
  const selectionStyle = {left: pct(range[0] / duration), right: pct(1 - range[1] / duration)};
  const position = pct(frame / fps / duration);
  const showMarker = marker?.take === visible && marker.frame === frame && mode === 'single' && ready;
  const box = drawing ?? (showMarker ? marker?.region : undefined);

  useLayoutEffect(() => {
    const c = new PlayerTime({
      audio: sound.current!, fps, duration, frame: initial.frame, range: initial.range, redraw,
      stopped(message) { savePosition.current = true; if (message) setError(message); },
    });
    setError('');
    setClock(c);
    return () => c.dispose();
  }, [audio, fps, duration]);

  useLayoutEffect(() => { clock?.setSpeed(speed); }, [clock, speed]);
  useEffect(() => { props.onContextChange?.(running); }, [running]);
  useLayoutEffect(() => {
    // 隐藏的视频可能未上报呈现帧。按住 Q 或切到并排/划像时，重新定位还没对齐的画面。
    if (clock && !clock.playing && !clock.ready(...shown)) clock.seek(clock.frame);
  }, [clock, shown[0], shown[1]]);
  useLayoutEffect(() => {
    if (previousTake.current !== active) {
      previousTake.current = active;
      savePosition.current = true;
      setHeld(undefined);
      cancelMark();
    }
    if (clock && savePosition.current && !drag.current && !held && (clock.playing || clock.ready(...shown))) {
      savePosition.current = false;
      onPosition(focus(clock));
    }
  });
  useEffect(() => {
    if (mode !== 'single' || !markable) cancelMark();
    if (mode !== 'single') setHeld(undefined);
  }, [mode, markable]);

  function focus(c: PlayerTime): Focus { return {take: active, frame: c.frame, range: [...c.range]}; }
  function cancelMark() {
    if (drag.current?.type === 'mark') drag.current = null;
    setDrawing(undefined);
    setMarking(false);
  }
  function notify(message: string) {
    clearTimeout(tipTimer.current);
    setTip(message);
    tipTimer.current = window.setTimeout(() => setTip(''), 1400);
  }
  function moveTo(f: Focus) {
    clearTimeout(clickTimer.current);
    cancelMark();
    setHeld(undefined);
    onMode('single');
    if (active !== f.take) onActive(f.take);
    if (!clock) return;
    clock.range = [...f.range];
    clock.seek(f.frame);
    savePosition.current = true;
  }
  function capture(): Focus | null {
    clearTimeout(clickTimer.current);
    if (!clock || held || drag.current) return null;
    clock.pause(active);
    if (!shown.includes(active) || !clock.ready(...shown)) {
      savePosition.current = true;
      notify('正在定位，请等画面就绪后再标记');
      return null;
    }
    if (mode !== 'single') onMode('single');
    // 同步通知，外层若立即提交决定，可以取消刚排队的定位保存。
    savePosition.current = false;
    const f = focus(clock);
    onPosition(f);
    return f;
  }
  function mark() {
    if (!markable || held || drag.current || !clock || immersed) return;
    if (marking) { cancelMark(); return; }
    clearTimeout(clickTimer.current);
    onMode('single');
    clock.pause(active);
    savePosition.current = true;
    setMarking(true);
  }
  function play(action: 'toggle' | 'replay' | 'context' = 'toggle') {
    if (!clock || held || drag.current) return;
    cancelMark();
    if (action === 'toggle' && clock.playing) {
      clock.pause(visible);
      savePosition.current = true;
    } else {
      clock.play(action === 'toggle' ? 'play' : action);
    }
  }
  useImperativeHandle(ref, () => ({capture, seek: moveTo, mark, playContext: () => play('context')}));

  function step(delta: number) {
    if (!clock) return;
    clock.seek(clock.frame + delta);
    savePosition.current = true;
  }
  function toggleLoop() {
    if (clock) { clock.loop = !clock.loop; redraw(); }
  }
  function resetRange() {
    if (!clock) return;
    clock.range = [...defaultRange.current];
    clock.loop = true;
    clock.seek(Math.round(clock.range[0] * fps));
    savePosition.current = true;
  }
  function choose(id: string) {
    cancelMark();
    setHeld(undefined);
    onActive(id);
    onMode('single');
    wake();
  }
  function wake() {
    clearTimeout(idleTimer.current);
    setIdle(false);
    if (immersed) idleTimer.current = window.setTimeout(() => { if (!drag.current) setIdle(true); }, 2100);
  }
  function toggleImmersion() {
    cancelMark();
    setImmersed(v => !v);
    setHover(undefined);
  }
  useEffect(() => {
    wake();
    return () => clearTimeout(idleTimer.current);
  }, [immersed]);
  useEffect(() => () => { clearTimeout(clickTimer.current); clearTimeout(tipTimer.current); }, []);

  const keydown = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
      (e.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]') || document.querySelector('dialog[open]')) return;
    if (drag.current || held) return;
    const key = e.key.toLowerCase();
    if (key === 'tab') { wake(); return; }
    if (e.repeat && !['arrowleft','arrowright'].includes(key)) return;
    if (key === 'q' && mode === 'single' && !marking) setHeld(pair.find(id => id !== active));
    else if (key === ' ') play();
    else if (key === 'arrowleft' || key === 'arrowright') step(key === 'arrowleft' ? -1 : 1);
    else if (key === 'd') mark();
    else if (key === 'r') play('replay');
    else if (key === 'f' || (key === 'escape' && immersed)) toggleImmersion();
    else if (key === 'escape' && marking) cancelMark();
    else if (key === 'l') toggleLoop();
    else if (key === 'm') setMuted(v => !v);
    else if (key === 't' && !immersed) setCompact(v => !v);
    else if (key === '1' || key === '2') choose(pair[Number(key) - 1]);
    else {
      const version = takes.find(t => keyOf(t.id).toLowerCase() === key);
      if (!version) return;
      choose(version.id);
    }
    e.preventDefault();
    clearTimeout(clickTimer.current);
    wake();
  });
  useEffect(() => {
    const release = () => setHeld(undefined);
    const keyup = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'q') release(); };
    const hide = () => {
      if (!document.hidden) return;
      release();
      if (clock?.playing) { clock.pause(); savePosition.current = true; }
    };
    const cancelClick = () => clearTimeout(clickTimer.current);
    document.addEventListener('pointerdown', cancelClick, true);
    document.addEventListener('keydown', keydown);
    document.addEventListener('keyup', keyup);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('blur', release);
    return () => {
      document.removeEventListener('pointerdown', cancelClick, true);
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('keyup', keyup);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('blur', release);
    };
  }, [clock]);

  function startScreen(e: PointerEvent) {
    plainClick.current = false;
    if (e.button !== 0 || held || drag.current || !clock) return;
    const p = point(e);
    if (mode === 'wipe') {
      drag.current = {type: 'wipe'};
      setWipe(clamp(p.x, .02, .98));
    } else if (marking && mode === 'single') {
      if (!clock.ready(active)) return;
      drag.current = {type: 'mark', start: p, focus: focus(clock)};
      setDrawing({kind: 'point', ...p});
    } else if (mode === 'split') {
      choose(pair[p.x > .5 ? 1 : 0]);
      return;
    } else {
      plainClick.current = !(idle && e.pointerType === 'touch');
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function startTrack(e: PointerEvent) {
    if (e.button !== 0 || held || drag.current || !clock) return;
    const el = e.target as HTMLElement;
    if (el.closest('.rp-pin') && marker) { moveTo(marker); return; }
    const from = point(e).x * duration;
    const edge = el.dataset.edge as 'in' | 'out' | undefined;
    drag.current = {type: 'track', edge, from, wave: el.classList.contains('rp-wave'), selected: !!edge};
    e.currentTarget.setPointerCapture(e.pointerId);
    clock.seek(edge ? clock.frame : Math.round(from * fps));
  }
  function move(e: PointerEvent) {
    const d = drag.current;
    if (!clock || !d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const p = point(e);
    if (d.type === 'wipe') setWipe(clamp(p.x, .02, .98));
    if (d.type === 'mark') setDrawing(region(d.start, p));
    if (d.type === 'track') {
      const t = p.x * duration;
      const next = (d.edge || d.wave) && selection(d.from, t, d.edge, clock.range, fps, duration);
      if (next) {
        clock.range = next;
        clock.loop = true;
        d.selected = true;
      }
      clock.seek(Math.round(t * fps));
    }
  }
  function end(e: PointerEvent) {
    const d = drag.current;
    if (!d || !clock || (e.type === 'pointerup' && !e.currentTarget.hasPointerCapture(e.pointerId))) return;
    drag.current = null;
    if (d.type === 'mark') {
      // 框选中的版本、帧或解码状态一旦改变，宁可放弃本次框选。
      if (e.type === 'pointerup' && active === d.focus.take && clock.frame === d.focus.frame && clock.ready(active)) {
        onMark({...d.focus, region: region(d.start, point(e))});
      }
      cancelMark();
    }
    if (d.type === 'track') {
      if (d.selected) clock.seek(Math.round(clock.range[0] * fps));
      setHover(undefined);
      savePosition.current = true;
      redraw();
    }
    wake();
  }
  const gesture = {onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end};
  const adjusting = drag.current?.type === 'track' && drag.current.selected;
  const focusLabel = immersed ? '退出沉浸' : '沉浸观看';
  const playLabel = playing ? '暂停' : '播放';
  const foldLabel = compact ? '展开画面轨' : '收起画面轨';
  const title = (id: string) => takes.find(t => t.id === id)?.label;
  const bounds = fmtTime2(offset + range[0]) + ' – ' + fmtTime2(offset + range[1]) + '   ' + (range[1] - range[0]).toFixed(1) + ' s';
  const hint = error || tip || (seekPending && !aligning ? '正在定位画面…' :
    marking && !drawing ? '点击标点，拖动画框  ·  Esc 取消' : '');
  return <section className={'rp-player' + (immersed ? ' rp-cinema' : '') + (idle ? ' rp-idle' : '')}
    aria-label="试片监视器" onPointerMove={immersed ? wake : undefined} onPointerDown={immersed ? wake : undefined}>
    <audio ref={sound} src={audio} muted={muted} preload="auto" onError={() => setError('音频读取失败，请检查试片文件。')} />
    <div className="rp-theatre">
      <div className={'rp-screen rp-' + mode + (marking ? ' rp-marking' : '')}
        onPointerDown={startScreen} {...gesture} onClick={e => {
          if (!plainClick.current) return;
          if (e.detail === 2) toggleImmersion();
          else clickTimer.current = window.setTimeout(() => play(), 340);
        }}>
        {takes.map(t => {
          const show = shown.includes(t.id);
          const right = mode !== 'single' && pair[1] === t.id;
          return <TakeVideo key={t.id + ':' + t.url} clock={clock} take={t.id} src={t.url}
            onError={() => setError(t.label + ' 读取失败，请检查试片文件。')}
            className={(show ? 'rp-visible' : '') + (right ? ' rp-right' : '')}
            style={mode === 'wipe' && right ? {clipPath: 'inset(0 0 0 ' + pct(wipe) + ')'} : undefined} />;
        })}
        {aligning && <span className="rp-align" role="status">正在对齐画面…</span>}
        {mode !== 'single' && <div className="rp-tags">{pair.map(id =>
          <span key={id} className={id === active ? 'rp-active' : ''}><b>{keyOf(id)}</b>{title(id)}</span>)}</div>}
        {mode === 'wipe' && !aligning && <span className="rp-divider" style={{left: pct(wipe)}}>{icon('slide')}</span>}
        {held && <span className="rp-held">对照　{keyOf(visible)} · {take?.label}</span>}
        {box && <span className={'rp-region rp-' + box.kind}
          style={{left: pct(box.x), top: pct(box.y), ...(box.kind === 'box' && {width: pct(box.w), height: pct(box.h)})}} />}
        {hint && <span className="rp-tip" role="status">{hint}</span>}
      </div>
      {immersed && <>
        <div className="rp-versions">{takes.map(t => <button key={t.id} title={t.label} onClick={() => choose(t.id)}
          aria-pressed={visible === t.id}><b>{keyOf(t.id)}</b><span>{t.label}</span></button>)}</div>
        <button className="rp-exit" onClick={toggleImmersion}>{icon('shrink')}退出沉浸 <kbd>Esc</kbd></button>
      </>}
    </div>
    <div className="rp-controls">
      <div className="rp-counter">
        <b>{keyOf(visible)}</b><span>{take?.label}</span><i />
        <time title={'原曲时间 · 片段第 ' + frame + ' 帧'}>{fmtTime2(offset + frame / fps)}</time>
      </div>
      <div className="rp-transport">
        <button aria-label="从选区开头播放" title="从选区开头播放  R" onClick={() => play('replay')}>{icon('replay')}</button>
        <button aria-label="上一帧" title="上一帧  ←" onClick={() => step(-1)}>{icon('prev')}</button>
        <button className="rp-play" aria-label={playLabel} title={playLabel + '  空格'} onClick={() => play()}>
          {icon(playing ? 'pause' : 'play')}
        </button>
        <button aria-label="下一帧" title="下一帧  →" onClick={() => step(1)}>{icon('next')}</button>
        <button aria-label="循环播放选区" title="循环播放选区  L" onClick={toggleLoop} aria-pressed={clock?.loop}>{icon('repeat')}</button>
      </div>
      <div className="rp-options">
        {markable && !immersed && <button aria-label="标记画面" title="在画面点选或拖框  D"
          onClick={mark} aria-pressed={marking}>{icon('box')}</button>}
        <button className="rp-speed" title="切换播放速度" onClick={() => {
          const speeds = [.5, .75, 1, 1.5, 2];
          setSpeed(speeds[(speeds.indexOf(speed) + 1) % speeds.length]);
        }}>{speed}×</button>
        <button aria-label={muted ? '开启声音' : '静音'} title="静音或开启声音  M" onClick={() => setMuted(v => !v)}>
          {icon(muted ? 'muted' : 'volume')}
        </button>
        {!immersed && <button className="rp-fold" aria-label={foldLabel} title={foldLabel + '  T'} aria-expanded={!compact}
          onClick={() => setCompact(v => !v)}>{icon(compact ? 'folded' : 'timeline')}</button>}
        <i />
        <button aria-label={focusLabel} title={focusLabel + '  F'} onClick={toggleImmersion}>
          {icon(immersed ? 'shrink' : 'expand')}<span>{immersed ? '退出' : '沉浸'}</span>
        </button>
      </div>
      {immersed && <div className="rp-progress" onPointerDown={startTrack} {...gesture}>
        {clock?.loop && <span style={selectionStyle} />}<b style={{width: position}} />
      </div>}
    </div>
    <div className={'rp-timeline' + (compact ? ' rp-compact' : '')}>
      <div className="rp-labels">
        <button title="恢复试片范围" aria-label="恢复试片范围" onClick={resetRange}>{icon('range')}</button>
        <div title="画面">{icon('film')}</div>
        <div title="音乐">{icon('music')}</div>
      </div>
      <div className="rp-tracks" aria-label="时间轴，点击定位，拖动波形选择循环区间"
        onPointerDown={startTrack} {...gesture} onPointerMove={e => { setHover(point(e).x); move(e); }}
        onPointerLeave={() => setHover(undefined)} onDoubleClick={resetRange}>
        <Tracks peaks={peaks} duration={duration} offset={offset} strip={take?.strip ?? ''} />
        <div className={'rp-selection' + (clock?.loop && !running ? '' : ' rp-free')} style={selectionStyle} title={bounds}>
          <span data-edge="in" title="拖动调整入点"/><span data-edge="out" title="拖动调整出点"/>
        </div>
        {running && <div className="rp-context" />}
        {marker && <div className="rp-pin" style={{left: pct(marker.frame / fps / duration)}} title="回到意见位置" />}
        <div className="rp-needle" style={{left: position}} />
        {adjusting ? <time className="rp-bounds">{bounds}</time> : hover != null &&
          <time className="rp-hover" style={{left: 'clamp(35px,' + pct(hover) + ',100% - 35px)'}}>
            {fmtTime2(offset + Math.min(Math.round(hover * duration * fps) / fps, duration - 1 / fps))}
          </time>}
      </div>
    </div>
  </section>;
}
