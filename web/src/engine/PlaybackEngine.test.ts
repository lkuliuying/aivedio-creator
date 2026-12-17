// 播放引擎的状态机测试：用假时钟、假动画帧和假媒体，在 Node 里跑（设计稿 3.1）。
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// ---------- 假环境 ----------
let clock = 0; // 毫秒
let rafQueue: FrameRequestCallback[] = [];
let timers: { at: number; fn: () => void; id: number }[] = [];
let timerSeq = 0;
const g = globalThis as Record<string, unknown>;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true });
g.requestAnimationFrame = (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; };
g.cancelAnimationFrame = () => { rafQueue = []; };
g.window = {
  setTimeout: (fn: () => void, ms: number) => { const id = ++timerSeq; timers.push({ at: clock + ms, fn, id }); return id; },
};
g.clearTimeout = (id: number) => { timers = timers.filter((t) => t.id !== id); };
class FakeVideo {}
g.HTMLVideoElement = FakeVideo;

class FakeAudio extends EventTarget {
  private _t = 0;
  paused = true;
  ended = false;
  readyState = 4;
  seeking = false;
  muted = false;
  volume = 1;
  seeks: number[] = [];
  duration: number;
  constructor(duration: number) { super(); this.duration = duration; }
  get currentTime() { return this._t; }
  set currentTime(v: number) { this._t = v; this.ended = false; this.seeks.push(v); }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  /** 媒体自己往前走 dt 秒 */
  advance(dt: number) {
    if (this.paused || this.ended) return;
    this._t = Math.min(this.duration, this._t + dt);
    if (this._t >= this.duration) { this.ended = true; this.paused = true; this.dispatchEvent(new Event('ended')); }
  }
  seeked() { this.dispatchEvent(new Event('seeked')); }
}

class FakeVideoEl extends FakeAudio {}
g.HTMLVideoElement = FakeVideoEl;

/** 时间前进 dt 秒：媒体前进、到期的定时器执行、跑一帧 */
function step(media: FakeAudio | null, dt: number) {
  clock += dt * 1000;
  media?.advance(dt);
  for (const t of timers.filter((t) => t.at <= clock)) { timers = timers.filter((x) => x !== t); t.fn(); }
  const q = rafQueue;
  rafQueue = [];
  for (const cb of q) cb(clock);
}
function run(media: FakeAudio | null, seconds: number, dt = 1 / 60) {
  for (let i = 0; i < Math.round(seconds / dt); i++) step(media, dt);
}

const { PlaybackEngine } = await import('./PlaybackEngine.ts');

beforeEach(() => { clock = 1000; rafQueue = []; timers = []; });

const near = (a: number, b: number, eps = 0.05) => assert.ok(Math.abs(a - b) <= eps, `${a} 应接近 ${b}`);

test('音频播完进入片尾静音，继续走到结尾自动暂停', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(10);
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 10 });
  e.seek(8.5);
  e.play();
  a.seeked();
  assert.equal(a.seeks.at(-1), 8.5);
  run(a, 1);
  near(e.time, 9.5);
  run(a, 1.5); // 越过音频结尾
  assert.ok(e.isPlaying, '音频结束后仍在播放');
  near(e.time, 11);
  run(a, 2);
  assert.equal(e.isPlaying, false);
  assert.equal(e.time, 12);
  e.dispose();
});

test('音频实际比数据短：收到 ended 后以当前时间继续自由计时', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(9.7); // 数据说 10 秒，实际 9.7 秒
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 10 });
  e.seek(9);
  e.play();
  a.seeked();
  run(a, 1);
  assert.ok(e.isPlaying);
  near(e.time, 10);
  run(a, 1);
  near(e.time, 11);
});

test('从片头静音开始播放，走进音频区间时才定位并播放音频', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(10);
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 2, end: 12 });
  e.play();
  assert.equal(a.paused, true, '静音区不播放音频');
  run(null, 1.9); // 媒体未播放，不前进
  assert.equal(a.paused, true, '还在静音区');
  run(null, 0.15); // 跨过 2 秒（1.9+0.1 恰好落在 2 秒边上，浮点误差可能差一点）
  assert.equal(a.paused, false, '进入区间后播放');
  near(a.seeks.at(-1)!, 0, 0.1); // 在跨入的那一帧定位到音频开头附近
  a.seeked();
  run(a, 1);
  near(e.time, 3.05, 0.06);
});

test('定位中锁定时间，不读旧进度', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(10);
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 10 });
  e.play();
  a.seeked();
  run(a, 1);
  e.seek(6); // 播放中跳转，媒体还没定位完
  (a as unknown as { _t: number })._t = 1.2; // 模拟仍读到旧进度
  step(a, 1 / 60);
  near(e.time, 6, 0.001);
  a.currentTime = 6;
  a.seeked();
  run(a, 0.5);
  near(e.time, 6.5);
});

test('区间循环：到终点跳回起点并重新定位音频', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(10);
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 10 });
  e.setLoop(1, 2);
  e.seek(1);
  e.play();
  a.seeked();
  run(a, 1.1);
  assert.ok(e.isPlaying);
  assert.ok(e.time >= 1 && e.time < 1.2, `循环后应回到起点附近，实际 ${e.time}`);
  near(a.seeks.at(-1)!, 1, 0.001);
});

test('循环区间在静音区：只重置计时，不碰音频', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(10);
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 10 });
  e.setLoop(10.5, 11.5);
  e.seek(10.5);
  const seeksBefore = a.seeks.length;
  e.play();
  run(null, 1.2);
  assert.ok(e.time >= 10.5 && e.time < 10.8);
  assert.equal(a.seeks.length, seeksBefore);
});

test('没有音频：全程自由计时', () => {
  const e = new PlaybackEngine({ duration: 3, fps: 30 });
  e.play();
  run(null, 1);
  near(e.time, 1);
  run(null, 3);
  assert.equal(e.isPlaying, false);
  assert.equal(e.time, 3);
});

test('逐帧、跳秒、跳拍：先暂停，按内部时间计算并钳位', () => {
  const e = new PlaybackEngine({ duration: 2, fps: 30, beats: [0, 0.5, 1, 1.5] });
  e.play();
  run(null, 0.4);
  e.step(1);
  assert.equal(e.isPlaying, false);
  assert.equal(e.frame, 13);
  e.jumpBeat(1);
  assert.equal(e.time, 0.5);
  e.jumpBeat(-1);
  assert.equal(e.time, 0);
  e.step(-1);
  assert.equal(e.time, 0);
  e.jump(5);
  assert.equal(e.time, 2);
  e.step(1);
  assert.equal(e.frame, 60);
});

test('播到结尾后再按播放，从头开始', () => {
  const e = new PlaybackEngine({ duration: 1, fps: 30 });
  e.seek(1);
  e.play();
  assert.equal(e.time, 0);
});

// ---------- 终审修正 ----------

test('媒体还没加载时起播：不进入定位锁定，媒体一动时间就跟着动', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(10);
  a.readyState = 0;
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 10 });
  e.play();
  a.readyState = 4; // 不发 seeked
  run(a, 0.2);
  near(e.time, 0.2);
});

test('位置本来就对时不重复定位', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const v = new FakeVideoEl(12);
  e.attachMedia(v as unknown as HTMLMediaElement, { start: 0, end: 12 });
  e.seek(5); // 暂停时视频定位到 5
  v.seeked();
  const n = v.seeks.length;
  e.play();
  assert.equal(v.seeks.length, n, '起播不再定位');
  run(v, 0.2);
  near(e.time, 5.2);
});

test('视频最后一帧不算超出范围，暂停时照样定位', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const v = new FakeVideoEl(12);
  e.attachMedia(v as unknown as HTMLMediaElement, { start: 0, end: 12 });
  e.seek(12);
  assert.equal(e.outsideMedia, false);
  assert.equal(v.seeks.at(-1), 12);
  e.seek(11.99);
  assert.equal(e.outsideMedia, false);
});

test('时长×帧率不是整数：对齐后不超过时长', () => {
  const e = new PlaybackEngine({ duration: 2.32, fps: 30 }); // 69.6 帧
  e.seek(2.32);
  assert.ok(e.time <= 2.32);
  e.step(1);
  assert.ok(e.time <= 2.32);
  const e2 = new PlaybackEngine({ duration: 2.3, fps: 30 }); // 2.3×30 = 68.99999…
  e2.jump(5);
  e2.step(-1);
  e2.step(1);
  assert.equal(e2.frame, 69);
});

test('播放头在循环终点之后按播放：直接从循环起点开始', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const a = new FakeAudio(10);
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 10 });
  e.setLoop(2, 3);
  e.seek(8);
  e.play();
  assert.equal(e.time, 2);
  assert.deepEqual(a.seeks, [2]);
});

test('元数据到达后区间缩短：播放中切到自由计时，不被拉回', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30 });
  const v = new FakeVideoEl(4);
  e.attachMedia(v as unknown as HTMLMediaElement, { start: 0, end: 12 }); // 时长未知，先按全片
  e.seek(6);
  v.seeked();
  e.play();
  e.updateMediaSpan({ start: 0, end: 4 }); // 实际只有 4 秒
  run(v, 0.5);
  near(e.time, 6.5);
  assert.equal(e.outsideMedia, true);
});

test('updateMeta：时长变短时钳位时间和循环，拍点换新，不重建', () => {
  const e = new PlaybackEngine({ duration: 12, fps: 30, beats: [1, 2, 3] });
  e.seek(11);
  e.setLoop(9, 11.5);
  e.updateMeta({ duration: 10, fps: 30, beats: [5, 6] });
  assert.equal(e.duration, 10);
  assert.equal(e.time, 10);
  assert.deepEqual(e.loopRange, { start: 9, end: 10 });
  e.seek(0);
  e.jumpBeat(1);
  assert.equal(e.time, 5);
  // 循环区间整个落在新时长外 → 取消
  e.setLoop(9.5, 9.9);
  e.updateMeta({ duration: 9.5, fps: 30 });
  assert.equal(e.loopRange, null);
  e.dispose();
});

test('updateMeta：时长变长时保持时间，播放中继续播放，媒体区间按新时长重算', () => {
  const e = new PlaybackEngine({ duration: 10, fps: 30 });
  const a = new FakeAudio(12);
  e.attachMedia(a as unknown as HTMLMediaElement, { start: 0, end: 12 });
  assert.deepEqual(e.mediaSpan, { start: 0, end: 10 });
  e.seek(4);
  e.play();
  a.seeked();
  e.updateMeta({ duration: 15, fps: 30 });
  assert.ok(e.isPlaying);
  near(e.time, 4);
  assert.deepEqual(e.mediaSpan, { start: 0, end: 12 });
  e.dispose();
});
