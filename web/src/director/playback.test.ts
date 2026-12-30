import assert from 'node:assert/strict';
import test from 'node:test';
import {
  containRect, follow, onFrame, rectangle, resolveCaptureTarget, resolveVersionLoop, resolveVersionSeek, waveform,
} from './playback.ts';

test('跨版定位等目标版本、媒体地址和元数据一致才按新时长与帧率取帧', () => {
  const target = { versionId: 'b', time: 8.6 };
  const media = { currentSrc: 'b.mp4', readyState: 1, duration: 9 };
  assert.equal(resolveVersionSeek(target, 'a', 'b.mp4', media, 24), undefined);
  assert.equal(resolveVersionSeek(target, 'b', 'a.mp4', media, 24), undefined);
  assert.equal(resolveVersionSeek(target, 'b', 'b.mp4', { ...media, readyState: 0 }, 24), undefined);
  assert.equal(resolveVersionSeek(target, 'b', 'b.mp4', { ...media, duration: NaN }, 24), undefined);
  assert.equal(resolveVersionSeek(target, 'b', 'b.mp4', media, 24), 206 / 24);
  assert.equal(resolveVersionSeek({ ...target, time: 0 }, 'b', 'b.mp4', media, 24), 0);
  assert.deepEqual(resolveVersionLoop({ versionId: 'b', time: 2, loop: [2, 12] }, 'b', 9), [2, 9]);
  assert.equal(resolveVersionLoop({ versionId: 'b', time: 2, loop: [4, 2] }, 'b', 9), undefined);
  assert.equal(resolveVersionLoop({ versionId: 'a', time: 2, loop: [2, 4] }, 'b', 9), undefined);
});

test('反向框选和拖出画面的坐标相对于真实图像且不越界', () => {
  assert.deepEqual(rectangle({x: .75, y: .5}, {x: .25, y: .25}), {x:.25,y:.25,w:.5,h:.25});
  assert.deepEqual(rectangle({x:-3,y:2}, {x:5,y:-1}), {x:0,y:0,w:1,h:1});
});

test('逐帧步进不会跳到片尾以外，支持非整数帧率', () => {
  assert.equal(onFrame(8, 30, 12), 8);
  assert.equal(onFrame(12, 30, 12), 359 / 30);
  assert.equal(onFrame(-1, 24, 12), 0);
  const fps = 30000 / 1001;
  assert.equal(onFrame(10, fps, 10), 299 / fps);
  assert.equal(onFrame(1, 30, 0), 0);
});

test('波形读取左右声道独立峰值，静音保持零', () => {
  assert.deepEqual(waveform([new Float32Array([1, 0, 0, .25]), new Float32Array([-1, 0, -.25, 0])], 2), [1,.5]);
  assert.deepEqual(waveform([new Float32Array(16)], 2), [0, 0]);
});

test('混音和对比采用绝对时间，不拉伸短素材，循环返回时继续跟随', () => {
  const el = {
    readyState: 4, paused: true, currentTime: 0, duration: 2,
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
  const at = (time: number, playing = true) => follow(el as unknown as HTMLMediaElement, time, 3, playing, 30, assert.fail);
  at(2);
  assert.equal(el.paused, true);
  at(3.5);
  assert.equal(el.currentTime, .5);
  assert.equal(el.paused, false);
  at(3.52);
  assert.equal(el.currentTime, .5);
  at(4.5);
  assert.equal(el.currentTime, 1.5);
  at(5);
  assert.equal(el.paused, true);
  at(3);
  assert.equal(el.paused, false);
  assert.equal(el.currentTime, 0);
  at(3.75, false);
  assert.equal(el.currentTime, .75);
  assert.equal(el.paused, true);
});

test('截帧目标严格匹配当前观看模式与版本来源', () => {
  const a = { id: 'videoA' };
  const b = { id: 'videoB' };
  assert.deepEqual(resolveCaptureTarget('single', a, b, 'v1', 'v2'), {
    kind: 'single', source: 'primary', video: a, versionId: 'v1', tag: 'A',
  });
  assert.deepEqual(resolveCaptureTarget('other', a, b, 'v1', 'v2'), {
    kind: 'single', source: 'secondary', video: b, versionId: 'v2', tag: 'B',
  });
  assert.equal(resolveCaptureTarget('other', a, b, 'v1', 'v2', false), null);
  assert.deepEqual(resolveCaptureTarget('split', a, b, 'v1', 'v2'), {
    kind: 'composite', mode: 'split', primary: a, secondary: b, primaryVersionId: 'v1', secondaryVersionId: 'v2', tag: 'AB',
  });
  assert.deepEqual(resolveCaptureTarget('wipe', a, b, 'v1', 'v2'), {
    kind: 'composite', mode: 'wipe', primary: a, secondary: b, primaryVersionId: 'v1', secondaryVersionId: 'v2', tag: 'AB',
  });
  assert.equal(resolveCaptureTarget('wipe', a, b, 'v1', 'v2', false), null);
  assert.equal(resolveCaptureTarget('split', a, b, 'v1', 'v2', false), null);
  assert.equal(resolveCaptureTarget('single', a, b, undefined, 'v2'), null);
});

test('containRect 等比居中且不拉伸画幅', () => {
  assert.deepEqual(containRect(1920, 1080, 960, 540), { x: 0, y: 0, w: 960, h: 540 });
  assert.deepEqual(containRect(1080, 1920, 1000, 1000), { x: 218.75, y: 0, w: 562.5, h: 1000 });
  assert.deepEqual(containRect(1600, 800, 800, 800), { x: 0, y: 200, w: 800, h: 400 });
  assert.deepEqual(containRect(0, 1080, 800, 600), { x: 0, y: 0, w: 0, h: 0 });
});
