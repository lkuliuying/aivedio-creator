// 前端纯函数的单元测试：node --test 直接运行。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Annotation } from '../../../shared/annotation.ts';
import type { ProjectDetail } from '../../../shared/api.ts';
import type { TimelineData } from '../../../shared/timeline.ts';
import { buildTaskCard, describeRegion, regionDirection } from './taskCard.ts';
import { denseEnough, fmtTime, fmtTime2, nextTime, prevTime, spanAt, thinTimes } from './time.ts';

test('时间格式：0.01 秒取整，不会出现 0:60.00', () => {
  assert.equal(fmtTime(59.996), '1:00.00');
  assert.equal(fmtTime(59.994), '0:59.99');
  assert.equal(fmtTime(0), '0:00.00');
  assert.equal(fmtTime(235.5), '3:55.50');
  assert.equal(fmtTime2(83.5), '01:23.50');
});

test('上一拍 / 下一拍', () => {
  const beats = [0, 0.5, 1, 1.5];
  assert.equal(nextTime(beats, 0.5), 1);
  assert.equal(prevTime(beats, 0.5), 0);
  assert.equal(nextTime(beats, 1.5), null);
  assert.equal(prevTime(beats, 0), null);
  assert.equal(nextTime(beats, 0.7), 1);
});

test('区间查找', () => {
  const items = [{ start: 0, end: 2 }, { start: 2, end: 5 }];
  assert.deepEqual(spanAt(items, 2), { start: 2, end: 5 });
  assert.equal(spanAt(items, 5), undefined);
});

test('节拍线抽稀', () => {
  const beats = Array.from({ length: 100 }, (_, i) => i * 0.5);
  assert.equal(thinTimes(beats, 100, 4).length, 100); // 每拍 50 像素，全画
  const thin = thinTimes(beats, 4, 4); // 每拍 2 像素，至少隔 1 秒
  assert.ok(thin.length <= 50 && thin.length >= 49);
  assert.equal(denseEnough(beats, 4, 4), false);
  assert.equal(denseEnough(beats, 100, 4), true);
});

test('九宫格方位按中心点判断', () => {
  // 设计稿 v0.1 的错误示例：左 12%、宽 25% → 中心 24.5%，应为左侧
  assert.equal(regionDirection({ kind: 'box', x: 0.12, y: 0.3, w: 0.25, h: 0.2 }), '左侧'); // 中心 (24.5%, 40%)
  assert.equal(regionDirection({ kind: 'point', x: 0.5, y: 0.5 }), '中间');
  assert.equal(regionDirection({ kind: 'point', x: 0.9, y: 0.9 }), '右下');
  assert.equal(regionDirection({ kind: 'box', x: 0.6, y: 0.4, w: 0.3, h: 0.1 }), '右侧');
});

test('画面位置附像素范围', () => {
  const s = describeRegion({ kind: 'box', x: 0.12, y: 0.3, w: 0.25, h: 0.2 }, { width: 1920, height: 1080 });
  assert.match(s, /左侧/);
  assert.match(s, /x 230–710，y 324–540/);
  assert.equal(describeRegion(undefined, { width: 1920, height: 1080 }), '整个画面');
});

const project: ProjectDetail = {
  id: 'nerverforget',
  rootDir: 'F:/Program/videocut/nerverforget',
  filesBase: '/files/nerverforget/',
  config: {
    schemaVersion: 1,
    title: '我不曾忘记',
    kind: 'mv',
    duration: 235.5,
    fps: 60,
    frame: { width: 1920, height: 1080 },
    timeline: {},
    previews: [
      { type: 'live', id: 'live', label: '实时', page: 'src/index.html', sizeParams: { width: 'w', height: 'h' }, canvasSelector: '#c' },
      { type: 'video', id: 'final', label: '成片', path: 'out/final.mp4' },
    ],
  },
};

const timeline: TimelineData = {
  duration: 235.5,
  fps: 60,
  audioSpan: { start: 0, end: 230.515 },
  beats: [],
  sections: [
    { id: 'chorus1', label: '副歌1', start: 80, end: 100, note: '副歌1：花海奔跑' },
    { id: 'interlude2', label: '间奏2', start: 100, end: 110, note: '间奏2' },
  ],
  cues: [{ id: 'c9', kind: 'lyric', start: 83, end: 86, text: '去往梦的远方', speaker: 'N' }],
  speakers: { N: { name: '纳西妲' } },
  warnings: [],
};

function ann(over: Partial<Annotation>): Annotation {
  return {
    id: 'a_k3f9x2',
    rev: 2,
    createdAt: '2026-12-17T00:00:00Z',
    updatedAt: '2026-12-17T00:00:00Z',
    author: { kind: 'user' },
    time: { start: 83.5 },
    region: { kind: 'box', x: 0.12, y: 0.3, w: 0.25, h: 0.2 },
    text: '雾太浓，把后面的角色剪影遮住了。',
    status: 'open',
    source: { type: 'live', previewId: 'live', variant: { look: 'storybook' }, quality: 1080 },
    git: { head: '9ac5e2e', dirty: false, branch: 'main' },
    shots: { before: { file: 'shots/a_k3f9x2-before.webp', width: 960, height: 540, t: 83.5, mime: 'image/webp' } },
    history: [],
    ...over,
  };
}

test('任务书：实时模式、框批注', () => {
  const s = buildTaskCard({ annotation: ann({}), project, timeline });
  assert.match(s, /^【返修任务】我不曾忘记 · 批注 a_k3f9x2/);
  assert.match(s, /基线版本：main 9ac5e2e（创建批注时无未提交改动）/);
  assert.match(s, /预览：实时 · 风格 storybook · 1080p/);
  assert.match(s, /时间：01:23.50（83.500 秒，第 5010 帧）/);
  assert.match(s, /段落：副歌1（花海奔跑）/);
  assert.match(s, /当时歌词：「去往梦的远方」（演唱：纳西妲）/);
  assert.match(s, /画面位置：框选区域，在画面左侧/);
  assert.match(s, /截图：F:\/Program\/videocut\/nerverforget\/studio\/shots\/a_k3f9x2-before.webp/);
  assert.match(s, /3\. 改完渲染这个时间点前后各 2 秒/);
  assert.doesNotMatch(s, /上次处理与打回/);
});

test('任务书：MCP 版只换“要求”，正文相同', () => {
  const a = ann({});
  const clip = buildTaskCard({ annotation: a, project, timeline });
  const mcp = buildTaskCard({ annotation: a, project, timeline, mode: 'mcp' });
  const body = (x: string) => x.slice(0, x.indexOf('要求：'));
  assert.equal(body(mcp), body(clip));
  assert.match(mcp, /studio_render_still/);
  assert.match(mcp, /studio_mark_fixed/);
  assert.match(mcp, /不能把批注标为已通过/);
  assert.doesNotMatch(clip, /studio_/);
  const range = buildTaskCard({ annotation: ann({ time: { start: 83.5, end: 86 } }), project, timeline, mode: 'mcp' });
  assert.match(range, /区间的起点和中间/);
});

test('任务书：视频模式、区间、无截图、有未提交改动、无分支、被打回过', () => {
  const s = buildTaskCard({
    annotation: ann({
      time: { start: 100.2, end: 106 },
      region: undefined,
      source: { type: 'video', previewId: 'final', path: 'out/final.mp4' },
      git: { head: 'abc1234', dirty: true },
      shots: {},
      status: 'returned',
      history: [
        { at: 'x', actor: { kind: 'user' }, action: 'created' },
        { at: 'x', actor: { kind: 'ai', name: 'codex' }, action: 'status', from: 'open', to: 'fixed', note: '雾浓度 0.8→0.5', files: ['src/scenes/rain.js'] },
        { at: 'x', actor: { kind: 'user' }, action: 'status', from: 'fixed', to: 'returned', note: '还是太浓' },
      ],
    }),
    project,
    timeline,
  });
  assert.match(s, /基线版本：abc1234（创建批注时有未提交改动/);
  assert.match(s, /预览：视频 · out\/final.mp4/);
  assert.match(s, /它可能早于最新代码/);
  assert.match(s, /时间：01:40.20–01:46.00（100.200–106.000 秒，第 6012–6360 帧）/);
  assert.match(s, /段落：间奏2\n/); // note 与 label 相同，不重复
  assert.doesNotMatch(s, /当时歌词/);
  assert.match(s, /画面位置：整个画面/);
  assert.doesNotMatch(s, /截图：/);
  assert.match(s, /区间前后各扩 2 秒/);
  assert.match(s, /上次修改（codex）：雾浓度 0.8→0.5/);
  assert.match(s, /改动文件：src\/scenes\/rain.js/);
  assert.match(s, /打回理由：还是太浓/);
});

test('任务书：不是 git 仓库', () => {
  const s = buildTaskCard({ annotation: ann({ git: undefined }), project, timeline });
  assert.match(s, /基线版本：无 git 记录/);
});

// ---------- 批注的纯函数 ----------
import { actorLabel, aiFixedEntry, applyFilter, draftInput, draftTarget, loopRangeOf, neighbor, upsert, userActions, visibleOnStage } from './annotations.ts';

test('起草时复制可见画面的来源、时刻与选区，保存时不受切换预览或更改循环影响', () => {
  const loop = { start: 158.05, end: 160 };
  const { previews } = structuredClone(project.config);
  assert.equal(previews[0].type, 'live');
  previews[0].variants = { param: 'look', options: [{ value: 'storybook', label: '绘本' }] };
  const target = draftTarget(previews[0], 'storybook', 540, 159.95, loop);
  loop.start = 159;
  previews[0] = previews[1];
  const input = draftInput(target, '  脚下  ', true);
  assert.deepEqual(input, {
    time: { start: 158.05, end: 160 }, text: '脚下',
    source: { type: 'live', previewId: project.config.previews[0].id, variant: { look: 'storybook' }, quality: 540, markTime: 159.95 },
  });
  const card = buildTaskCard({ project, timeline, annotation: ann({ ...input, shots: {} }), mode: 'mcp' });
  assert.match(card, /标记帧：159.950 秒/);
  assert.deepEqual(draftInput(target, '这里', false).time, { start: 159.95 });
  const video = previews[1];
  assert.equal(video.type, 'video');
  video.offset = 12;
  const frame = draftTarget(video, undefined, 720, 19, null);
  video.path = 'other.mp4';
  video.offset = 0;
  assert.deepEqual(draftInput(frame, '保留', true), {
    time: { start: 19 }, text: '保留', source: { type: 'video', previewId: 'final', path: 'out/final.mp4', offset: 12, markTime: 19 },
  });
});

test('合并批注：rev 小的不覆盖大的，按时间排序', () => {
  const a1 = ann({ id: 'a', rev: 3, time: { start: 5 } });
  const b = ann({ id: 'b', rev: 1, time: { start: 1 } });
  let list = upsert([], a1);
  list = upsert(list, b);
  assert.deepEqual(list.map((x) => x.id), ['b', 'a']);
  assert.equal(upsert(list, ann({ id: 'a', rev: 2, text: '旧' })).find((x) => x.id === 'a')!.rev, 3);
  assert.equal(upsert(list, ann({ id: 'a', rev: 4, time: { start: 5 }, text: '新' })).find((x) => x.id === 'a')!.text, '新');
});

test('筛选', () => {
  const list = [ann({ id: '1', status: 'open' }), ann({ id: '2', status: 'accepted' }), ann({ id: '3', status: 'fixed' })];
  assert.deepEqual(applyFilter(list, 'active').map((a) => a.id), ['1', '3']);
  assert.equal(applyFilter(list, 'all').length, 3);
  assert.deepEqual(applyFilter(list, 'accepted').map((a) => a.id), ['2']);
});

test('状态按钮按 STATUS_TRANSITIONS 生成', () => {
  assert.deepEqual(userActions('open').map((x) => x.label), ['标为已改', '不采纳']);
  assert.deepEqual(userActions('fixed').map((x) => x.label), ['通过', '打回', '撤回为待处理', '不采纳']);
  assert.deepEqual(userActions('returned').map((x) => x.label), ['标为已改', '不采纳']);
  assert.deepEqual(userActions('accepted').map((x) => x.label), ['重新打开']);
  assert.deepEqual(userActions('dismissed').map((x) => x.label), ['重新打开']);
  assert.equal(userActions('fixed').find((x) => x.to === 'returned')!.askNote, true);
});

test('画面上何时显示批注', () => {
  const p = ann({ id: 'p', time: { start: 10 } });
  assert.equal(visibleOnStage(p, 10.4, null), true);
  assert.equal(visibleOnStage(p, 10.6, null), false);
  assert.equal(visibleOnStage(p, 99, 'p'), true);
  const r = ann({ id: 'r', time: { start: 10, end: 12 } });
  assert.equal(visibleOnStage(r, 11, null), true);
  assert.equal(visibleOnStage(r, 12.1, null), false);
  assert.equal(visibleOnStage(ann({ region: undefined }), 83.5, null), false);
});

test('上一条 / 下一条批注，L 键的循环区间', () => {
  const list = [ann({ id: 'x', time: { start: 5 } }), ann({ id: 'y', time: { start: 9 } })];
  assert.equal(neighbor(list, 5, 1)!.id, 'y');
  assert.equal(neighbor(list, 5, -1), null);
  assert.equal(neighbor(list, 7, -1)!.id, 'x');
  assert.deepEqual(loopRangeOf(ann({ time: { start: 10 } })), { start: 8, end: 12 });
  assert.deepEqual(loopRangeOf(ann({ time: { start: 10, end: 11 } })), { start: 10, end: 11 });
});

// ---------- 任务书：终审修正 ----------

test('任务书：区间跨段落、区间内歌词、截图时间与起点不同时注明', () => {
  const s = buildTaskCard({
    annotation: ann({
      time: { start: 84, end: 101 },
      shots: { before: { file: 'shots/x-before.webp', width: 960, height: 540, t: 85, mime: 'image/webp' } },
    }),
    project,
    timeline,
  });
  assert.match(s, /段落：副歌1 → 间奏2\n/);
  assert.match(s, /区间内歌词：「去往梦的远方」（演唱：纳西妲）/);
  assert.match(s, /x-before\.webp（截于 01:25\.00）/);
});

test('任务书：截图就在批注时间点时不注明', () => {
  const s = buildTaskCard({ annotation: ann({}), project, timeline });
  assert.match(s, /a_k3f9x2-before\.webp\n/);
});

test('任务书：打回理由与它之前最近一次修改配对', () => {
  const h = (to: Annotation['status'], note: string, from: Annotation['status'] = 'open') =>
    ({ at: 'x', actor: { kind: 'ai' as const, name: 'codex' }, action: 'status' as const, from, to, note });
  const s = buildTaskCard({
    annotation: ann({
      status: 'open',
      history: [h('fixed', '第一次修改'), h('returned', '第一次打回'), h('fixed', '第二次修改'), h('open', '撤回')],
    }),
    project,
    timeline,
  });
  assert.match(s, /上次修改（codex）：第一次修改/);
  assert.match(s, /打回理由：第一次打回/);
  assert.doesNotMatch(s, /第二次修改/);
});

test('任务书：打回后已经通过过，不再附旧的打回记录', () => {
  const h = (to: Annotation['status']) => ({ at: 'x', actor: { kind: 'user' as const }, action: 'status' as const, to, note: '旧' });
  const s = buildTaskCard({
    annotation: ann({ status: 'open', history: [h('fixed'), h('returned'), h('fixed'), h('accepted'), h('open')] }),
    project,
    timeline,
  });
  assert.doesNotMatch(s, /上次处理与打回/);
});

test('任务书：旁白短片写“旁白”而不是“歌词/演唱”', () => {
  const tl: TimelineData = {
    ...timeline,
    cues: [{ id: 'n1', kind: 'narration', start: 83, end: 86, text: '那年夏天', speaker: 'V' }],
    speakers: { V: { name: '旁白甲' } },
  };
  const s = buildTaskCard({ annotation: ann({}), project, timeline: tl });
  assert.match(s, /当时旁白：「那年夏天」（旁白：旁白甲）/);
  assert.doesNotMatch(s, /歌词|演唱/);
});

test('aiFixedEntry：只有 AI 最后一步改为 fixed 时命中', () => {
  const h = (actor: { kind: 'user' | 'ai'; name?: string }, to: 'fixed' | 'returned') =>
    ({ at: '2026-12-17T00:00:00Z', actor, action: 'status' as const, from: 'open' as const, to });
  assert.equal(aiFixedEntry(ann({ status: 'fixed', history: [h({ kind: 'ai', name: 'codex' }, 'fixed')] }))?.actor.name, 'codex');
  assert.equal(aiFixedEntry(ann({ status: 'fixed', history: [h({ kind: 'user' }, 'fixed')] })), null);
  assert.equal(aiFixedEntry(ann({ status: 'open', history: [h({ kind: 'ai', name: 'codex' }, 'fixed')] })), null);
  assert.equal(actorLabel({ kind: 'ai', name: 'claude' }), 'claude');
  assert.equal(actorLabel({ kind: 'user' }), '我');
});
