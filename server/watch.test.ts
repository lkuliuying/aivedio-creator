import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { appendFile, mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { ApiError, TimelineData } from '../shared/index.ts';
import { base, project, setup, until } from './p2-test-utils.ts';

test('所有路由先检查 Host 和 Origin，允许实际端口及 Vite，拒绝跨站读写', async t => {
  const { port } = await setup(t);
  async function check(host: string, origin?: string, path = '/api/health', method = 'GET', status = 403) {
    const headers = { ...(host && { Host: host }), ...(origin !== undefined && { Origin: origin }) };
    const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      request({ host: '127.0.0.1', port, headers, method, path, setHost: false }, resolve)
        .on('error', reject).end();
    });
    assert.equal(res.statusCode, status, JSON.stringify({ host, origin, path }));
    const data = await json(res) as ApiError;
    if (status === 403) assert.equal(data.error.code, 'FORBIDDEN');
  }
  const local = '127.0.0.1:' + port;
  for (const host of [local, 'LOCALHOST:' + port, 'localhost:5173', '127.0.0.1:5173']) {
    await check(host, undefined, undefined, 'GET', 200);
    await check(host, 'HTTP://' + host.toUpperCase(), undefined, 'GET', 200);
    await check(host, 'http://evil.com');
  }
  for (const host of ['', 'evil.com', '127.0.0.1:1234', 'localhost', 'localhost:5173.evil.com']) {
    await check(host, 'http://' + local);
  }
  for (const origin of ['null', '', 'https://' + local, 'http://localhost:1234', 'http://' + local + '/']) {
    await check(local, origin);
  }
  for (const path of ['/', '/api/events', '/files/demo-project/src/index.html', base + '/shots/a.jpg', base + '/stills/a.png']) {
    await check('evil.com', undefined, path);
    await check(local, 'http://evil.com', path);
  }
  await check(local, 'http://evil.com', base + '/stills', 'POST');
  await check(local, 'http://localhost:5173', base + '/stills', 'POST', 400);
});

test('只按作品开启递归监听，排除目录、合并去重，最后一条断开后延迟关闭', async t => {
  const { server, dir, subscribe } = await setup(t, {}, { stopMs: 100 });
  const version = () => server.watchers.version(project);
  assert.equal(await version(), undefined);
  const all = await subscribe(true);
  assert.equal(await version(), undefined);
  const a = await subscribe();
  const b = await subscribe();
  const first = await version();
  assert.ok(first);
  for (const folder of ['studio/annotations', 'studio/shots', 'out', 'node_modules', 'build', 'versions']) {
    await mkdir(join(dir, folder), { recursive: true });
    await writeFile(join(dir, folder, 'ignore.js'), '0');
  }
  await delay(450);
  assert.equal(all.events.length, 0);
  assert.equal(await version(), first);
  for (const file of ['a.js', 'b.js', 'a.js']) await writeFile(join(dir, 'src', file), '0');
  await until(() => a.events.length > 0 && all.events.length > 0);
  await delay(400);
  assert.deepEqual(a.events, all.events);
  assert.equal(a.events.length, 1);
  const event = a.events[0];
  assert.ok(event.type === 'project.files_changed');
  assert.equal(event.projectId, project);
  assert.deepEqual(event.paths.sort(), ['src/a.js', 'src/b.js']);
  a.close();
  await delay(160);
  assert.ok(await version());
  b.close();
  await until(() => server.events.size === 1);
  assert.ok(await version());
  const c = await subscribe();
  await delay(150);
  assert.ok(await version());
  c.close();
  await until(() => server.watchers.version(project) === undefined, '关闭监听');
  assert.equal(server.events.size, 1);
});

test('配置事件前清时间轴缓存，同尺寸同修改时间也生效，重新计算 build 例外并先发配置', async t => {
  const { origin, config, dir, subscribe, server } = await setup(t);
  const getTimeline = async () => (await fetch(origin + base + '/timeline')).json() as Promise<TimelineData>;
  const cfg = JSON.parse(await readFile(config, 'utf8'));
  const stamp = new Date('2026-01-01T00:00:00Z');
  async function writeConfig() {
    await writeFile(config, JSON.stringify(cfg));
    await utimes(config, new Date(), stamp);
  }
  await writeConfig();
  assert.equal((await getTimeline()).fps, 30);
  const { events } = await subscribe();
  cfg.fps = 40;
  await writeConfig();
  await until(() => events.length > 0);
  assert.deepEqual(events.shift(), { type: 'project.config_changed', projectId: project });
  assert.equal((await getTimeline()).fps, 40);
  const original = join(dir, 'build/audio_map.json');
  await appendFile(original, ' ');
  await until(() => events.length >= 2);
  assert.deepEqual(events.splice(0), [
    { type: 'project.config_changed', projectId: project },
    { type: 'project.files_changed', projectId: project, paths: ['build/audio_map.json'] },
  ]);
  assert.match((await server.watchers.version(project))!, /:3$/);
  cfg.timeline.timing.path = 'build/new.json';
  delete cfg.timeline.cues;
  await writeConfig();
  await writeFile(join(dir, cfg.timeline.timing.path), await readFile(original));
  await until(() => events.length >= 2);
  assert.deepEqual(events.splice(0).map(e => e.type), ['project.config_changed', 'project.files_changed']);
  await appendFile(original, ' ');
  await appendFile(join(dir, 'src/index.html'), ' ');
  await until(() => events.length > 0);
  assert.deepEqual(events, [{ type: 'project.files_changed', projectId: project, paths: ['src/index.html'] }]);
});

test('git 首次提交、dirty 和无变化时去重，git 事件不增加文件版本', async t => {
  const { dir, subscribe, server } = await setup(t);
  const git = async (...args: string[]) => (await promisify(execFile)('git', args, { cwd: dir, windowsHide: true })).stdout.trim();
  await git('init', '-b', 'test');
  const { events } = await subscribe();
  const first = await server.watchers.version(project);
  await git('add', '.');
  await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--no-gpg-sign', '-m', 'demo');
  const head = await git('rev-parse', '--short', 'HEAD');
  await until(() => events.some(e => e.type === 'project.git_changed'), '提交事件');
  assert.deepEqual(events.splice(0), [{ type: 'project.git_changed', projectId: project, git: { head, dirty: false, branch: 'test' } }]);
  assert.equal(await server.watchers.version(project), first);
  await appendFile(join(dir, 'src/index.html'), ' ');
  await until(() => events.length >= 2);
  assert.deepEqual(events[1], { type: 'project.git_changed', projectId: project, git: { head, dirty: true, branch: 'test' } });
  await git('add', '.');
  await delay(650);
  assert.equal(events.length, 2);
});

test('监听器报错后重建，兼容空文件名、反斜杠和大写目录', async t => {
  const handles: EventEmitter[] = [];
  let closes = 0;
  let notify!: (file: string | null) => void;
  const log = t.mock.method(console, 'warn', () => {});
  const { subscribe, server } = await setup(t, {}, {
    retryMs: 30, batchMs: 20,
    start(_, change) {
      notify = change;
      const handle = new EventEmitter();
      handles.push(handle);
      return Object.assign(handle, { close() { closes++; } });
    },
  });
  const { events } = await subscribe();
  const before = await server.watchers.version(project);
  handles[0].emit('error', new Error('模拟错误'));
  assert.equal(log.mock.callCount(), 1);
  assert.equal(closes, 1);
  await until(() => handles.length === 2);
  assert.notEqual(await server.watchers.version(project), before);
  notify('OUT\\ignore');
  notify('src\\file');
  notify(null);
  await until(() => events.length > 0);
  assert.deepEqual(events.shift(), { type: 'project.files_changed', projectId: project, paths: [] });
  notify('STUDIO\\studio.json');
  notify('NODE_MODULES\\ignore');
  notify('src\\a.js');
  await until(() => events.length === 2);
  assert.deepEqual(events, [
    { type: 'project.config_changed', projectId: project },
    { type: 'project.files_changed', projectId: project, paths: ['src/a.js'] },
  ]);
  server.watchers.close();
  assert.equal(closes, 2);
});
