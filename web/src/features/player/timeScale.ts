import type { Shot } from '../../../../shared/desktop.ts';
import { clamp, fmtTime2 } from '../../lib/time.ts';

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
