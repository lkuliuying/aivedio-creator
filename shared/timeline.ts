// 契约：标准时间轴模型。
// 后端把各作品五花八门的格式（见 studio-config.ts 的 TimingFormat / CueFormat）统一转换成它，
// 前端只认这个模型。时间单位为秒，除 srcIn、srcOut 是原曲时间外均为成片时间。
// 后端保证：所有数组按时间升序；区间满足 start < end；全部落在 [0, duration] 内。

export interface TimelineData {
  /** 成片总时长，等于 studio.json 的 duration */
  duration: number;
  /** 成片帧率，等于 studio.json 的 fps */
  fps: number;
  /**
   * 音频在成片里占据的区间。
   * start = audio.offset（默认 0）；end = min(duration, start + 音频时长)。
   * 音频时长取 timing 数据里的时长；没有 timing 时 end = duration。
   */
  audioSpan: { start: number; end: number };
  /** mv-maker 记录的剪辑位置。没有剪辑表时省略，不能用 audioSpan 猜测原曲位置。 */
  songSegments?: SongSegment[];
  /** 每分钟拍数；旁白短片没有则省略 */
  bpm?: number;
  /** 所有拍点（秒，升序）；没有则为空数组 */
  beats: number[];
  /** 小节线（每小节第一拍，秒，升序）；数据里没有就省略 */
  downbeats?: number[];
  /** 重音点（秒，升序）；可选 */
  accents?: number[];
  /** 段落：段落轨用；没有则为空数组 */
  sections: Section[];
  /** 文字条：歌词或旁白；没有则为空数组 */
  cues: Cue[];
  /** 演唱者或旁白者，键是 Cue.speaker */
  speakers?: Record<string, Speaker>;
  /** 音量包络，用来画波形。数据里没有就省略（从音频计算波形推迟到 P5）。 */
  envelope?: Envelope;
  /** 转换时发现并修正的问题（例如“第 12 句的结束早于开始，已丢弃”），界面里提示 */
  warnings: string[];
}

export interface Section {
  /** 稳定标识，例如 "intro"、"chorus1"；原数据没有时为 "s0"、"s1"… */
  id: string;
  /** 界面显示名，例如“引子”“副歌1” */
  label: string;
  start: number;
  end: number;
  /** 备注，例如“引子：破木箱、枯萎的花、想飞、撒梦之网” */
  note?: string;
}

export interface Cue {
  /** 稳定标识，例如 "c0"、"c1" */
  id: string;
  /** mv-maker 剪辑前的原词索引。改歌词校时用此值，不用输出编号。 */
  srcIndex?: number;
  kind: 'lyric' | 'narration';
  start: number;
  end: number;
  text: string;
  /** 翻译或副字幕；原数据为空字符串时省略 */
  sub?: string;
  /** 演唱者或旁白者的键，对应 TimelineData.speakers */
  speaker?: string;
}

/** 等速剪辑，成片 [start, end) 对应原曲 [srcIn, srcOut)。 */
export interface SongSegment {
  start: number;
  end: number;
  srcIn: number;
  srcOut: number;
}

/** 从剪辑表查一个成片时刻。拼接边界属于下一段，片头静音与段间空隙无对应值。 */
export function songTimeAt(timeline: TimelineData, t: number): number | undefined {
  const s = timeline.songSegments?.find(s => s.start <= t && t < s.end);
  return s && Math.min(s.srcOut, s.srcIn + (t - s.start));
}

/** 仅返回有映射的交集。切点前后必须分开表示，即使两段在成片中紧邻。 */
export function songRanges(timeline: TimelineData, start: number, end: number): SongSegment[] {
  const result: SongSegment[] = [];
  for (const s of timeline.songSegments ?? []) {
    const from = Math.max(start, s.start), to = Math.min(end, s.end);
    if (from >= to) continue;
    result.push({
      start: from, end: to,
      srcIn: Math.min(s.srcOut, s.srcIn + (from - s.start)),
      srcOut: to === s.end ? s.srcOut : Math.min(s.srcOut, s.srcIn + (to - s.start)),
    });
  }
  return result;
}

export interface Speaker {
  name: string;
  /** 时间轴上的颜色，例如 "#f2b8a0" */
  color?: string;
}

export interface Envelope {
  /** 每秒多少个采样。取数据文件自己的 fps，不是 studio.json 的 fps。 */
  rate: number;
  /** 0..1 的音量值；第 i 个值对应成片时间 audioSpan.start + i / rate */
  values: number[];
}
