import { readFile } from 'node:fs/promises';
import { STUDIO_SCHEMA_VERSION } from '../shared/index.ts';
import type { StudioConfig } from '../shared/index.ts';
import { HttpError, invalid } from './errors.ts';
import { validSegment } from './paths.ts';

export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function positive(value: unknown): value is number {
  return finite(value) && value > 0;
}

function validPath(value: unknown): boolean {
  return typeof value === 'string' && value.split('/').every(validSegment);
}

function validateSource(value: unknown, role: 'timing' | 'cues') {
  if (value === undefined) return;
  if (!isObject(value) || typeof value.format !== 'string' || !validPath(value.path)) {
    invalid(`studio.json 的 timeline.${role} 需要相对路径 path 和格式名 format`);
  }
  const format = role === 'timing' ? 'nerverforget-timeline-v1' : 'nerverforget-lyrics-v1';
  if (value.format !== format && value.format !== 'mvmaker-audiomap-v1') {
    throw new HttpError(422, 'UNSUPPORTED_FORMAT', `不支持的 ${role} 格式“${value.format}”`);
  }
}

function validatePreview(preview: unknown, ids: Set<string>, index: number) {
  const field = `studio.json 的 previews[${index}]`;
  if (!isObject(preview) || typeof preview.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(preview.id) ||
      typeof preview.label !== 'string') invalid(`${field} 的 id 或 label 不合法`);
  if (ids.has(preview.id)) invalid(`${field} 的 id 重复`);
  ids.add(preview.id);

  if (preview.type === 'video') {
    if (!validPath(preview.path) || (preview.offset !== undefined && !finite(preview.offset))) {
      invalid(`${field} 的视频路径或偏移量不合法`);
    }
    return;
  }
  const { sizeParams, query, variants } = preview;
  if (preview.type !== 'live' || !validPath(preview.page) || typeof preview.canvasSelector !== 'string' ||
      !isObject(sizeParams) || typeof sizeParams.width !== 'string' || typeof sizeParams.height !== 'string') {
    invalid(`${field} 的实时预览设置不合法`);
  }
  if (query !== undefined && (!isObject(query) || !Object.values(query).every(v => typeof v === 'string'))) {
    invalid(`${field} 的 query 必须是字符串键值表`);
  }
  if (variants !== undefined && (!isObject(variants) || typeof variants.param !== 'string' ||
      !Array.isArray(variants.options) || !variants.options.every((option: unknown) =>
        isObject(option) && typeof option.value === 'string' && typeof option.label === 'string'))) {
    invalid(`${field} 的风格分支设置不合法`);
  }
}

export function validateConfig(value: unknown): asserts value is StudioConfig {
  if (!isObject(value) || value.schemaVersion !== STUDIO_SCHEMA_VERSION) {
    invalid('studio.json 的 schemaVersion 必须为 1');
  }
  const { title, kind, duration, fps, frame, audio, timeline, previews } = value;
  if (typeof title !== 'string' || !title.trim()) invalid('studio.json 的 title 不能为空');
  if (kind !== 'mv' && kind !== 'narration') invalid('studio.json 的 kind 必须为 mv 或 narration');
  if (!positive(duration) || !positive(fps)) invalid('studio.json 的 duration 和 fps 必须为正数');
  if (!isObject(frame) || ![frame.width, frame.height].every(n => positive(n) && Number.isInteger(n))) {
    invalid('studio.json 的画面宽高必须为正整数');
  }
  if (audio !== undefined) {
    if (!isObject(audio) || !validPath(audio.path)) invalid('studio.json 的音频设置不合法');
    const { offset } = audio;
    if (offset !== undefined && (!finite(offset) || offset < 0 || offset >= duration)) {
      invalid('studio.json 的 audio.offset 必须大于等于 0 且小于成片时长');
    }
  }
  if (!isObject(timeline)) invalid('studio.json 的 timeline 必须为对象');
  validateSource(timeline.timing, 'timing');
  validateSource(timeline.cues, 'cues');
  const overrides = timeline.sectionsOverride;
  if (overrides !== undefined && (!Array.isArray(overrides) || !overrides.every((item: unknown) =>
    isObject(item) && finite(item.start) && finite(item.end) && typeof item.label === 'string' &&
    (item.note === undefined || typeof item.note === 'string')))) {
    invalid('studio.json 的 timeline.sectionsOverride 段落设置不合法');
  }
  if (!Array.isArray(previews) || !previews.length) invalid('studio.json 至少需要一个预览来源');
  const ids = new Set<string>();
  previews.forEach((preview, index) => validatePreview(preview, ids, index));
}

export async function readJson(path: string, label: string): Promise<unknown> {
  const text = await readFile(path, 'utf8');
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return invalid(`${label} 不是合法的 JSON 文件`);
  }
}

export async function readConfig(path: string): Promise<StudioConfig> {
  const data = await readJson(path, 'studio.json');
  validateConfig(data);
  return data;
}
