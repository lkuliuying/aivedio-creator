import type { Shot } from '../../../../shared/desktop.ts';
import { clamp, fmtTime2 } from '../../lib/time.ts';

export type TimeRange = readonly [number, number];

/** One continuous scale for the ruler, cuts, loop, marks, waveform and seek hit target. */
export function timeScale(start: number, end: number, width: number) {
  const duration = Math.max(0, end - start);
  const x = (time: number) => duration > 0 ? clamp((time - start) / duration, 0, 1) * width : 0;
  return {
    x,
    time: (pixel: number) => width > 0 ? start + duration * clamp(pixel / width, 0, 1) : start,
    span: (from: number, to: number) => ({ left: x(from), width: Math.max(0, x(to) - x(from)) }),
  };
}

export function minTimelineSpan(duration: number, fps?: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const frameWindow = fps && Number.isFinite(fps) && fps > 0 ? 12 / fps : 0.5;
  return Math.min(duration, Math.max(0.5, frameWindow));
}

export function clampViewport(start: number, end: number, duration: number, minSpan = 0): TimeRange {
  if (!Number.isFinite(duration) || duration <= 0) return [0, 0];
  const floor = Math.min(duration, Math.max(0, minSpan));
  const rawSpan = Number.isFinite(end - start) ? end - start : duration;
  const span = clamp(rawSpan, floor, duration);
  if (duration - span <= 1e-6) return [0, duration];
  const left = clamp(Number.isFinite(start) ? start : 0, 0, duration - span);
  return [left, Math.min(duration, left + span)];
}

export function isTimelineZoomed(range: TimeRange, duration: number): boolean {
  return duration > 0 && (range[1] - range[0]) < duration - 1e-4;
}

/** Zoom around anchorTime so the frame under the cursor or playhead stays pinned. */
export function zoomViewport(
  range: TimeRange, duration: number, anchorTime: number, spanFactor: number, fps?: number,
): TimeRange {
  if (!Number.isFinite(duration) || duration <= 0) return [0, 0];
  const minSpan = minTimelineSpan(duration, fps);
  const [start, end] = clampViewport(range[0], range[1], duration, minSpan);
  const span = end - start;
  if (span <= 0) return [0, duration];
  const anchor = clamp(anchorTime, 0, duration);
  const ratio = anchor >= start && anchor <= end ? clamp((anchor - start) / span, 0, 1) : 0.5;
  const nextSpan = clamp(span * spanFactor, minSpan, duration);
  if (duration - nextSpan <= 1e-6) return [0, duration];
  const nextStart = anchor - ratio * nextSpan;
  return clampViewport(nextStart, nextStart + nextSpan, duration, minSpan);
}

export function panViewport(range: TimeRange, duration: number, deltaSec: number): TimeRange {
  if (!Number.isFinite(duration) || duration <= 0) return [0, 0];
  const span = clamp(range[1] - range[0], 0, duration);
  if (duration - span <= 1e-6) return [0, duration];
  const nextStart = clamp(range[0] + deltaSec, 0, duration - span);
  return [nextStart, Math.min(duration, nextStart + span)];
}

export function focusRange(start: number, end: number, duration: number, fps?: number, padRatio = 0.08): TimeRange {
  if (!Number.isFinite(duration) || duration <= 0) return [0, 0];
  const from = clamp(Math.min(start, end), 0, duration);
  const to = clamp(Math.max(start, end), 0, duration);
  const pad = Math.max(0, to - from) * padRatio;
  return clampViewport(from - pad, to + pad, duration, minTimelineSpan(duration, fps));
}

export function followViewport(range: TimeRange, duration: number, time: number): TimeRange {
  if (!isTimelineZoomed(range, duration)) return [0, duration];
  const [start, end] = range;
  if (time >= start && time <= end) return range;
  const span = end - start;
  return clampViewport(time - span * 0.12, time + span * 0.88, duration, span);
}

/** Frame-snapped loop selection that stays usable down to maximum timeline zoom across all frame rates. */
export function selectTimelineRange(
  from: number, to: number, fps: number, duration: number,
): [number, number] | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const snap = (t: number) => clamp(Math.round(t * rate) / rate, 0, duration);
  const start = snap(Math.min(from, to));
  const end = snap(Math.max(from, to));
  const minSpan = Math.min(duration, Math.max(2 / rate, 0.08));
  if (end - start < minSpan - 1e-6) return null;
  return [start, end];
}

/** Keep minimum-width overview thumb strictly within [0%, 100%] even right at the end of a long clip. */
export function overviewThumbMetrics(viewStart: number, viewEnd: number, duration: number, minPct = 4) {
  if (!Number.isFinite(duration) || duration <= 0) return { leftPct: 0, widthPct: 100, maxStart: 0 };
  const span = clamp(viewEnd - viewStart, 0, duration);
  const maxStart = Math.max(0, duration - span);
  const widthPct = clamp(Math.max(minPct, (span / duration) * 100), 0, 100);
  const travelPct = Math.max(0, 100 - widthPct);
  const leftPct = maxStart > 0 ? clamp(viewStart / maxStart, 0, 1) * travelPct : 0;
  return { leftPct, widthPct, maxStart };
}

export function overviewHitTest(clickPct: number, leftPct: number, widthPct: number): boolean {
  return clickPct >= leftPct && clickPct <= leftPct + widthPct;
}

export function overviewClickStart(clickPct: number, widthPct: number, maxStart: number): number {
  const travelPct = Math.max(0, 100 - widthPct);
  if (travelPct <= 0 || maxStart <= 0) return 0;
  const targetLeft = clamp(clickPct - widthPct / 2, 0, travelPct);
  return (targetLeft / travelPct) * maxStart;
}

const two = (n: number) => String(n).padStart(2, '0');

/** Frame labels are relative to the first frame; no invented frame count for audio or fractional rates. */
export function timecode(seconds: number, fps?: number) {
  if (!fps || fps < 1 || !Number.isInteger(fps)) return fmtTime2(seconds);
  const frame = Math.max(0, Math.round(seconds * fps));
  const whole = Math.floor(frame / fps);
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60, frame % fps].map(two).join(':');
}

export function rulerStep(duration: number, width: number) {
  if (duration <= 0 || width <= 0) return 1;
  const target = duration * 70 / width;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const steps = target >= 10 ? [10, 15, 20, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400] :
    [1, 2, 5, 10].map(n => n * magnitude);
  return steps.find(step => step >= target * .86) ?? magnitude * 10;
}

/** For unplanned footage, these are temporary seek targets, never saved as authored shots. */
export function timelineShots(saved: Shot[], total: number): Shot[] {
  if (saved.length || !(total > 0)) return saved;
  const count = Math.min(8, Math.ceil(total / 1.5));
  return Array.from({ length: count }, (_, i) => ({
    id: 'seek-' + i, start: total * i / count, end: total * (i + 1) / count, title: fmtTime2(total * i / count),
  }));
}
