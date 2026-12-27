import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite } from './storage.ts';
import { promisify } from 'node:util';
import type { StudioConfig } from '../shared/studio-config.ts';
import type { Brief, Media, Take } from '../shared/rehearsal.ts';
import { isObject, readJson } from './config.ts';
import { badRequest, forbidden, HttpError, isMissing } from './errors.ts';
import { resolveFile } from './paths.ts';

const exec = promisify(execFile);
const options = { windowsHide:true, timeout:30_000, maxBuffer:8_000_000, encoding:'buffer' as const };
export const digest = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function verified(root:string, media:Media) {
  const file = await resolveFile(root, media.path.split('/'), true);
  if (digest(await readFile(file.path)) !== media.sha256) forbidden('试演文件已改变，请从留档恢复原版，再以新版本交回');
  return file.path;
}

/** 试演源码可以晚于视频入库。按实际交付文件和渲染输入核对，不能只看目录名。 */
export async function takeSnapshot(root:string, production:NonNullable<Brief['production']>, take:Take, parent?:Take) {
  const dir = production.snapshots.replace('{take}',take.id);
  const manifest = async (name:string) => {
    const file = await resolveFile(root,[...dir.split('/'),name],true);
    return readJson(file.path,name);
  };
  const mismatch = {status:'源码与回片不符'};
  try {
    const capture = await manifest('capture.json');
    if (!isObject(capture) || typeof capture.take !== 'string' || typeof capture.sha256 !== 'string' ||
        !isObject(capture.inputs) || !Object.hasOwn(capture.inputs,'/' + production.entry)) return mismatch;
    const cut = capture.sha256 !== take.sha256;
    if (cut) {
      const edit = await manifest('edit.json');
      if (!parent || !isObject(edit) || edit.before !== parent.sha256 ||
          edit.edit !== capture.sha256 || edit.result !== take.sha256) return mismatch;
    }
    const inputs = Object.entries(capture.inputs);
    for (const [name,sha256] of inputs) {
      if (typeof sha256 !== 'string' || !name.startsWith('/')) return mismatch;
      await verified(root,{path:dir + name,sha256});
    }
    return {status:'已核对', dir, entry:dir + '/' + production.entry, renderTake:capture.take,
      capture:dir + '/capture.json', edit:cut ? dir + '/edit.json' : undefined, inputs:inputs.length};
  } catch (error) {
    // 缺源码不能让创作者的决定和可回看的成片一起消失。
    if (isMissing(error)) return {status:'源码或记录不完整'};
    if (error instanceof HttpError) return mismatch;
    throw error;
  }
}

async function ffmpeg(path:string, filter:string, codec:string) {
  const { stdout } = await exec('ffmpeg', ['-nostdin','-v','error','-protocol_whitelist','file','-format_whitelist','mov','-i',path,'-vf', filter,
    '-frames:v','1','-an','-c:v',codec,'-f','image2pipe','pipe:1'], options);
  if (!stdout.length) badRequest('取不到这一帧');
  return stdout;
}

/** 选中帧和它前后的 8 个真实帧。选帧按解码序号，避开 seek 到临近关键帧的歧义。 */
export async function contactSheet(path:string, frame:number, fps:number, count:number) {
  const step = Math.max(1, Math.min(Math.round(fps / 5), Math.floor((count - 1) / 8)));
  const first = Math.max(0, Math.min(frame - 4 * step, count - 1 - 8 * step));
  const frames = Array.from({length:9}, (_, i) => first + i * step);
  if (!frames.includes(frame)) frames[frames.findIndex(f => f > frame)] = frame;
  const select = frames.map(i => 'eq(n,' + i + ')').join('+');
  const bytes = await ffmpeg(path, "select='" + select + "',scale=480:-2,tile=3x3:padding=2", 'mjpeg');
  return { frames, sheet:bytes.toString('base64') };
}

/** 只接收这轮同尺寸、逐帧等时、从 0 开始的短试演。重编码与对时由制片端完成。 */
export async function importTake(root:string, source:string, cfg:StudioConfig, id:string, label:string,
  note:string, posterFrame:number): Promise<Take> {
  const dir = await importDir(root);
  const bytes = await readFile(source);
  const sha256 = digest(bytes);
  const stem = 'media/' + sha256;
  const path = stem + '.mp4';
  const local = dir + '/' + sha256;
  const {stdout} = await exec('ffprobe', ['-v','error','-protocol_whitelist','file','-format_whitelist','mov','-show_entries',
    'stream=width,height,codec_name,duration:frame=best_effort_timestamp_time','-of','json',source], options)
    .catch(error => {
      if (error.code === 'ENOENT') throw error;
      badRequest('无法解码试演，请先完成 MP4 渲染');
    });
  const {streams, frames} = JSON.parse(stdout.toString());
  const v = streams[0];
  if (streams.length !== 1 || !frames || v.codec_name !== 'h264' || v.width !== cfg.frame.width || v.height !== cfg.frame.height ||
      frames.length !== Math.round(cfg.duration * cfg.fps) || frames.length < 9 ||
      !(Math.abs(Number(v.duration) - cfg.duration) < .001) ||
      frames.some((f:{best_effort_timestamp_time:string},i:number) =>
        !(Math.abs(Number(f.best_effort_timestamp_time) - i / cfg.fps) < .001))) {
    badRequest('回片需为同尺寸、同帧率、同起点和时长的无声 H.264 视频');
  }
  const strip = stem + '-strip.webp', poster = stem + '.webp';
  const [row, still] = await Promise.all([
    ffmpeg(source, 'fps=14/' + cfg.duration + ',scale=144:-2,tile=14x1', 'libwebp'),
    ffmpeg(source, "select='eq(n," + posterFrame + ")',scale=480:-2", 'libwebp'),
  ]);
  if (digest(await readFile(source)) !== sha256) badRequest('回片文件仍在变化，请等待渲染结束');
  await writeFile(local + '.mp4', bytes, {flag:'wx'}).catch(async error => {
    if (error.code !== 'EEXIST') throw error;
    await verified(root, {path, sha256});
  });
  await Promise.all([atomicWrite(local + '-strip.webp', row), atomicWrite(local + '.webp', still)]);
  return { id, label, note, path, sha256, strip, poster };
}

async function importDir(root:string) {
  const dir = join(root, 'media');
  if (!(await lstat(dir)).isDirectory()) forbidden('试演目录不可用');
  return dir;
}
