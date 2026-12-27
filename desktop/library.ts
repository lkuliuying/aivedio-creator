import { randomUUID } from 'node:crypto';
import { constants, copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { finite, readConfig } from '../server/config.ts';
import { createTimelineReader } from '../server/projects.ts';
import { atomicWrite, exists, serialized } from '../server/storage.ts';
import type { Asset, CreateInput, Project, ProjectPatch, SyncPlan, Track, TrackKind, Version } from '../shared/desktop.ts';
import { checked, copyTree, inside, manifest, parentBaseline, restoreSource, segment, syncSource } from './library-files.ts';
import { probe, type MediaInfo } from './media.ts';
import { appendTrack } from '../shared/desktop.ts';

const configPath = 'studio/studio.json';
const projectId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const kinds = ['music','narration','article','idea','linked','video'];
const allowed = new Set<string>([
  'title','brief','tracks','selected','team','autonomy','grants','position','marks','shots','stage',
] satisfies (keyof ProjectPatch)[]);

// IPC 输入的类型来自窗口，不能允许经由 patch 改写工程地址、制作记录或版本文件。
function applyPatch(p: Project, values: ProjectPatch) {
  if (Object.keys(values).some(key => !allowed.has(key))) throw Error('不能修改作品的保留字段');
  if (values.selected && values.selected !== p.selected) {
    const next = p.versions.find(v => v.id === values.selected);
    if (next) {
      // 先恢复该版本，随后应用窗口本次显式提交的分镜与混音，包括清空操作。
      p.tracks = next.tracks ?? p.tracks;
      p.shots = next.shots ?? [];
    }
  }
  Object.assign(p, values);
  if (typeof p.title !== 'string' || !p.title.trim() || typeof p.brief !== 'string') throw Error('作品名称或创意无效');
  if (p.selected !== undefined && !p.versions.some(v => v.id === p.selected)) throw Error('找不到所选版本');
  if (!finite(p.position) || p.position < 0 || !['ask','key','auto'].includes(p.autonomy) ||
      !['idea','sample','film','approved'].includes(p.stage)) throw Error('作品设置无效');
  if (!Array.isArray(p.team) || !p.team.every(t => ['codex','claude','agy'].includes(t.agent) && typeof t.role === 'string') ||
      !Array.isArray(p.grants) || !p.grants.every(g => typeof g.service === 'string' && g.service.trim() &&
        typeof g.category === 'string' && g.category.trim())) throw Error('团队成员或服务授权无效');
  if (!Array.isArray(p.tracks) || !p.tracks.every(t => p.assets.some(a => a.id === t.assetId &&
      (a.type === 'audio' || a.type === 'video' && a.hasAudio)) &&
      ['original','voice','music','ambience','effect'].includes(t.kind) && typeof t.muted === 'boolean' &&
      finite(t.gain) && t.gain >= 0 && t.gain <= 2 && finite(t.start) && t.start >= 0)) throw Error('音轨设置无效');
  if (!Array.isArray(p.shots) || !p.shots.every(s => typeof s.title === 'string' && finite(s.start) &&
      finite(s.end) && s.start >= 0 && s.end > s.start) || !Array.isArray(p.marks) ||
      !p.marks.every(m => typeof m.text === 'string' && finite(m.time) && m.time >= 0)) throw Error('分镜或批注无效');
}

function mediaType(file: string): Asset['type'] {
  const ext = extname(file);
  if (/^\.(?:mp4|m4v|mov|webm|mkv|avi)$/i.test(ext)) return 'video';
  if (/^\.(?:mp3|wav|flac|ogg|opus|m4a|aac|wma)$/i.test(ext)) return 'audio';
  if (/^\.(?:jpg|jpeg|png|webp|gif|avif|bmp)$/i.test(ext)) return 'image';
  throw Error('请选择支持的视频、音频或图片文件');
}

function track(asset: Asset, kind: TrackKind, start = 0): Track {
  return {id:randomUUID(), assetId:asset.id, kind, gain:1, muted:false, start};
}

function video(p: Project, asset: Asset, label: string, info: Omit<MediaInfo,'audio'>) {
  const {duration, fps, width, height} = info;
  const version: Version = {id:randomUUID(), label, path:asset.path, created:p.created, duration, fps, width, height, tracks:[]};
  p.versions.push(version);
  p.stage = 'film';
  return version;
}

async function importFile(dir: string, file: string) {
  if (!isAbsolute(file) || !(await lstat(file)).isFile()) throw Error('请选择本机素材文件');
  const id = randomUUID();
  const type = mediaType(file);
  const path = 'media/' + id + extname(file).toLowerCase();
  const dest = await checked(dir, path);
  await mkdir(dirname(dest), {recursive:true});
  await copyFile(file, dest, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  try {
    const info = await probe(dest);
    if (type === 'audio' ? !info.audio : !info.width) throw Error('媒体类型与文件后缀不符');
    const asset: Asset = {id, type, path, name:basename(file), duration:info.duration, hasAudio:info.audio};
    return { asset, info };
  } catch (error) {
    await rm(dest, {force:true});
    throw error;
  }
}

async function readLegacy(p: Project, root: string) {
  const file = await checked(root, configPath);
  if (!await exists(file)) throw Error('请选择包含 studio/studio.json 的工程目录');
  const config = await readConfig(file);
  p.legacy = true;
  p.title ||= config.title;
  for (const preview of config.previews) {
    if (preview.type === 'live') {
      p.live ??= preview.page;
      continue;
    }
    const info = await probe(await checked(root, preview.path)).catch(() => undefined);
    const asset: Asset = {id:randomUUID(), name:basename(preview.path), path:'source/' + preview.path,
      type:'video', duration:info?.duration ?? config.duration, hasAudio:info?.audio};
    p.assets.push(asset);
    const v = video(p, asset, preview.label, info ?? {...config.frame, duration:config.duration, fps:config.fps});
    if (info?.width) p.selected ??= v.id;
  }
  if (config.audio) {
    const {path, offset} = config.audio;
    const info = await probe(await checked(root, path)).catch(() => undefined);
    const audio: Asset = {id:randomUUID(), name:basename(path), path:'source/' + path,
      type:'audio', duration:info?.duration ?? config.duration, hasAudio:info?.audio};
    p.assets.push(audio);
    if (info?.audio) {
      const original = track(audio, 'original', offset);
      for (const v of p.versions) {
        if (!p.assets.find(a => a.path === v.path)?.hasAudio) v.tracks = [original];
      }
      p.tracks = p.versions.find(v => v.id === p.selected)?.tracks ?? [original];
    }
  }
  // 沿用原时间轴换算规则，段落仅作为初始分镜，原始节拍与歌词仍在兼容审片里。
  const detail = {id:p.id, root, configFile:{path:file,mtime:0,size:0}};
  const timeline = await createTimelineReader()(detail).catch(() => undefined);
  p.shots = timeline?.sections.map(s => ({id:s.id, title:s.label, start:s.start, end:s.end,
    ...(s.note && {description:s.note})})) ?? [];
  for (const version of p.versions) version.shots = p.shots;
}

async function validSource(source: string) {
  if (await realpath(source) !== source || !(await lstat(source)).isDirectory()) throw Error('原工程已移动，请重新定位');
  return source;
}

// 旧版草稿可能只在作品层保存了最新的分镜编辑，首次切版前也要将它们归入当前版本。
function snapshotSelected(p: Project) {
  const selected = p.versions.find(v => v.id === p.selected);
  if (selected) {
    selected.shots = p.shots;
    selected.tracks = p.tracks;
  }
}

/** 每个作品的 project.json 同时是索引项与草稿。只在完整导入后发布，按作品串行更新。 */
export class Library {
  readonly root: string;
  constructor(root: string) { this.root = resolve(root); }

  dir(id: string) {
    if (!projectId.test(id)) throw Error('无效的作品编号');
    return join(this.root, id);
  }

  async list(): Promise<Project[]> {
    await mkdir(this.root, {recursive:true});
    const entries = await readdir(this.root, {withFileTypes:true});
    const projects: Project[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !projectId.test(entry.name)) continue;
      try { projects.push(await this.get(entry.name)); }
      catch (error) { console.warn('无法读取作品', entry.name, error); }
    }
    return projects.sort((a,b) => b.updated - a.updated);
  }

  private async record(id: string): Promise<Project> {
    this.dir(id);
    const path = await checked(this.root, id + '/project.json');
    const p: Project = JSON.parse(await readFile(path,'utf8'));
    if (p.id !== id) throw Error('作品编号不一致');
    snapshotSelected(p);
    return p;
  }

  private async status(p: Project): Promise<Project> {
    const missing: string[] = [];
    const refs = new Set([...p.assets, ...p.versions].map(a => a.path));
    if (p.legacy) refs.add('source/' + configPath);
    if (p.live) refs.add('source/' + p.live);
    const disconnected = p.source && !await validSource(p.source).catch(() => false);
    if (p.source && disconnected) missing.push(p.source);
    for (const ref of refs) {
      if (disconnected && ref.startsWith('source/')) continue;
      try {
        const path = ref.startsWith('source/') && p.source
          ? await checked(p.source, ref.slice(7)) : await checked(this.dir(p.id), ref);
        if (!(await lstat(path)).isFile()) missing.push(ref);
      } catch { missing.push(ref); }
    }
    if (missing.length) p.missing = missing;
    return p;
  }

  async get(id: string): Promise<Project> { return this.status(await this.record(id)); }

  private async save(p: Project) {
    delete p.missing;
    snapshotSelected(p);
    await atomicWrite(join(this.dir(p.id), 'project.json'), JSON.stringify(p, null, 2));
    return this.status(p);
  }

  private async folder(file: string) {
    if (!isAbsolute(file)) throw Error('请选择原工程文件夹');
    const source = await validSource(await realpath(file));
    const library = await realpath(this.root);
    if (inside(source, library) || inside(library, source)) throw Error('原工程和作品库不能互相包含');
    return source;
  }

  async create(input: CreateInput): Promise<Project> {
    const {kind, file} = input;
    if (!kinds.includes(kind)) throw Error('不支持的作品类型');
    if (!file && !['idea','article'].includes(kind)) throw Error('请选择素材或工程目录');
    const now = Date.now();
    const p: Project = {id:randomUUID(), title:input.title.trim(), kind, brief:input.brief ?? '',
      created:now, updated:now, stage:'idea', assets:[], versions:[], tracks:[], jobs:[], marks:[], position:0,
      shots:[], team:[{agent:'codex',role:'主创'}], grants:[], autonomy:'key'};
    await mkdir(this.root, {recursive:true});
    const dir = this.dir(p.id);
    await mkdir(dir);
    try {
      if (kind === 'linked' && file) {
        const source = await this.folder(file);
        if (input.copy) {
          await copyTree(source, join(dir,'source'));
          p.source = await realpath(join(dir,'source'));
        } else p.source = source;
        await readLegacy(p, p.source);
      } else if (file) {
        const {asset, info} = await importFile(dir, file);
        p.assets.push(asset);
        if (kind === 'video' && asset.type !== 'video') throw Error('请选择视频文件');
        if ((kind === 'music' || kind === 'narration') && asset.type !== 'audio') throw Error('请选择录音或歌曲');
        if (asset.type === 'video') p.selected = video(p, asset, asset.name, info).id;
        if (asset.type === 'audio') p.tracks.push(track(asset, 'original'));
        p.title ||= basename(file,extname(file));
      }
      applyPatch(p, {});
      return await this.save(p);
    } catch (error) {
      // dir 由上面的排他 mkdir 为本次导入创建，只移除未发布的库内副本。
      await rm(dir, {recursive:true, force:true});
      throw error;
    }
  }

  async update(id: string, fn: (p: Project) => void | Promise<void>): Promise<Project> {
    return serialized(this.dir(id), async () => {
      const p = await this.record(id);
      await fn(p);
      p.updated = Math.max(Date.now(), p.updated + 1);
      return this.save(p);
    });
  }

  async patch(id: string, values: ProjectPatch) {
    return this.update(id, p => applyPatch(p, values));
  }

  async addAsset(id: string, source: string): Promise<Asset> {
    await this.record(id);
    const {asset} = await importFile(this.dir(id), source);
    await this.update(id, p => {
      p.assets.push(asset);
      if (asset.type === 'audio') p.tracks = appendTrack(p,track(asset, 'music'));
    });
    return asset;
  }

  async relink(id: string, dir: string) {
    return this.update(id, async p => {
      if (!p.source || inside(await realpath(this.dir(id)), p.source)) throw Error('仅关联的工程可以重新定位');
      const source = await this.folder(dir);
      const config = await readConfig(await checked(source,configPath));
      const paths = new Set(config.previews.map(v => v.type === 'live' ? v.page : v.path));
      if (config.audio) paths.add(config.audio.path);
      const refs = p.assets.filter(a => a.path.startsWith('source/')).map(a => a.path.slice(7));
      if (p.live) refs.push(p.live);
      if (refs.some(ref => !paths.has(ref))) throw Error('所选工程的素材与原工程不一致，请核对后重新定位');
      p.source = source;
    });
  }

  async resolve(id: string, ref: string) {
    const p = await this.record(id);
    let file: string;
    if (ref.startsWith('source/')) {
      if (!p.source || !p.assets.some(a => a.path === ref)) throw Error('未登记的工程素材');
      file = await checked(await validSource(p.source), ref.slice(7));
    } else {
      if (!/^(media|jobs)\//.test(ref)) throw Error('未登记的作品文件');
      file = await checked(this.dir(id), ref);
    }
    if (!(await lstat(file)).isFile()) throw Error('找不到媒体文件');
    return file;
  }

  async legacyDir(id: string) {
    return serialized(this.dir(id), async () => {
      const p = await this.record(id);
      if (!p.legacy || !p.source) throw Error('此作品没有兼容审片配置');
      const dest = await checked(this.dir(id),'legacy/' + id);
      if (await exists(dest)) return realpath(dest);
      const stage = join(dirname(dest), randomUUID());
      await copyTree(await validSource(p.source), stage);
      await rename(stage, dest);
      return realpath(dest);
    });
  }

  async prepare(id: string, jobId: string): Promise<string> {
    const p = await this.record(id);
    const dir = this.dir(id);
    const task = await checked(dir, 'jobs/' + segment(jobId));
    const work = join(task,'work');
    await mkdir(task, {recursive:true});
    await mkdir(work);
    const job = p.jobs.find(j => j.id === jobId);
    const base = p.versions.find(v => v.id === (job ? job.base : p.selected));
    if (base?.jobId) {
      const parent = await checked(dir,'jobs/' + segment(base.jobId));
      await copyTree(await checked(parent,'work'), work, true);
      if (p.source) await atomicWrite(join(task,'baseline.json'), JSON.stringify(await parentBaseline(dir,p.source,parent)));
    } else if (p.source) {
      await copyTree(await validSource(p.source), work, true);
      await atomicWrite(join(task,'baseline.json'), JSON.stringify(await manifest(work)));
    }
    // 独立素材总是取库内原件，避免上一轮对工作副本的修改替换创作者的输入。
    for (const asset of p.assets) {
      if (!asset.path.startsWith('media/')) continue;
      const dest = await checked(work,asset.path);
      await mkdir(dirname(dest), {recursive:true});
      await copyFile(await checked(dir,asset.path), dest);
    }
    return work;
  }

  async sync(id: string, versionId: string, apply: boolean): Promise<SyncPlan> {
    return serialized(this.dir(id), async () => {
      const p = await this.record(id);
      const v = p.versions.find(v => v.id === versionId);
      if (!p.source || !v?.jobId || p.selected !== versionId) throw Error('只能手动写回已采用的工程版本');
      const task = await checked(this.dir(id), 'jobs/' + segment(v.jobId));
      return syncSource(this.dir(id), p.source, task, apply === true);
    });
  }

  async restore(id: string) {
    return serialized(this.dir(id), async () => {
      const p = await this.record(id);
      if (!p.source) throw Error('此作品没有原工程');
      await restoreSource(this.dir(id), p.source);
    });
  }
}
