import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cp, mkdtemp, realpath, rm } from 'node:fs/promises';
import { get } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ACTOR_HEADER } from '../shared/index.ts';
import type { StudioEvent } from '../shared/index.ts';
import type { Browser } from './chrome.ts';
import { createStudioServer } from './server.ts';
import type { StillOptions } from './stills.ts';
import { listenForTest } from './test-port.ts';
import type { WatchOptions } from './watch.ts';

export const project = 'demo-project';
export const base = '/api/projects/' + project;
export const fixture = resolve(import.meta.dirname, '../fixtures', project);

export async function until(condition: () => boolean, label = '等待条件') {
  const end = Date.now() + 8000;
  while (!condition()) {
    if (Date.now() > end) assert.fail(label + '超时');
    await delay(10);
  }
}

export async function setup(t: TestContext, stills: StillOptions = {}, watch?: WatchOptions) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-p2-')));
  const dir = join(root, project);
  const config = join(dir, 'studio/studio.json');
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const mock = {
    launches: 0, closes: 0, png: Buffer.from('png'), jpeg: Buffer.from('jpg'),
    ready: true, error: '', frame: async () => {}, close: async () => {},
  };
  async function launchBrowser(): Promise<Browser> {
    mock.launches++;
    return {
      async send(method, params = {}) {
        calls.push({ method, params });
        if (method === 'Runtime.evaluate') {
          const expression = String(params.expression);
          if (expression.includes('__ready')) return { result: { value: { ready: mock.ready, error: mock.error } } };
          if (expression.includes('renderFrame')) await mock.frame();
        }
        if (method === 'Page.captureScreenshot') {
          return { data: (params.format === 'png' ? mock.png : mock.jpeg).toString('base64') };
        }
        return {};
      },
      subscribe() { return () => {}; },
      async close() { mock.closes++; await mock.close(); },
    };
  }
  await cp(fixture, dir, { recursive: true });
  const server = await createStudioServer(root, join(root, 'dist'), { stills: { launchBrowser, ...stills }, watch });
  t.after(async () => {
    await server.shutdown();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const port = await listenForTest(server);
  const origin = 'http://127.0.0.1:' + port;
  function post(path: string, body: unknown, actor = 'user') {
    return fetch(origin + path, {
      method: 'POST', headers: { [ACTOR_HEADER]: actor, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  function render(body: unknown) { return post(base + '/stills', body, 'ai:test'); }
  async function subscribe(all = false) {
    const req = get(origin + '/api/events' + (all ? '' : '?project=' + project));
    const [res] = await once(req, 'response') as [IncomingMessage];
    assert.equal(res.statusCode, 200);
    const events: StudioEvent[] = [];
    const lines = createInterface({ input: res });
    lines.on('line', line => {
      if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
    });
    await until(() => events.length > 0, 'SSE 首包');
    assert.equal(events.shift()?.type, 'hello');
    return { events, close: () => res.destroy() };
  }
  return { server, root, dir, config, origin, port, calls, mock, post, render, subscribe };
}
