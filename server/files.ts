import { open, realpath } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { HttpError, isMissing } from './errors.ts';
import { resolveFile } from './paths.ts';
import { shotFile, stillFile } from './storage.ts';

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const [, from, to] = match;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (start <= end) return { start, end };
}

async function sendFile(req: IncomingMessage, res: ServerResponse, path: string) {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    res.setHeader('Accept-Ranges', 'bytes');
    const header = req.headers.range;
    const range = header === undefined ? undefined : byteRange(header, size);
    if (header !== undefined && !range) {
      res.setHeader('Content-Range', `bytes */${size}`);
      throw new HttpError(416, 'BAD_REQUEST', '请求的文件字节范围无效');
    }
    if (range) {
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    }
    res.setHeader('Content-Type', mime[extname(path).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('Content-Length', range ? range.end - range.start + 1 : size);
    await pipeline(file.createReadStream({ ...range, autoClose: false }), res);
  } finally {
    await file.close();
  }
}

export async function serveImage(
  req: IncomingMessage, res: ServerResponse, root: string, kind: 'shots' | 'stills', file: string,
) {
  res.setHeader('Cache-Control', 'no-store');
  await sendFile(req, res, await (kind === 'shots' ? shotFile : stillFile)(root, file));
}

export async function serveProjectFile(
  req: IncomingMessage, res: ServerResponse, root: string, parts: string[],
) {
  res.setHeader('Cache-Control', 'no-store');
  const file = await resolveFile(root, parts, true);
  await sendFile(req, res, file.path);
}

export async function serveWeb(
  req: IncomingMessage, res: ServerResponse, dist: string, parts: string[],
) {
  let root: string;
  try {
    root = await realpath(dist);
  } catch (error) {
    if (!isMissing(error)) throw error;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('工作台后端已启动。前端尚未构建，请启动前端开发服务或构建 web/dist。');
    return;
  }
  let file;
  try {
    file = await resolveFile(root, parts.length ? parts : ['index.html']);
  } catch (error) {
    if (!isMissing(error)) throw error;
    file = await resolveFile(root, ['index.html']);
  }
  await sendFile(req, res, file.path);
}
