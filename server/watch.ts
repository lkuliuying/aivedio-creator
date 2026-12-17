import { watch } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readConfig } from './config.ts';
import type { StudioEvents } from './events.ts';
import { gitInfo } from './projects.ts';
import type { Project } from './projects.ts';

export interface WatchOptions {
  start?: (root: string, change: (file: string | null) => void) => {
    on(event: 'error', listener: (error: Error) => void): unknown;
    close(): void;
  };
  stopMs?: number;
  retryMs?: number;
  batchMs?: number;
}

const excluded = /^(studio|\.git|node_modules|out|build|versions)(\/|$)/;
const gitFiles = new Set(['.git/head', '.git/index', '.git/logs/head']);
const config = 'studio/studio.json';

async function sources(project: Project) {
  try {
    const { timing, cues } = (await readConfig(project.configFile.path)).timeline;
    return new Set([timing, cues].map(ref => ref?.path.toLowerCase()));
  } catch {
    // 配置写到一半时仍监听 studio.json，修好后重新读取。
    return new Set<string>();
  }
}

export function createWatchers(events: StudioEvents, invalidate: (root: string) => void, options: WatchOptions = {}) {
  const start: NonNullable<WatchOptions['start']> = options.start ??
    ((root, change) => watch(root, { recursive: true }, (_, file) => change(file)));
  const active = new Map<string, ReturnType<typeof monitor>>();
  let generation = 0;

  function monitor(project: Project) {
    const { id: projectId, root } = project;
    let subscribers = 0;
    let closed = false;
    let watcher: ReturnType<typeof start> | undefined;
    let stop: NodeJS.Timeout | undefined;
    let retry: NodeJS.Timeout | undefined;
    let batch: NodeJS.Timeout | undefined;
    let pending = new Set<string | null>();
    let version = 0;
    let session = ++generation;
    let known = new Set<string | undefined>();
    function refreshSources() {
      return sources(project).then(paths => known = paths);
    }
    let timeline = refreshSources();
    let git = gitInfo(root);
    const ready = Promise.all([timeline, git]);

    async function flush(files: Set<string | null>) {
      const changes = [...files].map(path => [path, path?.toLowerCase()] as const);
      const configChanged = changes.some(([, name]) => name === config);
      const previous = await timeline;
      if (configChanged || files.has(null)) timeline = refreshSources();
      const current = await timeline;
      if (closed) return;
      let refresh = configChanged;
      let checkGit = false;
      const candidates: string[] = [];
      for (const [path, name] of changes) {
        if (!name || !path || name === config) continue;
        if (gitFiles.has(name)) checkGit = true;
        if (previous.has(name) || current.has(name)) refresh = true;
        else if (excluded.test(name)) continue;
        candidates.push(path);
      }
      // Windows 创建文件时还会上报它的父目录。保留已删除的文件路径。
      const dirs = await Promise.all(candidates.map(path =>
        stat(join(root, path)).then(info => info.isDirectory(), () => false)));
      const paths = candidates.filter((_, index) => !dirs[index]);
      if (closed) return;
      if (refresh || files.has(null)) invalidate(root);
      if (refresh) {
        version++;
        events.publish({ type: 'project.config_changed', projectId });
      }
      if (paths.length || files.has(null)) {
        version++;
        events.publish({ type: 'project.files_changed', projectId, paths: files.has(null) ? [] : paths });
        checkGit = true;
      }
      if (checkGit) {
        const last = git;
        git = last.then(async before => {
          if (closed) return;
          const after = await gitInfo(root);
          if (!closed && !isDeepStrictEqual(before, after)) {
            events.publish({ type: 'project.git_changed', projectId, git: after });
          }
          return after;
        });
      }
    }

    let flushing = Promise.resolve();
    function change(file: string | null) {
      if (closed) return;
      pending.add(file ? file.replaceAll('\\', '/') : null);
      batch ??= setTimeout(() => {
        batch = undefined;
        const files = pending;
        pending = new Set();
        flushing = flushing.then(() => flush(files)).catch(error => console.warn('处理文件变化失败', error));
      }, options.batchMs ?? 300);
    }

    function failed(error: unknown) {
      if (closed || retry) return;
      console.warn(`作品 ${projectId} 文件监听失败，将重建`, error);
      watcher?.close();
      watcher = undefined;
      retry = setTimeout(() => {
        retry = undefined;
        session = ++generation;
        timeline = refreshSources();
        open();
      }, options.retryMs ?? 2000);
    }

    function open() {
      try {
        watcher = start(root, change);
        watcher.on('error', failed);
      } catch (error) {
        failed(error);
      }
    }

    function close() {
      closed = true;
      clearTimeout(stop);
      clearTimeout(batch);
      clearTimeout(retry);
      watcher?.close();
      active.delete(projectId);
    }

    open();
    return {
      close,
      // 重新订阅或监听重建后，不能复用上一次监听期间加载的页面。
      async version() {
        await flushing;
        if (!watcher || closed) return;
        for (const file of pending) {
          const name = file?.toLowerCase();
          if (!name || name === config || known.has(name) || !excluded.test(name)) return;
        }
        return `${session}:${version}`;
      },
      async acquire() {
        clearTimeout(stop);
        subscribers++;
        await ready;
        return () => {
          if (!closed && --subscribers === 0) stop = setTimeout(close, options.stopMs ?? 5000);
        };
      },
    };
  }

  return {
    subscribe(project: Project) {
      const item = active.get(project.id) ?? monitor(project);
      active.set(project.id, item);
      return item.acquire();
    },
    version: (id: string) => active.get(id)?.version(),
    close() {
      for (const item of active.values()) item.close();
    },
  };
}
