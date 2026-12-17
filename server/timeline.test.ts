import assert from 'node:assert/strict';
import test from 'node:test';
import type { StudioConfig } from '../shared/index.ts';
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
  assert.deepEqual(data.beats, [2, 3, 4, 5]);
  assert.deepEqual(data.downbeats, [2, 5]);
  assert.deepEqual(data.sections, [{ id: 's0', label: '前奏', start: 2, end: 4 }]);
  assert.deepEqual(data.envelope, { rate: 60, values: [0.2, 0.8] });
  assert.deepEqual(data.cues, [
    { id: 'c1', start: 2, end: 3, text: '第一行', kind: 'lyric' },
    { id: 'c2', start: 4, end: 5, text: '第二行', kind: 'lyric', sub: 'Second' },
  ]);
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
