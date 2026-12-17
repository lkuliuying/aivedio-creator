import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { cp, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { ACTOR_HEADER, ANNOTATION_ID_PATTERN, STATUS_TRANSITIONS } from '../shared/index.ts';
import type {
  Annotation, AnnotationCreateInput, AnnotationStatus, ApiError, ProjectDetail, ProjectSummary, Routes, StudioEvent,
} from '../shared/index.ts';
import { createStudioServer } from './server.ts';
import demo from '../fixtures/demo-project/studio/studio.json' with { type: 'json' };

const fixture = resolve(import.meta.dirname, '../fixtures/demo-project');
const base = '/api/projects/demo-project';
const list = base + '/annotations';
const sample: AnnotationCreateInput = {
  time: { start: 2, end: 3 }, region: { kind: 'box', x: 0, y: 0.5, w: 1, h: 0.5 },
  text: '光线太暗', source: { type: 'live', previewId: 'live', quality: 540, variant: { look: 'night' } },
};
const query = '?t=2.5&w=960&h=540';
type Uploaded = Routes['PUT /api/projects/:id/annotations/:aid/shots/:slot']['res'];

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'videocut-p1-'));
  const dir = join(root, 'demo-project');
  const studio = join(dir, 'studio');
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  await cp(fixture, dir, { recursive: true });
  const server = await createStudioServer(root, join(root, 'dist'));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;

  function request(path: string, method = 'GET', body?: unknown, actor?: string, mime = 'application/json') {
    const headers: Record<string, string> = {};
    if (actor !== undefined) headers[ACTOR_HEADER] = actor;
    if (body !== undefined) headers['Content-Type'] = mime;
    return fetch(origin + path, {
      method, headers, body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
  }

  async function ok<T = Annotation>(response: ReturnType<typeof request>, status = 200): Promise<T> {
    const res = await response;
    const text = await res.text();
    assert.equal(res.status, status, text);
    return JSON.parse(text);
  }

  async function fails(response: ReturnType<typeof request>, status = 400, code = 'BAD_REQUEST') {
    const res = await response;
    assert.equal(res.status, status);
    assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
    const { error } = await res.json() as ApiError;
    assert.equal(error.code, code);
    assert.match(error.message, /[\u4e00-\u9fff]/);
    return error;
  }

  function create(actor = 'user', fields: Partial<AnnotationCreateInput> = {}) {
    return ok(request(list, 'POST', { ...sample, ...fields }, actor), 201);
  }

  return { root, dir, studio, server, origin, request, ok, fails, create };
}

test('新建、读取和首次写入，所有写接口要求合法身份，保留已有 .gitignore', async t => {
  const { studio, request, ok, fails, create } = await setup(t);
  assert.deepEqual(await ok(request(list)), []);
  for (const actor of [undefined, 'User', 'ai:', 'ai:bad.name', 'ai:' + 'x'.repeat(33)]) {
    await fails(request(list, 'POST', sample, actor));
  }
  await fails(request(list, 'POST', Buffer.from('{'), 'user'));
  assert.deepEqual(await readdir(studio), ['studio.json']);
  const item = await create();
  assert.match(item.id, ANNOTATION_ID_PATTERN);
  assert.ok(!('git' in item));
  assert.deepEqual(item, {
    ...sample, id: item.id, rev: 1, status: 'open', author: { kind: 'user' }, shots: {},
    createdAt: item.createdAt, updatedAt: item.createdAt,
    history: [{ action: 'created', actor: { kind: 'user' }, at: item.createdAt }],
  });
  const path = list + '/' + item.id;
  assert.deepEqual(await ok(request(path)), item);
  assert.deepEqual(await readdir(join(studio, 'shots')), []);
  const ignore = join(studio, '.gitignore');
  assert.equal(await readFile(ignore, 'utf8'), '# 工作台数据不进作品的 git（方案 D8）\n*\n');
  await writeFile(ignore, '自定义\n');
  const ai = await create('ai:codex');
  assert.deepEqual(ai.author, { kind: 'ai', name: 'codex' });
  assert.equal(await readFile(ignore, 'utf8'), '自定义\n');
  await fails(request(path, 'PATCH', { rev: 1, text: '修改' }));
  await fails(request(path + '/status', 'POST', { rev: 1, to: 'fixed' }));
  await fails(request(path + '/shots/before' + query, 'PUT', Buffer.from('x'), undefined, 'image/jpeg'));
  for (const id of ['unknown', 'a.b', 'a%2Fb', 'a'.repeat(65), '%5C', '%00']) {
    await fails(request(list + '/' + id), 404, 'NOT_FOUND');
  }
  assert.deepEqual(await ok(request(path)), item);
});

test('校验成片区间、坐标、文字和预览来源，区间边界与视频来源可用', async t => {
  const { request, fails, create, studio } = await setup(t);
  const box = { kind: 'box', x: 0.5, y: 0.5, w: 0.5, h: 0.5 };
  for (const fields of [
    { time: null }, { time: {} }, { time: { start: '1' } }, { time: { start: -1 } },
    { time: { start: 13 } }, { time: { start: 1, end: 12.1 } }, { time: { start: 3, end: 3 } },
    { time: { start: 3, end: 2 } }, { text: ' \n ' }, { text: 1 }, { region: null },
    { region: { kind: 'point', x: -0.1, y: 1 } }, { region: { kind: 'point', x: 0, y: 1.01 } },
    { region: { ...box, w: 0 } }, { region: { ...box, h: -1 } }, { region: { ...box, w: 0.51 } },
    { region: { ...box, h: 0.51 } }, { region: { ...box, kind: 'circle' } },
    { source: {} }, { source: { ...sample.source, previewId: 'missing' } },
    { source: { ...sample.source, variant: { look: 1 } } }, { source: { ...sample.source, quality: 0 } },
    { source: { type: 'video', previewId: 'live', path: 'out.mp4' } },
  ]) await fails(request(list, 'POST', { ...sample, ...fields }, 'user'));
  await writeFile(join(studio, 'studio.json'), JSON.stringify({
    ...demo, previews: [{ id: 'v', type: 'video', path: 'out.mp4', label: '成片' }],
  }));
  const source = { type: 'video', previewId: 'v', path: 'out.mp4' } as const;
  const item = await create('user', { source, time: { start: 0, end: 12 }, region: { kind: 'point', x: 0, y: 1 } });
  assert.deepEqual(item.source, source);
});

test('框选右边和下边只对坐标之和允许浮点误差', async t => {
  const { request, ok, fails, create } = await setup(t);
  const region = { kind: 'box', x: 0.5, y: 0.5, w: 0.5 + 1e-12, h: 0.5 + 1e-12 } as const;
  const item = await create('user', { region });
  assert.deepEqual((await ok(request(list + '/' + item.id))).region, region);
  for (const fields of [
    { w: 0.5001 }, { h: 0.5001 }, { x: 0, w: 1 + 1e-12 }, { y: 0, h: 1 + 1e-12 },
    { x: 1 + 1e-12, w: 1e-12 }, { y: 1 + 1e-12, h: 1e-12 },
  ]) await fails(request(list, 'POST', { ...sample, region: { ...region, ...fields } }, 'user'));
});

test('作品 Git 信息实时读取，工作台数据不影响 dirty，分离头指针省略分支', async t => {
  const { dir, request, ok, create } = await setup(t);
  const git = async (...args: string[]) => (await promisify(execFile)('git', args, {
    cwd: dir, windowsHide: true,
  })).stdout.trim();
  await git('init', '-b', 'test-branch');
  await git('add', '.');
  await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--no-gpg-sign', '-m', 'fixture');
  const head = await git('rev-parse', '--short', 'HEAD');
  const clean = { head, branch: 'test-branch', dirty: false };
  assert.deepEqual((await create()).git, clean);
  assert.deepEqual((await ok<ProjectDetail>(request(base))).git, clean);
  await writeFile(join(dir, 'README.md'), '修改');
  assert.deepEqual((await create()).git, { ...clean, dirty: true });
  assert.deepEqual((await ok<ProjectDetail>(request(base))).git, { ...clean, dirty: true });
  await git('checkout', '--detach', 'HEAD');
  assert.deepEqual((await create()).git, { head, dirty: true });
});

test('编辑权限、整体替换时间、清除区域、只记修改前的字段、冲突详情', async t => {
  const { request, ok, create, fails } = await setup(t);
  const user = list + '/' + (await create()).id;
  const ai = list + '/' + (await create('ai:codex')).id;
  const edit = { rev: 1, time: { start: 12 }, region: null };
  await fails(request(user, 'PATCH', edit, 'ai:codex'), 403, 'FORBIDDEN_TRANSITION');
  for (const input of [
    { rev: 1 }, { rev: 1, text: sample.text }, { rev: 1, status: 'fixed' }, { rev: 1, text: '   ' }, { text: '少修订号' },
    { rev: 1, time: { start: 13 } }, { rev: 1, time: { start: 2, end: 2 } },
    { rev: 1, region: { kind: 'point', x: 2, y: 1 } },
  ]) await fails(request(ai, 'PATCH', input, 'user'));
  const edited = await ok(request(ai, 'PATCH', edit, 'ai:codex'));
  assert.equal(edited.rev, 2);
  assert.deepEqual(edited.time, { start: 12 });
  assert.ok(!('region' in edited));
  assert.deepEqual(edited.history[1], {
    action: 'edited', at: edited.updatedAt, actor: edited.author,
    previous: { time: sample.time, region: sample.region },
  });
  const stale = await fails(request(ai, 'PATCH', edit, 'user'), 409, 'CONFLICT');
  assert.deepEqual(stale.details, { currentRev: 2 });
  const conflict = await fails(request(ai + '/status', 'POST', { rev: 1, to: 'fixed' }, 'user'), 409, 'CONFLICT');
  assert.deepEqual(conflict.details, { currentRev: 2 });
  const latest = await ok(request(ai, 'PATCH', { rev: 2, text: '再改', time: edited.time, region: null }, 'user'));
  assert.deepEqual(latest.history.at(-1)?.previous, { text: sample.text });
  assert.deepEqual(await ok(request(ai)), latest);
});

test('rev 过期时先按当前作者和状态判权，只有允许的操作返回冲突', async t => {
  const { request, ok, create, fails } = await setup(t);
  const item = await create();
  const path = list + '/' + item.id;
  const status = (to: AnnotationStatus, actor: string) =>
    request(path + '/status', 'POST', { rev: item.rev, to }, actor);
  const fixed = await ok(status('fixed', 'ai:codex'));
  const edit = { rev: item.rev, text: '修改' };
  await fails(request(path, 'PATCH', edit, 'ai:codex'), 403, 'FORBIDDEN_TRANSITION');
  await fails(status('accepted', 'ai:codex'), 403, 'FORBIDDEN_TRANSITION');
  await fails(status('fixed', 'user'), 403, 'FORBIDDEN_TRANSITION');
  await fails(request(path, 'PATCH', edit, 'user'), 409, 'CONFLICT');
  await fails(status('accepted', 'user'), 409, 'CONFLICT');
  assert.deepEqual(await ok(request(path)), fixed);
});

test('遍历 STATUS_TRANSITIONS 中全部允许的身份和变化，拒绝非法流转', async t => {
  const { request, ok, create, fails } = await setup(t);
  const routes: Record<AnnotationStatus, AnnotationStatus[]> = {
    open: [], fixed: ['fixed'], returned: ['fixed', 'returned'],
    dismissed: ['dismissed'], accepted: ['fixed', 'accepted'],
  };
  const extra = { note: '已调整亮度', commits: ['abcd123'], files: ['src/index.html'] };
  for (const { from, to, by } of STATUS_TRANSITIONS) {
    for (const kind of by) {
      let item = await create();
      const path = list + '/' + item.id + '/status';
      for (const step of routes[from]) {
        item = await ok(request(path, 'POST', { rev: item.rev, to: step }, 'user'));
      }
      assert.equal(item.status, from);
      const actor = kind === 'user' ? 'user' : 'ai:codex';
      const result = await ok(request(path, 'POST', { rev: item.rev, to, ...extra }, actor));
      assert.equal(result.rev, item.rev + 1);
      assert.equal(result.status, to);
      assert.deepEqual(result.history.at(-1), {
        at: result.updatedAt, actor: kind === 'user' ? { kind } : { kind, name: 'codex' },
        action: 'status', from, to, ...extra,
      });
    }
  }
  const path = list + '/' + (await create()).id + '/status';
  for (const body of [{ to: 'fixed' }, { rev: 1, to: 'bad' }, { rev: 1, to: 'fixed', files: [1] }]) {
    await fails(request(path, 'POST', body, 'user'));
  }
  await fails(request(path, 'POST', { rev: 1, to: 'accepted' }, 'user'), 403, 'FORBIDDEN_TRANSITION');
  await ok(request(path, 'POST', { rev: 1, to: 'fixed' }, 'ai:codex'));
  for (const to of ['accepted', 'dismissed', 'open', 'returned']) {
    await fails(request(path, 'POST', { rev: 2, to }, 'ai:codex'), 403, 'FORBIDDEN_TRANSITION');
  }
});

test('同一条批注并发编辑十次仅一次成功，磁盘 JSON 与响应一致', async t => {
  const { request, create, studio } = await setup(t);
  const { id } = await create();
  const responses = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    request(list + '/' + id, 'PATCH', { rev: 1, text: '改动 ' + i }, 'user')));
  assert.equal(responses.filter(r => r.status === 200).length, 1);
  assert.equal(responses.filter(r => r.status === 409).length, 9);
  const dir = join(studio, 'annotations');
  const disk = JSON.parse(await readFile(join(dir, id + '.json'), 'utf8'));
  assert.equal(disk.rev, 2);
  assert.deepEqual(await readdir(dir), [id + '.json']);
  for (const response of responses) {
    if (response.status === 200) assert.deepEqual(await response.json(), disk);
    else assert.deepEqual((await response.json() as ApiError).error.details, { currentRev: 2 });
  }
});

test('按时间和创建时间排序，校验状态筛选，配置损坏仍统计，坏批注跳过并告警', async t => {
  const { request, ok, create, fails, studio } = await setup(t);
  const first = await create();
  const second = await create();
  const earlier = await create('user', { time: { start: 0 } });
  const fixed = await ok(request(list + '/' + first.id + '/status', 'POST', { rev: 1, to: 'fixed' }, 'user'));
  assert.deepEqual(await ok(request(list)), [earlier, fixed, second]);
  assert.deepEqual(await ok(request(list + '?status=returned,open')), [earlier, second]);
  assert.deepEqual(await ok(request(list + '?status=fixed')), [fixed]);
  for (const status of ['', 'foo', 'open,', 'open,bad', 'open&status=bad']) {
    await fails(request(list + '?status=' + status));
  }
  const warn = t.mock.method(console, 'warn', () => {});
  const broken = { broken: '{', incomplete: JSON.stringify({ ...first, id: 'incomplete', author: undefined }) };
  for (const [id, data] of Object.entries(broken)) {
    await writeFile(join(studio, 'annotations', id + '.json'), data);
    const error = await fails(request(list + '/' + id), 500, 'INTERNAL');
    assert.ok(error.message.includes(id + '.json'));
  }
  assert.deepEqual(await ok(request(list)), [earlier, fixed, second]);
  const counts = { open: 2, fixed: 1, returned: 0, accepted: 0, dismissed: 0 };
  assert.deepEqual((await ok<ProjectSummary[]>(request('/api/projects')))[0].counts, counts);
  assert.equal(warn.mock.callCount(), 4);
  await writeFile(join(studio, 'studio.json'), '{');
  const [summary] = await ok<ProjectSummary[]>(request('/api/projects'));
  assert.ok(summary.configError);
  assert.deepEqual(summary.counts, counts);
});

test('工作台目录联接不能把写入转到别处', async t => {
  const { root, studio, request, fails } = await setup(t);
  const other = join(root, 'other');
  await cp(fixture, other, { recursive: true });
  const target = join(other, 'studio');
  await symlink(target, join(studio, 'annotations'), 'junction');
  await fails(request(list, 'POST', sample, 'user'), 404, 'NOT_FOUND');
  assert.deepEqual(await readdir(target), ['studio.json']);
});

test('截图权限、同槽位覆盖与换格式，读取禁缓存，修订号递增且不写历史', async t => {
  const { request, ok, create, fails, studio } = await setup(t);
  const item = await create();
  const path = list + '/' + item.id;
  const before = path + '/shots/before' + query;
  const after = path + '/shots/after' + query;
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const first = await ok<Uploaded>(request(before, 'PUT', webp, 'ai:codex', 'image/webp; charset=binary'));
  assert.deepEqual(first.shot, {
    file: 'shots/' + item.id + '-before.webp', width: 960, height: 540, t: 2.5, mime: 'image/webp',
  });
  assert.equal(first.annotation.rev, 2);
  assert.deepEqual(first.annotation.shots.before, first.shot);
  assert.deepEqual(first.annotation.history, item.history);
  const url = base + '/' + first.shot.file;
  const image = await request(url);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('cache-control'), 'no-store');
  assert.equal(image.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), webp);
  for (const target of [before, after]) {
    await fails(request(target, 'PUT', jpeg, 'ai:codex', 'image/jpeg'), 403, 'FORBIDDEN_TRANSITION');
  }
  const next = await ok<Uploaded>(request(before, 'PUT', jpeg, 'user', 'image/jpeg'));
  assert.equal(next.annotation.rev, 3);
  assert.equal(next.shot.file, 'shots/' + item.id + '-before.jpg');
  assert.deepEqual(next.annotation.shots.before, next.shot);
  await fails(request(url), 404, 'NOT_FOUND');
  assert.deepEqual(await readdir(join(studio, 'shots')), [item.id + '-before.jpg']);
  const replacement = Buffer.concat([jpeg, Buffer.from('v2')]);
  await ok(request(before, 'PUT', replacement, 'user', 'image/jpeg'));
  const updated = await request(base + '/' + next.shot.file);
  assert.equal(updated.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await updated.arrayBuffer()), replacement);
  const last = await ok<Uploaded>(request(after, 'PUT', webp, 'user', 'image/webp'));
  assert.equal(last.annotation.rev, 5);
  assert.deepEqual(last.annotation.history, item.history);
  assert.deepEqual(last.annotation.shots, { before: next.shot, after: last.shot });
  assert.deepEqual(await ok(request(path)), last.annotation);
  for (const name of ['x%2Ftest.jpg', '%2e%2e%5Cstudio.json', 'x..x-before.jpg', 'a/b', 'a.png', '.gitignore']) {
    await fails(request(base + '/shots/' + name), 404, 'NOT_FOUND');
  }
});

test('模拟文件占用，改名最多重试三次，批注落盘失败恢复旧截图并清理临时文件', async t => {
  const { request, ok, create, fails, studio } = await setup(t);
  const item = await create();
  const path = list + '/' + item.id;
  const before = path + '/shots/before' + query;
  const put = (data: string, mime = 'image/webp') => request(before, 'PUT', Buffer.from(data), 'user', mime);
  const record = join('annotations', item.id + '.json');
  const rename = fs.rename;
  let attempts = 0;
  const locked = (code: string) => Object.assign(new Error('模拟文件占用'), { code });
  t.mock.method(fs, 'rename', async (from: string, to: string) => {
    if (to.endsWith(record) && ++attempts !== 4) throw locked(attempts % 2 ? 'EPERM' : 'EBUSY');
    await rename(from, to);
  });
  const first = await ok<Uploaded>(put('original'));
  assert.equal(attempts, 4);
  const log = t.mock.method(console, 'error', () => {});
  await fails(put('replacement'), 500, 'INTERNAL');
  assert.equal(attempts, 8);
  assert.equal(log.mock.callCount(), 1);
  assert.deepEqual(await ok(request(path)), first.annotation);
  assert.equal(await readFile(join(studio, first.shot.file), 'utf8'), 'original');
  assert.deepEqual(await readdir(join(studio, 'annotations')), [item.id + '.json']);
  assert.deepEqual(await readdir(join(studio, 'shots')), [item.id + '-before.webp']);
  attempts = 3;
  const remove = fs.rm;
  let removals = 0;
  t.mock.method(fs, 'rm', async (file: string, options: object) => {
    if (file.endsWith('.webp') && ++removals === 1) throw locked('EBUSY');
    await remove(file, options);
  });
  await ok(put('jpeg', 'image/jpeg'));
  assert.equal(removals, 2);
  assert.deepEqual(await readdir(join(studio, 'shots')), [item.id + '-before.jpg']);
});

test('批注落盘失败时，清理临时文件和回滚截图均失败仍保留原始错误', async t => {
  const { request, ok, create, fails } = await setup(t);
  const item = await create();
  const path = list + '/' + item.id;
  const original = new Error('批注改名失败');
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from: string, to: string) => {
    if (to.endsWith(item.id + '.json')) throw original;
    await rename(from, to);
  });
  const remove = t.mock.method(fs, 'rm', async (file: string) => {
    if (file.endsWith('.tmp')) throw new Error('临时文件清理失败');
    throw Object.assign(new Error('截图被占用'), { code: 'EBUSY' });
  });
  const warn = t.mock.method(console, 'warn', () => {});
  const log = t.mock.method(console, 'error', () => {});
  await fails(request(path + '/shots/before' + query, 'PUT', Buffer.from('x'), 'user', 'image/webp'), 500, 'INTERNAL');
  assert.equal(log.mock.calls[0].arguments[1], original);
  assert.equal(warn.mock.callCount(), 2);
  assert.equal(remove.mock.calls.filter(call => String(call.arguments[0]).endsWith('.webp')).length, 4);
  assert.deepEqual(await ok(request(path)), item);
});

test('截图校验类型、时间、宽高和 2 MB 边界，同时上传的两个 AI 不可互相覆盖', async t => {
  const { request, ok, create, fails } = await setup(t);
  const item = await create();
  const path = list + '/' + item.id + '/shots/';
  const before = path + 'before';
  const data = Buffer.from('image');
  await fails(request(before + query, 'PUT', data, 'user', 'image/png'));
  await fails(request(path + 'bad' + query, 'PUT', data, 'user', 'image/webp'));
  for (const params of [
    '', 'w=1&h=2', 't=&w=1&h=2', 't=NaN&w=1&h=2', 't=-1&w=1&h=2', 't=13&w=1&h=2',
    't=0&w=0&h=2', 't=0&w=1', 't=0&w=100&h=-1', 't=1&w=1.5&h=1', 't=1&w=2&h=abc',
  ]) await fails(request(before + '?' + params, 'PUT', data, 'user', 'image/webp'));
  const limit = 2 * 1024 * 1024;
  await fails(request(before + query, 'PUT', Buffer.alloc(limit + 1), 'user', 'image/jpeg'), 413, 'PAYLOAD_TOO_LARGE');
  const responses = await Promise.all(['ai:codex', 'ai:claude'].map(actor =>
    request(before + query, 'PUT', data, actor, 'image/webp')));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 403]);
  for (const res of responses) await res.json();
  const { annotation } = await ok<Uploaded>(request(before + query, 'PUT', Buffer.alloc(limit), 'user', 'image/jpeg'));
  assert.equal(annotation.rev, 3);
});

async function openEventResponse({ server, origin }: Awaited<ReturnType<typeof setup>>) {
  const pending = once(server, 'request');
  const client = get(origin + '/api/events', res => res.resume());
  const [, response] = await pending as [IncomingMessage, ServerResponse];
  await once(client, 'response');
  return response;
}

test('SSE 心跳写入失败和异步 error 均释放连接', { timeout: 15000 }, async t => {
  const app = await setup(t);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const heartbeat = await openEventResponse(app);
  const write = t.mock.method(heartbeat, 'write', () => { throw new Error('心跳失败'); });
  t.mock.timers.tick(25_000);
  assert.ok(heartbeat.destroyed);
  assert.equal(app.server.events.size, 0);
  const failed = await openEventResponse(app);
  failed.emit('error', new Error('连接失效'));
  assert.ok(failed.destroyed);
  assert.equal(app.server.events.size, 0);
  t.mock.timers.tick(25_000);
  assert.equal(write.mock.callCount(), 1);
});

test('SSE 首包与心跳、按作品过滤、单个连接失败不影响写接口和其他订阅者', { timeout: 15000 }, async t => {
  const app = await setup(t);
  const { root, origin, request, ok, create, fails, server } = app;
  await cp(fixture, join(root, 'other'), { recursive: true });
  for (const project of ['missing', '', 'other%2F..%2Fdemo-project']) {
    await fails(request('/api/events?project=' + project), 404, 'NOT_FOUND');
  }
  const { version } = await ok<{ version: string }>(request('/api/health'));
  t.mock.timers.enable({ apis: ['setInterval'] });
  async function subscribe(search = '') {
    const req = get(origin + '/api/events' + search);
    const [res] = await once(req, 'response') as [IncomingMessage];
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-type'], 'text/event-stream');
    assert.equal(res.headers['cache-control'], 'no-store');
    const lines = createInterface({ input: res })[Symbol.asyncIterator]();
    async function line() {
      return (await lines.next()).value;
    }
    async function expectEvent(event: StudioEvent) {
      assert.equal(await line(), 'event: ' + event.type);
      const data = await line();
      assert.ok(data && data.startsWith('data: '));
      assert.deepEqual(JSON.parse(data.slice(6)), event);
      assert.equal(await line(), '');
    }
    await expectEvent({ type: 'hello', serverVersion: version });
    return { line, expectEvent, close: () => req.destroy() };
  }
  const broken = await openEventResponse(app);
  const filtered = await subscribe('?project=demo-project');
  const all = await subscribe();
  assert.equal(server.events.size, 3);
  t.mock.timers.tick(25_000);
  for (const stream of [filtered, all]) {
    assert.equal(await stream.line(), ': ping');
    assert.equal(await stream.line(), '');
  }
  const write = t.mock.method(broken, 'write', () => { throw new Error('模拟连接失效'); });
  const other = await ok(request('/api/projects/other/annotations', 'POST', sample, 'user'), 201);
  assert.equal(write.mock.callCount(), 1);
  assert.ok(broken.destroyed);
  assert.equal(server.events.size, 2);
  await all.expectEvent({ type: 'annotation.changed', projectId: 'other', annotation: other });
  // 用下一条应到达的消息作边界，避免用短超时猜测是否收到了其他作品的消息。
  const item = await create();
  const path = list + '/' + item.id;
  const edit = await ok(request(path, 'PATCH', { rev: 1, text: '亮一点' }, 'user'));
  const status = await ok(request(path + '/status', 'POST', { rev: 2, to: 'fixed' }, 'ai:codex'));
  const upload = await ok<Uploaded>(request(path + '/shots/before' + query, 'PUT', Buffer.from('x'), 'user', 'image/jpeg'));
  for (const annotation of [item, edit, status, upload.annotation]) {
    for (const stream of [filtered, all]) {
      await stream.expectEvent({ type: 'annotation.changed', projectId: 'demo-project', annotation });
    }
  }
  filtered.close();
  all.close();
  for (let attempt = 0; attempt < 100 && server.events.size; attempt++) await delay(10);
  assert.equal(server.events.size, 0);
});
