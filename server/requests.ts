import type { IncomingMessage } from 'node:http';
import { json } from 'node:stream/consumers';
import type { Upload } from './annotations.ts';
import { badRequest, HttpError } from './errors.ts';

export async function readBody(req: IncomingMessage): Promise<unknown> {
  try {
    return await json(req);
  } catch (error) {
    if (error instanceof SyntaxError) badRequest('请求正文不是合法的 JSON');
    throw error;
  }
}

function parameter(query: URLSearchParams, name: string) {
  const values = query.getAll(name);
  if (values.length !== 1 || !/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(values[0])) {
    badRequest(`请提供有效的截图参数 ${name}`);
  }
  return Number(values[0]);
}

export async function readUpload(
  req: IncomingMessage, slot: string, query: URLSearchParams, duration: number,
): Promise<Upload> {
  if (slot !== 'before' && slot !== 'after') badRequest('截图位置必须为 before 或 after');
  const mime = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (mime !== 'image/webp' && mime !== 'image/jpeg') badRequest('截图只支持 image/webp 和 image/jpeg');
  const t = parameter(query, 't');
  const width = parameter(query, 'w');
  const height = parameter(query, 'h');
  if (t > duration || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    badRequest('截图时间须在成片范围内，宽高须为正整数');
  }

  const chunks: Buffer[] = [];
  let size = 0;
  // 分块传输时也限制实际字节数。提前退出时保留连接，以便发送 JSON 错误。
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) {
      req.resume();
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', '截图不能超过 2 MB');
    }
    chunks.push(chunk);
  }
  if (!size) badRequest('截图不能为空');
  return { slot, mime, width, height, t, data: Buffer.concat(chunks, size) };
}
