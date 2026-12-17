import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { buffer } from 'node:stream/consumers';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { filesUrl } from '../shared/index.ts';
import type { ApiError, ProjectDetail, ProjectSummary, TimelineData } from '../shared/index.ts';
import { createStudioServer } from './server.ts';
import { validateConfig } from './config.ts';
import demo from '../fixtures/demo-project/studio/studio.json' with { type: 'json' };
import audioMap from './test-data/audio_map.json' with { type: 'json' };

const fixtures = resolve(import.meta.dirname, '../fixtures');

// 用原始请求路径，避免 fetch 在发送前消除 ../ 或 %2e%2e。
function client(port: number) {
  async function request(path: string, range?: string) {
    const req = get({ host: '127.0.0.1', port, path, headers: range ? { Range: range } : {} });
    const [res] = await once(req, 'response') as [IncomingMessage];
    const body = await buffer(res);
    return { status: res.statusCode, headers: res.headers, body };
  }

  async function json<T>(path: string): Promise<T> {
    const response = await request(path);
    assert.equal(response.status, 200, response.body.toString());
    return JSON.parse(response.body.toString());
  }

  async function fails(path: string, status: number, code: string, range?: string) {
    const response = await request(path, range);
    assert.equal(response.status, status, path);
    const { error }: ApiError = JSON.parse(response.body.toString());
    assert.equal(error.code, code);
    assert.match(error.message, /[\u4e00-\u9fff]/);
    return response;
  }
  return { request, json, fails };
}

async function temporaryServer(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'videocut-p0-'));
  const dist = join(root, 'dist');
  const server = await createStudioServer(root, dist);
  t.after(async () => {
    await new Promise<void>(done => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  async function project(id: string, config: unknown) {
    const dir = join(root, id);
    await cp(join(fixtures, 'demo-project'), dir, { recursive: true, force: false });
    await writeFile(join(dir, 'studio/studio.json'), typeof config === 'string' ? config : JSON.stringify(config));
    return dir;
  }
  return { root, dist, project, ...client(address.port) };
}

test('命令行从相对路径启动假作品服务', { timeout: 15000 }, async t => {
  const child = spawn(process.execPath, ['server/main.ts', '--projects-root', 'fixtures', '--port', '0'], {
    cwd: resolve(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  });
  const lines = createInterface({ input: child.stdout });
  const { value: line } = await lines[Symbol.asyncIterator]().next();
  assert.ok(line && line.includes(fixtures.replaceAll('\\', '/')));
  const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(line);
  assert.ok(match);
  const { request, json, fails } = client(Number(match[1]));

  await t.test('健康检查、列表与作品详情', async () => {
    const health = await json<{ ok: boolean; version: string }>('/api/health');
    assert.ok(health.ok && health.version);
    const list = await json<ProjectSummary[]>('/api/projects');
    assert.deepEqual(list.find(p => p.id === 'demo-project'), {
      id: 'demo-project', title: demo.title, kind: 'mv',
      counts: { open: 0, fixed: 0, returned: 0, accepted: 0, dismissed: 0 },
    });
    const detail = await json<ProjectDetail>('/api/projects/demo-project');
    assert.equal(detail.rootDir, join(fixtures, 'demo-project').replaceAll('\\', '/'));
    assert.equal(detail.filesBase, '/files/demo-project/');
    assert.deepEqual(detail.config, demo);
    assert.ok(!('git' in detail), '不能把 Software 仓库当作假作品的仓库');
    await fails('/api/projects/unknown', 404, 'NOT_FOUND');
    await fails('/api/events?project=unknown', 404, 'NOT_FOUND');
  });

  await t.test('成片 12 秒、音频 10 秒、三条歌词及 30 Hz 包络', async () => {
    const data = await json<TimelineData>('/api/projects/demo-project/timeline');
    assert.equal(data.duration, 12);
    assert.deepEqual(data.audioSpan, { start: 0, end: 10 });
    assert.equal(data.envelope?.rate, 30);
    assert.equal(data.envelope?.values.length, 300);
    assert.deepEqual(data.downbeats, [0, 2, 4, 6, 8]);
    assert.equal(data.cues.length, 3);
    assert.ok(!('sub' in data.cues[0]) && !('sub' in data.cues[2]));
    assert.equal(data.cues[1].sub, 'Second line');
    assert.deepEqual(data.warnings, []);
  });

  await t.test('预览页禁缓存，支持首段、尾段、开放及无效 Range', async () => {
    const page = await request('/files/demo-project/src/index.html?w=960&h=540');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'] ?? '', /^text\/html/);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.match(page.body.toString(), /renderFrame/);
    const url = '/files/demo-project/song.mp3';
    const song = await readFile(join(fixtures, 'demo-project/song.mp3'));
    const audio = await request(url, 'bytes=0-99');
    assert.equal(audio.status, 206);
    assert.equal(audio.headers['cache-control'], 'no-store');
    assert.equal(audio.headers['content-type'], 'audio/mpeg');
    assert.equal(audio.headers['content-range'], `bytes 0-99/${song.length}`);
    assert.equal(audio.body.length, 100);
    assert.deepEqual(audio.body, song.subarray(0, 100));
    assert.deepEqual((await request(url, 'bytes=-20')).body, song.subarray(-20));
    assert.deepEqual((await request(url, 'bytes=500-')).body, song.subarray(500));
    for (const range of ['bytes=2-1', 'bytes=0-1,3-4', 'bytes=-0', 'bytes=-', 'abc', `bytes=${song.length}-`]) {
      const error = await fails(url, 416, 'BAD_REQUEST', range);
      assert.equal(error.headers['content-range'], `bytes */${song.length}`);
    }
  });

  await t.test('拒绝私有目录、路径越界、非法编码和空段', async () => {
    for (const path of [
      'studio/studio.json', 'STUDIO/studio.json', '%73tudio/studio.json', '.git/config',
      '../package.json', '%2e%2e/package.json', 'src%2findex.html', 'src%5Cindex.html',
      'src//index.html', '/song.mp3', 'C%3A/song.mp3', 'song.mp3%00', '%xx',
    ]) await fails('/files/demo-project/' + path, 404, 'NOT_FOUND');
    await fails('/files/%2e%2e/package.json', 404, 'NOT_FOUND');
  });
});

test('只扫描一层，坏配置回退，未支持格式和缺失数据分别报错', async t => {
  const { project, json, fails } = await temporaryServer(t);
  const z = await project('z', demo);
  await rm(join(z, demo.timeline.timing.path));
  await project('a', '{');
  await project('nested/ignored', demo);
  for (const format of ['srt', 'lrc', 'unknown']) {
    await project(format, { ...demo, timeline: { cues: { path: 'song.txt', format } } });
    await fails('/api/projects/' + format, 422, 'UNSUPPORTED_FORMAT');
  }
  const list = await json<ProjectSummary[]>('/api/projects');
  assert.deepEqual(list.map(p => p.id), ['a', 'lrc', 'srt', 'unknown', 'z']);
  assert.equal(list[0].title, 'a');
  assert.ok(list[0].configError && !('kind' in list[0]));
  assert.equal(list.at(-1)?.configError, undefined);
  await fails('/api/projects/a', 422, 'CONFIG_INVALID');
  const detail = await json<ProjectDetail>('/api/projects/z');
  assert.ok(!('git' in detail));
  await fails('/api/projects/z/timeline', 404, 'NOT_FOUND');
});

test('配置校验覆盖嵌套字段、非正尺寸、重复预览和错误类型', () => {
  const live = demo.previews[0];
  for (const change of [
    { title: ' ' }, { schemaVersion: 2 }, { kind: 'invalid' }, { duration: 0 }, { fps: -1 },
    { frame: { width: 1.5, height: 10 } }, { audio: { path: '../test' } },
    { audio: { path: 'test', offset: '0' } }, { timeline: null },
    { audio: { ...demo.audio, offset: -0.1 } }, { audio: { ...demo.audio, offset: demo.duration } },
    { timeline: { sectionsOverride: [{ start: 1, end: 2, label: false }] } },
    { previews: [] }, { previews: [live, live] }, { previews: [{ ...live, query: { k: 1 } }] },
    { previews: [{ ...live, variants: { param: 'look', options: [{}] } }] },
    { previews: [{ id: 'v', type: 'video', label: '片段', path: null }] },
  ]) assert.throws(() => validateConfig({ ...demo, ...change }), { code: 'CONFIG_INVALID' });
});

test('中文、空格、& 文件名可读，目录联接不能指向作品外或 studio', async t => {
  const { project, request, json, fails, root } = await temporaryServer(t);
  const id = '作品 & 1';
  const dir = await project(id, demo);
  const name = '音乐 & 歌词 100%.json';
  await writeFile(join(dir, name), '[]');
  const detail = await json<ProjectDetail>('/api/projects/' + encodeURIComponent(id));
  assert.equal(detail.filesBase, '/files/' + encodeURIComponent(id) + '/');
  const file = await request(filesUrl(detail.filesBase, name));
  assert.equal(file.body.toString(), '[]');
  assert.match(file.headers['content-type'] ?? '', /^application\/json/);
  await symlink(join(dir, 'studio'), join(dir, 'private'), 'junction');
  await symlink(root, join(dir, 'outside'), 'junction');
  await fails(detail.filesBase + 'private/studio.json', 404, 'NOT_FOUND');
  await fails(detail.filesBase + 'outside/' + encodeURIComponent(id) + '/studio/studio.json', 404, 'NOT_FOUND');
});

test('更新数据、更新配置或删除数据后，缓存不返回旧时间轴', async t => {
  const { project, json, fails } = await temporaryServer(t);
  const dir = await project('work', demo);
  const data = join(dir, demo.timeline.timing.path);
  await writeFile(data, JSON.stringify(audioMap));
  const url = '/api/projects/work/timeline';
  const first = await json<TimelineData>(url);
  assert.deepEqual(await json(url), first);
  await writeFile(data, '{');
  await fails(url, 422, 'CONFIG_INVALID');
  await writeFile(data, JSON.stringify({ ...audioMap, duration: 6 }));
  await utimes(data, 1000, 1000);
  assert.equal((await json<TimelineData>(url)).audioSpan.end, 6);
  await project('work', { ...demo, duration: 11 });
  await utimes(join(dir, 'studio/studio.json'), 2000, 2000);
  assert.equal((await json<TimelineData>(url)).duration, 11);
  await rm(data);
  await fails(url, 404, 'NOT_FOUND');
});

test('没有前端时显示中文提示，构建后提供静态文件和单页路由回退', async t => {
  const { request, dist, fails, project } = await temporaryServer(t);
  await project('demo-project', demo);
  assert.match((await request('/')).body.toString(), /前端/);
  await mkdir(dist);
  await writeFile(join(dist, 'index.html'), '首页');
  await writeFile(join(dist, 'app.mjs'), 'export {}');
  assert.equal((await request('/')).body.toString(), '首页');
  assert.equal((await request('/project/123')).body.toString(), '首页');
  assert.equal((await request('/app.mjs')).body.toString(), 'export {}');
  await fails('/api/unknown', 404, 'NOT_FOUND');
  await fails('/files/unknown/app.mjs', 404, 'NOT_FOUND');
});
