// 生成测试用假作品的数据：build/audio_map.json（mv-maker 格式）和 song.mp3（10 秒，120 BPM 的节拍音）。
// 用法（在 Software 根目录）：node fixtures/demo-project/tools/make-fixture.mjs
// 结果是确定的：同样的脚本永远生成同样的 audio_map.json。
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FPS = 30, DURATION = 10, BPM = 120, PERIOD = 60 / BPM;
const r4 = (x) => Math.round(x * 1e4) / 1e4;

// 音量包络：每拍开头最响，按指数衰减（与 mp3 的生成公式一致）
const pulse = (t) => Math.exp(-8 * (t % PERIOD));

const beatsT = [], inBar = [], bar = [];
for (let i = 0; i * PERIOD < DURATION - 1e-9; i++) { beatsT.push(r4(i * PERIOD)); inBar.push(i % 4); bar.push(Math.floor(i / 4)); }
const bars = [];
for (let b = 0; b * 4 * PERIOD < DURATION - 1e-9; b++) {
  const start = b * 4 * PERIOD, end = Math.min(DURATION, start + 4 * PERIOD);
  bars.push({ index: b, start: r4(start), end: r4(end), energy: b < 2 ? 0.4 : 0.8 });
}
const frameCount = DURATION * FPS;
const rms = Array.from({ length: frameCount }, (_, n) => r4(pulse(n / FPS)));

const amap = {
  schema: 'mv-maker.audio_map/1',
  fps: FPS,
  duration: DURATION,
  frameCount,
  source: { audio: 'song.mp3', audioSha1: null, tags: {}, decoder: 'fixture', lrc: null },
  edit: { audioOut: 'song.mp3', sampleRate: 44100, padStart: 0, segments: [{ srcIn: 0, srcOut: DURATION, outIn: 0, outOut: DURATION }] },
  tempo: { bpm: BPM, period: PERIOD, beatsPerBar: 4, method: 'fixture', jitterMs: 0 },
  beats: { t: beatsT, inBar, bar },
  bars,
  sections: [
    { label: '前奏', barStart: 0, barEnd: 1, start: 0, end: 4 },
    { label: '副歌', barStart: 2, barEnd: 4, start: 4, end: 10 },
  ],
  lyrics: [
    { index: 0, srcIndex: 0, start: 1, end: 3.5, text: '第一句测试歌词', sub: '', how: 'raw' },
    { index: 1, srcIndex: 1, start: 4, end: 6.5, text: '第二句（带翻译）', sub: 'Second line', how: 'raw' },
    { index: 2, srcIndex: 2, start: 7, end: 9.5, text: '第三句 & 特殊字符', sub: '', how: 'raw' },
  ],
  lyricsInfo: { mode: 'fixture', fractionalStamps: true, credits: [], meta: {}, warnings: [], status: 'fixture' },
  frames: { rms, energy: rms, low: rms, mid: rms, high: rms, onset: rms },
};

mkdirSync(join(root, 'build'), { recursive: true });
writeFileSync(join(root, 'build', 'audio_map.json'), JSON.stringify(amap));

// 10 秒节拍音：440Hz 正弦，每拍开头最响
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi',
  '-i', `aevalsrc='0.4*sin(2*PI*440*t)*exp(-8*mod(t,${PERIOD}))':s=44100:d=${DURATION}`,
  '-ac', '1', '-b:a', '64k', join(root, 'song.mp3')]);

console.log('ok: build/audio_map.json, song.mp3');
