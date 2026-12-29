import type { LyricFormat, LyricLine, LyricsData, LyricsMeta } from './desktop.ts';
import { fmtTime2 } from './time.ts';

export const LYRIC_EXTENSIONS = ['.lrc', '.srt', '.vtt', '.ass', '.ssa', '.txt'] as const;
export const MAX_LYRICS_BYTES = 2 * 1024 * 1024;
export type ParsedLyrics = Pick<LyricsData, 'format' | 'timed' | 'lines' | 'meta'>;

export function detectLyricFormat(filename: string): LyricFormat {
  const name = filename.split(/[\\/]/).at(-1)!.toLowerCase();
  const ext = LYRIC_EXTENSIONS.find(suffix => name.endsWith(suffix));
  if (!ext) throw new Error('不支持的歌词格式：' + name + '，支持 .lrc / .srt / .vtt / .ass / .txt');
  return ext === '.ssa' ? 'ass' : ext.slice(1) as LyricFormat;
}

export function decodeLyricBytes(bytes: Uint8Array): string {
  // TextDecoder 默认剥离与编码匹配的 BOM。
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

function parseLrc(rows: string[]): ParsedLyrics {
  type TimedLine = LyricLine & { start: number };
  const meta: LyricsMeta = {};
  const plain: LyricLine[] = [];
  const lines: TimedLine[] = [];
  let previous = new Map<number, TimedLine>();
  let expanded = 0;
  for (const row of rows) {
    const times: number[] = [];
    const text = row.replace(/\[([a-z]+):([^[\]]*)\]/gi, (tag, key: string, content: string) => {
      const value = content.trim();
      switch (key.toLowerCase()) {
        case 'ti': meta.title = value; break;
        case 'ar': meta.artist = value; break;
        case 'al': meta.album = value; break;
        case 'offset':
          if (/^[+-]?\d+$/.test(value) && Number.isSafeInteger(+value)) meta.offsetMs = +value;
          break;
        default: return tag === row ? '' : tag;
      }
      return '';
    }).replace(/\[(\d+):([0-5]\d)(?:[.:](\d{1,3}))?\]/g, (_, m, s, fraction = '') => {
      const ms = (+m * 60 + +s) * 1000 + +fraction.padEnd(3, '0');
      if (Number.isSafeInteger(ms)) times.push(ms);
      return '';
    }).replace(/<\d+:\d\d(?:[.:]\d{1,3})?>/g, '').trim();
    if (!text || !times.length) {
      if (text) plain.push({ text });
      previous.clear();
      continue;
    }
    // 一个短文件也可能将大段文本复用数万次，避免在保存工程时展开成数 GB。
    expanded += times.length * text.length;
    if (expanded > 8 * MAX_LYRICS_BYTES) throw new Error('歌词多时间标签展开后过长，请精简后重试');
    const current = new Map<number, TimedLine>();
    for (const ms of times) {
      let line = previous.get(ms);
      if (line) line.sub = line.sub ? line.sub + ' / ' + text : text;
      else {
        line = { start: ms, text };
        lines.push(line);
      }
      current.set(ms, line);
    }
    previous = current;
  }
  // 在合并原时间戳之后统一应用偏移，避免提前到 0 秒的不同句子被当作双语。
  for (const line of lines) line.start = Math.max(0, line.start - (meta.offsetMs ?? 0)) / 1000;
  lines.sort((a, b) => a.start - b.start);
  return {
    format: 'lrc', timed: !!lines.length, lines: lines.length ? lines : plain,
    ...(Object.keys(meta).length ? { meta } : {}),
  };
}

function subtitleTime(value: string): number {
  const match = value.match(/^(?:(\d+):)?([0-5]?\d):([0-5]\d)[.,](\d{1,3})$/);
  if (!match) return NaN;
  const [, hours = '0', minutes, seconds, fraction] = match;
  return (+hours * 3600 + +minutes * 60 + +seconds) + +fraction.padEnd(3, '0') / 1000;
}

function addCue(lines: LyricLine[], from: string, to: string, body: string[]) {
  const start = subtitleTime(from), end = subtitleTime(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return;
  const [text, ...more] = body.map(row => row.trim()).filter(Boolean);
  if (text) lines.push({ start, end, text, ...(more.length ? { sub: more.join(' / ') } : {}) });
}

function parseSubtitles(rows: string[]): LyricLine[] {
  const lines: LyricLine[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (/^(?:NOTE|STYLE|REGION)(?:\s|$)/i.test(rows[i])) {
      while (rows[i]) i++;
      continue;
    }
    // 只有时码行能开始字幕，自动跳过 WEBVTT 文件头、序号和 cue 标识符。
    const timing = rows[i].match(/^(\S+)\s*-->\s*(\S+)/);
    if (!timing) continue;
    const body: string[] = [];
    while (rows[i + 1] && !rows[i + 1].includes('-->')) {
      if (/^\d+$/.test(rows[i + 1]) && rows[i + 2]?.includes('-->')) break;
      body.push(rows[++i].replace(/<(?:\/?[a-z]|\d+:)[^<>]*>/gi, ''));
    }
    addCue(lines, timing[1], timing[2], body);
  }
  return lines;
}

function assText(value: string): string[] {
  let drawing = false;
  const text = value.split(/(\{\\[^{}]*\})/).map((part, index) => {
    if (index % 2 === 0) return drawing ? '' : part;
    const mode = part.match(/\\p(\d+)/i);
    if (mode) drawing = +mode[1] > 0;
    return '';
  }).join('');
  return text.replace(/\\h/g, ' ').split(/\\[nN]/);
}

function parseAss(rows: string[]): LyricLine[] {
  const lines: LyricLine[] = [];
  let events = false;
  let start = 1, end = 2, text = 9, count = 10;
  for (const row of rows) {
    if (row.startsWith('[')) events = row.toLowerCase() === '[events]';
    if (!events) continue;
    if (/^format:/i.test(row)) {
      const columns = row.slice(7).toLowerCase().split(',').map(c => c.trim());
      count = columns.length;
      start = columns.indexOf('start');
      end = columns.indexOf('end');
      text = columns.indexOf('text');
    }
    if (!/^dialogue:/i.test(row) || Math.min(start, end, text) < 0) continue;
    const cells = row.slice(9).split(',');
    if (cells.length < count) continue;
    // 只有 Text 字段允许逗号，先把它合并，后面的列才能继续按 Format 读取。
    const content = cells.splice(text, cells.length - count + 1).join(',');
    cells.splice(text, 0, content);
    addCue(lines, cells[start].trim(), cells[end].trim(), assText(content));
  }
  return lines;
}

export function parseLyrics(raw: string, format: LyricFormat): ParsedLyrics {
  const rows = raw.split(/\r\n?|\n/).map(row => row.trim());
  let result: ParsedLyrics;
  switch (format) {
    case 'lrc': result = parseLrc(rows); break;
    case 'txt': result = { format, timed: false, lines: rows.filter(Boolean).map(text => ({ text })) }; break;
    case 'ass': result = { format, timed: true, lines: parseAss(rows) }; break;
    case 'srt':
    case 'vtt': result = { format, timed: true, lines: parseSubtitles(rows) }; break;
  }
  if (!result.lines.length) throw new Error('歌词文件中没有可识别的歌词内容');
  return result;
}

export function formatLyricsForPrompt(lyrics: LyricsData, maxChars = 6000): string {
  const rows: string[] = [];
  let length = 0;
  for (const { start, end, text, sub } of lyrics.lines) {
    const time = lyrics.timed && start !== undefined
      ? '[' + fmtTime2(start) + (end === undefined ? '' : '-' + fmtTime2(end)) + '] '
      : '';
    const row = time + text + (sub ? ' / ' + sub : '');
    if (length + row.length > maxChars) {
      const hint = '…（共 ' + lyrics.lines.length + ' 句，完整原文见工作目录相对路径 ' + lyrics.path + '）';
      while (rows.length && length + hint.length > maxChars) length -= rows.pop()!.length + 1;
      rows.push(hint);
      break;
    }
    rows.push(row);
    length += row.length + 1;
  }
  return rows.join('\n');
}
