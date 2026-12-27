import assert from 'node:assert/strict';
import test from 'node:test';
import type { Annotation, StudioConfig, TimelineData } from '../shared/index.ts';
import { songRanges, songTimeAt } from '../shared/timeline.ts';
import { buildTaskCard } from '../shared/taskCard.ts';
import { convertTimeline } from './timeline.ts';
import timing from './test-data/timeline.json' with { type: 'json' };
import lyrics from './test-data/lyrics.json' with { type: 'json' };
import audioMap from './test-data/audio_map.json' with { type: 'json' };

const mapRef = { path: 'audio_map.json', format: 'mvmaker-audiomap-v1' } as const;
const config: StudioConfig = {
  schemaVersion: 1, title: '样本', kind: 'mv', duration: 8, fps: 30,
  frame: { width: 1920, height: 1080 },
  previews: [{ type: 'video', id: 'video', label: '成片', path: 'video.mp4' }],
  audio: { path: 'song.mp3', offset: 1 },
  timeline: {
    timing: { path: 'timeline.json', format: 'nerverforget-timeline-v1' },
    cues: { path: 'lyrics.json', format: 'nerverforget-lyrics-v1' },
  },
};

test('试点格式提取段落名、原备注和演唱者，平移后按时间排序，包络保留 60 Hz', () => {
  const data = convertTimeline(config, timing, lyrics);
  assert.deepEqual(data.audioSpan, { start: 1, end: 7 });
  assert.equal(data.bpm, 100);
  assert.deepEqual(data.beats, [1, 2.5, 4]);
  assert.deepEqual(data.accents, [2, 3]);
  assert.deepEqual(data.sections.map(s => s.label), ['引子', '间奏2', 'tail', 'extra', '尾声']);
  assert.deepEqual(data.sections[0], { id: 'intro', label: '引子', start: 1, end: 2, note: ' 引子：窗外 ' });
  assert.equal(data.sections[2].note, '');
  assert.deepEqual(data.cues[0], { id: 'c7', kind: 'lyric', text: '第一行', start: 1, end: 3, speaker: 'a' });
  assert.deepEqual(data.speakers, { a: { name: '甲', color: '#123456' } });
  assert.deepEqual(data.envelope, { rate: 60, values: timing.env.mix });
  assert.deepEqual(data.warnings, []);
});

test('audio_map 按原下标取小节线，平移一次，空翻译省略，有翻译保留', () => {
  const data = convertTimeline({ ...config, timeline: { timing: mapRef, cues: mapRef } }, audioMap, audioMap);
  assert.equal(data.bpm, 120);
  assert.equal(data.songSegments, undefined);
  assert.equal(songTimeAt(data, 2), undefined);
  assert.deepEqual(data.beats, [2, 3, 4, 5]);
  assert.deepEqual(data.downbeats, [2, 5]);
  assert.deepEqual(data.sections, [{ id: 's0', label: '前奏', start: 2, end: 4 }]);
  assert.deepEqual(data.envelope, { rate: 60, values: [0.2, 0.8] });
  assert.deepEqual(data.cues, [
    { id: 'c1', start: 2, end: 3, text: '第一行', kind: 'lyric' },
    { id: 'c2', start: 4, end: 5, text: '第二行', kind: 'lyric', sub: 'Second' },
  ]);
});

function task(timeline: TimelineData, time: Annotation['time'], markTime?: number) {
  const annotation: Annotation = {
    id: 'a', rev: 1, createdAt: '', updatedAt: '', author: { kind: 'user' }, time, text: '看这拍',
    source: { type: 'video', previewId: 'video', path: 'video.mp4', offset: 0, markTime },
    status: 'open', history: [], shots: {},
  };
  const project = { id: 'p', rootDir: '/p', filesBase: '/files/p/', config: { ...config, duration: timeline.duration } };
  return buildTaskCard({ annotation, project, timeline, mode: 'mcp' });
}

test('audio_map 剪辑样本 B：输出索引 7 保留原词索引 28，跨切点返回两段原曲位置', () => {
  // 仅复用实样的数值，测试无需歌曲、原词或外部项目。
  const source = {
    duration: 111.2187, edit: { segments: [
      { srcIn: 2.9251, srcOut: 40.9736, outIn: 0, outOut: 38.0485 },
      { srcIn: 131.7046, srcOut: 204.8748, outIn: 38.0485, outOut: 111.2187 },
    ] },
    lyrics: [{ index: 7, srcIndex: 28, start: 40.2436, end: 43.9021, text: '测试句' }],
  };
  const data = convertTimeline({ ...config, duration: 120, timeline: { timing: mapRef, cues: mapRef } }, source, source);
  assert.deepEqual(data.warnings, []);
  assert.equal(data.cues[0].id, 'c7');
  assert.equal(data.cues[0].srcIndex, 28);
  assert.equal(data.cues[0].start, 41.2436); // 工程 audio.offset = 1 秒
  assert.equal(songTimeAt(data, 41.2436)?.toFixed(4), '133.8997');
  assert.equal(songTimeAt(data, 39.0485), 131.7046);
  assert.equal(songTimeAt(data, 112.2187), undefined);
  assert.equal(songRanges(data, 39, 40).length, 2);
  assert.match(task(data, { start: 41.2436 }), /原曲 133.8997 秒[\s\S]*srcIndex 28/);
  const card = task(data, { start: 39, end: 40 }, 39.0485);
  assert.match(card, /40.9251–40.9736 秒 .*131.7046–132.6561 秒/);
  assert.match(card, /标记位置 → 原曲 131.7046 秒/);
});

test('剪辑表只加一次工程偏移，片头静音、段间空隙和片尾不外推，成片截短同步裁原曲', () => {
  const data = convertTimeline({ ...config, timeline: { timing: mapRef } }, {
    duration: 10, edit: { padStart: 2, segments: [
      { srcIn: 10, srcOut: 12, outIn: 2, outOut: 4 },
      { srcIn: 25, srcOut: 30, outIn: 5, outOut: 10 },
    ] },
  });
  assert.deepEqual(data.songSegments, [
    { start: 3, end: 5, srcIn: 10, srcOut: 12 },
    { start: 6, end: 8, srcIn: 25, srcOut: 27 },
  ]);
  assert.deepEqual(songRanges(data, 4, 7), [
    { start: 4, end: 5, srcIn: 11, srcOut: 12 },
    { start: 6, end: 7, srcIn: 25, srcOut: 26 },
  ]);
  assert.equal(songTimeAt(data, 3), 10);
  for (const t of [.5, 1, 2.99, 5, 5.9, 8]) assert.equal(songTimeAt(data, t), undefined);
  assert.match(task(data, { start: 5, end: 6 }), /无对应原曲片段/);
  assert.match(task(data, { start: 1 }), /无对应原曲片段/);
  const offsets = convertTimeline({ ...config, audio: { path: 'edited.wav', offset: .1 }, timeline: { timing: mapRef } }, {
    duration: 1, edit: { segments: [
      { srcIn: 0, srcOut: .2, outIn: 0, outOut: .2 },
      { srcIn: 12, srcOut: 12.8, outIn: .2, outOut: 1 },
    ] },
  });
  assert.equal(songTimeAt(offsets, .3), 12);
});

test('四位小数舍入可兼容，重叠或非等速剪辑不猜测对应关系，原时间轴仍可用', () => {
  const ref = { ...config, timeline: { timing: mapRef } };
  const seg = { srcIn: 0, srcOut: 1.0001, outIn: 0, outOut: 1 };
  const convert = (segments: unknown) => convertTimeline(ref, { ...audioMap, edit: { segments } });
  assert.equal(songTimeAt(convert([seg]), 1), 0);
  for (const segments of [[seg, seg], [{ ...seg, srcOut: 2 }], [{}], 'invalid']) {
    const timeline = convert(segments);
    assert.equal(timeline.songSegments, undefined);
    assert.match(timeline.warnings[0], /edit.segments/);
    assert.deepEqual(timeline.beats, [2, 3, 4, 5]);
  }
});

test('timing 不提取歌词，cues 不提供音频时长、节拍或包络', () => {
  const onlyTiming = convertTimeline({ ...config, timeline: { timing: mapRef } }, audioMap);
  assert.deepEqual(onlyTiming.cues, []);
  const onlyCues = convertTimeline({ ...config, duration: 10, timeline: { cues: mapRef } }, undefined, audioMap);
  assert.deepEqual(onlyCues.audioSpan, { start: 1, end: 10 });
  assert.deepEqual(onlyCues.beats, []);
  assert.equal(onlyCues.cues.length, 2);
  assert.equal(onlyCues.envelope, undefined);
});

test('平移后保留边界点，丢弃越界点、无效区间，裁剪部分越界区间并逐处警告', () => {
  const data = convertTimeline({ ...config, duration: 4 }, {
    duration: 7, beats: [-2, -1, 3, 4], accents: [5],
    sections: [
      { id: 'before', start: -5, end: -1 },
      { id: 'clip', start: -2, end: 1 },
      { id: 'after', start: 4, end: 7 },
    ],
  }, {
    lines: [
      { id: 0, start: 1, end: 6, text: '裁剪' },
      { id: 1, start: 2, end: 1, text: '倒序' },
      { id: 2, start: 1, end: 1, text: '等长' },
      { id: 3, start: 3, end: 4, text: '越界' },
    ],
  });
  assert.deepEqual(data.audioSpan, { start: 1, end: 4 });
  assert.deepEqual(data.beats, [0, 4]);
  assert.deepEqual(data.accents, []);
  assert.deepEqual(data.sections, [{ id: 'clip', label: 'clip', start: 0, end: 2 }]);
  assert.deepEqual(data.cues, [{ id: 'c0', kind: 'lyric', start: 2, end: 4, text: '裁剪' }]);
  assert.equal(data.warnings.length, 10);
  assert.equal(data.warnings.filter(w => w.includes('裁剪')).length, 2);
  assert.equal(data.warnings.filter(w => w.includes('丢弃')).length, 8);
  assert.equal(data.envelope, undefined);
});

test('手工段落使用成片时间，按配置顺序编号，整体覆盖原段落', () => {
  const sectionsOverride = [{ start: 4, end: 6, label: '后' }, { start: 0, end: 2, label: '前' }];
  const data = convertTimeline({ ...config, timeline: { timing: mapRef, sectionsOverride } }, audioMap);
  assert.deepEqual(data.sections, [
    { id: 's1', start: 0, end: 2, label: '前' },
    { id: 's0', start: 4, end: 6, label: '后' },
  ]);
});
