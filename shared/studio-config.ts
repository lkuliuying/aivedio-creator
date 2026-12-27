// 契约：作品说明文件 studio.json（位于 <作品根目录>/studio/studio.json）
//
// 规则：
// - 所有路径都相对于“作品根目录”（studio/ 的上一级），用正斜杠 /。
// - 所有时间单位都是秒，指“成片时间”：成片第 0 秒 = 0。歌前加静音、片尾加静音都已经算在内。
// - 本文件只用“可擦除”的 TypeScript 语法（不用 enum / namespace / 参数属性），
//   这样后端可以直接用 Node 24 运行 .ts 文件，不需要编译。

export const STUDIO_SCHEMA_VERSION = 1;

export interface StudioConfig {
  schemaVersion: 1;
  /** 作品标题，界面显示用，例如“我不曾忘记” */
  title: string;
  /** 作品类型：歌曲 MV 或旁白短片（D2） */
  kind: 'mv' | 'narration';
  /** 成片总时长（秒，> 0），包含片头片尾的静音。工作台主时钟以它为准，不以音频时长为准。 */
  duration: number;
  /** 成片帧率（> 0）。帧号 n 对应的时间 t = n / fps。 */
  fps: number;
  /** 成片的标称分辨率，用来锁定预览区的宽高比，例如 { width: 1920, height: 1080 } */
  frame: { width: number; height: number };
  /**
   * 音频（可选）。只在实时模式下由工作台播放。
   * 视频模式一律使用视频文件自带的声音，不播放这里的音频。
   * 没有音频时，实时模式静音播放，主时钟照常走。
   */
  audio?: AudioSource;
  /** 时间轴数据从哪里来，由后端转换成标准模型 TimelineData */
  timeline: TimelineSources;
  /** 可用的预览来源，至少一个。第一个是默认。 */
  previews: PreviewSource[];
  /** 独立试演片段，媒体和上下文见 studio/rehearsal.json。 */
  rehearsal?: boolean;
}

export interface AudioSource {
  /** 音频文件路径，例如 "花玲&张安琪&沐霏 - 我不曾忘记.mp3" */
  path: string;
  /**
   * 音频第 0 秒对应成片的第几秒，默认 0。
   * 合法范围：0 <= offset < duration，不允许负数；超出范围 → CONFIG_INVALID。
   * 音频之外的时间（例如片尾静音）照常走时。
   * 时间数据怎么随它平移，见 README“时间平移”。
   */
  offset?: number;
}

export interface TimelineSources {
  /** 节拍、段落、包络的来源。只从中提取这三类，不提取文字条。 */
  timing?: DataFileRef<TimingFormat>;
  /**
   * 文字条（歌词或旁白）的来源。只有配置了它才会有文字条。
   * 想用 audio_map.json 里的歌词，就让 cues 也指向同一个文件。
   */
  cues?: DataFileRef<CueFormat>;
  /** 人工补充的段落，存在时整体替换从 timing 得到的段落（可选）。按成片时间书写，不随 audio.offset 平移。 */
  sectionsOverride?: SectionInput[];
}

export interface DataFileRef<F extends string> {
  path: string;
  format: F;
}

/**
 * 已知的时间数据格式。新增格式 = 后端加一个转换器 + 在这里登记。
 * - nerverforget-timeline-v1：《我不曾忘记》data/timeline.json（fps/duration/bpm/beats/accents/sections/env）
 * - mvmaker-audiomap-v1：mv-maker 的 build/audio_map.json（beats.t/bars/sections/frames/lyrics）
 * 声明了不认识的格式 → UNSUPPORTED_FORMAT。
 */
export type TimingFormat = 'nerverforget-timeline-v1' | 'mvmaker-audiomap-v1';

/**
 * 已知的文字条格式。
 * - nerverforget-lyrics-v1：《我不曾忘记》data/lyrics.json（lines[].start/end/text/singer，singers 表）
 * - mvmaker-audiomap-v1：audio_map.json 里的 lyrics[]
 * 计划中（P5，现在声明会得到 UNSUPPORTED_FORMAT）：lrc、srt。
 */
export type CueFormat = 'nerverforget-lyrics-v1' | 'mvmaker-audiomap-v1';

export interface SectionInput {
  start: number;
  end: number;
  label: string;
  note?: string;
}

export type PreviewSource = LivePreviewSource | VideoPreviewSource;

/** 实时模式：嵌入作品的网页，调用其中的 window.renderFrame(t)。页面约定见 LivePageProtocol。 */
export interface LivePreviewSource {
  type: 'live';
  /** 唯一标识，例如 "live"；只允许字母、数字、- 和 _ */
  id: string;
  /** 界面显示名，例如“实时” */
  label: string;
  /** 页面路径，例如 "src/index.html" */
  page: string;
  /** 画面宽高写在哪个网址参数里。《我不曾忘记》是 { width: "w", height: "h" } */
  sizeParams: { width: string; height: string };
  /** 每次都附加的固定网址参数（可选） */
  query?: Record<string, string>;
  /**
   * 风格分支（可选），默认选中 options[0]。
   * 例如 { param: "look", options: [{ value: "storybook", label: "水彩绘本" }, { value: "night", label: "夜色" }] }
   */
  variants?: { param: string; options: { value: string; label: string }[] };
  /** 用来截图的画布选择器，例如 "#c" */
  canvasSelector: string;
}

/** 视频模式：在任意 mp4 上批注。声音用视频自带的。 */
export interface VideoPreviewSource {
  type: 'video';
  id: string;
  label: string;
  /** 视频路径，例如 "out/full_v0.14.1_storybook_1080p60.mp4" */
  path: string;
  /** 视频第 0 秒对应成片的第几秒。默认 0（视频就是全片）。 */
  offset?: number;
}

/**
 * 实时模式的页面约定（来自 mv-maker，工作台不要求作品为此改代码）：
 * - window.renderFrame(t)：画出成片时间 t 的那一帧；可以返回 Promise。必须是纯函数。
 * - window.__ready === true：数据、字体、贴图全部加载完。
 * - window.__error：初始化失败时是一段错误文字。
 * 工作台通过同源 iframe 访问这些属性。
 */
export interface LivePageProtocol {
  renderFrame(t: number, opts?: unknown): unknown;
  __ready?: boolean;
  __error?: string;
}
