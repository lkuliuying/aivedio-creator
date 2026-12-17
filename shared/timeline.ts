// 契约：标准时间轴模型。
// 后端把各作品五花八门的格式（见 studio-config.ts 的 TimingFormat / CueFormat）统一转换成它，
// 前端只认这个模型。所有时间单位都是秒（成片时间）。

export interface TimelineData {
  /** 成片总时长，等于 studio.json 的 duration */
  duration: number;
  fps: number;
  /** 音频在成片里占据的区间，例如 { start: 0, end: 230.515 } */
  audioSpan: { start: number; end: number };
  /** 每分钟拍数；旁白短片没有则省略 */
  bpm?: number;
  /** 所有拍点（秒，升序） */
  beats: number[];
  /** 小节线（每小节第一拍，秒，升序）；数据里没有就省略 */
  downbeats?: number[];
  /** 重音点（秒，升序）；可选 */
  accents?: number[];
  /** 段落：段落轨用 */
  sections: Section[];
  /** 文字条：歌词或旁白 */
  cues: Cue[];
  /** 演唱者或旁白者，键是 Cue.speaker */
  speakers?: Record<string, Speaker>;
  /** 音量包络，用来画波形；没有就省略（后端可以从音频计算） */
  envelope?: Envelope;
  /** 转换时发现的问题（例如“第 12 句的结束早于开始，已修正”），界面里提示 */
  warnings: string[];
}

export interface Section {
  /** 稳定标识，例如 "intro"、"chorus1"，没有就用 "s0"、"s1"… */
  id: string;
  /** 界面显示名，例如“引子”“副歌 1” */
  label: string;
  start: number;
  end: number;
  /** 备注，例如“引子：破木箱、枯萎的花、想飞、撒梦之网” */
  note?: string;
}

export interface Cue {
  /** 稳定标识，例如 "c0"、"c1" */
  id: string;
  kind: 'lyric' | 'narration';
  start: number;
  end: number;
  text: string;
  /** 翻译或副字幕（可选） */
  sub?: string;
  /** 演唱者或旁白者的键，对应 TimelineData.speakers */
  speaker?: string;
}

export interface Speaker {
  name: string;
  /** 时间轴上的颜色，例如 "#f2b8a0" */
  color?: string;
}

export interface Envelope {
  /** 每秒多少个采样，例如 60 */
  rate: number;
  /** 0..1 的音量值；第 i 个值对应成片时间 audioSpan.start + i / rate */
  values: number[];
}
