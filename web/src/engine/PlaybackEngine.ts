// 播放引擎：工作台唯一的主时钟（设计稿 3.1）。纯 TypeScript，不进 React 状态。
//
// 单一时钟、两种状态：
// - 媒体驱动（media）：正在播放，当前时间在媒体区间内，媒体没在定位、没结束 → 时间 = 区间起点 + media.currentTime
// - 自由计时（free）：其余情况 → 时间 = 锚点时间 + 经过的真实时间
// 绝不在播放中反向校正媒体进度；只在开始播放、外部跳转、跨入区间、循环回跳时设置一次媒体位置。
import { clamp, frameOf, nextTime, prevTime } from '../lib/time.ts';

export interface MediaSpan {
  start: number;
  end: number;
}

type Listener = (t: number) => void;

const SEEK_TIMEOUT_MS = 500;
const SLOW_INTERVAL_MS = 100;
const EDGE = 0.02; // 离区间终点不足 20 毫秒视为到头，避免反复进出

export class PlaybackEngine {
  private _duration: number;
  private _fps: number;
  private beats: readonly number[];

  private t = 0;
  private playing = false;
  private mode: 'free' | 'media' = 'free';
  private anchorT = 0;
  private anchorPerf = 0;

  private media: HTMLMediaElement | null = null;
  private span: MediaSpan = { start: 0, end: 0 };
  /** 媒体自己的区间（未按成片时长截断），时长变化时据此重算 span */
  private rawSpan: MediaSpan = { start: 0, end: 0 };
  private mediaBroken = false;
  private seekTarget: number | null = null;
  private seekTimer: number | null = null;
  private detachMediaListeners: (() => void) | null = null;

  private loop: MediaSpan | null = null;
  private muted = false;
  private volume = 1;

  private raf: number | null = null;
  private frameListeners = new Set<Listener>();
  private slowListeners = new Set<() => void>();
  private lastSlow = 0;
  private stateVersion = 0;

  /** 媒体出错时的提示（例如音频加载失败），由界面显示 */
  onMediaError: ((message: string) => void) | null = null;

  constructor(opts: { duration: number; fps: number; beats?: readonly number[] }) {
    this._duration = opts.duration;
    this._fps = opts.fps;
    this.beats = opts.beats ?? [];
  }

  get duration(): number { return this._duration; }
  get fps(): number { return this._fps; }

  /**
   * 作品配置或时间轴变了（P2 设计稿 3.2）：就地更新时长、帧率、拍点，不重建引擎。
   * 当前时间、循环区间钳位到新时长内；循环区间不足一帧时取消。播放状态保持。
   */
  updateMeta(m: { duration: number; fps: number; beats?: readonly number[] }): void {
    this._duration = m.duration;
    this._fps = m.fps;
    if (m.beats) this.beats = m.beats;
    if (this.media) this.span = { start: this.rawSpan.start, end: Math.min(this._duration, this.rawSpan.end) };
    if (this.loop) {
      const lo = clamp(this.loop.start, 0, this._duration), hi = clamp(this.loop.end, 0, this._duration);
      this.loop = hi - lo >= 1 / this._fps ? { start: lo, end: hi } : null;
    }
    if (this.t > this._duration || !this.playing) this.seek(this.t);
    else if (this.media) this.updateMediaSpan(this.rawSpan);
    this.bump();
  }

  // ---------- 读取 ----------

  get time(): number { return this.t; }
  get isPlaying(): boolean { return this.playing; }
  get frame(): number { return frameOf(this.t, this.fps); }
  get loopRange(): MediaSpan | null { return this.loop; }
  get isMuted(): boolean { return this.muted; }
  get currentVolume(): number { return this.volume; }
  get mediaSpan(): MediaSpan | null { return this.media ? this.span : null; }
  /** 每次播放状态、循环、静音等变化时递增，供 React 判断是否重渲染 */
  get version(): number { return this.stateVersion; }
  /** 当前时间是否在媒体区间外（视频模式用来提示“超出视频范围”） */
  get outsideMedia(): boolean { return !!this.media && !this.inShowSpan(this.t); }

  setBeats(beats: readonly number[]): void { this.beats = beats; }

  // ---------- 订阅 ----------

  /** 逐帧通知：给画面和时间轴 */
  onFrame(fn: Listener): () => void {
    this.frameListeners.add(fn);
    return () => { this.frameListeners.delete(fn); };
  }

  /** 节流通知（约 10 次/秒，状态变化时立即）：给 React 显示时间码 */
  onSlow(fn: () => void): () => void {
    this.slowListeners.add(fn);
    return () => { this.slowListeners.delete(fn); };
  }

  // ---------- 媒体 ----------

  /** 绑定媒体（实时模式的 <audio> 或视频模式的 <video>）。span 为媒体在成片中的区间。 */
  attachMedia(el: HTMLMediaElement, span: MediaSpan): void {
    this.detachMedia();
    this.media = el;
    this.rawSpan = { ...span };
    this.span = { start: span.start, end: Math.min(this.duration, span.end) };
    this.mediaBroken = false;
    el.muted = this.muted;
    el.volume = this.volume;
    const onSeeked = () => this.finishSeek();
    const onEnded = () => { if (this.playing && this.mode === 'media') this.toFree(this.t); };
    const onError = () => {
      this.mediaBroken = true;
      if (this.mode === 'media') this.toFree(this.t);
      this.onMediaError?.('媒体加载失败，已改为静音计时播放。');
    };
    el.addEventListener('seeked', onSeeked);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);
    this.detachMediaListeners = () => {
      el.removeEventListener('seeked', onSeeked);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
    };
    if (this.playing) this.startAt(this.t);
    else this.syncPausedMedia();
    this.bump();
  }

  /** 媒体时长确定后（loadedmetadata）更新区间终点 */
  updateMediaSpan(span: MediaSpan): void {
    if (!this.media) return;
    this.rawSpan = { ...span };
    this.span = { start: span.start, end: Math.min(this.duration, span.end) };
    // 区间变了，重新判断当前该由谁驱动（例如视频比成片短，元数据到达后区间缩短）
    if (this.playing) {
      if (this.mode === 'media' && !this.inPlaySpan(this.t)) this.toFree(this.t);
      else if (this.mode === 'free' && this.canUseMedia(this.t)) this.startAt(this.t);
    } else {
      this.syncPausedMedia();
    }
    this.bump();
  }

  /** 解绑媒体。传入 el 时只在它就是当前媒体时才解绑，避免误解绑新换上的媒体。 */
  detachMedia(el?: HTMLMediaElement): void {
    if (!this.media || (el && this.media !== el)) return;
    this.detachMediaListeners?.();
    this.detachMediaListeners = null;
    this.media.pause();
    this.media = null;
    this.clearSeek();
    if (this.mode === 'media') this.toFree(this.t);
    this.bump();
  }

  // ---------- 控制 ----------

  play(): void {
    if (this.playing) return;
    if (this.loop && (this.t >= this.loop.end - 1 / this.fps)) this.t = this.loop.start;
    else if (!this.loop && this.t >= this.duration - 1 / this.fps) this.t = 0;
    this.playing = true;
    this.startAt(this.t);
    this.startRaf();
    this.bump();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.media?.pause();
    this.clearSeek();
    this.mode = 'free';
    this.setAnchor(this.t);
    this.stopRaf();
    this.emitFrame();
    this.bump();
  }

  toggle(): void { this.playing ? this.pause() : this.play(); }

  /** 外部跳转。播放中继续播放，暂停时停在新位置。 */
  seek(t: number): void {
    this.t = this.snap(clamp(t, 0, this.duration));
    if (this.playing) this.startAt(this.t);
    else this.syncPausedMedia();
    this.emitFrame();
    this.bump();
  }

  /** 逐帧：先暂停，以内部时间为准 */
  step(delta: number): void {
    this.pause();
    const f = clamp(frameOf(this.t, this.fps) + delta, 0, Math.floor(this.duration * this.fps + 1e-6));
    this.seek(f / this.fps);
  }

  /** 跳秒：先暂停 */
  jump(seconds: number): void {
    this.pause();
    this.seek(this.t + seconds);
  }

  /** 跳拍：先暂停；没有拍点时不动 */
  jumpBeat(dir: 1 | -1): void {
    this.pause();
    const target = dir > 0 ? nextTime(this.beats, this.t) : prevTime(this.beats, this.t);
    if (target !== null) this.seek(target);
  }

  setLoop(a: number, b: number): void {
    const lo = clamp(Math.min(a, b), 0, this.duration);
    const hi = clamp(Math.max(a, b), 0, this.duration);
    this.loop = hi - lo >= 1 / this.fps ? { start: lo, end: hi } : null;
    this.bump();
  }

  clearLoop(): void {
    this.loop = null;
    this.bump();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.media) this.media.muted = m;
    this.bump();
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.media) this.media.volume = this.volume;
    this.bump();
  }

  dispose(): void {
    this.pause();
    this.detachMedia();
    this.stopRaf();
    this.frameListeners.clear();
    this.slowListeners.clear();
  }

  // ---------- 内部 ----------

  private snap(t: number): number {
    // 暂停状态下的时间对齐到帧，保证“暂停必准”和帧号一致
    // 对齐后再钳位：时长×帧率不是整数时，最后一帧对齐后可能超过时长
    return this.playing ? t : clamp(frameOf(t, this.fps) / this.fps, 0, this.duration);
  }

  /** 播放用：离终点不足 EDGE 就不再交给媒体，避免反复进出 */
  private inPlaySpan(t: number): boolean {
    return t >= this.span.start && t < this.span.end - EDGE;
  }

  /** 显示用（暂停定位、截图、“超出范围”提示）：包含终点，不留余量 */
  private inShowSpan(t: number): boolean {
    return t >= this.span.start && t <= this.span.end;
  }

  private canUseMedia(t: number): boolean {
    return !!this.media && !this.mediaBroken && this.inPlaySpan(t);
  }

  private setAnchor(t: number): void {
    this.anchorT = t;
    this.anchorPerf = performance.now();
  }

  /** 从时间 t 开始播放：在媒体区间内就定位媒体并播放，否则自由计时 */
  private startAt(t: number): void {
    this.t = t;
    this.setAnchor(t);
    if (this.canUseMedia(t)) {
      this.mode = 'media';
      this.seekMedia(t);
      const p = this.media!.play();
      if (p) p.catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return; // 快速连续操作，忽略
        if (this.playing && this.mode === 'media') this.toFree(this.t);
      });
    } else {
      this.media?.pause();
      this.clearSeek();
      this.mode = 'free';
    }
  }

  private toFree(t: number): void {
    this.media?.pause();
    this.clearSeek();
    this.mode = 'free';
    this.setAnchor(t);
  }

  private seekMedia(t: number): void {
    if (!this.media) return;
    this.clearSeek();
    const m = this.media;
    const target = Math.min(Math.max(0, t - this.span.start), Number.isFinite(m.duration) ? m.duration : Infinity);
    // 媒体还没加载（readyState 0）时设置位置不会触发 seeked；位置本来就对时也不必定位。
    // 这两种情况都不进入“定位中锁定”，否则时间轴会白白冻结到超时。
    if (m.readyState >= 1 && !m.seeking && Math.abs(m.currentTime - target) < 1e-3) return;
    m.currentTime = target;
    if (m.readyState === 0) return;
    this.seekTarget = t;
    this.seekTimer = window.setTimeout(() => this.finishSeek(), SEEK_TIMEOUT_MS);
  }

  private finishSeek(): void {
    if (this.seekTarget === null) return;
    this.clearSeek();
    if (this.playing && this.mode === 'media') this.setAnchor(this.t);
  }

  private clearSeek(): void {
    this.seekTarget = null;
    if (this.seekTimer !== null) { clearTimeout(this.seekTimer); this.seekTimer = null; }
  }

  /** 暂停时让视频显示当前帧（音频暂停时不需要定位，开始播放时再定位） */
  private syncPausedMedia(): void {
    const m = this.media;
    if (!m || this.mediaBroken || !(m instanceof HTMLVideoElement)) return;
    if (this.inShowSpan(this.t)) this.seekMedia(this.t);
  }

  private startRaf(): void {
    if (this.raf !== null) return;
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.tick();
    };
    this.raf = requestAnimationFrame(loop);
  }

  private stopRaf(): void {
    if (this.raf !== null) { cancelAnimationFrame(this.raf); this.raf = null; }
  }

  private tick(): void {
    if (!this.playing) return;
    const now = performance.now();
    let t: number;

    if (this.mode === 'media' && this.media) {
      if (this.seekTarget !== null) {
        t = this.seekTarget; // 定位中锁定时间，避免读到旧进度
        this.setAnchor(t);
      } else {
        t = this.span.start + this.media.currentTime;
        this.anchorT = t; // 随时可以无缝切到自由计时
        this.anchorPerf = now;
        if (this.media.ended || t >= this.span.end - EDGE) {
          this.toFree(t);
        }
      }
    } else {
      t = this.anchorT + (now - this.anchorPerf) / 1000;
      // 从区间外走进区间（例如片头静音结束），交给媒体
      if (this.canUseMedia(t) && !(this.t >= this.span.start && this.t < this.span.end)) {
        this.startAt(t);
      }
    }

    if (this.loop && t >= this.loop.end) {
      this.startAt(this.loop.start);
      t = this.loop.start;
    } else if (!this.loop && t >= this.duration) {
      this.t = this.duration;
      this.pause();
      return;
    }

    this.t = clamp(t, 0, this.duration);
    this.emitFrame();
    if (now - this.lastSlow >= SLOW_INTERVAL_MS) {
      this.lastSlow = now;
      for (const fn of this.slowListeners) fn();
    }
  }

  private emitFrame(): void {
    for (const fn of this.frameListeners) fn(this.t);
  }

  private bump(): void {
    this.stateVersion++;
    this.lastSlow = performance.now();
    for (const fn of this.slowListeners) fn();
  }
}
