import { realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { ACTOR_HEADER, ANNOTATION_ID_PATTERN, DEV_FRONTEND_PORT } from '../shared/index.ts';
import type { ApiError, Routes } from '../shared/index.ts';
import pkg from '../package.json' with { type: 'json' };
import { annotations, createAnnotation, updateAnnotation } from './annotations.ts';
import { readConfig } from './config.ts';
import { asHttpError, HttpError, notFound } from './errors.ts';
import { StudioEvents } from './events.ts';
import { serveImage, serveProjectFile, serveWeb } from './files.ts';
import { decodeSegment } from './paths.ts';
import { createTimelineReader, findProject, listProjects, projectDetail } from './projects.ts';
import { readBody, readUpload } from './requests.ts';
import { rehearsal, revise } from './rehearsal.ts';
import { readAnnotation } from './storage.ts';
import { actorFromHeader, validateEdit, validateStatus } from './validation.ts';
import { createStillRenderer } from './stills.ts';
import type { StillOptions } from './stills.ts';
import { createWatchers } from './watch.ts';
import type { WatchOptions } from './watch.ts';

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

export async function createStudioServer(
  projectsRoot: string, dist = resolve(import.meta.dirname, '../web/dist'),
  options: { watch?: WatchOptions; stills?: StillOptions } = {},
) {
  const root = await realpath(projectsRoot);
  const readTimeline = createTimelineReader();
  const events = new StudioEvents();
  const watchers = createWatchers(events, readTimeline.invalidate, options.watch);
  const stills = createStillRenderer(watchers.version, options.stills);
  let origin: string;
  let hosts: Set<string>;
  let stopping = false;

  async function route(req: IncomingMessage, res: ServerResponse) {
    const from = req.headers.origin?.toLowerCase();
    if (req.headersDistinct.host?.length !== 1 || !hosts.has(req.headers.host?.toLowerCase() ?? '') ||
        (from !== undefined && (!from.startsWith('http://') || !hosts.has(from.slice(7))))) {
      throw new HttpError(403, 'FORBIDDEN', '只允许从本机工作台访问');
    }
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
      const project = id === null ? undefined : await findProject(root, id);
      if (stopping) return res.end();
      const release = project && await watchers.subscribe(project);
      if (stopping) return res.end();
      return events.subscribe(res, id, release);
    }
    if (parts[1] !== 'projects' || parts.length < 3) notFound();
    const project = await findProject(root, decodeSegment(parts[2]));
    if (parts[3] === 'rehearsal') {
      if (method === 'GET' && (parts.length === 4 || (parts.length === 5 && parts[4] === 'context'))) {
        return json(res, await rehearsal(project, parts[4] === 'context'));
      }
      if (method === 'POST' && parts.length === 5) {
        const actor = actorFromHeader(req.headers[ACTOR_HEADER.toLowerCase()]);
        const result = await revise(project, actor, parts[4], await readBody(req));
        if (result.take) events.publish({type:'rehearsal.delivered', projectId:project.id, rev:result.rev});
        return json(res, result);
      }
      notFound();
    }
    if (method === 'GET') {
      if (parts.length === 3) return json(res, await projectDetail(project));
      if (parts.length === 4 && parts[3] === 'timeline') return json(res, await readTimeline(project));
      if (parts.length === 5 && (parts[3] === 'shots' || parts[3] === 'stills')) {
        return serveImage(req, res, project.root, parts[3], decodeSegment(parts[4]));
      }
    }
    if (method === 'POST' && parts.length === 4 && parts[3] === 'stills') {
      actorFromHeader(req.headers[ACTOR_HEADER.toLowerCase()]);
      return json(res, await stills.render(project, await readBody(req), origin));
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

  const server = createServer({ requireHostHeader: false }, (req, res) => {
    route(req, res).catch(error => handleError(res, error));
  });
  server.on('listening', () => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('工作台需要本机 TCP 端口');
    origin = 'http://127.0.0.1:' + address.port;
    hosts = new Set([address.port, DEV_FRONTEND_PORT].flatMap(port => ['127.0.0.1:' + port, 'localhost:' + port]));
  });
  server.once('close', () => {
    watchers.close();
    void stills.close();
  });
  async function shutdown() {
    stopping = true;
    events.close();
    watchers.close();
    await stills.close();
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeIdleConnections();
    });
  }
  return Object.assign(server, { events, watchers, shutdown });
}
