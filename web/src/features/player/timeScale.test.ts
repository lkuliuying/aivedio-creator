import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampViewport, focusRange, followViewport, isTimelineZoomed, minTimelineSpan,
  overviewClickStart, overviewHitTest, overviewThumbMetrics,
  panViewport, rulerStep, selectTimelineRange, timecode, timeScale, timelineShots, zoomViewport,
} from './timeScale.ts';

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

test('视窗缩放保持光标锚点稳定，长片可放大到单帧清晰刻度并钳制边界', () => {
  const duration = 180;
  const full: readonly [number, number] = [0, duration];
  assert.equal(isTimelineZoomed(full, duration), false);
  assert.equal(minTimelineSpan(duration, 24), 0.5);
  assert.equal(minTimelineSpan(0.2, 24), 0.2);

  // 在 72 秒处放大 4 倍，锚点在视窗中的相对位置保持 40%
  const z1 = zoomViewport(full, duration, 72, 0.25, 24);
  assert.equal(isTimelineZoomed(z1, duration), true);
  assert.ok(Math.abs((z1[1] - z1[0]) - 45) < 1e-6);
  assert.ok(Math.abs((72 - z1[0]) / (z1[1] - z1[0]) - 0.4) < 1e-6);

  // 持续放大不会低于最小时窗，且可平稳拉回全片
  let cur = z1;
  for (let i = 0; i < 40; i++) cur = zoomViewport(cur, duration, 72, 0.5, 24);
  assert.ok(Math.abs((cur[1] - cur[0]) - 0.5) < 1e-6);
  assert.ok(72 >= cur[0] && 72 <= cur[1]);

  // 缩小超出全片自动吸附到 [0, duration]
  const back = zoomViewport(z1, duration, 72, 10, 24);
  assert.deepEqual(back, [0, duration]);
  assert.equal(isTimelineZoomed(back, duration), false);

  // 平移、聚焦镜头与播放跟随均钳制在 [0, duration]
  assert.deepEqual(panViewport(z1, duration, -999), [0, 45]);
  assert.deepEqual(panViewport(z1, duration, 999), [135, 180]);
  const shotFocus = focusRange(72, 75, duration, 24);
  assert.ok(shotFocus[0] < 72 && shotFocus[1] > 75);
  assert.deepEqual(followViewport([0, 30], duration, 12), [0, 30]);
  const followed = followViewport([0, 30], duration, 35);
  assert.ok(followed[0] < 35 && followed[1] > 35 && Math.abs((followed[1] - followed[0]) - 30) < 1e-6);
  assert.deepEqual(clampViewport(-5, 999, 10, 1), [0, 10]);
  assert.deepEqual(clampViewport(0, 5, 0), [0, 0]);
});

test('最大缩放下各帧率均支持循环选区，总览滑块在片尾也不越界', () => {
  for (const fps of [24, 25, 29.97, 30, 60]) {
    const minWin = minTimelineSpan(180, fps);
    const chosen = selectTimelineRange(10 + minWin * 0.1, 10 + minWin * 0.9, fps, 180);
    assert.ok(chosen, `帧率 ${fps} 在最大缩放内拖选失败`);
    assert.ok(chosen[1] > chosen[0]);
  }
  assert.equal(selectTimelineRange(5, 5.01, 30, 180), null);

  const endThumb = overviewThumbMetrics(99.5, 100, 100, 4);
  assert.equal(endThumb.widthPct, 4);
  assert.equal(endThumb.leftPct, 96);
  assert.ok(endThumb.leftPct + endThumb.widthPct <= 100 + 1e-9);
  const startThumb = overviewThumbMetrics(0, 0.5, 100, 4);
  assert.equal(startThumb.leftPct, 0);
  assert.equal(startThumb.widthPct, 4);

  // 600 秒长片缩放到 0.5 秒（视觉滑块 4%），点击滑块正中心命中滑块本身，不发生视窗跳跃
  const longThumb = overviewThumbMetrics(60, 60.5, 600, 4);
  const centerPct = longThumb.leftPct + longThumb.widthPct / 2;
  assert.equal(overviewHitTest(centerPct, longThumb.leftPct, longThumb.widthPct), true);
  assert.equal(overviewHitTest(0, longThumb.leftPct, longThumb.widthPct), false);
  assert.equal(overviewClickStart(0, longThumb.widthPct, longThumb.maxStart), 0);
  assert.equal(overviewClickStart(100, longThumb.widthPct, longThumb.maxStart), longThumb.maxStart);
});
