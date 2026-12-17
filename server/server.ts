import { realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { ACTOR_HEADER, ANNOTATION_ID_PATTERN } from '../shared/index.ts';
import type { ApiError, Routes } from '../shared/index.ts';
import pkg from '../package.json' with { type: 'json' };
import { annotations, createAnnotation, updateAnnotation } from './annotations.ts';
import { readConfig } from './config.ts';
import { asHttpError, notFound } from './errors.ts';
import { StudioEvents } from './events.ts';
import { serveProjectFile, serveShot, serveWeb } from './files.ts';
import { decodeSegment } from './paths.ts';
import { createTimelineReader, findProject, listProjects, projectDetail } from './projects.ts';
import { readBody, readUpload } from './requests.ts';
import { readAnnotation } from './storage.ts';
import { actorFromHeader, validateEdit, validateStatus } from './validation.ts';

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
  const { status, code, message, details } = asHttpError(error);
  json(res, { error: { code, message, details } } satisfies ApiError, status);
}

export async function createStudioServer(projectsRoot: string, dist = resolve(import.meta.dirname, '../web/dist')) {
  const root = await realpath(projectsRoot);
  const readTimeline = createTimelineReader();
  const events = new StudioEvents();

  async function route(req: IncomingMessage, res: ServerResponse) {
    // URL 构造器会提前消除 ..，因此先拆原始请求目标，再对每段单独解码。
    const [path, search] = (req.url ?? '').split(/\?(.*)/s, 2);
    const query = new URLSearchParams(search);
    const { method } = req;
    if (!path.startsWith('/') || (method !== 'GET' && !path.startsWith('/api/projects/'))) notFound();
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
    if (path === '/api/events') {
      const id = query.get('project');
      if (id !== null) await findProject(root, id);
      return events.subscribe(res, id);
    }
    if (parts[1] !== 'projects' || parts.length < 3) notFound();
    const project = await findProject(root, decodeSegment(parts[2]));
    if (method === 'GET') {
      if (parts.length === 3) return json(res, await projectDetail(project));
      if (parts.length === 4 && parts[3] === 'timeline') return json(res, await readTimeline(project));
      if (parts.length === 5 && parts[3] === 'shots') {
        return serveShot(req, res, project.root, decodeSegment(parts[4]));
      }
    }
    if (parts[3] !== 'annotations') notFound();
    const id = parts.length > 4 ? decodeSegment(parts[4]) : undefined;
    if (id !== undefined && !ANNOTATION_ID_PATTERN.test(id)) notFound();
    if (method === 'GET') {
      if (!id) return json(res, await annotations(project.root, query.getAll('status')));
      if (parts.length === 5) return json(res, await readAnnotation(project.root, id));
      notFound();
    }

    if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT') notFound();
    const actor = actorFromHeader(req.headers[ACTOR_HEADER.toLowerCase()]);
    if (!id) {
      if (method !== 'POST') notFound();
      return json(res, await createAnnotation(project, actor, await readBody(req), events), 201);
    }
    if (method === 'PATCH' && parts.length === 5) {
      const input = await readBody(req);
      validateEdit(input, (await readConfig(project.configFile.path)).duration);
      return json(res, await updateAnnotation(project, id, actor, { kind: 'edit', input }, events));
    }
    if (method === 'POST' && parts.length === 6 && parts[5] === 'status') {
      const input = await readBody(req);
      validateStatus(input);
      return json(res, await updateAnnotation(project, id, actor, { kind: 'status', input }, events));
    }
    if (method === 'PUT' && parts.length === 7 && parts[5] === 'shots') {
      const { duration } = await readConfig(project.configFile.path);
      const input = await readUpload(req, decodeSegment(parts[6]), query, duration);
      const annotation = await updateAnnotation(project, id, actor, { kind: 'shot', input }, events);
      return json(res, {
        annotation, shot: annotation.shots[input.slot]!,
      } satisfies Routes['PUT /api/projects/:id/annotations/:aid/shots/:slot']['res']);
    }
    notFound();
  }

  const server = createServer((req, res) => {
    route(req, res).catch(error => handleError(res, error));
  });
  return Object.assign(server, { events });
}
