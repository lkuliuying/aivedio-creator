import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { ChatText, FilmStrip, SpeakerSlash, Waveform } from '@phosphor-icons/react';
import type { Mark, Shot } from '../../../../shared/desktop.ts';
import type { PlaybackEngine } from '../../engine/PlaybackEngine.ts';
import { selection } from '../../rehearsal/playerTime.ts';
import { onFrame } from '../../director/playback.ts';
import { rulerStep, timecode, timeScale, timelineShots } from './timeScale.ts';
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
  seek(time: number): void;
  onJump(mark: Mark): void;
  onScrubbing(value: boolean): void;
};

function drawRuler(ctx: CanvasRenderingContext2D, duration: number, width: number, height: number, color: string, font: string) {
  const x = timeScale(0, duration, width).x;
  const step = rulerStep(duration, width);
  const compact = width < 640 && duration < 60;
  const label = (time: number) => {
    if (step < 1) return Number(time.toFixed(3)) + 's';
    if (compact) return Math.round(time) + 's';
    return String(Math.floor(time / 60)).padStart(2, '0') + ':' + String(Math.floor(time % 60)).padStart(2, '0');
  };
  ctx.fillStyle = color;
  ctx.font = '12px ' + font;
  ctx.textBaseline = 'top';
  const divisions = 10;
  const count = Math.floor(duration * divisions / step);
  let last = -Infinity;
  const end = label(duration);
  const reserved = width - ctx.measureText(end).width - 8;
  for (let i = 0; i <= count; i++) {
    const t = i * step / divisions;
    const at = x(t);
    const major = i % divisions === 0;
    const length = major ? 8 : i % 5 === 0 ? 5 : 3;
    ctx.globalAlpha = major ? .8 : .45;
    ctx.fillRect(at, height - length, 1, length);
    if (!major) continue;
    const text = label(t);
    const w = ctx.measureText(text).width;
    const left = i ? at - w / 2 : 0;
    if (left < last + 8 || left + w > reserved) continue;
    ctx.globalAlpha = 1;
    ctx.fillText(text, left, 0);
    last = left + w;
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'right';
  ctx.fillText(end, width, 0);
}

/** The PCM sample range is local to the source asset. Do not stretch it when the track ends off screen. */
function drawWave(ctx: CanvasRenderingContext2D, width: number, height: number, duration: number,
    start: number, length: number, peaks: number[], color: string) {
  if (!peaks.length || length <= 0) return;
  const x = timeScale(0, duration, width).x;
  const index = timeScale(start, start + length, peaks.length).x;
  const end = x(start + length);
  ctx.fillStyle = color;
  for (let i = x(start); i < end; i += 2) {
    const a = Math.floor(index(i * duration / width));
    const b = Math.ceil(index((i + 2) * duration / width));
    let peak = 0;
    for (let j = a; j < b; j++) peak = Math.max(peak, peaks[j]);
    const h = Math.max(1, peak * peak * (height - 2));
    ctx.fillRect(i, (height - h) / 2, Math.min(1.4, end - i), h);
  }
}

function useTracks(duration: number, start: number, length: number, peaks: number[], muted: boolean, board: boolean) {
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
        if (canvas === ruler.current) drawRuler(ctx, duration, width, height, style.color, style.fontFamily);
        else drawWave(ctx, width, height, duration, start, length, peaks, style.color);
      }
    }
    const resize = new ResizeObserver(paint);
    canvases.forEach(c => resize.observe(c));
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { resize.disconnect(); theme.disconnect(); };
  }, [duration, start, length, peaks, muted, board]);
  return { ruler, wave };
}

export function ReviewTimeline({ engine, duration, fps, time, projectId, source, saved, marks, board, audio,
  peaks, start, length, muted, seek, onJump, onScrubbing }: Props) {
  const scale = useMemo(() => timeScale(0, duration, 100), [duration]);
  const shots = useMemo(() => timelineShots(saved, duration), [saved, duration]);
  const strip = useFrameQueue(source, shots, !board);
  const { ruler, wave } = useTracks(duration, start, length, peaks, muted, board);
  const cursor = useRef<HTMLDivElement>(null);
  const elapsed = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; select: boolean }>(null);
  const [hover, setHover] = useState<number>();
  const loop = engine.loopRange;

  useLayoutEffect(() => {
    const head = cursor.current!, progress = elapsed.current!;
    const move = (t: number) => {
      const at = scale.x(t);
      head.style.transform = 'translateX(' + at + 'cqw)';
      progress.style.transform = 'scaleX(' + at / 100 + ')';
    };
    move(engine.time);
    return engine.onFrame(move);
  }, [engine, scale]);

  function span(from: number, to: number) {
    const { left, width } = scale.span(from, to);
    return { left: left + '%', width: width + '%' };
  }
  function pointer(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return scale.time(100 * (e.clientX - rect.left) / rect.width);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const t = pointer(e);
    setHover(fps ? onFrame(t, fps, duration) : t);
    const active = drag.current;
    if (!active) return;
    if (active.select) {
      const range = selection(active.from, t, undefined, [0, duration], engine.fps, duration);
      if (range) { engine.setLoop(...range); seek(range[0]); }
    } else seek(t);
  }
  function release() {
    drag.current = null;
    onScrubbing(false);
    setHover(undefined);
  }

  return <div className={styles.timeline} data-board={board}>
    {!board && <div className={styles.meta}>
      <span><FilmStrip size={16} />{saved.length ? '分镜' : '快速定位'}<b>{shots.length}</b></span>
      <span>{muted ? <SpeakerSlash size={16} /> : <Waveform size={16} />}<em>{audio}</em>{muted && ' · 静音'}</span>
      <span>{marks.length ? <><ChatText size={16} />批注 {marks.length}</> : 'Shift + 拖动设循环'}</span>
    </div>}
    <div className={styles.tracks}>
      <div className={'dp-time ' + styles.slider} role="slider" tabIndex={0} aria-label="播放位置"
        aria-valuenow={time} aria-valuemin={0} aria-valuemax={duration} aria-valuetext={timecode(time, fps)}
        title="拖动定位，按住 Shift 拖动设置循环区间"
        onPointerDown={e => {
          if (e.button !== 0) return;
          drag.current = { from: pointer(e), select: e.shiftKey };
          onScrubbing(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }} onPointerMove={move} onPointerUp={release} onPointerCancel={release}
        onPointerLeave={() => setHover(undefined)}
        onKeyDown={e => {
          if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            seek(e.key === 'Home' ? 0 : duration);
          }
        }}>
        {!board && <div className={styles.ruler}>
          <canvas ref={ruler} />
          {shots.filter(s => s.start > 0 && s.start < duration).map(s =>
            <i key={s.id} className={'dp-cut ' + styles.cut} data-start={s.start} style={{ left: scale.x(s.start) + '%' }} />)}
        </div>}
        <div className={'dp-rail ' + styles.strip} ref={strip}>
          {shots.map((s, i) => {
            if (s.start >= duration || s.end <= 0) return null;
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
          {(!peaks.length || muted) && <span>{muted ? '静音' : audio}</span>}
        </div>
        {loop && <div className={'dp-span ' + styles.loop} style={span(loop.start, loop.end)} />}
        <div className={'dp-cursor ' + styles.cursor} ref={cursor}><i /></div>
        {hover !== undefined && <time className={styles.hover} style={{left: 'clamp(54px, ' + scale.x(hover) + '%, 100% - 54px)'}}>
          {timecode(hover, fps)}
        </time>}
      </div>
      {marks.map(mark => {
        const range = mark.end && mark.end > mark.time;
        const label = timecode(mark.time, fps) + (range ? ' – ' + timecode(mark.end!, fps) : '') + ' · ' + mark.text;
        return <div key={mark.id} className={styles.pin} data-range={!!range} style={span(mark.time, mark.end ?? mark.time)}>
          <button type="button" title={label} aria-label={'定位批注 ' + label}
            style={{ left: scale.x(mark.time) > 99 ? '-14px' : scale.x(mark.time) < 1 ? '0' : '-8px' }}
            onClick={() => onJump(mark)} />
        </div>;
      })}
    </div>
  </div>;
}
