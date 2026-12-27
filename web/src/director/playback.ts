import type { Mark } from '../../../shared/desktop.ts';
import { clamp } from '../lib/time.ts';

export type Point = { x: number; y: number };
export type Rect = NonNullable<Mark['rect']>;

/** Coordinates are relative to the image, independent of the surrounding letterbox. */
export function rectangle(a: Point, b: Point): Rect {
  const x = clamp(Math.min(a.x, b.x), 0, 1);
  const y = clamp(Math.min(a.y, b.y), 0, 1);
  return { x, y, w: clamp(Math.max(a.x, b.x), x, 1) - x, h: clamp(Math.max(a.y, b.y), y, 1) - y };
}

/** A half-open duration ends *after* the last frame, including for fractional frame rates. */
export function onFrame(seconds: number, fps: number, duration: number) {
  const last = Math.max(0, Math.ceil(duration * fps - 1e-6) - 1);
  return clamp(Math.round(seconds * fps), 0, last) / fps;
}

/** Downsample the real channels together without cancelling out-of-phase stereo. */
export function waveform(channels: Float32Array[], count: number): number[] {
  const size = channels[0]?.length ?? 0;
  const bars = Array<number>(count).fill(0);
  let peak = .001;
  for (const samples of channels) {
    for (let i = 0; i < count; i++) {
      const end = Math.floor((i + 1) * size / count);
      let value = bars[i];
      for (let j = Math.floor(i * size / count); j < end; j++) value = Math.max(value, Math.abs(samples[j]));
      bars[i] = value;
      peak = Math.max(peak, value);
    }
  }
  return bars.map(value => Math.sqrt(value / peak));
}

/** Align a muted comparison or a mix stem to the main media clock, never stretch a short take. */
export function follow(media: HTMLMediaElement, time: number, start: number, playing: boolean,
    fps: number, onError: () => void) {
  const local = time - start;
  if (media.readyState < 1 || media.error || local < 0 || local >= media.duration) {
    if (!media.paused) media.pause();
    return;
  }
  const distance = Math.abs(media.currentTime - local);
  if (!playing) {
    if (!media.paused) media.pause();
    if (distance > .001) media.currentTime = local;
    return;
  }
  if (!media.seeking && (media.paused || distance > 1.5 / fps)) media.currentTime = local;
  if (media.paused) media.play().catch(error => {
    if (error.name !== 'AbortError') onError();
  });
}
