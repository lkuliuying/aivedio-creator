import type { Cue, Section, SongSegment, StudioConfig, TimelineData } from '../shared/index.ts';
import { finite, isObject } from './config.ts';
import { invalid } from './errors.ts';

type Row = Record<string, unknown>;

function object(value: unknown): Row {
  if (!isObject(value)) invalid('时间轴数据应为对象');
  return value;
}

function rows(value: unknown, name: string): Row[] {
  if (!Array.isArray(value) || !value.every(isObject)) invalid(`时间轴的 ${name} 应为对象数组`);
  return value;
}

function numbers(value: unknown, name: string): number[] {
  if (!Array.isArray(value) || !value.every(finite)) invalid(`时间轴的 ${name} 应为数字数组`);
  return value;
}

function string(value: unknown, name: string): string {
  if (typeof value !== 'string') invalid(`时间轴的 ${name} 应为字符串`);
  return value;
}

function times(row: Row) {
  if (!finite(row.start) || !finite(row.end)) invalid('段落或文字条的起止时间应为数字');
  return { start: row.start, end: row.end };
}

function parseSections(data: Row, audioMap: boolean): Section[] {
  return rows(data.sections ?? [], 'sections').map((row, i) => {
    if (audioMap) {
      return { id: 's' + i, ...times(row), label: string(row.label, 'sections.label') };
    }
    const id = string(row.id, 'sections.id');
    const note = row.note === undefined ? undefined : string(row.note, 'sections.note');
    const label = note?.trim() ? note.split(/[:：]/, 1)[0].trim() : id;
    return { id, ...times(row), label, ...(note !== undefined && { note }) };
  });
}

function parseCues(data: Row, audioMap: boolean): Pick<TimelineData, 'cues' | 'speakers'> {
  const key = audioMap ? 'lyrics' : 'lines';
  const cues = rows(data[key], key).map((row): Cue => {
    const id = audioMap ? row.index : row.id;
    if (!finite(id) && typeof id !== 'string') invalid('文字条缺少有效编号');
    const cue: Cue = { id: 'c' + id, kind: 'lyric', ...times(row), text: string(row.text, 'text') };
    if (audioMap && finite(row.srcIndex) && Number.isSafeInteger(row.srcIndex) && row.srcIndex >= 0) {
      cue.srcIndex = row.srcIndex;
    }
    if (audioMap && row.sub !== undefined && row.sub !== '') cue.sub = string(row.sub, 'sub');
    if (!audioMap && row.singer !== undefined) cue.speaker = string(row.singer, 'singer');
    return cue;
  });
  if (audioMap || data.singers === undefined) return { cues };
  const speakers = Object.fromEntries(Object.entries(object(data.singers)).map(([id, raw]) => {
    const singer = object(raw);
    const name = string(singer.name, 'singers.name');
    return [id, singer.color === undefined ? { name } : { name, color: string(singer.color, 'singers.color') }];
  }));
  return { cues, speakers };
}

/** mv-maker 的 outIn/outOut 已含 padStart，只再加工作台的 audio.offset。
 * 各端点独立保留四位小数，允许舍入误差。仅支持等速剪辑，异常剪辑表不影响观看其他轨道。 */
function readSongSegments(edit: unknown, result: TimelineData) {
  if (!isObject(edit) || edit.segments === undefined) return;
  const unavailable = () => result.warnings.push('edit.segments 不是有效的等速剪辑表，未换算原曲时间');
  if (!Array.isArray(edit.segments)) return unavailable();
  const segments: SongSegment[] = [];
  const { start: offset, end: audioEnd } = result.audioSpan;
  // 避免 0.1 + 0.2 的浮点尾差把恰好落在切点的标记错归到上一段。
  const filmTime = (out: number) => Number((offset + out).toFixed(9));
  let previous = finite(edit.padStart) ? edit.padStart : 0;
  for (const row of edit.segments) {
    if (!isObject(row)) return unavailable();
    const { outIn, outOut, srcIn, srcOut } = row;
    if (!finite(outIn) || !finite(outOut) || !finite(srcIn) || !finite(srcOut) ||
        outIn < previous || outIn < 0 || srcIn < 0 || outOut <= outIn || srcOut <= srcIn ||
        Math.abs((outOut - outIn) - (srcOut - srcIn)) > .0002 + 1e-9) return unavailable();
    previous = outOut;
    const start = filmTime(outIn), end = Math.min(audioEnd, filmTime(outOut));
    if (end <= start) continue;
    const clipped = end < filmTime(outOut) ? Math.min(srcOut, srcIn + (end - start)) : srcOut;
    segments.push({ start, end, srcIn, srcOut: clipped });
  }
  result.songSegments = segments;
}

function normalize<T extends Cue | Section>(
  items: T[], name: string, offset: number, result: TimelineData,
): T[] {
  const { duration, warnings } = result;
  const output: T[] = [];
  for (const item of items) {
    const start = item.start + offset;
    const end = item.end + offset;
    const label = `${name} ${item.id}`;
    if (start >= end) {
      warnings.push(`${label} 的结束时间不晚于开始时间，已丢弃`);
    } else if (end <= 0 || start >= duration) {
      warnings.push(`${label} 在成片范围外，已丢弃`);
    } else {
      if (start < 0) warnings.push(`${label} 的开始时间越界，已裁剪至 0 秒`);
      if (end > duration) warnings.push(`${label} 的结束时间越界，已裁剪至 ${duration} 秒`);
      output.push({ ...item, start: Math.max(0, start), end: Math.min(duration, end) });
    }
  }
  return output.sort((a, b) => a.start - b.start);
}

export function convertTimeline(config: StudioConfig, timingData?: unknown, cuesData?: unknown): TimelineData {
  const { duration, fps, timeline } = config;
  const offset = config.audio?.offset ?? 0;
  const result: TimelineData = {
    duration, fps, audioSpan: { start: offset, end: duration },
    beats: [], sections: [], cues: [], warnings: [],
  };

  function points(values: number[], name: string): number[] {
    return values.map(t => t + offset).filter(t => {
      if (t >= 0 && t <= duration) return true;
      result.warnings.push(`${name} ${t} 秒超出成片范围，已丢弃`);
      return false;
    }).sort((a, b) => a - b);
  }

  if (timeline.timing) {
    const data = object(timingData);
    const audioMap = timeline.timing.format === 'mvmaker-audiomap-v1';
    if (!finite(data.duration) || data.duration < 0) invalid('时间轴缺少有效的音频时长');
    result.audioSpan.end = Math.min(duration, offset + data.duration);
    const bpm = audioMap ? object(data.tempo ?? {}).bpm : data.bpm;
    if (bpm !== undefined) {
      if (!finite(bpm)) invalid('时间轴的 bpm 应为数字');
      result.bpm = bpm;
    }

    if (audioMap) {
      readSongSegments(data.edit, result);
      const beats = object(data.beats ?? {});
      const times = numbers(beats.t ?? [], 'beats.t');
      result.beats = points(times, '拍点');
      if (beats.inBar !== undefined) {
        const inBar = numbers(beats.inBar, 'beats.inBar');
        // 先按原下标匹配，再独立平移、过滤和排序。
        result.downbeats = points(times.filter((_, i) => inBar[i] === 0), '小节线');
      }
    } else {
      result.beats = points(numbers(data.beats ?? [], 'beats'), '拍点');
      if (data.accents !== undefined) result.accents = points(numbers(data.accents, 'accents'), '重音');
    }

    const values = audioMap ? object(data.frames ?? {}).rms : object(data.env ?? {}).mix;
    if (values !== undefined) {
      if (!finite(data.fps) || data.fps <= 0) invalid('包络数据需要有效的采样率 fps');
      result.envelope = { rate: data.fps, values: numbers(values, 'envelope') };
    }
    if (!timeline.sectionsOverride) {
      result.sections = normalize(parseSections(data, audioMap), '段落', offset, result);
    }
  }

  if (timeline.sectionsOverride) {
    // studio.json 中手工指定的区间已经是成片时间。
    const sections = timeline.sectionsOverride.map(({ start, end, label, note }, i) =>
      ({ id: 's' + i, start, end, label, ...(note !== undefined && { note }) }));
    result.sections = normalize(sections, '段落', 0, result);
  }
  if (timeline.cues) {
    const { cues, speakers } = parseCues(object(cuesData), timeline.cues.format === 'mvmaker-audiomap-v1');
    result.cues = normalize(cues, '文字条', offset, result);
    if (speakers) result.speakers = speakers;
  }
  return result;
}
