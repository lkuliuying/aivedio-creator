import assert from 'node:assert/strict';
import test from 'node:test';
import { rulerStep, timecode, timeScale, timelineShots } from './timeScale.ts';

test('不等长镜头按 1:2:6 连续映射，不在切点间插入空隙', () => {
  const scale = timeScale(0, 9, 900);
  assert.deepEqual([scale.span(0, 1), scale.span(1, 3), scale.span(3, 9)], [
    { left: 0, width: 100 }, { left: 100, width: 200 }, { left: 300, width: 600 },
  ]);
  for (const width of [331.75, 640, 1101]) {
    const s = timeScale(6, 15, width);
    assert.equal(s.x(9), s.span(9, 15).left);
    assert.equal(s.time(s.x(9)), 9);
    assert.equal(s.span(0, 18).width, width);
    assert.equal(s.span(10, 7).width, 0);
  }
});

test('时间轴指针与带偏移音频共用相同比例，空片不发生除零', () => {
  const s = timeScale(0, 10, 1000);
  assert.deepEqual(s.span(3, 12), { left: 300, width: 700 });
  assert.equal(s.time(730), 7.3);
  assert.equal(s.time(-10), 0);
  assert.equal(timeScale(0, 0, 0).time(0), 0);
  assert.equal(timeScale(0, 0, 100).x(0), 0);
  assert.ok(rulerStep(9, 350) > rulerStep(9, 960));
});

test('时间码从零开始，转秒进位，未知及非整数帧率使用真实秒数', () => {
  assert.equal(timecode(0, 24), '00:00:00:00');
  assert.equal(timecode(6 + 14 / 24, 24), '00:00:06:14');
  assert.equal(timecode(3599.999, 30), '01:00:00:00');
  for (const fps of [undefined, 0, 29.97]) assert.equal(timecode(6.58, fps), '00:06.58');
});

test('临时分段只在没有分镜时生成，尾镜对齐真实片长', () => {
  const shots = timelineShots([], 30);
  assert.equal(shots.length, 8);
  assert.equal(shots.at(-1)?.end, 30);
  assert.equal(timelineShots(shots, 20), shots);
  assert.deepEqual(timelineShots([], 0), []);
});
