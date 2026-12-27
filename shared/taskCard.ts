// 「复制为任务书」和 MCP 工具 studio_get_annotation 共用的任务书生成（P1 设计稿第 5 节，P2 设计稿 2.4）。纯函数。
import type { Annotation, Region } from './annotation.ts';
import type { ProjectDetail } from './api.ts';
import type { PreviewSource } from './studio-config.ts';
import type { TimelineData } from './timeline.ts';
import { songRanges, songTimeAt } from './timeline.ts';
import { fmtTime2, frameOf, spanAt } from './time.ts';

const GRID = [
  ['左上', '上方', '右上'],
  ['左侧', '中间', '右侧'],
  ['左下', '下方', '右下'],
];

/** 区域中心点所在的九宫格方位：点取自身，框取中心；按 1/3、2/3 分格 */
export function regionDirection(r: Region): string {
  const cx = r.kind === 'point' ? r.x : r.x + r.w / 2;
  const cy = r.kind === 'point' ? r.y : r.y + r.h / 2;
  const col = cx < 1 / 3 ? 0 : cx < 2 / 3 ? 1 : 2;
  const row = cy < 1 / 3 ? 0 : cy < 2 / 3 ? 1 : 2;
  return GRID[row][col];
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** 画面位置的文字描述，附百分比和按成片分辨率换算的像素 */
export function describeRegion(r: Region | undefined, frame: { width: number; height: number }): string {
  if (!r) return '整个画面';
  const dir = regionDirection(r);
  const W = frame.width, H = frame.height;
  if (r.kind === 'point') {
    return `一个点，在画面${dir}（左 ${pct(r.x)}、上 ${pct(r.y)}；按 ${W}×${H} 约为 x ${Math.round(r.x * W)}，y ${Math.round(r.y * H)}）`;
  }
  const x0 = Math.round(r.x * W), x1 = Math.round((r.x + r.w) * W);
  const y0 = Math.round(r.y * H), y1 = Math.round((r.y + r.h) * H);
  return `框选区域，在画面${dir}（左 ${pct(r.x)}、上 ${pct(r.y)}、宽 ${pct(r.w)}、高 ${pct(r.h)}；按 ${W}×${H} 约为 x ${x0}–${x1}，y ${y0}–${y1}）`;
}

function describeTime(a: Annotation, fps: number): string {
  const { start, end } = a.time;
  if (end === undefined) {
    return `${fmtTime2(start)}（${start.toFixed(3)} 秒，第 ${frameOf(start, fps)} 帧）`;
  }
  return `${fmtTime2(start)}–${fmtTime2(end)}（${start.toFixed(3)}–${end.toFixed(3)} 秒，第 ${frameOf(start, fps)}–${frameOf(end, fps)} 帧）`;
}

function songLocation(timeline: TimelineData, t: number): string {
  const source = songTimeAt(timeline, t);
  return source === undefined ? '无对应原曲片段' : `原曲 ${source.toFixed(4)} 秒`;
}

function describeSong(timeline: TimelineData, a: Annotation): string[] {
  if (!timeline.songSegments) return [];
  const { start, end } = a.time;
  if (end === undefined) return [`剪辑表（audio_map）：成片 ${start.toFixed(4)} 秒 → ${songLocation(timeline, start)}`];
  const ranges = songRanges(timeline, start, end);
  const lines = ranges.map(s =>
    `成片 ${s.start.toFixed(4)}–${s.end.toFixed(4)} 秒 → 原曲 ${s.srcIn.toFixed(4)}–${s.srcOut.toFixed(4)} 秒`);
  const marker = a.source.markTime ?? a.shots.before?.t;
  if (marker !== undefined) lines.push(`标记位置 → ${songLocation(timeline, marker)}`);
  return [`剪辑表（audio_map）：${lines.join(' / ') || '无对应原曲片段'}`];
}

function describeBaseline(a: Annotation): string {
  if (!a.git) return '无 git 记录';
  const ref = a.git.branch ? `${a.git.branch} ${a.git.head}` : a.git.head;
  return a.git.dirty
    ? `${ref}（创建批注时有未提交改动，代码可能与画面不完全一致）`
    : `${ref}（创建批注时无未提交改动）`;
}

function describePreview(a: Annotation, previews: PreviewSource[]): { line: string; videoNote?: string; changed?: boolean } {
  const src = a.source;
  const p = previews.find((x) => x.id === src.previewId);
  if (src.type === 'video') {
    const changed = p?.type !== 'video' || p.path !== src.path ||
      (src.offset !== undefined && src.offset !== (p.offset ?? 0));
    const offset = src.offset ?? (p?.type === 'video' ? p.offset ?? 0 : undefined);
    const t = src.markTime ?? a.shots.before?.t ?? a.time.start;
    const mapping = offset === undefined ? '' :
      `成片 ${t.toFixed(3)} 秒对应片内 ${(t - offset).toFixed(3)} 秒（偏移 ${offset} 秒${src.offset === undefined ? '，旧批注按当前配置推算' : ''}）。`;
    return {
      line: `视频 · ${src.path} · ${src.previewId}`, changed,
      videoNote: changed
        ? '预览来源已删除，或路径、偏移已变。请先核对批注原片，勿替换为其他视频或实时页。'
        : mapping + '批注基于这个视频，它可能早于最新代码，请分开核查。',
    };
  }
  const parts = [p?.label ?? '实时'];
  if (src.variant) for (const [k, v] of Object.entries(src.variant)) parts.push(`${k === 'look' ? '风格' : k} ${v}`);
  parts.push(`${src.quality}p`);
  return { line: parts.join(' · ') };
}

/** 单个段落：label，有 note 且不同于 label 时，括号里附 note 中冒号后面的部分 */
function sectionText(s: TimelineData['sections'][number]): string {
  if (!s.note || s.note === s.label) return s.label;
  const m = s.note.match(/^[^：:]*[：:](.*)$/);
  const rest = (m ? m[1] : s.note).trim();
  return rest && rest !== s.label ? `${s.label}（${rest}）` : s.label;
}

/** 段落：时间点取所在段落；区间取所有重叠的段落（跨段时只写名字，用 → 连接） */
function describeSection(timeline: TimelineData, start: number, end?: number): string | null {
  if (end === undefined) {
    const s = spanAt(timeline.sections, start);
    return s ? sectionText(s) : null;
  }
  const hit = timeline.sections.filter((s) => s.start < end && s.end > start);
  if (hit.length === 0) return null;
  if (hit.length === 1) return sectionText(hit[0]);
  return hit.map((s) => s.label).join(' → ');
}

const MAX_CUES = 6;

/** 文字条：时间点取所在的一条；区间取所有重叠的（最多 6 条）。按类型写“歌词/演唱”或“旁白/旁白者” */
function describeCues(timeline: TimelineData, start: number, end?: number): { label: string; text: string } | null {
  const cues = end === undefined
    ? [spanAt(timeline.cues, start)].filter((c) => c !== undefined)
    : timeline.cues.filter((c) => c.start < end && c.end > start);
  if (cues.length === 0) return null;
  const isLyric = cues.every((c) => c.kind === 'lyric');
  const one = (c: TimelineData['cues'][number]) => {
    const who = c.speaker && timeline.speakers?.[c.speaker]?.name;
    const index = c.srcIndex === undefined ? '' : `（原词索引 srcIndex ${c.srcIndex}）`;
    return `「${c.text}」${who ? `（${c.kind === 'lyric' ? '演唱' : '旁白'}：${who}）` : ''}${index}`;
  };
  const shown = cues.slice(0, MAX_CUES).map(one).join('、') + (cues.length > MAX_CUES ? ` 等 ${cues.length} 条` : '');
  const kind = isLyric ? '歌词' : cues.every((c) => c.kind === 'narration') ? '旁白' : '文字';
  return { label: end === undefined ? `当时${kind}` : `区间内${kind}`, text: shown };
}

/**
 * 最近一次“打回”的理由，以及在它之前最近一次“标为已改”的说明（两者配对）。
 * 打回之后已经通过或不采纳的，说明返修流程已结束，不再附上。
 */
function describeReturned(a: Annotation): string[] {
  if (a.status === 'accepted' || a.status === 'dismissed') return [];
  let idx = -1;
  for (let i = a.history.length - 1; i >= 0; i--) {
    const h = a.history[i];
    if (h.action === 'status' && h.to === 'returned') { idx = i; break; }
  }
  if (idx < 0) return [];
  const closedAfter = a.history.slice(idx + 1).some((h) => h.action === 'status' && (h.to === 'accepted' || h.to === 'dismissed'));
  if (closedAfter) return [];
  const returned = a.history[idx];
  const fixed = [...a.history.slice(0, idx)].reverse().find((h) => h.action === 'status' && h.to === 'fixed');
  const lines = ['', '上次处理与打回：'];
  if (fixed) {
    const who = fixed.actor.kind === 'ai' ? (fixed.actor.name ?? 'AI') : '我';
    lines.push(`- 上次修改（${who}）：${fixed.note?.trim() || '（没有写说明）'}`);
    if (fixed.files?.length) lines.push(`  改动文件：${fixed.files.join('、')}`);
    if (fixed.commits?.length) lines.push(`  提交：${fixed.commits.join('、')}`);
  }
  lines.push(`- 打回理由：${returned.note?.trim() || '（没有写理由）'}`);
  return lines;
}

export interface TaskCardInput {
  annotation: Annotation;
  project: ProjectDetail;
  timeline: TimelineData;
  /**
   * clipboard：「复制为任务书」，P1 原样（默认）。
   * mcp：MCP 工具 studio_get_annotation 返回的版本，正文相同，只有“要求”改为用工具自查和提交。
   */
  mode?: 'clipboard' | 'mcp';
}

export function buildTaskCard({ annotation: a, project, timeline, mode = 'clipboard' }: TaskCardInput): string {
  const cfg = project.config;
  const isRange = a.time.end !== undefined;
  const preview = describePreview(a, cfg.previews);
  const section = describeSection(timeline, a.time.start, a.time.end);
  const cues = describeCues(timeline, a.time.start, a.time.end);

  const lines: string[] = [];
  lines.push(`【返修任务】${cfg.title} · 批注 ${a.id}`);
  lines.push('');
  lines.push(`作品目录：${project.rootDir}`);
  lines.push(`基线版本：${describeBaseline(a)}`);
  lines.push(`预览：${preview.line}`);
  if (preview.videoNote) lines.push(preview.videoNote);
  lines.push('');
  lines.push(`时间：${describeTime(a, cfg.fps)}`);
  lines.push(...describeSong(timeline, a));
  if (a.source.markTime !== undefined && (isRange || a.source.markTime !== a.time.start)) {
    lines.push(`标记帧：${a.source.markTime.toFixed(3)} 秒（起草时的成片时间）`);
  }
  if (section) lines.push(`段落：${section}`);
  if (cues) lines.push(`${cues.label}：${cues.text}`);
  lines.push(`画面位置：${describeRegion(a.region, cfg.frame)}`);
  const shot = a.shots.before;
  if (shot) {
    // 截图那一帧和批注起点不同（区间批注、改过时间）时注明，免得 AI 找错画面
    const when = isRange || Math.abs(shot.t - a.time.start) > 0.05 ? `（截于 ${fmtTime2(shot.t)}）` : '';
    lines.push(`截图：${project.rootDir}/studio/${shot.file}${when}`);
  }
  lines.push('');
  lines.push('问题：');
  lines.push(a.text.trim());
  lines.push('');
  lines.push('要求：');
  lines.push(...(mode === 'mcp' ? mcpRequirements(isRange, a.source.type, preview.changed) : clipboardRequirements(isRange)));
  lines.push(...describeReturned(a));
  return lines.join('\n');
}

function clipboardRequirements(isRange: boolean): string[] {
  return [
    '1. 先核对当前版本和实际画面；问题已不存在就给出时间码和证据，不要改。',
    '2. 只改与这个问题相关的代码，不要动其他镜头。',
    isRange
      ? '3. 改完渲染这个区间前后各扩 2 秒的样片，写明输出路径。'
      : '3. 改完渲染这个时间点前后各 2 秒的样片或静帧，写明输出路径。',
    '4. 汇报：改了哪些文件、为什么这样改、如何验证、还有什么没验证。',
    '5. 不要安装依赖、不要全片渲染、不要覆盖成片。',
  ];
}

function mcpRequirements(isRange: boolean, kind: 'video' | 'live', changed?: boolean): string[] {
  const video = kind === 'video';
  return [
    changed ? '1. 先找回原片和正确的时间映射，无法确认时保留待处理状态。'
    : video
      ? '1. 用 studio_render_still 照抄 previewId 和 video，传成片时间核对原片。优先看标记帧，并连续复看前后动作。另查当前代码是否仍有问题。'
    : isRange
      ? '1. 动手前先用 studio_render_still 渲染区间的起点和中间，确认问题还在；已不存在就不要改，用 studio_mark_fixed 说明并给出时间码和证据。'
      : '1. 动手前先用 studio_render_still 渲染这个时间点，确认问题还在；已不存在就不要改，用 studio_mark_fixed 说明并给出证据。',
    '2. 只改与这个问题相关的代码，不要动其他镜头。',
    video
      ? '3. 用作品自己的脚本另出带前后动作的短样片，复查改后画面并写明路径。不能用原片抽帧代替改后验证。'
    : isRange
      ? '3. 改完用 studio_render_still 看改后的画面；动作和节奏问题可再按作品自己的渲染脚本出这个区间前后各扩 2 秒的短样片。'
      : '3. 改完用 studio_render_still 看改后的画面，确认问题解决、没有带来新问题。',
    '4. 用 studio_mark_fixed 提交：note 写改了哪些文件、为什么这样改、如何验证、还有什么没验证；files 填改动的文件；commits 只在已经提交时填，不要为了填它擅自提交。',
    '5. 不要安装依赖、不要全片渲染、不要覆盖成片。你不能把批注标为已通过，验收由用户来做。',
  ];
}
