import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LYRIC_EXTENSIONS, MAX_LYRICS_BYTES, decodeLyricBytes, detectLyricFormat, formatLyricsForPrompt, parseLyrics,
} from './lyrics.ts';

test('按文件名末尾识别六种扩展名，SSA 归入 ASS', () => {
  assert.equal(MAX_LYRICS_BYTES, 2 * 1024 * 1024);
  assert.deepEqual(LYRIC_EXTENSIONS.map(ext => detectLyricFormat('D:\\音乐\\片名.demo' + ext.toUpperCase())),
    ['lrc', 'srt', 'vtt', 'ass', 'ass', 'txt']);
  for (const name of ['无后缀', 'test.lrc.exe', '/test.srt/file']) {
    assert.throws(() => detectLyricFormat(name), /不支持的歌词格式：.*支持 \.lrc .*\.txt/);
  }
});

test('UTF-8、UTF-8 BOM、UTF-16 LE/BE BOM 解码保留中英文及补充平面字符', () => {
  const text = '歌词 demo 𐀀';
  const le = Buffer.from('\ufeff' + text, 'utf16le');
  for (const bytes of [Buffer.from(text), Buffer.from('\ufeff' + text), le, Buffer.from(le).swap16()]) {
    assert.equal(decodeLyricBytes(bytes), text);
  }
});

test('无 BOM 的 GBK 中文和 GB18030 四字节字符回退解码', () => {
  assert.equal(decodeLyricBytes(Buffer.from('d6d0cec4', 'hex')), '中文');
  assert.equal(decodeLyricBytes(Buffer.from('d6d0cec490308130', 'hex')), '中文𐀀');
});

test('LRC 支持多时间标签、逐字时间、十进制精度和元信息，按时间升序排列', () => {
  assert.deepEqual(parseLyrics([
    '[ti: 测试标题 ]', '[ar:演唱者]', '[al:专辑]', '[by:制作人]',
    '[00:12.00][01:28.50]<00:12.00>副<00:13.21>歌',
    '[00:03:05]百分之一秒', '[00:02.1]十分之一秒', '[00:01.012]毫秒', '[00:05]整秒',
  ].join('\r\n'), 'lrc'), {
    format: 'lrc', timed: true, meta: { title: '测试标题', artist: '演唱者', album: '专辑' },
    lines: [
      { start: 1.012, text: '毫秒' }, { start: 2.1, text: '十分之一秒' },
      { start: 3.05, text: '百分之一秒' }, { start: 5, text: '整秒' },
      { start: 12, text: '副歌' }, { start: 88.5, text: '副歌' },
    ],
  });
});

test('同一行的多个 LRC 元数据标签不计入歌词正文', () => {
  const header = '[ti:片名][ar:歌手] [al:专辑][offset:+500]';
  assert.throws(() => parseLyrics(header, 'lrc'), /没有可识别/);
  const parsed = parseLyrics(header + '\n[00:01]正文', 'lrc');
  assert.deepEqual(parsed.meta, { title:'片名', artist:'歌手', album:'专辑', offsetMs:500 });
  assert.deepEqual(parsed.lines, [{start:0.5, text:'正文'}]);
});

test('LRC 正 offset 提前、负 offset 延后，提前到零的不同句子仍独立且保持原序', () => {
  const early = parseLyrics('[00:00.4]甲\n[00:00]乙\n[00:01.12]丙\n[offset:+500]', 'lrc');
  assert.deepEqual(early.meta, { offsetMs: 500 });
  assert.deepEqual(early.lines, [
    { start: 0, text: '甲' }, { start: 0, text: '乙' }, { start: 0.62, text: '丙' },
  ]);
  assert.deepEqual(parseLyrics('[offset:-350]\n[00:01.25]延后', 'lrc').lines, [{ start: 1.6, text: '延后' }]);
});

test('LRC 相同时间的译文合并，多次复用时每条时间均保留译文', () => {
  const result = parseLyrics('[00:12][00:24]甲\n[00:12.00][00:24.0]乙\n[00:12.000]丙\n[00:18]', 'lrc');
  assert.deepEqual(result.lines, [
    { start: 12, text: '甲', sub: '乙 / 丙' }, { start: 24, text: '甲', sub: '乙' },
  ]);
});

test('LRC 原文非连续的同时间句子按原序保留', () => {
  const result = parseLyrics('[00:02]甲\n[00:01]乙\n[00:02]丙\n[00:02]译文\n\n[00:02]丁', 'lrc');
  assert.deepEqual(result.lines, [
    { start: 1, text: '乙' }, { start: 2, text: '甲' }, { start: 2, text: '丙', sub: '译文' }, { start: 2, text: '丁' },
  ]);
});

test('无时间的 LRC 退化为纯文本，保留元数据。TXT 保留字面内容', () => {
  assert.deepEqual(parseLyrics('[ti:标题]\n  第一行  \r\n \r 第二行 ', 'lrc'), {
    format: 'lrc', timed: false, meta: { title: '标题' }, lines: [{ text: '第一行' }, { text: '第二行' }],
  });
  assert.deepEqual(parseLyrics(' [00:01]注记 \r\n\n 很短 ', 'txt'), {
    format: 'txt', timed: false, lines: [{ text: '[00:01]注记' }, { text: '很短' }],
  });
});

test('LRC 重复时间标签不会使小文件展开成超大工程', () => {
  assert.throws(() => parseLyrics('[00:01]'.repeat(10000) + '字'.repeat(2000), 'lrc'), /多时间标签/);
});

test('SRT 识别序号、不同小数分隔符和多行译文，清理内联样式', () => {
  const raw = [
    '1', '01:00:01,234 --> 01:00:03,500', '<i>正文</i>', '<b>译文</b>', '<font face="宋体">注释</font>',
    '', '2', '01:00:05.000 --> 01:00:06.000', '<u>尾声</u>',
  ].join('\r\n');
  assert.deepEqual(parseLyrics(raw, 'srt'), { format: 'srt', timed: true, lines: [
    { start: 3601.234, end: 3603.5, text: '正文', sub: '译文 / 注释' },
    { start: 3605, end: 3606, text: '尾声' },
  ] });
});

test('VTT 跳过头、附加块及 cue 名，忽略布局参数和逐字样式', () => {
  const raw = [
    'WEBVTT 示例', '', 'STYLE', '::cue { color: white }', '', 'REGION', 'id:region1', '',
    'NOTE 注释', '00:01.000 --> 00:02.000', '忽略这行', '', 'cue-id',
    '00:01.200 --> 00:02.100 align:start position:10%', '<c.lang>第<00:01.500>一句</c>',
    '', '00:00:04.100 --> 00:00:06.200', '<v 旁白>第二句</v>', '翻译',
  ].join('\n');
  assert.deepEqual(parseLyrics(raw, 'vtt'), { format: 'vtt', timed: true, lines: [
    { start: 1.2, end: 2.1, text: '第一句' },
    { start: 4.1, end: 6.2, text: '第二句', sub: '翻译' },
  ] });
});

test('ASS 仅解析 Events 对话，支持动态列、文本逗号、换行和绘图模式切换', () => {
  const raw = [
    '[Script Info]', 'Dialogue: 0:00:03.55,0:00:01.25,忽略',
    '[Events]', 'Format: End, Start, Text',
    'Comment: 0:00:03.55,0:00:01.25,忽略',
    'Dialogue: 0:00:03.55,0:00:01.25,{\\k30}主,句{\\i0}\\N译文\\n注释',
    'Dialogue: 0:00:05.00,0:00:04.00,{\\p1}m 0 0 l 10 10',
    'Format: Text, Actor, Start, End',
    'Dialogue: {\\p1}m 0 0{\\p0}甲,乙,旁白,1:02:03.44,1:02:05.55',
    '[Fonts]', 'Dialogue: 一句,旁白,1:02:03.44,1:02:05.55',
  ].join('\n');
  assert.deepEqual(parseLyrics(raw, 'ass'), { format: 'ass', timed: true, lines: [
    { start: 1.25, end: 3.55, text: '主,句', sub: '译文 / 注释' },
    { start: 3723.44, end: 3725.55, text: '甲,乙' },
  ] });
});

test('SSA 无 Format 时沿用默认列，保留正文内逗号', () => {
  const raw = '[Events]\nDialogue: Marked=0,0:00:01.05,0:00:04.00,Default,,0,0,0,,甲,乙,丙';
  assert.deepEqual(parseLyrics(raw, detectLyricFormat('demo.ssa')).lines,
    [{ start: 1.05, end: 4, text: '甲,乙,丙' }]);
});

test('空白、只有标签、无有效对话或时间无效时均报友好错误', () => {
  for (const [format, raw] of [
    ['txt', '\r\n  '], ['lrc', '[ti:空]\n[00:02.12]<00:02.12>'], ['srt', '00:04.002 --> 00:01.001\n倒序'],
    ['vtt', 'WEBVTT\n\nNOTE\n注释'], ['ass', '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:02.00,0:00:03.00,{\\k25}'],
  ] as const) assert.throws(() => parseLyrics(raw, format), /歌词文件中没有可识别的歌词内容/);
});

test('任务歌词摘要提供整行时间轴、译文和纯文本，避免在进位时显示 60 秒', () => {
  const file = { name: '字幕.srt', path: 'media/test.srt' };
  const parsed = parseLyrics('00:12.300 --> 00:15.800\n第一句\n译文\n\n00:59.999 --> 01:04.000\n第二句', 'srt');
  assert.equal(formatLyricsForPrompt({ ...file, ...parsed }),
    '[00:12.30-00:15.80] 第一句 / 译文\n[01:00.00-01:04.00] 第二句');
  assert.equal(formatLyricsForPrompt({ ...file, ...parseLyrics('[00:00]第一句', 'lrc') }), '[00:00.00] 第一句');
  assert.equal(formatLyricsForPrompt({ ...file, ...parseLyrics('甲\n乙', 'txt') }, 3), '甲\n乙');
});

test('任务歌词超限按整行截断，保留总句数和完整相对路径', () => {
  const file = { name: '歌词.txt', path: 'media/test.txt' };
  const lyrics = { ...file, ...parseLyrics('首行\n' + '乙'.repeat(60) + '\n末行', 'txt') };
  assert.equal(formatLyricsForPrompt(lyrics, 50), '首行\n…（共 3 句，完整原文见工作目录相对路径 media/test.txt）');
  const long = { ...file, ...parseLyrics('短行\n'.repeat(3000), 'txt') };
  const summary = formatLyricsForPrompt(long);
  assert.ok(summary.length <= 6000);
  assert.match(summary, /\n…（共 3000 句，完整原文见工作目录相对路径 media\/test\.txt）$/);
});
