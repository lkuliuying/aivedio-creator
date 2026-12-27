import { clamp } from '../lib/time.ts';

type Span = [number, number];

// 选区是半开区间，出点可以在片尾。帧号永远不能落在片尾之后。
export function selection(from: number, to: number, edge: 'in' | 'out' | undefined,
  range: Span, fps: number, duration: number): Span | null {
  const snap = (t: number) => clamp(Math.round(t * fps) / fps, 0, duration);
  const min = Math.min(Math.ceil(.5 * fps) / fps, duration);
  if (edge === 'in') return [snap(Math.min(to, range[1] - min)), range[1]];
  if (edge === 'out') return [range[0], snap(Math.max(to, range[0] + min))];
  if (Math.abs(to - from) < min) return null;
  return [snap(Math.min(from, to)), snap(Math.max(from, to))];
}

/** WAV 是唯一播放时钟。暂停时单独校验每个 MP4 呈现的帧，不能用刚写入的 currentTime 当作解码结果。 */
export class PlayerTime {
  frame: number;
  range: Span;
  playing = false;
  loop = true;
  resume: number | null = null;
  private audio: HTMLAudioElement;
  private videos = new Map<string, HTMLVideoElement>();
  private presented = new Map<string, number>();
  private fps: number;
  private duration: number;
  private last: number;
  private raf = 0;
  private redraw: () => void;
  private stopped: (error?: string) => void;
  private cleanup = new Map<string, () => void>();

  constructor(opts: {
    audio: HTMLAudioElement;
    fps: number; duration: number; frame: number; range: Span;
    redraw: () => void; stopped: (error?: string) => void;
  }) {
    this.audio = opts.audio;
    this.redraw = opts.redraw;
    this.stopped = opts.stopped;
    this.fps = opts.fps;
    this.duration = opts.duration;
    this.last = Math.round(opts.duration * opts.fps) - 1;
    this.frame = clamp(opts.frame, 0, this.last);
    this.range = opts.range;
  }

  // 新回片只跟随已有时钟。等元数据到达后再读一次时间，不能跳回挂载时的帧。
  attach(id: string, video: HTMLVideoElement) {
    this.cleanup.get(id)?.();
    this.videos.set(id, video);
    const align = () => {
      video.playbackRate = this.audio.playbackRate;
      video.currentTime = this.playing ? this.audio.currentTime : this.seekTime();
      if (this.playing && video.paused) this.playMedia(video);
    };
    const refresh = () => { if (!this.playing) this.redraw(); };
    video.addEventListener('loadedmetadata', align);
    video.addEventListener('loadeddata', refresh);
    video.addEventListener('seeked', refresh);
    let handle: number | undefined;
    if (typeof video.requestVideoFrameCallback === 'function') {
      const remember: VideoFrameRequestCallback = (_, { mediaTime }) => {
        if (this.videos.get(id) !== video) return;
        this.presented.set(id, Math.round(mediaTime * this.fps));
        refresh();
        handle = video.requestVideoFrameCallback(remember);
      };
      handle = video.requestVideoFrameCallback(remember);
    }
    if (video.readyState) align();
    const detach = () => {
      if (this.videos.get(id) !== video) return;
      video.removeEventListener('loadedmetadata', align);
      video.removeEventListener('loadeddata', refresh);
      video.removeEventListener('seeked', refresh);
      if (handle !== undefined) video.cancelVideoFrameCallback(handle);
      video.pause();
      this.presented.delete(id);
      this.videos.delete(id);
      this.cleanup.delete(id);
    };
    this.cleanup.set(id, detach);
    return detach;
  }

  get time() { return this.frame / this.fps; }

  private frameAt(time: number) {
    return clamp(Math.floor(time * this.fps + 1e-5), 0, this.last);
  }

  // 定位到目标帧内部，避免精确落在帧边界时被容器时间基舍入到前一帧。
  private seekTime() { return (this.frame + .25) / this.fps; }

  ready(...ids: string[]) {
    return !this.playing && ids.every(id => {
      const video = this.videos.get(id);
      if (!video || !video.paused || video.error || video.seeking || video.readyState < 2) return false;
      return this.frameAt(video.currentTime) === this.frame &&
        (typeof video.requestVideoFrameCallback !== 'function' || this.presented.get(id) === this.frame);
    });
  }

  private stopMedia() {
    this.playing = false;
    this.resume = null;
    cancelAnimationFrame(this.raf);
    this.audio.pause();
    for (const v of this.videos.values()) v.pause();
  }

  seek(frame: number) {
    if (this.playing) this.stopMedia();
    this.frame = clamp(frame, 0, this.last);
    if (this.audio.currentTime !== this.time) this.audio.currentTime = this.time;
    for (const [id, video] of this.videos) {
      if (video.readyState && !this.ready(id)) video.currentTime = this.seekTime();
    }
    this.redraw();
  }

  pause(visible?: string) {
    if (!this.playing) return;
    const at = this.frameAt(this.audio.currentTime);
    // 音频和合成器可能相差一帧。优先停在用户眼前的帧，明显掉帧时则重新对时。
    const video = visible ? this.videos.get(visible) : undefined;
    const seen = visible ? this.presented.get(visible) : undefined;
    const current = video && !video.seeking && !this.audio.seeking && seen === this.frameAt(video.currentTime);
    this.seek(current && seen !== undefined && Math.abs(seen - at) <= 1 ? seen : at);
  }

  setSpeed(speed: number) {
    this.audio.playbackRate = speed;
    for (const video of this.videos.values()) video.playbackRate = speed;
  }

  play(action: 'play' | 'replay' | 'context' = 'play') {
    if (action === 'context' && this.resume !== null) {
      this.seek(this.resume);
      this.stopped();
      return;
    }
    this.pause();
    if (action === 'context') this.resume = this.frame;
    const start = action === 'context' ? 0 : action === 'replay' ? this.range[0] :
      this.frame === this.last ? (this.loop ? this.range[0] : 0) : this.time;
    this.playing = true;
    this.startAt(start);
    this.redraw();
    this.raf = requestAnimationFrame(this.tick);
  }

  private startAt(t: number) {
    this.frame = this.frameAt(t);
    this.audio.currentTime = t;
    if (this.audio.paused) this.playMedia(this.audio);
    for (const video of this.videos.values()) {
      video.currentTime = t;
      if (video.paused) this.playMedia(video);
    }
  }

  private playMedia(media: HTMLMediaElement) {
    media.play().catch(error => {
      // 单路视频播放失败时仍由 tick 按音频定位，不能让后台回片打断其他版本。
      if (media !== this.audio || !this.playing || error.name === 'AbortError') return;
      this.pause();
      this.stopped('播放失败，请检查音频文件。');
    });
  }

  private tick = () => {
    const t = this.audio.currentTime;
    const ended = this.audio.ended || t >= this.duration;
    const [start, end] = this.range;
    if (this.resume === null && this.loop && (ended || (this.time < end && t >= end))) {
      this.startAt(start);
      this.redraw();
    } else if (ended) {
      this.seek(this.resume ?? this.last);
      this.stopped();
      return;
    } else if (!this.audio.seeking) {
      for (const video of this.videos.values()) {
        if (video.readyState && !video.seeking && Math.abs(video.currentTime - t) > 1.5 / this.fps) {
          video.currentTime = t;
        }
      }
      const frame = this.frameAt(t);
      if (this.frame !== frame) {
        this.frame = frame;
        this.redraw();
      }
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  dispose() {
    this.stopMedia();
    for (const fn of this.cleanup.values()) fn();
  }
}
