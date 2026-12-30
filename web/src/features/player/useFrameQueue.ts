import { useEffect, useRef } from 'react';
import type { Shot } from '../../../../shared/desktop.ts';

// Share decoded thumbnails across the board and timeline. Never retain a source-resolution video frame.
const limit = 32 * 1024 * 1024;
const cache = new Map<string, HTMLCanvasElement>();
const bytes = (frame: HTMLCanvasElement) => frame.width * frame.height * 4;
let used = 0;

function remember(key: string, frame: HTMLCanvasElement) {
  if (bytes(frame) > limit || cache.has(key)) return;
  while (used + bytes(frame) > limit) {
    const [first, item] = cache.entries().next().value!;
    cache.delete(first);
    used -= bytes(item);
    item.width = 0;
  }
  cache.set(key, frame);
  used += bytes(frame);
}

function ready(video: HTMLVideoElement, event: 'loadedmetadata' | 'seeked', signal: AbortSignal) {
  return new Promise<boolean>(resolve => {
    const done = () => finish(true);
    const failed = () => finish(false);
    const timeout = window.setTimeout(failed, 3500);
    function finish(ok: boolean) {
      clearTimeout(timeout);
      video.removeEventListener(event, done);
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', failed);
      resolve(ok);
    }
    video.addEventListener(event, done);
    video.addEventListener('error', failed);
    signal.addEventListener('abort', failed);
  });
}

/** Visibility-driven FIFO. Only one muted decoder for the active strip, including during scrubbing. */
export function useFrameQueue(source: string | undefined, shots: readonly Shot[], enabled = true) {
  const strip = useRef<HTMLDivElement>(null);
  const signature = shots.map(s => [s.id, s.start, s.end, s.image].join(',')).join('|');
  useEffect(() => {
    const container = strip.current;
    if (!source || !enabled || !container) return;
    if (!shots.some(s => !s.image)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const queue = new Set<HTMLCanvasElement>();
    const visible = new Set<HTMLCanvasElement>();
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    let running = false;

    async function paint(target: HTMLCanvasElement) {
      const at = Number(target.dataset.at);
      if (!Number.isFinite(at)) return;
      const { width, height } = target;
      const key = JSON.stringify([source, at, width, height]);
      let frame = cache.get(key);
      if (frame) {
        cache.delete(key);
        cache.set(key, frame);
      } else {
        if (!video.src) {
          video.src = source!;
          if (!await ready(video, 'loadedmetadata', signal)) return;
        }
        if (signal.aborted || video.error || !video.videoWidth || !video.videoHeight) return;
        const t = Math.max(0, Math.min(at, video.duration - .001));
        if (video.readyState < 2 || video.seeking || Math.abs(video.currentTime - t) > .001) {
          video.currentTime = t;
          if (!await ready(video, 'seeked', signal)) return;
        }
        if (signal.aborted || video.seeking || video.readyState < 2 || Math.abs(video.currentTime - t) > .01) return;
        frame = document.createElement('canvas');
        frame.width = width;
        frame.height = height;
        const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
        const w = video.videoWidth * scale, h = video.videoHeight * scale;
        frame.getContext('2d')?.drawImage(video, (width - w) / 2, (height - h) / 2, w, h);
        remember(key, frame);
      }
      if (visible.has(target)) target.getContext('2d')?.drawImage(frame, 0, 0);
    }

    async function drain() {
      if (running) return;
      running = true;
      while (queue.size && !signal.aborted) {
        const target = queue.values().next().value!;
        queue.delete(target);
        try { await paint(target); } catch { /* Skip an unsupported shot without blocking later ones. */ }
      }
      running = false;
    }

    const observed = new Set<HTMLCanvasElement>();
    const syncFrames = () => {
      const current = new Set(container.querySelectorAll<HTMLCanvasElement>('canvas[data-at]'));
      for (const canvas of observed) {
        if (!current.has(canvas)) {
          observer.unobserve(canvas);
          observed.delete(canvas);
          queue.delete(canvas);
          visible.delete(canvas);
        }
      }
      for (const canvas of current) {
        if (!observed.has(canvas)) {
          observed.add(canvas);
          observer.observe(canvas);
        }
      }
    };

    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const canvas = entry.target as HTMLCanvasElement;
        if (entry.isIntersecting) {
          visible.add(canvas);
          queue.add(canvas);
        } else {
          queue.delete(canvas);
          if (visible.delete(canvas)) canvas.getContext('2d')?.reset();
        }
      }
      void drain();
    }, { root: container, rootMargin: '180px' });
    syncFrames();
    const mutations = new MutationObserver(syncFrames);
    mutations.observe(container, { childList: true, subtree: true });
    return () => {
      controller.abort();
      mutations.disconnect();
      observer.disconnect();
      observed.clear();
      for (const canvas of visible) canvas.getContext('2d')?.reset();
      video.removeAttribute('src');
      video.load();
    };
  }, [source, signature, enabled]);
  return strip;
}
