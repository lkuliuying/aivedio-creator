import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MCP_INLINE_IMAGE_MAX_BYTES } from '../shared/index.ts';
import { badRequest, HttpError } from './errors.ts';
import { resolveFile } from './paths.ts';

const run = promisify(execFile);
const options = { windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 };
// 只读本地电影容器，不能让预览路径指向会继续索取外部文件的播放列表。
const input = ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm'];

interface Index {
  packets?: { pts?: number; duration?: number; flags: string }[];
  streams: { time_base: string; start_pts?: number; duration_ts?: number }[];
  format: { start_time?: string; duration?: string };
}

/** t 落在两帧之间时，取已经出现的那一帧。直接 -ss t 会取下一帧。
 * 只读视频包的呈现时间，不按工程 fps 猜帧号，也不假设带 B 帧的文件按 PTS 排序。 */
function locate(index: Index, t: number) {
  const stream = index.streams[0];
  if (!stream || !index.packets) throw new Error('文件没有可用的视频流');
  const [num, den] = stream.time_base.split('/').map(Number);
  const tick = num / den;
  const start = Number(index.format.start_time ?? 0);
  // HTMLMediaElement.currentTime 可能把 1/30 秒截为 0.033333。
  // 允许一微秒的媒体时钟误差，避免刚好落在换帧边界的标记倒退一帧。
  const limit = (start + t + 1e-6) / tick;
  let pts = -Infinity, end = -Infinity;
  for (const p of index.packets) {
    if (p.pts === undefined || p.flags.includes('D')) continue;
    if (p.pts <= limit && p.pts > pts) pts = p.pts;
    if (p.duration) end = Math.max(end, p.pts + p.duration);
  }
  const duration = stream.duration_ts !== undefined
    ? ((stream.start_pts ?? 0) + stream.duration_ts) * tick - start
    : Number.isFinite(end) ? end * tick - start : Number(index.format.duration);
  // 浏览器暂停到视频的精确终点时仍显示最后一帧。
  if (!Number.isFinite(pts) || !Number.isFinite(duration) || t > duration + 1e-6) {
    badRequest('该成片时间超出视频画面范围，请核对片段偏移与时长');
  }
  return { pts, frameTime: pts * tick - start };
}

export async function videoFrame(root: string, path: string, mediaTime: number, width: number, height: number) {
  const file = await resolveFile(root, path.split('/'), true);
  try {
    const probe = await run('ffprobe', [...input, '-select_streams', 'v:0', '-show_entries',
      'format=start_time,duration:stream=time_base,start_pts,duration_ts:packet=pts,duration,flags',
      '-of', 'json', '-i', file.path], options);
    const { pts, frameTime } = locate(JSON.parse(probe.stdout), mediaTime);
    // 从附近的关键帧解码，按原始整数 PTS 精确过滤。取不到就报错，不用临近帧顶替。
    const decoded = await run('ffmpeg', [...input, '-ss', Math.max(0, frameTime - 0.001).toFixed(6),
      '-noaccurate_seek', '-copyts', '-i', file.path, '-map', '0:v:0',
      '-vf', `select='eq(pts,${pts})',scale=${width}:${height}`,
      '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { ...options, encoding: 'buffer' });
    const png = decoded.stdout;
    if (!png.length) throw new Error('未能解码目标时间戳的画面');
    let jpeg: Buffer | undefined;
    if (png.length > MCP_INLINE_IMAGE_MAX_BYTES) {
      const compress = run('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'mjpeg',
        '-q:v', '4', '-f', 'image2pipe', 'pipe:1'], { ...options, encoding: 'buffer' });
      compress.child.stdin?.on('error', () => {}).end(png);
      jpeg = (await compress).stdout;
    }
    return { png, jpeg, frameTime };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const message = e instanceof Error && 'code' in e && e.code === 'ENOENT'
      ? '请检查 ffmpeg 和 ffprobe 是否已加入 PATH' : e instanceof Error ? e.message : String(e);
    throw new HttpError(500, 'RENDER_FAILED', '视频取帧失败，' + message);
  }
}
