import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { Mark, Shot } from '../../../../shared/desktop.ts';
import type { PlaybackEngine } from '../../engine/PlaybackEngine.ts';
import { onFrame } from '../../director/playback.ts';
import {
  clampViewport, focusRange, isTimelineZoomed, overviewClickStart, overviewHitTest, overviewThumbMetrics,
  panViewport, rulerStep, selectTimelineRange, timecode, timeScale, timelineShots, zoomViewport, type TimeRange,
} from './timeScale.ts';
import { useFrameQueue } from './useFrameQueue.ts';
import styles from './ReviewTimeline.module.css';

type Props = {
  engine: PlaybackEngine;
  duration: number;
  fps?: number;
  time: number;
  source?: string;
  projectId: string;
  saved: Shot[];
  marks: Mark[];
  board: boolean;
  audio: string;
  peaks: number[];
  start: number;
  length: number;
  muted: boolean;
  viewRange?: TimeRange;
  onViewRangeChange?(range: TimeRange): void;
  seek(time: number): void;
  onJump(mark: Mark): void;
  onScrubbing(value: boolean): void;
};

function drawRuler(
  ctx: CanvasRenderingContext2D, viewStart: number, viewEnd: number, width: number, height: number,
  color: string, font: string,
) {
  const span = viewEnd - viewStart;
  if (span <= 0 || width <= 0) return;
  const x = timeScale(viewStart, viewEnd, width).x;
  const step = rulerStep(span, width);
  const label = (time: number) => {
    if (step < 1) {
      const m = Math.floor(time / 60);
      const s = Number((time % 60).toFixed(2));
      return m > 0 ? `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}` : `${s}s`;
    }
    return String(Math.floor(time / 60)).padStart(2, '0') + ':' + String(Math.floor(time % 60)).padStart(2, '0');
  };
  ctx.fillStyle = color;
  ctx.font = '11px ' + font;
  ctx.textBaseline = 'top';
  const divisions = 2;
  const tickStep = step / divisions;
  const first = Math.max(0, Math.floor(viewStart / tickStep));
  const lastIndex = Math.ceil(viewEnd / tickStep);
  let last = -Infinity;
  for (let i = first; i <= lastIndex; i++) {
    const t = i * tickStep;
    if (t < viewStart - 1e-6 || t > viewEnd + 1e-6) continue;
    const at = x(t);
    const major = i % divisions === 0;
    const length = major ? 4 : 2;
    ctx.globalAlpha = major ? .4 : .25;
    ctx.fillRect(at, height - length, 1, length);
    if (!major) continue;
    const text = label(t);
    const w = ctx.measureText(text).width;
    if (at < last + 8 || at + w > width) continue;
    ctx.globalAlpha = 1;
    ctx.fillText(text, at, 0);
    last = at + w;
  }
}

/** The PCM sample range is local to the source asset. Do not stretch it when the track ends off screen. */
function drawWave(
  ctx: CanvasRenderingContext2D, width: number, height: number,
  viewStart: number, viewEnd: number, start: number, length: number, peaks: number[], color: string,
) {
  const viewSpan = viewEnd - viewStart;
  if (!peaks.length || length <= 0 || viewSpan <= 0 || width <= 0) return;
  const visStart = Math.max(start, viewStart);
  const visEnd = Math.min(start + length, viewEnd);
  if (visEnd <= visStart) return;
  const x = timeScale(viewStart, viewEnd, width).x;
  const index = timeScale(start, start + length, peaks.length).x;
  const begin = Math.floor(x(visStart));
  const end = Math.ceil(x(visEnd));
  if (end <= begin) return;
  const center = height / 2;
  const envelope = new Path2D();
  envelope.moveTo(begin, center);
  for (let i = begin; i < end; i++) {
    const t0 = viewStart + (i / width) * viewSpan;
    const t1 = viewStart + ((i + 1) / width) * viewSpan;
    const a = Math.max(0, Math.floor(index(t0)));
    const b = Math.min(peaks.length, Math.max(a + 1, Math.ceil(index(t1))));
    let peak = 0;
    for (let j = a; j < b; j++) peak = Math.max(peak, peaks[j]);
    envelope.lineTo(i, center - Math.max(.5, peak * peak * (center - 3)));
  }
  envelope.lineTo(end, center);
  ctx.fillStyle = color;
  ctx.fill(envelope);
  ctx.translate(0, height);
  ctx.scale(1, -1);
  ctx.fill(envelope);
}

function useTracks(
  viewStart: number, viewEnd: number, start: number, length: number, peaks: number[], muted: boolean, board: boolean,
) {
  const ruler = useRef<HTMLCanvasElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvases = [ruler.current, wave.current].filter((c): c is HTMLCanvasElement => !!c);
    function paint() {
      for (const canvas of canvases) {
        const { width, height } = canvas.getBoundingClientRect();
        if (!width || !height) continue;
        const ratio = window.devicePixelRatio;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.scale(ratio, ratio);
        const style = getComputedStyle(canvas);
        if (canvas === ruler.current) drawRuler(ctx, viewStart, viewEnd, width, height, style.color, style.fontFamily);
        else drawWave(ctx, width, height, viewStart, viewEnd, start, length, peaks, style.color);
      }
    }
    const resize = new ResizeObserver(paint);
    canvases.forEach(c => resize.observe(c));
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { resize.disconnect(); theme.disconnect(); };
  }, [viewStart, viewEnd, start, length, peaks, muted, board]);
  return { ruler, wave };
}

export function ReviewTimeline({ engine, duration, fps, time, projectId, source, saved, marks, board, audio,
  peaks, start, length, muted, viewRange, onViewRangeChange, seek, onJump, onScrubbing }: Props) {
  const sliderId = useId();
  const range = useMemo<TimeRange>(
    () => viewRange ? clampViewport(viewRange[0], viewRange[1], duration) : [0, duration],
    [viewRange, duration],
  );
  const [viewStart, viewEnd] = range;
  const viewSpan = viewEnd - viewStart;
  const zoomed = !board && isTimelineZoomed(range, duration);
  const scale = useMemo(() => timeScale(viewStart, viewEnd, 100), [viewStart, viewEnd]);
  const thumb = useMemo(() => overviewThumbMetrics(viewStart, viewEnd, duration, 4), [viewStart, viewEnd, duration]);
  const shots = useMemo(() => timelineShots(saved, duration), [saved, duration]);
  const strip = useFrameQueue(source, shots, !board);
  const { ruler, wave } = useTracks(viewStart, viewEnd, start, length, peaks, muted, board);
  const sliderRef = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const elapsed = useRef<HTMLDivElement>(null);
  const drag = useRef<
    | { kind: 'scrub' | 'select'; from: number }
    | { kind: 'pan'; startX: number; width: number; origin: TimeRange }
    | { kind: 'overview'; startX: number; travelPx: number; maxStart: number; origin: TimeRange }
  >(null);
  const [hover, setHover] = useState<number>();
  const loop = engine.loopRange;

  useLayoutEffect(() => {
    const head = cursor.current!, progress = elapsed.current!;
    const moveHead = (t: number) => {
      const visible = t >= viewStart - 1e-4 && t <= viewEnd + 1e-4;
      head.style.visibility = visible ? 'visible' : 'hidden';
      const at = scale.x(t);
      head.style.transform = 'translateX(' + at + 'cqw)';
      progress.style.transform = 'scaleX(' + at / 100 + ')';
    };
    moveHead(engine.time);
    return engine.onFrame(moveHead);
  }, [engine, scale, viewStart, viewEnd]);

  useEffect(() => {
    const el = sliderRef.current;
    if (!el || !onViewRangeChange || board || duration <= 0) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const anchor = scale.time(100 * (e.clientX - rect.left) / Math.max(1, rect.width));
        const factor = e.deltaY < 0 ? 0.78 : 1 / 0.78;
        onViewRangeChange(zoomViewport(range, duration, anchor, factor, fps));
        return;
      }
      if (!zoomed) return;
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
      if (!horizontal) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const deltaSec = (horizontal / Math.max(1, rect.width)) * viewSpan;
      onViewRangeChange(panViewport(range, duration, deltaSec));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onViewRangeChange, board, duration, fps, range, scale, viewSpan, zoomed]);

  function span(from: number, to: number) {
    const { left, width } = scale.span(from, to);
    return { left: left + '%', width: width + '%' };
  }
  function pointer(e: PointerEvent<HTMLDivElement> | MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return scale.time(100 * (e.clientX - rect.left) / Math.max(1, rect.width));
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.kind === 'pan' && onViewRangeChange) {
      const dx = e.clientX - active.startX;
      const deltaSec = -(dx / Math.max(1, active.width)) * (active.origin[1] - active.origin[0]);
      onViewRangeChange(panViewport(active.origin, duration, deltaSec));
      return;
    }
    const t = pointer(e);
    setHover(fps ? onFrame(t, fps, duration) : t);
    if (!active || active.kind === 'overview') return;
    if (active.kind === 'select') {
      const next = selectTimelineRange(active.from, t, engine.fps, duration);
      if (next) { engine.setLoop(...next); seek(next[0]); }
    } else seek(t);
  }
  function release() {
    drag.current = null;
    onScrubbing(false);
    setHover(undefined);
  }
  function onDoubleClick(e: MouseEvent<HTMLDivElement>) {
    if (board || !onViewRangeChange || !shots.length) return;
    const t = pointer(e);
    const shot = shots.find((s, i) => s.start <= t && (t < s.end || (i === shots.length - 1 && t <= s.end)));
    if (!shot) return;
    const focused = focusRange(shot.start, shot.end, duration, fps);
    const already = Math.abs(focused[0] - viewStart) < 0.05 && Math.abs(focused[1] - viewEnd) < 0.05;
    onViewRangeChange(already ? [0, duration] : focused);
  }

  function startOverview(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !onViewRangeChange) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const clickPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))) * 100;
    let origin = range;
    if (!overviewHitTest(clickPct, thumb.leftPct, thumb.widthPct)) {
      const nextStart = overviewClickStart(clickPct, thumb.widthPct, thumb.maxStart);
      origin = clampViewport(nextStart, nextStart + viewSpan, duration, viewSpan);
      onViewRangeChange(origin);
    }
    const travelPx = Math.max(1, rect.width * (1 - thumb.widthPct / 100));
    drag.current = { kind: 'overview', startX: e.clientX, travelPx, maxStart: thumb.maxStart, origin };
    onScrubbing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function moveOverview(e: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.kind !== 'overview' || !onViewRangeChange) return;
    const deltaSec = ((e.clientX - active.startX) / active.travelPx) * active.maxStart;
    onViewRangeChange(panViewport(active.origin, duration, deltaSec));
  }

  const loopVisible = loop && loop.end > viewStart && loop.start < viewEnd;

  return <div className={styles.timeline} data-board={board} data-zoomed={zoomed || undefined}>
    <div className={styles.lanes}>
      {!board && <span>{fps ? Number(fps.toFixed(2)) + 'fps' : ''}</span>}
      <span title={(saved.length ? '分镜 ' : '快速定位 ') + shots.length}>V1</span>
      <span title={audio}>A1</span>
    </div>
    <div className={styles.tracks}>
      <div id={sliderId} ref={sliderRef} className={'dp-time ' + styles.slider} role="slider" tabIndex={0} aria-label="播放位置"
        aria-valuenow={time} aria-valuemin={0} aria-valuemax={duration} aria-valuetext={timecode(time, fps)}
        title="拖动定位，Shift+拖动设循环，Ctrl+滚轮缩放，双击镜头聚焦"
        onPointerDown={e => {
          if (e.button === 1 && zoomed && onViewRangeChange) {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            drag.current = { kind: 'pan', startX: e.clientX, width: rect.width, origin: range };
            onScrubbing(true);
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          if (e.button !== 0) return;
          drag.current = { kind: e.shiftKey ? 'select' : 'scrub', from: pointer(e) };
          onScrubbing(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
        onPointerLeave={() => setHover(undefined)}
        onDoubleClick={onDoubleClick}
        onKeyDown={e => {
          if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            seek(e.key === 'Home' ? 0 : duration);
          }
        }}>
        {!board && <div className={styles.ruler}>
          <canvas ref={ruler} />
          {shots.filter(s => s.start > viewStart && s.start < viewEnd).map(s =>
            <i key={s.id} className={'dp-cut ' + styles.cut} data-start={s.start} style={{ left: scale.x(s.start) + '%' }} />)}
        </div>}
        <div className={'dp-rail ' + styles.strip} ref={strip}>
          {shots.map((s, i) => {
            if (s.start >= viewEnd || s.end <= viewStart) return null;
            const selected = s.start <= time && (time < s.end || time === duration && time === s.end);
            return <div className={styles.cell} key={s.id} data-shot-id={s.id} data-start={s.start}
              aria-current={selected} style={span(s.start, s.end)}>
              {!board && (s.image ? <img src={window.studio!.media(projectId, s.image)} alt="" /> :
                source && <canvas width={384} height={216} data-at={s.start + (Math.min(s.end, duration) - s.start) * .36} />)}
              <span><b>{String(i + 1).padStart(2, '0')}</b><em>{s.title}</em></span>
            </div>;
          })}
        </div>
        <div className={'dp-wave-track ' + styles.wave} data-muted={muted} aria-label={audio + (muted ? ' · 静音' : '')}>
          <canvas ref={wave} />
          <div className={'dp-elapsed ' + styles.elapsed} ref={elapsed} />
          <span>{muted && '静音 · '}{audio}</span>
        </div>
        {loopVisible && <div className={'dp-span ' + styles.loop} style={span(loop.start, loop.end)} />}
        <div className={'dp-cursor ' + styles.cursor} ref={cursor}><i /></div>
        {hover !== undefined && <time className={styles.hover} style={{left: 'clamp(54px, ' + scale.x(hover) + '%, 100% - 54px)'}}>
          {timecode(hover, fps)}
        </time>}
      </div>
      {marks.map(mark => {
        const rangeMark = mark.end && mark.end > mark.time;
        const markEnd = rangeMark ? mark.end! : mark.time;
        if (markEnd < viewStart || mark.time > viewEnd) return null;
        const label = timecode(mark.time, fps) + (rangeMark ? ' – ' + timecode(mark.end!, fps) : '') + ' · ' + mark.text;
        const anchorTime = mark.time >= viewStart ? mark.time : viewStart;
        const pinLeft = scale.x(anchorTime);
        return <div key={mark.id} className={styles.pin} data-range={!!rangeMark} style={span(mark.time, markEnd)}>
          <button type="button" title={label} aria-label={'定位批注 ' + label}
            style={{ left: pinLeft > 99 ? '-14px' : pinLeft < 1 ? '0' : '-8px' }}
            onClick={() => onJump(mark)} />
        </div>;
      })}
    </div>
    {zoomed && onViewRangeChange && (
      <div className={styles.overview} role="scrollbar" tabIndex={0} aria-controls={sliderId}
        aria-label="时间轴平移滑块" aria-orientation="horizontal"
        aria-valuemin={0} aria-valuemax={Math.round(thumb.maxStart * 100)} aria-valuenow={Math.round(viewStart * 100)}
        title="拖动或按方向键平移可视时间区，双击恢复全片"
        onKeyDown={e => {
          const step = viewSpan * (e.shiftKey ? 0.3 : 0.1);
          if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); onViewRangeChange(panViewport(range, duration, -step)); }
          else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); onViewRangeChange(panViewport(range, duration, step)); }
          else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); onViewRangeChange(clampViewport(0, viewSpan, duration, viewSpan)); }
          else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); onViewRangeChange(clampViewport(duration - viewSpan, duration, duration, viewSpan)); }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); }
        }}
        onPointerDown={startOverview} onPointerMove={moveOverview} onPointerUp={release}
        onPointerCancel={release} onLostPointerCapture={release}
        onDoubleClick={() => onViewRangeChange([0, duration])}>
        <div className={styles.overviewTrack}>
          <span className={styles.overviewThumb} style={{
            left: thumb.leftPct + '%',
            width: thumb.widthPct + '%',
          }} />
        </div>
      </div>
    )}
  </div>;
}
