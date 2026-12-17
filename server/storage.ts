import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ANNOTATION_ID_PATTERN } from '../shared/index.ts';
import type { Annotation } from '../shared/index.ts';
import { HttpError, isMissing, notFound } from './errors.ts';
import { validAnnotation } from './validation.ts';

const pending = new Map<string, Promise<unknown>>();

// 同一文件的读、校验、写入和通知排在一起。上次失败不影响下次操作。
export async function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = pending.get(key) ?? Promise.resolve();
  const current = previous.then(work, work);
  pending.set(key, current);
  try {
    return await current;
  } finally {
    if (pending.get(key) === current) pending.delete(key);
  }
}

async function retryBusy(operation: () => Promise<void>) {
  for (let retries = 0; ; retries++) {
    try {
      await operation();
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (retries === 3 || (code !== 'EPERM' && code !== 'EBUSY')) throw error;
      await delay(30 * (retries + 1));
    }
  }
}

export function removeWithRetry(path: string) {
  return retryBusy(() => fs.rm(path, { force: true }));
}

export async function removeOldShot(path: string) {
  try {
    await removeWithRetry(path);
  } catch (error) {
    // 新图片与批注已经落盘，清理失败也要通知客户端新的修订号。
    console.warn(`旧截图清理失败 ${path}，${(error as NodeJS.ErrnoException).code}`);
  }
}

export async function atomicWrite(path: string, data: string | Buffer) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, data, { flag: 'wx' });
    await retryBusy(() => fs.rename(temp, path));
  } catch (error) {
    try {
      await removeWithRetry(temp);
    } catch (cleanupError) {
      console.warn('临时文件清理失败', temp, cleanupError);
    }
    throw error;
  }
}

export async function exists(path: string) {
  try {
    await fs.lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

// 工作台目录不能经由符号链接或 Windows 目录联接写到其他位置。
async function directory(path: string, create: boolean) {
  if (create) await fs.mkdir(path, { recursive: true });
  if (!(await fs.lstat(path)).isDirectory()) notFound();
  return path;
}

async function dataDir(root: string, name: 'annotations' | 'shots' | 'cache', create = false) {
  const studio = await directory(join(root, 'studio'), create);
  return directory(join(studio, name), create);
}

export async function stillDir(root: string, create = false) {
  return directory(join(await dataDir(root, 'cache', create), 'stills'), create);
}

export const stillName = /^s_(\d+)_\d+\.\d{3}\.(png|jpg)$/;

export async function stillFile(root: string, file: string) {
  if (!stillName.test(file)) notFound();
  return regularFile(await stillDir(root), file);
}

export async function prepareStorage(root: string) {
  const annotations = await dataDir(root, 'annotations', true);
  const shots = await dataDir(root, 'shots', true);
  const ignore = join(root, 'studio', '.gitignore');
  await serialized(ignore, async () => {
    if (!await exists(ignore)) await atomicWrite(ignore, '# 工作台数据不进作品的 git（方案 D8）\n*\n');
  });
  return { annotations, shots };
}

async function regularFile(dir: string, file: string) {
  const path = join(dir, file);
  if (!(await fs.lstat(path)).isFile()) notFound();
  return path;
}

export async function shotFile(root: string, file: string) {
  const match = /^(.+)-(before|after)\.(webp|jpg)$/.exec(file);
  if (!match || !ANNOTATION_ID_PATTERN.test(match[1])) notFound();
  return regularFile(await dataDir(root, 'shots'), file);
}

async function readRecord(dir: string, id: string): Promise<Annotation> {
  const file = id + '.json';
  const raw = await fs.readFile(await regularFile(dir, file), 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new HttpError(500, 'INTERNAL', `批注文件 ${file} 不是合法的 JSON`);
  }
  if (!validAnnotation(value, id)) {
    throw new HttpError(500, 'INTERNAL', `批注文件 ${file} 缺少字段或内容不合法`);
  }
  return value;
}

export async function readAnnotation(root: string, id: string) {
  return readRecord(await dataDir(root, 'annotations'), id);
}

export async function listAnnotations(root: string): Promise<Annotation[]> {
  let dir: string;
  let names: string[];
  try {
    dir = await dataDir(root, 'annotations');
    names = await fs.readdir(dir);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const result: Annotation[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (!ANNOTATION_ID_PATTERN.test(id)) {
      console.warn('跳过非法批注文件名', JSON.stringify(name));
      continue;
    }
    try {
      result.push(await readRecord(dir, id));
    } catch (error) {
      if (!(error instanceof HttpError) && !isMissing(error)) throw error;
      console.warn(`跳过 ${join(dir, name)}，${error instanceof Error ? error.message : '无法读取'}`);
    }
  }
  return result;
}
