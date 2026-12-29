// 作品目录与任务工作副本之间的文件操作。任务中的文件名由外部工具产生，不能直接用作回写路径。
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, constants, lstat, mkdir, readdir, readFile, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { atomicWrite, exists, serialized } from '../server/storage.ts';
import { validSegment } from '../server/paths.ts';
import type { SyncPlan } from '../shared/desktop.ts';

export function segment(value: string) {
  if (typeof value !== 'string' || !validSegment(value) || /[<>"|?*]/.test(value) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(value)) throw Error('文件名不合法');
  return value;
}

export function inside(root: string, path: string) {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

// 即使文件尚不存在也检查各级父目录，避免经由 Windows 目录联接写到工程外。
export async function checked(root: string, ref: string) {
  const parts = ref.split('/').map(segment);
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    const info = await lstat(path).catch(e => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (info?.isSymbolicLink()) throw Error('不能通过目录联接或符号链接读写文件：' + ref);
  }
  return path;
}

const ignored = /^(?:\.git|\.svn|\.hg|\.venv|node_modules|__pycache__|\.env(?:\..*)?|\.aws|\.ssh|\.codex|\.claude)$/i;
const output = /^(?:(?:media|studio|snapshots|incoming|out|tmp|exports?|attachments|node_modules)\/|storyboard\.json$)/i;
// 只过滤交给外部工具的工作副本。保留工程依赖的字体、模型、贴图及自定义数据格式。
function privateInput(name: string) {
  return name.startsWith('.') || /^(?:agents|claude|gemini)(?:\.local)?\.md$/i.test(name)
    || /^(?:mcp(?:_config|\.settings)?|settings\.local|auth|credentials?|secrets?|api[-_]?keys?|tokens?|client_secret|service[-_]?account)(?:[-._].*)?$/i.test(name)
    || /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$|\.(?:pem|key|p12|pfx|ppk|jks|kdbx|keystore)$/i.test(name);
}
// 只同步可审阅的工程源码和数据。成片、任务输出、批注和授权始终保留各自的归属。
export function editable(ref: string) {
  return !output.test(ref) && !ref.split('/').some(s => privateInput(s) || ignored.test(s))
    && /\.(?:[cm]?[jt]sx?|html?|css|svg|py|json|md|txt|toml|ya?ml|srt|vtt|lrc|glsl|wgsl|frag|vert)$/i.test(ref);
}

async function* files(root: string, job: boolean, prefix = ''): AsyncGenerator<string> {
  for (const item of await readdir(join(root, prefix), {withFileTypes:true})) {
    if (ignored.test(item.name) || (job && privateInput(item.name))) continue;
    const ref = prefix + segment(item.name);
    if (ref.toLowerCase() === 'studio/cache') continue;
    if (job && /^(?:result\.mp4$|storyboard\.json$|attachments(?:\/|$)|studio\/(?!studio\.json$)|incoming(?:\/|$))/i.test(ref)) continue;
    if (item.isDirectory()) yield* files(root, job, ref + '/');
    else if (item.isFile()) yield ref;
  }
}

export async function copyTree(source: string, target: string, job = false) {
  if (inside(source, target)) throw Error('作品目录不能包含作品库');
  await mkdir(target, {recursive:true});
  for await (const ref of files(source, job)) {
    const dest = join(target, ref);
    await mkdir(dirname(dest), {recursive:true});
    await copyFile(join(source, ref), dest, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  }
}

async function hash(path: string) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}

type Manifest = Record<string,string>;
export async function manifest(root: string) {
  const hashes: Manifest = Object.create(null);
  for await (const ref of files(root, true)) if (editable(ref)) hashes[ref] = await hash(join(root, ref));
  return hashes;
}

type Change = { ref: string; before: string | null; after: string };
type Backup = { source: string; task: string; folder: string; changes: Change[] };

// 尚未写回的修改要沿用上轮的比较基准；已经写回的部分则从上次写入值继续。
export async function parentBaseline(dir:string, source:string, parent:string) {
  const base: Manifest = JSON.parse(await readFile(await checked(parent,'baseline.json'),'utf8'));
  const pointer = join(dir,'last-sync.json');
  if (await exists(pointer)) {
    const last: Backup = JSON.parse(await readFile(pointer,'utf8'));
    if (last.source === source && last.task === parent) {
      for (const change of last.changes) base[change.ref] = change.after;
    }
  }
  return base;
}

async function current(path: string) {
  if (!await exists(path)) return null;
  if (!(await lstat(path)).isFile()) throw Error('目标不是普通文件：' + path);
  return hash(path);
}

async function verifiedRead(path: string, digest: string) {
  const data = await readFile(path);
  if (createHash('sha256').update(data).digest('hex') !== digest) throw Error('文件内容已变，请重新核对：' + path);
  return data;
}

async function undo(dir: string, backup: Backup) {
  const {source, changes} = backup;
  const folder = await checked(dir, 'backups/' + segment(backup.folder));
  const pending = [];
  for (const {ref, before, after} of changes) {
    if (!editable(ref)) throw Error('备份文件名无效');
    const dest = await checked(source, ref);
    const actual = await current(dest);
    if (actual === before) continue; // 也适用于上次写回中途退出的情况
    if (actual !== after) throw Error('写回后文件又有修改，已停止恢复：' + ref);
    const file = await checked(folder, ref);
    if (before && await hash(file) !== before) throw Error('备份不完整：' + ref);
    pending.push({dest, file, before, after});
  }
  for (const {dest, file, before, after} of pending) {
    if (await current(dest) !== after) throw Error('恢复期间文件已改变：' + dest);
    if (before) await atomicWrite(dest, await verifiedRead(file, before));
    else await unlink(dest); // 仅撤销本次新增且内容未变的文件
  }
}

export async function restoreSource(dir: string, source: string) {
  return serialized(source, async () => {
    const pointer = join(dir, 'last-sync.json');
    if (!await exists(pointer)) throw Error('没有可以恢复的写回记录');
    const backup: Backup = JSON.parse(await readFile(pointer,'utf8'));
    if (backup.source !== source || await realpath(source) !== source) throw Error('原工程位置已变化，请先核对备份');
    await undo(dir, backup);
    await unlink(pointer);
  });
}

/** 比较任务开始时的副本、候选和当前原工程。任何一处冲突都会阻止整次写回。 */
export async function syncSource(dir: string, source: string, task: string, apply: boolean): Promise<SyncPlan> {
  return serialized(source, async () => {
    if (await realpath(source) !== source) throw Error('原工程位置已变化，请重新定位');
    const work = await checked(task, 'work');
    const base: Manifest = JSON.parse(await readFile(await checked(task, 'baseline.json'), 'utf8'));
    const changes: Change[] = [];
    const conflicts: string[] = [];
    for (const [ref, after] of Object.entries(await manifest(work))) {
      // 宿主画面页依赖库内素材，仅供预览和返修，不能替代原工程的同名入口。
      if (ref.toLowerCase() === 'director-scene.html') continue;
      const before = base[ref] ?? null;
      if (after === before) continue;
      const actual = await current(await checked(source, ref));
      if (actual === after) continue;
      if (actual !== before) conflicts.push(ref);
      changes.push({ref, before, after});
    }
    const plan: SyncPlan = {files: changes.map(c => c.ref), conflicts};
    if (!apply || conflicts.length || !changes.length) return plan;
    const backup: Backup = {source, task, folder:randomUUID(), changes};
    const folder = await checked(dir,'backups/' + backup.folder);
    await mkdir(folder, {recursive:true});
    for (const {ref,before} of changes) {
      if (!before) continue;
      const file = join(folder,ref);
      await mkdir(dirname(file), {recursive:true});
      await atomicWrite(file, await verifiedRead(await checked(source,ref),before));
    }
    const pointer = join(dir,'last-sync.json');
    const previous = await exists(pointer) && await readFile(pointer);
    await atomicWrite(pointer,JSON.stringify(backup));
    const written: Change[] = [];
    try {
      for (const change of changes) {
        const {ref,before,after} = change;
        const data = await verifiedRead(await checked(work,ref),after);
        const dest = await checked(source,ref);
        if (await current(dest) !== before) throw Error('写回期间原文件已改变：' + ref);
        await mkdir(dirname(dest), {recursive:true});
        await atomicWrite(dest,data);
        written.push(change);
      }
    } catch (error) {
      await undo(dir,{...backup,changes:written});
      if (previous) await atomicWrite(pointer,previous);
      else await unlink(pointer);
      throw error;
    }
    return {...plan, backup:folder};
  });
}
