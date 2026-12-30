import { randomUUID } from 'node:crypto';
import { constants, copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { finite, readConfig } from '../server/config.ts';
import { createTimelineReader } from '../server/projects.ts';
import { atomicWrite, exists, serialized } from '../server/storage.ts';
import { categoryKey, validateCategoryName } from '../shared/categories.ts';
import type { ApprovedSnapshot, Asset, CreateInput, LyricsData, Project, ProjectPatch, RemoveProjectMode, SyncPlan, Track, TrackKind, Version, VersionReviewStatus } from '../shared/desktop.ts';
import { decodeLyricBytes, detectLyricFormat, MAX_LYRICS_BYTES, parseLyrics } from '../shared/lyrics.ts';
import { checked, copyTree, inside, manifest, parentBaseline, restoreSource, segment, syncSource } from './library-files.ts';
import { probe, type MediaInfo } from './media.ts';
import { AGENT_EFFORTS, MODEL_NAME_RE, appendTrack, type AgentId } from '../shared/desktop.ts';

const configPath = 'studio/studio.json';
const projectId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const kinds = ['music','narration','article','idea','linked','video'];
const allowed = new Set<string>([
  'title','brief','tracks','selected','team','autonomy','grants','position','marks','shots','stage',
  'workMode','agentModels','category','pinned',
] satisfies (keyof ProjectPatch)[]);
const RESERVED_WIN_NAME = /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\..*)?$/i;

/** Sanitize a project title into a readable, Windows-safe folder name. */
export function sanitizeFolderName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 64)
    .replace(/[. ]+$/g, '');
  if (!cleaned) return '未命名作品';
  if (RESERVED_WIN_NAME.test(cleaned)) return ('work-' + cleaned).slice(0, 64);
  return cleaned;
}

export type LibraryOptions = {
  legacyRoots?: string[];
  externalWorks?: string[];
};

export function normKey(path: string): string {
  const resolved = resolve(path);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function realOrMissing(path: string) {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return resolve(path);
  }
}

function setCategory(p: Project, value: unknown) {
  if (value === undefined || (typeof value === 'string' && !value.trim())) delete p.category;
  else p.category = validateCategoryName(value);
}

function isProjectShape(value: unknown): value is Project {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return typeof p.id === 'string' && projectId.test(p.id)
    && typeof p.updated === 'number' && Number.isFinite(p.updated)
    && Array.isArray(p.assets) && Array.isArray(p.versions) && Array.isArray(p.jobs);
}

function validateTracks(p: Project, tracks: Track[]) {
  if (!Array.isArray(tracks)) throw Error('音轨设置无效');
  const ids = new Set<string>();
  for (const t of tracks) {
    if (!t || typeof t.id !== 'string' || !t.id.trim() || ids.has(t.id) ||
        !p.assets.some(a => a.id === t.assetId && (a.type === 'audio' || a.type === 'video' && a.hasAudio)) ||
        !['original','voice','music','ambience','effect'].includes(t.kind) || typeof t.muted !== 'boolean' ||
        !finite(t.gain) || t.gain < 0 || t.gain > 2 || !finite(t.start) || t.start < 0) throw Error('音轨设置无效');
    ids.add(t.id);
  }
}

export function appendMainTrack(p: Project, track: Track) {
  p.tracks = appendTrack(p, track);
  if (p.stage === 'approved') p.stage = 'film';
}

// IPC 输入的类型来自窗口，不能允许经由 patch 改写工程地址、制作记录或版本文件。
function applyPatch(p: Project, values: ProjectPatch) {
  if (Object.keys(values).some(key => !allowed.has(key))) throw Error('不能修改作品的保留字段');
  if ('workMode' in values && values.workMode!=='discuss' && values.workMode!=='make') throw Error('请选择讨论或制作');
  if ('agentModels' in values) {
    const models=values.agentModels;
    if (!models || typeof models!=='object'||Array.isArray(models)) throw Error('成员模型设置无效');
    for (const [agent, config] of Object.entries(models)) {
      if (!Object.hasOwn(AGENT_EFFORTS,agent) || !config || typeof config!=='object' || Array.isArray(config) ||
        Object.keys(config).some(key=>key!=='model'&&key!=='effort') ||
        (config.model!==undefined && (typeof config.model!=='string'||(config.model!==''&&!MODEL_NAME_RE.test(config.model)))) ||
        (config.effort!==undefined && !AGENT_EFFORTS[agent as AgentId].includes(config.effort))) {
        throw Error('成员模型或思考等级无效');
      }
    }
  }
  const prevStage = p.stage;
  const prevSelected = p.selected;
  const deliveryChanged = ('selected' in values && values.selected !== prevSelected) ||
    ('tracks' in values && !isDeepStrictEqual(values.tracks, p.tracks)) ||
    ('shots' in values && !isDeepStrictEqual(values.shots, p.shots));
  if (values.selected && values.selected !== prevSelected) {
    const next = p.versions.find(v => v.id === values.selected);
    if (next) {
      // 先恢复该版本，随后应用窗口本次显式提交的分镜与混音，包括清空操作。
      p.tracks = next.tracks ?? p.tracks;
      p.shots = next.shots ?? [];
      next.reviewStatus = 'reviewed';
      next.reviewedAt = Date.now();
    }
  }
  Object.assign(p, values);
  if (values.stage === undefined) p.stage = prevStage === 'approved' && deliveryChanged ? 'film' : prevStage;
  if ('category' in values) setCategory(p, values.category);
  if ('pinned' in values) {
    if (typeof values.pinned !== 'boolean') throw Error('作品置顶设置无效');
    if (values.pinned) p.pinned = true;
    else delete p.pinned;
  }
  if (typeof p.title !== 'string' || !p.title.trim() || typeof p.brief !== 'string') throw Error('作品名称或创意无效');
  const selected = p.versions.find(v => v.id === p.selected);
  if (values.stage === 'approved' && !selected) throw Error('请先采用一个版本再定稿');
  if (p.selected !== undefined && !selected) throw Error('找不到所选版本');
  if (!finite(p.position) || p.position < 0 || !['ask','key','auto'].includes(p.autonomy) ||
      !['idea','sample','film','approved'].includes(p.stage)) throw Error('作品设置无效');
  if (!Array.isArray(p.team) || !p.team.every(t => ['codex','claude','agy'].includes(t.agent) && typeof t.role === 'string') ||
      !Array.isArray(p.grants) || !p.grants.every(g => typeof g.service === 'string' && g.service.trim() &&
        typeof g.category === 'string' && g.category.trim())) throw Error('团队成员或服务授权无效');
  validateTracks(p, p.tracks);
  if (!Array.isArray(p.shots) || !p.shots.every(s => typeof s.title === 'string' && finite(s.start) &&
      finite(s.end) && s.start >= 0 && s.end > s.start) || !Array.isArray(p.marks) ||
      !p.marks.every(m => typeof m.text === 'string' && finite(m.time) && m.time >= 0)) throw Error('分镜或批注无效');
  if (values.stage === 'approved' && selected) {
    const approvedSnapshot: ApprovedSnapshot = {
      versionId: selected.id, versionLabel: selected.label, approvedAt: Date.now(),
      tracks: structuredClone(p.tracks), shots: structuredClone(p.shots),
    };
    Object.assign(p, {approvedSnapshot});
  }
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

async function readLyricsSource(sourceFile: string) {
  if (typeof sourceFile !== 'string' || !isAbsolute(sourceFile)) throw Error('请选择本机歌词文件');
  const info = await lstat(sourceFile);
  if (!info.isFile()) throw Error('歌词必须是普通文件，不支持文件夹或符号链接');
  const format = detectLyricFormat(sourceFile);
  if (info.size > MAX_LYRICS_BYTES) throw Error('歌词文件不能超过 2 MB');
  const bytes = await readFile(sourceFile);
  if (bytes.length > MAX_LYRICS_BYTES) throw Error('歌词文件不能超过 2 MB');
  return { bytes, format };
}

// 选择时仅预检。落盘时重新校验，并保存本次解析的同一份字节，保留原编码。
export async function readLyricsFile(sourceFile: string) {
  const { bytes, format } = await readLyricsSource(sourceFile);
  return { bytes, parsed: parseLyrics(decodeLyricBytes(bytes), format) };
}

async function importLyricsFile(dir: string, sourceFile: string): Promise<LyricsData> {
  const { bytes, parsed } = await readLyricsFile(sourceFile);
  const name = basename(sourceFile);
  const path = 'media/' + randomUUID() + name.slice(name.lastIndexOf('.')).toLowerCase();
  const dest = await checked(dir, path);
  await mkdir(dirname(dest), { recursive: true });
  await atomicWrite(dest, bytes);
  return { name, path, ...parsed };
}

export async function copyLyricsToWorkDir(dir: string, work: string, lyrics?: LyricsData) {
  if (!lyrics?.path?.startsWith('media/')) return;
  const { bytes } = await readLyricsSource(await checked(dir, lyrics.path));
  const dest = await checked(work, lyrics.path);
  await mkdir(dirname(dest), { recursive: true });
  await atomicWrite(dest, bytes);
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
    selected.shots = structuredClone(p.shots);
    selected.tracks = structuredClone(p.tracks);
  }
}

/** 每个作品的 project.json 同时是索引项与草稿。支持默认库、历史兼容库与自定义外部目录。 */
export class Library {
  root: string;
  private legacyRoots: string[];
  private externalWorks: string[];
  private dirs = new Map<string, string>();

  constructor(root: string, options: LibraryOptions = {}) {
    this.root = resolve(root);
    this.legacyRoots = (options.legacyRoots ?? []).map(p => resolve(p));
    this.externalWorks = (options.externalWorks ?? []).map(p => resolve(p));
  }

  setWorksRoot(root: string) {
    this.root = resolve(root);
  }

  setLegacyRoots(dirs: string[]) {
    this.legacyRoots = dirs.map(p => resolve(p));
  }

  setExternalWorks(dirs: string[]) {
    this.externalWorks = dirs.map(p => resolve(p));
  }

  private registered(dir: string) {
    const key = normKey(dir);
    return this.externalWorks.some(path => normKey(path) === key);
  }

  private async locationInfo(dir: string) {
    const realDir = await realpath(dir);
    const roots = await Promise.all([this.root, ...this.legacyRoots].map(realOrMissing));
    const inManagedRoot = roots.some(root => inside(root, realDir));
    return { realDir, roots, inManagedRoot };
  }

  dir(id: string) {
    if (!projectId.test(id)) throw Error('无效的作品编号');
    return this.dirs.get(id) ?? join(this.root, id);
  }

  private async candidateDirs(): Promise<string[]> {
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (dir: string) => {
      const resolved = resolve(dir);
      const key = normKey(resolved);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(resolved);
    };
    const roots = [this.root, ...this.legacyRoots];
    for (const root of roots) {
      try {
        if (!await exists(root)) continue;
        const entries = await readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) push(join(root, entry.name));
        }
      } catch (error) {
        console.warn('无法访问作品目录', root, error);
      }
    }
    for (const ext of this.externalWorks) {
      push(ext);
    }
    return out;
  }

  private async scanIndex(): Promise<Map<string, { project: Project; dir: string }>> {
    const byId = new Map<string, { project: Project; dir: string }>();
    for (const candidate of await this.candidateDirs()) {
      try {
        const dirInfo = await lstat(candidate).catch(e => {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw e;
        });
        if (!dirInfo?.isDirectory()) continue;
        const meta = await checked(candidate, 'project.json');
        const metaInfo = await lstat(meta).catch(e => {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw e;
        });
        if (!metaInfo?.isFile()) continue;
        const raw: unknown = JSON.parse(await readFile(meta, 'utf8'));
        if (!isProjectShape(raw)) continue;
        const prev = byId.get(raw.id);
        if (prev) {
          if (prev.project.updated > raw.updated) continue;
          if (prev.project.updated === raw.updated && normKey(prev.dir) <= normKey(candidate)) continue;
        }
        byId.set(raw.id, { project: raw, dir: candidate });
      } catch (error) {
        console.warn('无法读取作品', candidate, error);
      }
    }
    for (const [id, item] of byId) {
      this.dirs.set(id, item.dir);
    }
    return byId;
  }

  private async locateDir(id: string): Promise<string> {
    if (!projectId.test(id)) throw Error('无效的作品编号');
    const byId = await this.scanIndex();
    const hit = byId.get(id);
    if (hit) return hit.dir;
    const fallback = this.dirs.get(id) ?? join(this.root, id);
    return fallback;
  }

  async list(): Promise<Project[]> {
    try {
      await mkdir(this.root, { recursive: true });
    } catch (error) {
      console.warn('无法创建默认作品目录', this.root, error);
    }
    const byId = await this.scanIndex();
    const results: Project[] = [];
    for (const { project, dir } of byId.values()) {
      try {
        snapshotSelected(project);
        results.push(await this.status(project, dir));
      } catch (error) {
        console.warn('无法读取作品', dir, error);
      }
    }
    return results.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updated - a.updated);
  }

  private async record(id: string): Promise<{ project: Project; dir: string }> {
    const dir = await this.locateDir(id);
    const project = await this.readProject(id, dir);
    snapshotSelected(project);
    return { project, dir };
  }

  private async readProject(id: string, dir: string) {
    if (!(await lstat(dir)).isDirectory()) throw Error('作品目录无效或为符号链接');
    const path = await checked(dir, 'project.json');
    const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!isProjectShape(raw) || raw.id !== id) throw Error('作品编号不一致');
    return raw;
  }

  private async status(p: Project, dir: string): Promise<Project> {
    const missing: string[] = [];
    const refs = new Set([...p.assets, ...p.versions].map(a => a.path));
    if (p.lyrics?.path) refs.add(p.lyrics.path);
    if (p.legacy) refs.add('source/' + configPath);
    if (p.live) refs.add('source/' + p.live);
    const disconnected = p.source && !await validSource(p.source).catch(() => false);
    if (p.source && disconnected) missing.push(p.source);
    for (const ref of refs) {
      if (disconnected && ref.startsWith('source/')) continue;
      try {
        const path = ref.startsWith('source/') && p.source
          ? await checked(p.source, ref.slice(7)) : await checked(dir, ref);
        if (!(await lstat(path)).isFile()) missing.push(ref);
      } catch { missing.push(ref); }
    }
    if (missing.length) p.missing = missing;
    else delete p.missing;
    p.location = dir;
    if (this.registered(dir) && !(await this.locationInfo(dir)).inManagedRoot) p.external = true;
    else delete p.external;
    return p;
  }

  async get(id: string): Promise<Project> {
    const { project, dir } = await this.record(id);
    return this.status(project, dir);
  }

  private async writeProject(p: Project, dir: string) {
    delete p.missing;
    delete p.location;
    delete p.external;
    await atomicWrite(join(dir, 'project.json'), JSON.stringify(p, null, 2));
  }

  private async save(p: Project, dir: string) {
    snapshotSelected(p);
    await this.writeProject(p, dir);
    return this.status(p, dir);
  }

  private async validParent(saveDir: string) {
    if (!isAbsolute(saveDir)) throw Error('请选择有效的本机保存目录');
    const target = resolve(saveDir);
    await mkdir(target, { recursive: true });
    const real = await realpath(target);
    if (!(await lstat(real)).isDirectory()) throw Error('保存位置不是文件夹');
    return real;
  }

  private async reserveProjectDir(parent: string, titleHint: string): Promise<string> {
    const base = sanitizeFolderName(titleHint);
    for (let i = 1; i <= 500; i++) {
      const name = i === 1 ? base : `${base}-${i}`;
      const candidate = join(parent, name);
      try {
        await mkdir(candidate);
        return candidate;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
    }
    throw Error('目标目录下同名作品过多，请更换保存位置或作品名称');
  }

  private async folder(file: string, targetDir?: string) {
    if (!isAbsolute(file)) throw Error('请选择原工程文件夹');
    const source = await validSource(await realpath(file));
    const library = await realpath(this.root);
    if (inside(source, library) || inside(library, source)) throw Error('原工程和作品库不能互相包含');
    if (targetDir) {
      const realTarget = await realpath(targetDir);
      if (inside(source, realTarget) || inside(realTarget, source)) throw Error('原工程和作品目录不能互相包含');
    }
    return source;
  }

  async create(input: CreateInput): Promise<Project> {
    const { kind, file, saveDir, lyricsFile } = input;
    if (!kinds.includes(kind)) throw Error('不支持的作品类型');
    if (lyricsFile !== undefined && kind !== 'music') throw Error('仅歌曲 MV 支持创建时导入歌词');
    if (!file && !['idea','article'].includes(kind)) throw Error('请选择素材或工程目录');
    const now = Date.now();
    const p: Project = {id:randomUUID(), title:input.title.trim(), kind, brief:input.brief ?? '',
      created:now, updated:now, stage:'idea', assets:[], versions:[], tracks:[], jobs:[], marks:[], position:0,
      shots:[], team:[{agent:'codex',role:'主创'}], grants:[], autonomy:'key'};
    setCategory(p, input.category);
    const parent = saveDir ? await this.validParent(saveDir) : await this.validParent(this.root);
    const titleHint = p.title || (kind === 'linked' && file ? basename(file) : file ? basename(file, extname(file)) : p.brief.trim().split(/[。\n！？]/)[0]);
    const dir = await this.reserveProjectDir(parent, titleHint);
    this.dirs.set(p.id, dir);
    try {
      if (kind === 'linked' && file) {
        const source = await this.folder(file, dir);
        if (input.copy) {
          await copyTree(source, join(dir, 'source'));
          p.source = await realpath(join(dir, 'source'));
        } else p.source = source;
        await readLegacy(p, p.source);
      } else if (file) {
        const {asset, info} = await importFile(dir, file);
        p.assets.push(asset);
        if (kind === 'video' && asset.type !== 'video') throw Error('请选择视频文件');
        if ((kind === 'music' || kind === 'narration') && asset.type !== 'audio') throw Error('请选择录音或歌曲');
        if (asset.type === 'video') p.selected = video(p, asset, asset.name, info).id;
        if (asset.type === 'audio') p.tracks.push(track(asset, 'original'));
        p.title ||= basename(file, extname(file));
      }
      if (lyricsFile !== undefined) p.lyrics = await importLyricsFile(dir, lyricsFile);
      applyPatch(p, {});
      return await this.save(p, dir);
    } catch (error) {
      this.dirs.delete(p.id);
      // dir 由排他 mkdir 为本次导入创建，只移除未发布的本次副本。
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  async update(id: string, fn: (p: Project, dir: string) => void | Promise<void>): Promise<Project> {
    if (!projectId.test(id)) throw Error('无效的作品编号');
    return serialized('library-project:' + id, async () => {
      const { project: p, dir } = await this.record(id);
      await fn(p, dir);
      p.updated = Math.max(Date.now(), p.updated + 1);
      return this.save(p, dir);
    });
  }

  async patch(id: string, values: ProjectPatch) {
    const keys = Object.keys(values);
    if (keys.length === 1 && keys[0] === 'pinned') {
      // 置顶只整理作品库，保留锁内读到的最后编辑时间。
      return serialized('library-project:' + id, async () => {
        const { project: p, dir } = await this.record(id);
        applyPatch(p, values);
        return this.save(p, dir);
      });
    }
    return this.update(id, p => applyPatch(p, values));
  }

  reviewVersions(id: string, versionIds: string[], status: VersionReviewStatus): Promise<Project> {
    return this.update(id, p => {
      if (!['pending','reviewed','rejected'].includes(status)) throw Error('版本审阅状态无效');
      if (!Array.isArray(versionIds) || !versionIds.length) throw Error('请选择要审阅的版本');
      const ids = new Set(versionIds);
      const versions = new Map(p.versions.map(v => [v.id,v]));
      const targets = Array.from(ids, key => {
        if (typeof key !== 'string' || !key.trim()) throw Error('版本编号无效');
        const version = versions.get(key);
        if (!version) throw Error('找不到所选版本');
        return version;
      });
      if (status === 'rejected' && p.selected && ids.has(p.selected)) {
        throw Error('不能直接退回当前已采用的主版，请先采用其他版本');
      }
      const reviewedAt = Date.now();
      for (const version of targets) {
        version.reviewStatus = status;
        version.reviewedAt = reviewedAt;
      }
    });
  }

  updateVersionTracks(id: string, versionId: string, tracks: Track[]): Promise<Project> {
    return this.update(id, p => {
      const version = p.versions.find(v => v.id === versionId);
      if (!version) throw Error('找不到所选版本');
      validateTracks(p, tracks);
      if (versionId === p.selected) {
        if (p.stage === 'approved' && !isDeepStrictEqual(p.tracks, tracks)) p.stage = 'film';
        p.tracks = structuredClone(tracks);
      } else {
        version.tracks = structuredClone(tracks);
      }
    });
  }

  restoreApproved(id: string): Promise<Project> {
    return this.update(id, async (p, dir) => {
      const snap = p.approvedSnapshot;
      if (!snap) throw Error('当前作品尚未保存定稿快照');
      const version = p.versions.find(v => v.id === snap.versionId);
      if (!version || !snap.tracks.every(t => p.assets.some(a => a.id === t.assetId))) {
        throw Error('定稿快照对应的版本或音频素材已不存在，无法恢复');
      }
      validateTracks(p, snap.tracks);
      const refs = new Set<string>([version.path]);
      for (const track of snap.tracks) {
        const asset = p.assets.find(a => a.id === track.assetId);
        if (asset) refs.add(asset.path);
      }
      for (const ref of refs) {
        try {
          const full = ref.startsWith('source/') && p.source
            ? await checked(p.source, ref.slice(7)) : await checked(dir, ref);
          if (!(await lstat(full)).isFile()) throw Error('missing');
        } catch {
          throw Error('定稿快照对应的视频或音频文件已缺失，无法恢复');
        }
      }
      p.selected = snap.versionId;
      p.tracks = structuredClone(snap.tracks);
      p.shots = structuredClone(snap.shots);
      p.stage = 'approved';
      version.reviewStatus = 'reviewed';
      version.reviewedAt = Date.now();
      // save 中的 snapshotSelected 会把恢复后的混音与分镜同步回该版本。
    });
  }

  async renameCategory(from: string, to: string): Promise<number> {
    return this.changeCategory(from, validateCategoryName(to));
  }

  async clearCategory(name: string): Promise<number> {
    return this.changeCategory(name);
  }

  private async changeCategory(name: string, next?: string) {
    const key = categoryKey(name);
    const matches = (p: Project) => typeof p.category === 'string' && categoryKey(p.category) === key;
    let count = 0;
    for (const [id, { project, dir }] of await this.scanIndex()) {
      if (!matches(project)) continue;
      await serialized('library-project:' + id, async () => {
        // 在锁内重读，保留并发保存的草稿和原有排序时间。
        const current = await this.readProject(id, dir);
        if (!matches(current)) return;
        if (next === undefined) delete current.category;
        else current.category = next;
        await this.writeProject(current, dir);
        count++;
      });
    }
    return count;
  }

  async remove(
    id: string, mode: RemoveProjectMode = 'trash', trashDir?: (dir: string) => Promise<void>,
  ): Promise<{ dir: string; wasExternal: boolean }> {
    if (typeof id !== 'string' || !projectId.test(id)) throw Error('无效的作品编号');
    return serialized('library-project:' + id, async () => {
      if (mode !== 'trash' && mode !== 'unlink') throw Error('无效的作品移除方式');
      const { project, dir } = await this.record(id);
      const original = await lstat(dir, { bigint: true });
      if (!original.isDirectory()) throw Error('作品目录无效或为符号链接');
      const { realDir, roots, inManagedRoot } = await this.locationInfo(dir);
      if (dirname(realDir) === realDir || roots.some(root => inside(realDir, root))) {
        throw Error('不能移除作品库根目录或其上级目录');
      }
      const wasExternal = this.registered(dir);
      if (mode === 'unlink') {
        if (inManagedRoot || !wasExternal) throw Error('默认作品库内的作品无法仅取消登记，请移入回收站');
      } else {
        if (!inManagedRoot && !wasExternal) throw Error('作品目录未登记，请刷新作品库后重试');
        if (!trashDir) throw Error('未提供回收站操作，无法移除作品');
        if (project.source) {
          // 复制导入的 source 是工作区副本。关联的原工程必须独立于待回收目录。
          const source = await realOrMissing(project.source);
          const copy = normKey(source) === normKey(join(realDir, 'source'));
          if (!copy && (inside(realDir, source) || inside(source, realDir) || inside(dir, project.source))) {
            throw Error('作品目录与原工程重叠，无法安全移入回收站');
          }
        }
        const waits = [150, 300, 500];
        for (let attempt = 0; ; attempt++) {
          // 退避期间路径可能被替换，不能把新出现的同名目录当成原作品。
          const target = await lstat(dir, { bigint: true });
          if (!target.isDirectory() || target.dev !== original.dev || target.ino !== original.ino ||
              normKey(await realpath(dir)) !== normKey(realDir)) {
            throw Error('作品目录已更改或为符号链接，请刷新作品库后重试');
          }
          try {
            await trashDir(dir);
            break;
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw error;
            if (attempt >= waits.length) throw Error('作品目录正被其他程序占用，请关闭相关窗口后重试');
            await delay(waits[attempt]);
          }
        }
      }
      this.dirs.delete(id);
      return { dir, wasExternal };
    });
  }

  // 已交办的任务可能还要复制交办时的原件，更换和移除只改变当前工程引用。
  async setLyrics(id: string, sourceFile: string): Promise<Project> {
    return this.update(id, async (p, dir) => {
      if (p.kind !== 'music' && !p.lyrics) throw Error('仅歌曲 MV 支持导入歌词');
      p.lyrics = await importLyricsFile(dir, sourceFile);
    });
  }

  async clearLyrics(id: string): Promise<Project> {
    return this.update(id, p => { delete p.lyrics; });
  }

  async addAsset(
    id: string, source: string, targetVersionId?: string, targetRole?: 'master' | 'candidate',
  ): Promise<Asset> {
    if (targetRole !== undefined && targetRole !== 'master' && targetRole !== 'candidate') {
      throw Error('导入目标角色无效');
    }
    const { project, dir } = await this.record(id);
    if (targetVersionId !== undefined && !project.versions.some(v => v.id === targetVersionId)) {
      throw Error('找不到所选版本');
    }
    const candidateIntent = targetRole !== undefined
      ? targetRole === 'candidate'
      : targetVersionId !== undefined && targetVersionId !== project.selected;
    if (candidateIntent && targetVersionId === project.selected) {
      throw Error('该版本已切换为当前主版，请重新确认后再导入音频');
    }
    if (targetRole === 'master' && targetVersionId !== undefined && targetVersionId !== project.selected) {
      throw Error('主版已切换，请重新确认后再导入音频');
    }
    const { asset } = await importFile(dir, source);
    let committed = false;
    try {
      await serialized('library-project:' + id, async () => {
        const { project: p, dir: curDir } = await this.record(id);
        if (candidateIntent) {
          if (targetVersionId === p.selected) {
            throw Error('该版本已切换为当前主版，请重新确认后再导入音频');
          }
          const target = p.versions.find(v => v.id === targetVersionId);
          if (!target) throw Error('找不到所选版本');
          p.assets.push(asset);
          if (asset.type === 'audio') {
            const base = target.tracks ?? p.tracks;
            target.tracks = appendTrack({ ...p, selected: target.id, tracks: base }, track(asset, 'music'));
          }
        } else {
          if (targetVersionId !== undefined && targetVersionId !== p.selected) {
            throw Error('主版已切换，请重新确认后再导入音频');
          }
          p.assets.push(asset);
          if (asset.type === 'audio') appendMainTrack(p, track(asset, 'music'));
        }
        p.updated = Math.max(Date.now(), p.updated + 1);
        snapshotSelected(p);
        await this.writeProject(p, curDir);
        committed = true;
      });
      return asset;
    } catch (error) {
      if (!committed) await rm(await checked(dir, asset.path), { force: true }).catch(() => {});
      throw error;
    }
  }

  async relink(id: string, dir: string) {
    return this.update(id, async p => {
      const workDir = await this.locateDir(id);
      if (!p.source || inside(await realpath(workDir), p.source)) throw Error('仅关联的工程可以重新定位');
      const source = await this.folder(dir, workDir);
      const config = await readConfig(await checked(source, configPath));
      const paths = new Set(config.previews.map(v => v.type === 'live' ? v.page : v.path));
      if (config.audio) paths.add(config.audio.path);
      const refs = p.assets.filter(a => a.path.startsWith('source/')).map(a => a.path.slice(7));
      if (p.live) refs.push(p.live);
      if (refs.some(ref => !paths.has(ref))) throw Error('所选工程的素材与原工程不一致，请核对后重新定位');
      p.source = source;
    });
  }

  async resolve(id: string, ref: string) {
    const { project: p, dir } = await this.record(id);
    let file: string;
    if (ref.startsWith('source/')) {
      if (!p.source || !p.assets.some(a => a.path === ref)) throw Error('未登记的工程素材');
      file = await checked(await validSource(p.source), ref.slice(7));
    } else {
      if (!/^(?:media|jobs|discussions\/attachments)\//.test(ref)) throw Error('未登记的作品文件');
      file = await checked(dir, ref);
    }
    if (!(await lstat(file)).isFile()) throw Error('找不到媒体文件');
    return file;
  }

  async legacyDir(id: string) {
    if (!projectId.test(id)) throw Error('无效的作品编号');
    return serialized('library-project:' + id, async () => {
      const { project: p, dir } = await this.record(id);
      if (!p.legacy || !p.source) throw Error('此作品没有兼容审片配置');
      const dest = await checked(dir, 'legacy/' + id);
      if (await exists(dest)) return realpath(dest);
      const stage = join(dirname(dest), randomUUID());
      await copyTree(await validSource(p.source), stage);
      await rename(stage, dest);
      return realpath(dest);
    });
  }

  async prepare(id: string, jobId: string, handoff?: Pick<Version, 'jobId'>, snapshot?: Pick<Project, 'lyrics'>): Promise<string> {
    const { project: p, dir } = await this.record(id);
    const task = await checked(dir, 'jobs/' + segment(jobId));
    const work = join(task, 'work');
    await mkdir(task, { recursive: true });
    await mkdir(work);
    const job = p.jobs.find(j => j.id === jobId);
    // 剧组只传递已完成步骤的工作副本。传空对象表示交办时尚无版本，不能跟随之后的改选。
    const base = handoff ?? p.versions.find(v => v.id === (job ? job.base : p.selected));
    if (base?.jobId) {
      const parent = await checked(dir, 'jobs/' + segment(base.jobId));
      await copyTree(await checked(parent, 'work'), work, true);
      if (p.source) await atomicWrite(join(task, 'baseline.json'), JSON.stringify(await parentBaseline(dir, p.source, parent)));
    } else if (p.source) {
      await copyTree(await validSource(p.source), work, true);
      await atomicWrite(join(task, 'baseline.json'), JSON.stringify(await manifest(work)));
    }
    // 独立素材总是取库内原件，避免上一轮对工作副本的修改替换创作者的输入。
    for (const asset of p.assets) {
      if (!asset.path.startsWith('media/')) continue;
      const dest = await checked(work, asset.path);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(await checked(dir, asset.path), dest);
    }
    await copyLyricsToWorkDir(dir, work, (snapshot ?? p).lyrics);
    return work;
  }

  async sync(id: string, versionId: string, apply: boolean): Promise<SyncPlan> {
    if (!projectId.test(id)) throw Error('无效的作品编号');
    return serialized('library-project:' + id, async () => {
      const { project: p, dir } = await this.record(id);
      const v = p.versions.find(v => v.id === versionId);
      if (!p.source || !v?.jobId || p.selected !== versionId) throw Error('只能手动写回已采用的工程版本');
      const task = await checked(dir, 'jobs/' + segment(v.jobId));
      return syncSource(dir, p.source, task, apply === true);
    });
  }

  async restore(id: string) {
    if (!projectId.test(id)) throw Error('无效的作品编号');
    return serialized('library-project:' + id, async () => {
      const { project: p, dir } = await this.record(id);
      if (!p.source) throw Error('此作品没有原工程');
      await restoreSource(dir, p.source);
    });
  }
}
