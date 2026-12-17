import { realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import type { ApiError, Routes } from '../shared/index.ts';
import pkg from '../package.json' with { type: 'json' };
import { asHttpError, notFound } from './errors.ts';
import { serveProjectFile, serveWeb } from './files.ts';
import { decodeSegment } from './paths.ts';
import { createTimelineReader, findProject, listProjects, projectDetail } from './projects.ts';

function json(res: ServerResponse, data: unknown, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function handleError(res: ServerResponse, error: unknown) {
  if (res.destroyed) return;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const { status, code, message } = asHttpError(error);
  json(res, { error: { code, message } } satisfies ApiError, status);
}

export async function createStudioServer(projectsRoot: string, dist = resolve(import.meta.dirname, '../web/dist')) {
  const root = await realpath(projectsRoot);
  const readTimeline = createTimelineReader();

  async function route(req: IncomingMessage, res: ServerResponse) {
    // URL 构造器会提前消除 ..，因此先拆原始请求目标，再对每段单独解码。
    const path = req.url?.split('?', 1)[0];
    if (req.method !== 'GET' || !path?.startsWith('/')) notFound();
    const parts = path.slice(1).split('/');
    if (parts[0] === 'files') {
      if (parts.length < 3) notFound();
      const [, id, ...file] = parts.map(decodeSegment);
      const project = await findProject(root, id);
      return serveProjectFile(req, res, project.root, file);
    }
    if (parts[0] !== 'api') {
      if (parts.at(-1) === '') parts.pop();
      return serveWeb(req, res, dist, parts.map(decodeSegment));
    }
    if (path === '/api/health') {
      return json(res, { ok: true, version: pkg.version } satisfies Routes['GET /api/health']['res']);
    }
    if (path === '/api/projects') return json(res, await listProjects(root));
    if (parts[1] !== 'projects' || !(parts.length === 3 ||
        (parts.length === 4 && parts[3] === 'timeline'))) notFound();
    const project = await findProject(root, decodeSegment(parts[2]));
    return json(res, parts.length === 3 ? await projectDetail(project) : await readTimeline(project));
  }

  return createServer((req, res) => {
    route(req, res).catch(error => handleError(res, error));
  });
}
