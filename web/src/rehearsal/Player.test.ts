import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerTime, selection } from './playerTime.ts';

class Media extends EventTarget {
  currentTime = 0;
  playbackRate = 1;
  paused = true;
  seeking = false;
  readyState = 4;
  ended = false;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}

class Video extends Media {
  callback?: VideoFrameRequestCallback;
  requestVideoFrameCallback(cb: VideoFrameRequestCallback) {
    this.callback = cb;
    return 1;
  }
  cancelVideoFrameCallback() { this.callback = undefined; }
  present(frame: number) {
    this.callback?.(0, {mediaTime: frame / 30} as VideoFrameCallbackMetadata);
  }
}

function rig() {
  let tick: FrameRequestCallback | undefined;
  globalThis.requestAnimationFrame = cb => { tick = cb; return 1; };
  globalThis.cancelAnimationFrame = () => { tick = undefined; };
  const audio = new Media();
  const a = new Video(), b = new Video(), base = new Media();
  const stops: Array<string | undefined> = [];
  const player = new PlayerTime({
    audio: audio as unknown as HTMLAudioElement, fps: 30, duration: 14, frame: 137, range: [4, 6],
    redraw() {}, stopped(message) { stops.push(message); },
  });
  const attach = (id: string, video: Media) => player.attach(id, video as unknown as HTMLVideoElement);
  for (const [id, video] of Object.entries({a, b, base})) attach(id, video);
  function at(seconds: number) {
    audio.currentTime = seconds;
    assert.ok(tick);
    tick(0);
  }
  return {audio, a, b, base, at, stops, player, attach};
}

test('回片延迟加载时跟上当前音轨，不打断连看、循环设置和返回点', () => {
  const {player, audio, a, at, stops, attach} = rig();
  player.range = [2, 5];
  player.loop = false;
  player.setSpeed(.5);
  player.play('context');
  at(3.1);
  const incoming = new Video();
  incoming.readyState = 0;
  const detach = attach('r1', incoming);
  assert.equal(player.frame, 93);
  assert.equal(player.resume, 137);
  assert.equal(incoming.paused, true);
  at(3.6);
  incoming.readyState = 2;
  incoming.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(incoming.currentTime, 3.6);
  assert.equal(incoming.playbackRate, .5);
  assert.ok(!incoming.paused && !a.paused && !audio.paused);
  assert.equal(audio.currentTime, 3.6);
  assert.equal(player.frame, 108);
  assert.equal(player.loop, false);
  assert.deepEqual(player.range, [2, 5]);
  assert.deepEqual(stops, []);
  detach();
  assert.ok(incoming.paused && !a.paused && !audio.paused);
  assert.equal(incoming.callback, undefined);
  at(7);
  assert.equal(player.frame, 210);
  player.play('context');
  assert.equal(player.frame, 137);
  player.dispose();
});

test('追加和替换回片不影响暂停的当前帧，过期回调不会替新片确认对齐', () => {
  const {player, a, attach} = rig();
  player.seek(201);
  a.present(201);
  const first = new Video();
  const detach = attach('r1', first);
  assert.equal(first.currentTime, 201.25 / 30);
  assert.equal(player.ready('a'), true);
  assert.equal(player.ready('a', 'r1'), false);
  first.present(201);
  assert.equal(player.ready('a', 'r1'), true);
  const late = first.callback;
  detach();
  const next = new Video();
  attach('r1', next);
  late?.(0, {mediaTime: 201 / 30} as VideoFrameCallbackMetadata);
  assert.equal(player.ready('r1'), false);
  assert.equal(player.ready('a', 'r1'), false);
  next.present(201);
  assert.equal(player.ready('a', 'r1'), true);
  assert.equal(player.frame, 201);
  player.dispose();
  assert.equal(next.callback, undefined);
});

test('静音回片被拒绝自动播放时，已有画面继续播放，回片按音频时钟跟随', async () => {
  const {player, audio, a, attach, at, stops} = rig();
  player.play();
  const incoming = new Video();
  incoming.play = () => Promise.reject(new Error('播放被拒绝'));
  attach('r1', incoming);
  await Promise.resolve();
  at(5);
  assert.ok(player.playing && !a.paused && !audio.paused);
  assert.equal(incoming.currentTime, 5);
  assert.deepEqual(stops, []);
  player.dispose();
});

test('快速定位时按版本核对呈现帧，seeked 不能代替画面到达', () => {
  const {player, a, b} = rig();
  a.present(137);
  assert.equal(player.ready('a'), true);
  assert.equal(player.ready('b'), false);
  player.seek(205);
  player.seek(206);
  a.present(205);
  a.dispatchEvent(new Event('seeked'));
  assert.equal(player.ready('a'), false);
  b.present(206);
  assert.equal(player.ready('b'), true);
  a.seeking = true;
  a.present(206);
  assert.equal(player.ready('a'), false);
  a.seeking = false;
  assert.equal(player.ready('a'), true);
  assert.equal(player.ready('unknown'), false);
  player.dispose();
  assert.equal(a.callback, undefined);
  assert.equal(b.callback, undefined);
});

test('末帧、首帧和延迟收到元数据时都用帧内时间定位', () => {
  const {player, base} = rig();
  base.readyState = 0;
  player.seek(420);
  assert.equal(player.frame, 419);
  assert.equal(player.ready('base'), false);
  base.readyState = 2;
  base.dispatchEvent(new Event('loadedmetadata'));
  assert.ok(base.currentTime > 419 / 30 && base.currentTime < 14);
  assert.equal(player.ready('base'), true);
  player.seek(-1);
  assert.equal(player.frame, 0);
  assert.ok(base.currentTime > 0 && base.currentTime < 1 / 30);
  player.dispose();
});

test('以 WAV 为主时钟，修正视频漂移，暂停后等待目标版本呈现', () => {
  const {audio, player, a, b, at} = rig();
  player.setSpeed(.5);
  player.play();
  assert.equal(audio.playbackRate, .5);
  assert.equal(b.playbackRate, .5);
  a.currentTime = 5.01;
  b.currentTime = 4.9;
  at(5.025);
  assert.equal(player.frame, 150);
  assert.equal(a.currentTime, 5.01);
  assert.equal(b.currentTime, 5.025);
  a.present(150);
  b.present(149);
  assert.equal(player.ready('a'), false);
  player.pause();
  assert.ok(a.paused && b.paused && audio.paused);
  assert.ok(player.ready('a') && !player.ready('b'));
  assert.equal(player.ready('a', 'b'), false);
  b.present(150);
  assert.equal(player.ready('a', 'b'), true);
  player.dispose();
});

test('R 从入点重播，选区外起播不会立即回跳，关循环停在末帧', () => {
  const {audio, player, at} = rig();
  player.play('replay');
  assert.equal(audio.currentTime, 4);
  at(6.02);
  assert.equal(audio.currentTime, 4);
  player.seek(210);
  player.play();
  at(7.2);
  assert.equal(player.frame, 216);
  at(14);
  assert.equal(audio.currentTime, 4);
  player.loop = false;
  at(14);
  assert.equal(player.frame, 419);
  assert.equal(player.playing, false);
  player.dispose();
});

test('按下暂停时优先保持刚呈现的画面，明显掉帧时等视频重新对时', () => {
  const {player, a, audio, at} = rig();
  player.play();
  at(5.001);
  a.currentTime = 4.998;
  a.present(149);
  player.pause('a');
  assert.equal(player.frame, 149);
  assert.equal(audio.currentTime, 149 / 30);
  assert.equal(player.ready('a'), true);
  player.play();
  at(5.4);
  a.currentTime = 5;
  a.present(150);
  player.pause('a');
  assert.equal(player.frame, 162);
  assert.equal(player.ready('a'), false);
  a.present(162);
  assert.equal(player.ready('a'), true);
  player.dispose();
});

test('连看忽略循环，播完或再次触发返回；普通暂停停在正在看的帧', () => {
  const {player, at, stops} = rig();
  player.play('context');
  assert.equal(player.frame, 0);
  at(7);
  assert.equal(player.frame, 210);
  at(14);
  assert.equal(player.frame, 137);
  assert.equal(player.playing, false);
  player.play('context');
  at(2);
  player.play('context');
  assert.equal(player.frame, 137);
  assert.equal(stops.length, 2);
  player.play('context');
  at(2);
  player.pause();
  assert.equal(player.frame, 60);
  assert.equal(player.resume, null);
  assert.deepEqual(player.range, [4, 6]);
  assert.equal(player.loop, true);
  player.dispose();
});

test('反向拖波形和调整边缘吸附至帧，单击不改变选区', () => {
  const range: [number, number] = [4, 6];
  assert.equal(selection(2, 2.1, undefined, range, 30, 14), null);
  assert.deepEqual(selection(6.01, 1.005, undefined, range, 30, 14), [1, 6]);
  assert.deepEqual(selection(4, 11, 'in', range, 30, 14), [5.5, 6]);
  assert.deepEqual(selection(6, 1, 'out', range, 30, 14), [4, 4.5]);
  assert.deepEqual(selection(6, 14, 'out', range, 30, 14), [4, 14]);
});
