// 「复制为任务书」：把一条批注生成给 AI 的返修任务书（设计稿第 5 节）。纯函数，可在 Node 里测试。
import type { Annotation, Region } from '../../../shared/annotation.ts';
import type { ProjectDetail } from '../../../shared/api.ts';
import type { PreviewSource } from '../../../shared/studio-config.ts';
import type { TimelineData } from '../../../shared/timeline.ts';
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

function describeBaseline(a: Annotation): string {
  if (!a.git) return '无 git 记录';
  const ref = a.git.branch ? `${a.git.branch} ${a.git.head}` : a.git.head;
  return a.git.dirty
    ? `${ref}（创建批注时有未提交改动，代码可能与画面不完全一致）`
    : `${ref}（创建批注时无未提交改动）`;
}

function describePreview(a: Annotation, previews: PreviewSource[]): { line: string; videoNote?: string } {
  const src = a.source;
  if (src.type === 'video') {
    return {
      line: `视频 · ${src.path}`,
      videoNote: '注意：批注基于这个视频，它可能早于最新代码，请先确认问题在最新代码里是否仍然存在。',
    };
  }
  const p = previews.find((x) => x.id === src.previewId);
  const parts = [p?.label ?? '实时'];
  if (src.variant) for (const [k, v] of Object.entries(src.variant)) parts.push(`${k === 'look' ? '风格' : k} ${v}`);
  parts.push(`${src.quality}p`);
  return { line: parts.join(' · ') };
}

/** 段落：label，有 note 且不同于 label 时，括号里附 note 中冒号后面的部分 */
function describeSection(timeline: TimelineData, t: number): string | null {
  const s = spanAt(timeline.sections, t);
  if (!s) return null;
  if (!s.note || s.note === s.label) return s.label;
  const m = s.note.match(/^[^：:]*[：:](.*)$/);
  const rest = (m ? m[1] : s.note).trim();
  return rest && rest !== s.label ? `${s.label}（${rest}）` : s.label;
}

function describeCue(timeline: TimelineData, t: number): string | null {
  const c = spanAt(timeline.cues, t);
  if (!c) return null;
  const who = c.speaker && timeline.speakers?.[c.speaker]?.name;
  return `「${c.text}」${who ? `（演唱：${who}）` : ''}`;
}

/** 历史里最近一次“标为已改”的说明和最近一次“打回”的理由 */
function describeReturned(a: Annotation): string[] {
  const lastFixed = [...a.history].reverse().find((h) => h.action === 'status' && h.to === 'fixed');
  const lastReturned = [...a.history].reverse().find((h) => h.action === 'status' && h.to === 'returned');
  if (!lastReturned) return [];
  const lines = ['', '上次处理与打回：'];
  if (lastFixed) {
    const who = lastFixed.actor.kind === 'ai' ? (lastFixed.actor.name ?? 'AI') : '我';
    lines.push(`- 上次修改（${who}）：${lastFixed.note?.trim() || '（没有写说明）'}`);
    if (lastFixed.files?.length) lines.push(`  改动文件：${lastFixed.files.join('、')}`);
    if (lastFixed.commits?.length) lines.push(`  提交：${lastFixed.commits.join('、')}`);
  }
  lines.push(`- 打回理由：${lastReturned.note?.trim() || '（没有写理由）'}`);
  return lines;
}

export interface TaskCardInput {
  annotation: Annotation;
  project: ProjectDetail;
  timeline: TimelineData;
}

export function buildTaskCard({ annotation: a, project, timeline }: TaskCardInput): string {
  const cfg = project.config;
  const isRange = a.time.end !== undefined;
  const preview = describePreview(a, cfg.previews);
  const section = describeSection(timeline, a.time.start);
  const cue = describeCue(timeline, a.time.start);

  const lines: string[] = [];
  lines.push(`【返修任务】${cfg.title} · 批注 ${a.id}`);
  lines.push('');
  lines.push(`作品目录：${project.rootDir}`);
  lines.push(`基线版本：${describeBaseline(a)}`);
  lines.push(`预览：${preview.line}`);
  if (preview.videoNote) lines.push(preview.videoNote);
  lines.push('');
  lines.push(`时间：${describeTime(a, cfg.fps)}`);
  if (section) lines.push(`段落：${section}`);
  if (cue) lines.push(`当时歌词：${cue}`);
  lines.push(`画面位置：${describeRegion(a.region, cfg.frame)}`);
  if (a.shots.before) lines.push(`截图：${project.rootDir}/studio/${a.shots.before.file}`);
  lines.push('');
  lines.push('问题：');
  lines.push(a.text.trim());
  lines.push('');
  lines.push('要求：');
  lines.push('1. 先核对当前版本和实际画面；问题已不存在就给出时间码和证据，不要改。');
  lines.push('2. 只改与这个问题相关的代码，不要动其他镜头。');
  lines.push(
    isRange
      ? '3. 改完渲染这个区间前后各扩 2 秒的样片，写明输出路径。'
      : '3. 改完渲染这个时间点前后各 2 秒的样片或静帧，写明输出路径。',
  );
  lines.push('4. 汇报：改了哪些文件、为什么这样改、如何验证、还有什么没验证。');
  lines.push('5. 不要安装依赖、不要全片渲染、不要覆盖成片。');
  lines.push(...describeReturned(a));
  return lines.join('\n');
}
