// 批注的纯函数：合并、排序、筛选、状态按钮、画面上何时显示。可在 Node 里测试。
import { STATUS_TRANSITIONS } from '../../../shared/annotation.ts';
import type { Annotation, AnnotationCreateInput, AnnotationSource, AnnotationStatus, HistoryEntry, Region } from '../../../shared/annotation.ts';
import type { PreviewSource } from '../../../shared/studio-config.ts';
import type { MediaSpan } from '../engine/PlaybackEngine.ts';

/** 在指针按下或按 N 时复制预览和循环，保存时不再读取播放引擎或预览菜单。 */
export function draftTarget(
  preview: PreviewSource, variant: string | undefined, quality: number, t: number, loop: MediaSpan | null,
) {
  const source: AnnotationSource = preview.type === 'video'
    ? { type: 'video', previewId: preview.id, path: preview.path, offset: preview.offset ?? 0 }
    : {
        type: 'live', previewId: preview.id, quality,
        ...(preview.variants && variant !== undefined ? { variant: { [preview.variants.param]: variant } } : {}),
      };
  source.markTime = t;
  return { source, t, loop: loop && { ...loop } };
}

export function draftInput(
  d: ReturnType<typeof draftTarget> & { region?: Region }, text: string, linkLoop: boolean,
): AnnotationCreateInput {
  const time = linkLoop && d.loop ? d.loop : { start: d.t };
  return { time, text: text.trim(), source: d.source, ...(d.region && { region: d.region }) };
}

export const STATUS_LABELS: Record<AnnotationStatus, string> = {
  open: '待处理',
  fixed: 'AI 已改',
  returned: '打回',
  accepted: '已通过',
  dismissed: '不采纳',
};

export type AnnotationFilter = 'active' | 'all' | AnnotationStatus;

export const FILTER_LABELS: Record<AnnotationFilter, string> = {
  active: '未完成',
  all: '全部',
  ...STATUS_LABELS,
  fixed: '待验收（AI 已改）',
};

const ACTIVE: ReadonlySet<AnnotationStatus> = new Set(['open', 'fixed', 'returned']);

export function byTime(a: Annotation, b: Annotation): number {
  return a.time.start - b.time.start || a.createdAt.localeCompare(b.createdAt);
}

/** 合并一条批注：rev 更大的覆盖更小的（事件推送和接口返回可能乱序到达） */
export function upsert(list: readonly Annotation[], a: Annotation): Annotation[] {
  const i = list.findIndex((x) => x.id === a.id);
  if (i < 0) return [...list, a].sort(byTime);
  if (list[i].rev >= a.rev) return list as Annotation[];
  const next = list.slice();
  next[i] = a;
  return next.sort(byTime);
}

export function applyFilter(list: readonly Annotation[], f: AnnotationFilter): Annotation[] {
  if (f === 'all') return list.slice();
  if (f === 'active') return list.filter((a) => ACTIVE.has(a.status));
  return list.filter((a) => a.status === f);
}

/** 当前时间附近要在画面上显示的批注（设计稿 3.2） */
export function visibleOnStage(a: Annotation, t: number, selectedId: string | null): boolean {
  if (!a.region) return false;
  if (a.id === selectedId) return true;
  if (a.time.end === undefined) return Math.abs(t - a.time.start) <= 0.5;
  return a.time.start <= t && t <= a.time.end;
}

export interface StatusAction {
  to: AnnotationStatus;
  label: string;
  /** 需要填写理由（打回） */
  askNote?: boolean;
}

/** 我（user）在当前状态下能点的状态按钮，按 STATUS_TRANSITIONS 生成（设计稿 4.3） */
export function userActions(status: AnnotationStatus): StatusAction[] {
  const order: AnnotationStatus[] = ['accepted', 'returned', 'fixed', 'open', 'dismissed'];
  return STATUS_TRANSITIONS.filter((r) => r.from === status && r.by.includes('user'))
    .sort((a, b) => order.indexOf(a.to) - order.indexOf(b.to))
    .map((r) => {
      switch (r.to) {
        case 'accepted': return { to: r.to, label: '通过' };
        case 'returned': return { to: r.to, label: '打回', askNote: true };
        case 'fixed': return { to: r.to, label: '标为已改' };
        case 'open': return { to: r.to, label: r.from === 'fixed' ? '撤回为待处理' : '重新打开' };
        case 'dismissed': return { to: r.to, label: '不采纳' };
        default: return { to: r.to, label: STATUS_LABELS[r.to] };
      }
    });
}

/** 从 t 出发的上一条 / 下一条批注 */
export function neighbor(list: readonly Annotation[], t: number, dir: 1 | -1, eps = 1e-3): Annotation | null {
  const sorted = list.slice().sort(byTime);
  if (dir > 0) return sorted.find((a) => a.time.start > t + eps) ?? null;
  for (let i = sorted.length - 1; i >= 0; i--) if (sorted[i].time.start < t - eps) return sorted[i];
  return null;
}

/** L 键：循环选中的批注。点批注取前后各 2 秒，区间批注用它的区间 */
export function loopRangeOf(a: Annotation): { start: number; end: number } {
  return a.time.end !== undefined
    ? { start: a.time.start, end: a.time.end }
    : { start: a.time.start - 2, end: a.time.start + 2 };
}

/**
 * AI 刚把这条批注标为已改时，返回那条历史（用来弹提示）；否则返回 null。
 * 判断依据：当前状态是 fixed，且最后一条历史是 AI 做的“改为 fixed”。
 * 之后上传截图（不写历史）不会再次命中，因为调用方按“批注 id + 历史条数”去重。
 */
export function aiFixedEntry(a: Annotation): HistoryEntry | null {
  const last = a.history.at(-1);
  if (a.status !== 'fixed' || !last || last.action !== 'status' || last.to !== 'fixed' || last.actor.kind !== 'ai') return null;
  return last;
}

/** 提示用的身份名：AI 显示名字，例如 codex；我显示“我” */
export function actorLabel(actor: { kind: 'user' | 'ai'; name?: string }): string {
  return actor.kind === 'ai' ? (actor.name ?? 'AI') : '我';
}
