import { execFile } from 'node:child_process';
import { readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { ProjectDetail, ProjectSummary, TimelineData } from '../shared/index.ts';
import { readConfig, readJson } from './config.ts';
import { HttpError, isMissing, notFound } from './errors.ts';
import { resolveFile, validSegment } from './paths.ts';
import { listAnnotations } from './storage.ts';
import { convertTimeline } from './timeline.ts';

const run = promisify(execFile);

export async function gitInfo(root: string): Promise<ProjectDetail['git']> {
  // 避免 status 刷新索引，也不把外层仓库误认为作品仓库。
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_CEILING_DIRECTORIES: dirname(root) };
  const git = async (...args: string[]) => {
    const { stdout } = await run('git', args, { cwd: root, timeout: 3000, windowsHide: true, env });
    return stdout.trim();
  };
  // 失败时也等所有子进程退出，避免 Windows 仍占用作品目录。
  const [head, status, branch] = await Promise.allSettled([
    git('rev-parse', '--short', 'HEAD'), git('status', '--porcelain'),
    git('rev-parse', '--abbrev-ref', 'HEAD'),
  ]);
  if (head.status === 'rejected' || status.status === 'rejected' || branch.status === 'rejected') return;
  return { head: head.value, dirty: status.value.length > 0,
    ...(branch.value !== 'HEAD' && { branch: branch.value }) };
}

export async function findProject(projectsRoot: string, id: string) {
  if (!validSegment(id)) notFound();
  const root = await realpath(join(projectsRoot, id));
  if (dirname(root) !== projectsRoot || basename(root) !== id) notFound();
  const configFile = await resolveFile(root, ['studio', 'studio.json']);
  return { id, root, configFile };
}

export type Project = Awaited<ReturnType<typeof findProject>>;

async function summary(projectsRoot: string, id: string): Promise<ProjectSummary | undefined> {
  const counts = { open: 0, fixed: 0, returned: 0, accepted: 0, dismissed: 0 };
  try {
    const { root, configFile } = await findProject(projectsRoot, id);
    for (const annotation of await listAnnotations(root)) counts[annotation.status]++;
    const { title, kind } = await readConfig(configFile.path);
    return { id, title, kind, counts };
  } catch (error) {
    if (isMissing(error)) return;
    if (error instanceof HttpError) return { id, title: id, counts, configError: error.message };
    throw error;
  }
}

export async function listProjects(root: string): Promise<ProjectSummary[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const ids = entries.filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const projects = await Promise.all(ids.map(id => summary(root, id)));
  return projects.filter(project => project !== undefined);
}

export async function projectDetail(project: Project): Promise<ProjectDetail> {
  const { id, root, configFile } = project;
  const config = await readConfig(configFile.path);
  const git = await gitInfo(root);
  return {
    id, config, rootDir: root.replaceAll('\\', '/'),
    filesBase: `/files/${encodeURIComponent(id)}/`, ...(git && { git }),
  };
}

type FileStamp = Awaited<ReturnType<typeof resolveFile>>;

interface CachedTimeline {
  configFile: FileStamp;
  sources: Map<string, FileStamp>;
  data: TimelineData;
}

function unchanged(a: FileStamp, b: FileStamp): boolean {
  return a.path === b.path && a.mtime === b.mtime && a.size === b.size;
}

export function createTimelineReader() {
  const cache = new Map<string, { value?: CachedTimeline }>();
  async function read({ root, configFile }: Project): Promise<TimelineData> {
    const entry = cache.get(root) ?? {};
    cache.set(root, entry);
    const previous = entry.value;
    if (previous && unchanged(previous.configFile, configFile)) {
      let current = true;
      for (const [path, file] of previous.sources) {
        if (!unchanged(file, await resolveFile(root, path.split('/')))) {
          current = false;
          break;
        }
      }
      if (current) return previous.data;
    }

    const config = await readConfig(configFile.path);
    const { timing, cues } = config.timeline;
    const sources = new Map<string, FileStamp>();
    const inputs = new Map<string, unknown>();
    for (const ref of [timing, cues]) {
      if (!ref || inputs.has(ref.path)) continue;
      const file = await resolveFile(root, ref.path.split('/'));
      sources.set(ref.path, file);
      inputs.set(ref.path, await readJson(file.path, ref.path));
    }
    const data = convertTimeline(config, timing && inputs.get(timing.path), cues && inputs.get(cues.path));
    entry.value = { configFile, sources, data };
    return data;
  }
  return Object.assign(read, { invalidate: (root: string) => cache.delete(root) });
}
