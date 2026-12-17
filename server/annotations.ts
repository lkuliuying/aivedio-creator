import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { SHOT_RULES, STATUS_TRANSITIONS } from '../shared/index.ts';
import type {
  Actor, ActorKind, Annotation, AnnotationEditInput, AnnotationStatusInput, HistoryEntry, ShotRef, ShotSlot,
} from '../shared/index.ts';
import { readConfig } from './config.ts';
import { badRequest, forbidden, HttpError } from './errors.ts';
import type { StudioEvents } from './events.ts';
import { gitInfo } from './projects.ts';
import type { Project } from './projects.ts';
import {
  atomicWrite, exists, listAnnotations, prepareStorage, readAnnotation, removeOldShot, removeWithRetry, serialized, shotFile,
} from './storage.ts';
import { isStatus, shotName, validateCreate } from './validation.ts';

export async function annotations(root: string, filters: string[]) {
  const statuses = filters.flatMap(filter => filter.split(','));
  if (!statuses.every(isStatus)) badRequest('批注状态筛选条件不合法');
  const list = await listAnnotations(root);
  return list.filter(item => !statuses.length || statuses.includes(item.status))
    .sort((a, b) => a.time.start - b.time.start || a.createdAt.localeCompare(b.createdAt));
}

function recordPath(root: string, id: string) {
  return join(root, 'studio', 'annotations', id + '.json');
}

async function save(path: string, item: Annotation) {
  await atomicWrite(path, JSON.stringify(item, null, 2) + '\n');
}

export async function createAnnotation(project: Project, actor: Actor, input: unknown, events: StudioEvents) {
  const { root, configFile } = project;
  validateCreate(input, await readConfig(configFile.path));
  await prepareStorage(root);
  const git = await gitInfo(root);
  for (;;) {
    const id = 'a_' + randomUUID();
    const path = recordPath(root, id);
    const created = await serialized(path, async () => {
      if (await exists(path)) return;
      const now = new Date().toISOString();
      const item: Annotation = {
        id, rev: 1, createdAt: now, updatedAt: now, author: actor,
        time: input.time, ...(input.region && { region: input.region }), text: input.text,
        status: 'open', source: input.source, ...(git && { git }), shots: {},
        history: [{ at: now, actor, action: 'created' }],
      };
      await save(path, item);
      events.changed(project.id, item);
      return item;
    });
    if (created) return created;
  }
}

function edit(item: Annotation, actor: Actor, input: AnnotationEditInput) {
  const previous: NonNullable<HistoryEntry['previous']> = {};
  if (input.time !== undefined && !isDeepStrictEqual(input.time, item.time)) {
    previous.time = item.time;
    item.time = input.time;
  }
  if (input.region !== undefined && !isDeepStrictEqual(input.region, item.region ?? null)) {
    previous.region = item.region ?? null;
    if (input.region === null) delete item.region;
    else item.region = input.region;
  }
  if (input.text !== undefined && input.text !== item.text) {
    previous.text = item.text;
    item.text = input.text;
  }
  if (!Object.keys(previous).length) badRequest('请至少修改时间、位置或文字中的一项');
  item.history.push({ at: item.updatedAt, actor, action: 'edited', previous });
}

function transition(item: Annotation, actor: Actor, input: AnnotationStatusInput) {
  const { to, note, commits, files } = input;
  const from = item.status;
  item.status = to;
  item.history.push({ at: item.updatedAt, actor, action: 'status', from, to, note, commits, files });
}

export interface Upload {
  slot: ShotSlot;
  mime: ShotRef['mime'];
  width: number;
  height: number;
  t: number;
  data: Buffer;
}

async function saveShot(root: string, path: string, item: Annotation, actor: Actor, upload: Upload) {
  const { slot, mime, width, height, t, data } = upload;
  const old = item.shots[slot];
  const allowed: readonly ActorKind[] = SHOT_RULES[slot][old ? 'overwrite' : 'create'];
  if (!allowed.includes(actor.kind)) forbidden('当前身份不能上传或覆盖该截图');

  const { shots } = await prepareStorage(root);
  const name = shotName(item.id, slot, mime);
  const target = join(shots, name);
  const file = 'shots/' + name;
  // 同名覆盖时暂存原图，批注落盘失败可恢复。换格式时保留旧图直到新引用生效。
  const backup = old?.file === file && await exists(target) ? await readFile(await shotFile(root, name)) : null;
  await atomicWrite(target, data);
  item.shots[slot] = { file, width, height, t, mime };
  try {
    await save(path, item);
  } catch (error) {
    try {
      if (backup) await atomicWrite(target, backup);
      else await removeWithRetry(target);
    } catch (rollbackError) {
      console.warn('截图回滚失败', target, rollbackError);
    }
    throw error;
  }
  if (old && old.file !== file) {
    await removeOldShot(join(shots, shotName(item.id, slot, old.mime)));
  }
}

type Change =
  | { kind: 'edit'; input: AnnotationEditInput }
  | { kind: 'status'; input: AnnotationStatusInput }
  | { kind: 'shot'; input: Upload };

function checkPermission(item: Annotation, actor: Actor, change: Change) {
  if (change.kind === 'edit' && actor.kind === 'ai' && item.author.kind !== 'ai') {
    forbidden('AI 只能编辑由 AI 创建的批注');
  }
  if (change.kind === 'status') {
    const from = item.status;
    const { to } = change.input;
    if (!STATUS_TRANSITIONS.some(rule => rule.from === from && rule.to === to && rule.by.includes(actor.kind))) {
      forbidden(`当前身份不能将批注从 ${from} 改为 ${to}`);
    }
  }
}

export async function updateAnnotation(
  project: Project, id: string, actor: Actor, change: Change, events: StudioEvents,
) {
  const path = recordPath(project.root, id);
  return serialized(path, async () => {
    const item = await readAnnotation(project.root, id);
    checkPermission(item, actor, change);
    if (change.kind !== 'shot' && change.input.rev !== item.rev) {
      throw new HttpError(409, 'CONFLICT', '批注已被修改，请重新读取', { currentRev: item.rev });
    }
    item.rev++;
    item.updatedAt = new Date().toISOString();
    if (change.kind === 'shot') {
      await saveShot(project.root, path, item, actor, change.input);
    } else {
      if (change.kind === 'edit') edit(item, actor, change.input);
      else transition(item, actor, change.input);
      await prepareStorage(project.root);
      await save(path, item);
    }
    events.changed(project.id, item);
    return item;
  });
}
