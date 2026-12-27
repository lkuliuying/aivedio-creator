import { ACTOR_HEADER_PATTERN, ANNOTATION_STATUSES } from '../shared/index.ts';
import type {
  Actor, Annotation, AnnotationCreateInput, AnnotationEditInput, AnnotationSource, AnnotationStatus,
  AnnotationStatusInput, HistoryEntry, Region, ShotRef, ShotSlot, StudioConfig,
} from '../shared/index.ts';
import { finite, isObject } from './config.ts';
import { badRequest } from './errors.ts';
import { validSegment } from './paths.ts';

export function actorFromHeader(value: unknown): Actor {
  if (typeof value !== 'string' || !ACTOR_HEADER_PATTERN.test(value)) {
    badRequest('请提供正确的 X-Studio-Actor 身份请求头');
  }
  return value === 'user' ? { kind: 'user' } : { kind: 'ai', name: value.slice(3) };
}

export function isStatus(value: unknown): value is AnnotationStatus {
  return ANNOTATION_STATUSES.some(status => status === value);
}

function positiveInt(value: unknown): value is number {
  return finite(value) && Number.isSafeInteger(value) && value > 0;
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validTime(time: unknown, duration = Infinity): time is Annotation['time'] {
  return isObject(time) && finite(time.start) && time.start >= 0 && time.start <= duration &&
    (time.end === undefined || (finite(time.end) && time.end > time.start && time.end <= duration));
}

export function validRegion(region: unknown): region is Region {
  if (!isObject(region)) return false;
  const { kind, x, y, w, h } = region;
  if (!finite(x) || x < 0 || x > 1 || !finite(y) || y < 0 || y > 1) return false;
  return kind === 'point' || (kind === 'box' && finite(w) && finite(h) &&
    w > 0 && w <= 1 && h > 0 && h <= 1 && x + w <= 1 + 1e-9 && y + h <= 1 + 1e-9);
}

function validSource(source: unknown): source is AnnotationSource {
  if (!isObject(source) || !nonempty(source.previewId)) return false;
  if (source.markTime !== undefined && (!finite(source.markTime) || source.markTime < 0)) return false;
  if (source.type === 'video') return nonempty(source.path) && source.path.split('/').every(validSegment) &&
    (source.offset === undefined || finite(source.offset));
  return source.type === 'live' && positiveInt(source.quality) && (source.variant === undefined ||
    (isObject(source.variant) && Object.values(source.variant).every(v => typeof v === 'string')));
}

function validNotes(value: Record<string, unknown>) {
  return (value.note === undefined || typeof value.note === 'string') &&
    [value.commits, value.files].every(items => items === undefined ||
      (Array.isArray(items) && items.every(item => typeof item === 'string')));
}

function validateFields(value: Record<string, unknown>, duration: number, editing: boolean) {
  if ((!editing || value.text !== undefined) && !nonempty(value.text)) badRequest('批注文字不能为空');
  if ((!editing || value.time !== undefined) && !validTime(value.time, duration)) {
    badRequest('批注时间必须在成片范围内，结束时间须晚于开始时间');
  }
  if (value.region !== undefined && !(editing && value.region === null) && !validRegion(value.region)) {
    badRequest('位置必须在画面内，框的宽高须为正数');
  }
}

export function validateCreate(value: unknown, config: StudioConfig): asserts value is AnnotationCreateInput {
  if (!isObject(value)) badRequest('新建批注需要 JSON 对象');
  validateFields(value, config.duration, false);
  const { source } = value;
  if (!validSource(source) || (source.markTime !== undefined && source.markTime > config.duration)) {
    badRequest('预览来源或标记时间不合法');
  }
  const preview = config.previews.find(p => p.id === source.previewId);
  if (preview?.type !== source.type) badRequest('预览来源 previewId 与作品配置不匹配');
  if (source.type === 'video' && preview.type === 'video' &&
      (preview.path !== source.path || (source.offset !== undefined && (preview.offset ?? 0) !== source.offset))) {
    badRequest('起草后视频路径或偏移已变，请核对原视频再保存');
  }
}

function validateRev(value: unknown): asserts value is Record<string, unknown> & { rev: number } {
  if (!isObject(value) || !positiveInt(value.rev)) badRequest('请提供正整数修订号 rev');
}

export function validateEdit(value: unknown, duration: number): asserts value is AnnotationEditInput {
  validateRev(value);
  validateFields(value, duration, true);
}

export function validateStatus(value: unknown): asserts value is AnnotationStatusInput {
  validateRev(value);
  if (!isStatus(value.to) || !validNotes(value)) badRequest('目标状态、说明、提交或文件列表不合法');
}

function validActor(value: unknown): value is Actor {
  return isObject(value) && (value.kind === 'user' ||
    (value.kind === 'ai' && nonempty(value.name) && ACTOR_HEADER_PATTERN.test('ai:' + value.name)));
}

function validHistory(entry: unknown): entry is HistoryEntry {
  if (!isObject(entry) || !nonempty(entry.at) || !validActor(entry.actor) || !validNotes(entry)) return false;
  if (entry.action === 'status') return isStatus(entry.from) && isStatus(entry.to);
  if (entry.action === 'edited') {
    const old = entry.previous;
    return isObject(old) && (old.text === undefined || nonempty(old.text)) &&
      (old.time === undefined || validTime(old.time)) &&
      (old.region === undefined || old.region === null || validRegion(old.region));
  }
  return entry.action === 'created';
}

export function shotName(id: string, slot: ShotSlot, mime: ShotRef['mime']) {
  return `${id}-${slot}.${mime === 'image/webp' ? 'webp' : 'jpg'}`;
}

function validShot(shot: unknown, id: string, slot: ShotSlot) {
  return shot === undefined || (isObject(shot) && positiveInt(shot.width) && positiveInt(shot.height) &&
    finite(shot.t) && shot.t >= 0 && (shot.mime === 'image/webp' || shot.mime === 'image/jpeg') &&
    shot.file === 'shots/' + shotName(id, slot, shot.mime));
}

// 批注记录创建时的画面。之后成片可能缩短、预览可能删除，读取旧记录不依赖当前配置。
export function validAnnotation(value: unknown, id: string): value is Annotation {
  if (!isObject(value)) return false;
  const { git, shots, history } = value;
  return value.id === id && positiveInt(value.rev) && nonempty(value.createdAt) && nonempty(value.updatedAt) &&
    validActor(value.author) && validTime(value.time) && nonempty(value.text) && isStatus(value.status) &&
    (value.region === undefined || validRegion(value.region)) && validSource(value.source) &&
    (git === undefined || (isObject(git) && nonempty(git.head) && typeof git.dirty === 'boolean' &&
      (git.branch === undefined || nonempty(git.branch)))) &&
    isObject(shots) && validShot(shots.before, id, 'before') && validShot(shots.after, id, 'after') &&
    Array.isArray(history) && history.length > 0 && history.every(validHistory);
}
