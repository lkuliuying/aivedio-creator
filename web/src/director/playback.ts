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

export type VersionSeek = { versionId: string; time: number; loop?: readonly [number, number] };

/** Only the requested version's own loaded metadata can bound a cross-version jump. */
export function resolveVersionSeek(target: VersionSeek | null, versionId: string, source: string,
    media: Pick<HTMLVideoElement, 'currentSrc' | 'readyState' | 'duration'>, fps: number) {
  if (!target || target.versionId !== versionId || media.currentSrc !== source || media.readyState < 1 ||
      !Number.isFinite(media.duration) || media.duration <= 0) return undefined;
  return onFrame(target.time, fps, media.duration);
}

export function resolveVersionLoop(
  target: VersionSeek | null, versionId: string, duration: number,
): readonly [number, number] | undefined {
  if (!target || target.versionId !== versionId || !target.loop || !Number.isFinite(duration) || duration <= 0) return undefined;
  const start = clamp(target.loop[0], 0, duration);
  const end = clamp(target.loop[1], 0, duration);
  return end > start ? [start, end] : undefined;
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

export type CaptureViewMode = 'single' | 'split' | 'wipe' | 'other';
export type CaptureTarget<V = unknown> =
  | { kind: 'single'; source: 'primary'; video: V; versionId: string; tag: 'A' }
  | { kind: 'single'; source: 'secondary'; video: V; versionId: string; tag: 'B' }
  | { kind: 'composite'; mode: 'split' | 'wipe'; primary: V; secondary: V; primaryVersionId: string; secondaryVersionId: string; tag: 'AB' };

/** Compute object-fit: contain rectangle inside a destination box without stretching aspect ratio. */
export function containRect(srcW: number, srcH: number, dstW: number, dstH: number): { x: number; y: number; w: number; h: number } {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  if (srcW * dstH >= dstW * srcH) {
    const h = (dstW * srcH) / srcW;
    return { x: 0, y: (dstH - h) / 2, w: dstW, h };
  }
  const w = (dstH * srcW) / srcH;
  return { x: (dstW - w) / 2, y: 0, w, h: dstH };
}

/** Choose the exact video element(s) and version identifier matching what the viewer currently sees. */
export function resolveCaptureTarget<V>(
  viewed: CaptureViewMode,
  primary: V | null | undefined,
  secondary: V | null | undefined,
  primaryVersionId: string | undefined,
  secondaryVersionId: string | undefined,
  secondaryAvailable = true,
): CaptureTarget<V> | null {
  if (!primaryVersionId) return null;
  if (viewed === 'other') {
    if (!secondary || !secondaryVersionId || !secondaryAvailable) return null;
    return { kind: 'single', source: 'secondary', video: secondary, versionId: secondaryVersionId, tag: 'B' };
  }
  if (viewed === 'split' || viewed === 'wipe') {
    if (!primary || !secondary || !secondaryVersionId || !secondaryAvailable) return null;
    return {
      kind: 'composite',
      mode: viewed,
      primary,
      secondary,
      primaryVersionId,
      secondaryVersionId,
      tag: 'AB',
    };
  }
  if (!primary) return null;
  return { kind: 'single', source: 'primary', video: primary, versionId: primaryVersionId, tag: 'A' };
}
