import assert from 'node:assert/strict';
import test from 'node:test';
import { follow, onFrame, rectangle, waveform } from './playback.ts';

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
