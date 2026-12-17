import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { notFound } from './errors.ts';

// 拒绝分隔符、盘符、NTFS 数据流以及 Windows 会忽略的尾点和空格。
export function validSegment(value: string): boolean {
  return value.length > 0 && !/[\\/:\0]|[. ]$/.test(value);
}

export function decodeSegment(raw: string): string {
  let value: string;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return notFound();
  }
  if (!validSegment(value)) notFound();
  return value;
}

function privateDir(name: string): boolean {
  return /^(studio|\.git)$/i.test(name);
}

// root 为已解析的真实目录。再检查实际目标，避免链接或目录联接越过边界。
export async function resolveFile(root: string, parts: string[], publicFile = false) {
  if (!parts.length || !parts.every(validSegment) || (publicFile && privateDir(parts[0]))) notFound();
  const path = await realpath(join(root, ...parts));
  const rel = relative(root, path);
  if (isAbsolute(rel) || rel.startsWith('..' + sep) || rel === '..' ||
      (publicFile && privateDir(rel.split(sep)[0]))) notFound();
  const info = await stat(path);
  if (!info.isFile()) notFound();
  return { path, mtime: info.mtimeMs, size: info.size };
}
