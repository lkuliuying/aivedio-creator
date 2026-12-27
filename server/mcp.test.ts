import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ACTOR_HEADER, MCP_INLINE_IMAGE_MAX_BYTES, MCP_INSTRUCTIONS, MCP_PROTOCOL_VERSIONS, MCP_SERVER_INFO, MCP_TEXT, MCP_TOOLS,
} from '../shared/index.ts';
import type { Annotation, McpContent } from '../shared/index.ts';
import { runMcp } from './mcp.ts';
import { base, fixture, project, setup, until } from './p2-test-utils.ts';

interface Result { content: McpContent[]; isError?: boolean }
interface Message { id: number | string | null; jsonrpc: string; result: Result; error?: { code: number; message: string } }

function line(id: number | string, method: string, params?: unknown) {
  return JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
}
function tool(id: number, name: string, args?: unknown) {
  return line(id, 'tools/call', { name, arguments: args });
}
function contentText(result: Result, index = 0) {
  const content = result.content[index];
  assert.equal(content.type, 'text');
  return content.text;
}
function toolError(result: Result) {
  assert.equal(result.isError, true);
  assert.equal(result.content.length, 1);
  const message = contentText(result);
  assert.match(message, /[\u4e00-\u9fff]/);
  return message;
}

function connect(t: TestContext, baseUrl = 'http://127.0.0.1:8790', request = fetch) {
  const input = new PassThrough();
  const error = new PassThrough();
  let logs = '';
  error.setEncoding('utf8').on('data', chunk => logs += chunk);
  const messages: Message[] = [];
  const output = new Writable({
    highWaterMark: 1,
    write(chunk, _, done) {
      const data = chunk.toString();
      assert.ok(data.endsWith('\n'));
      const msg: Message = JSON.parse(data);
      assert.equal(msg.jsonrpc, '2.0');
      messages.push(msg);
      setTimeout(done, 2);
    },
  });
  const ended = runMcp({ input, output, error, actor: 'ai:codex', baseUrl, fetch: request });
  t.after(async () => {
    input.end();
    await ended;
    assert.equal(output.listenerCount('drain'), 0);
    assert.equal(output.listenerCount('error'), 0);
  });
  let seq = 0;
  async function call(name: string, args?: unknown) {
    const id = ++seq;
    input.write(tool(id, name, args));
    await until(() => messages.some(m => m.id === id), name);
    const message = messages.find(m => m.id === id)!;
    assert.equal(message.error, undefined);
    return message.result;
  }
  return { input, output, messages, logs: () => logs, call, ended };
}

test('MCP 流按 UTF-8 和换行分帧、协商协议、只回复有 id 的请求，输出仅 JSON-RPC', async t => {
  const { input, messages, logs, ended } = connect(t);
  const init = (protocolVersion: string) => ({ protocolVersion, clientInfo: { name: '测试客户端', version: '3.0' } });
  const bytes = Buffer.from(line(0, 'initialize', init(MCP_PROTOCOL_VERSIONS[2])).trimEnd() + '\r\n');
  const split = bytes.indexOf('测') + 1;
  input.write(bytes.subarray(0, split));
  input.write(bytes.subarray(split));
  input.write('\r\n  \n{"method":"notifications/initialized"}\n{"method":"notifications/cancelled"}\n');
  input.write(line('ver', 'initialize', init('future')) + line(2, 'ping') + line(3, 'tools/list'));
  input.write('bad json\n' + line(4, 'unknown') + tool(5, 'missing') + line(6, 'initialize', {}));
  await until(() => messages.length === 8);
  assert.deepEqual(messages.map(m => m.id), [0, 'ver', 2, 3, null, 4, 5, 6]);
  for (const [i, protocolVersion] of [MCP_PROTOCOL_VERSIONS[2], MCP_PROTOCOL_VERSIONS[0]].entries()) {
    assert.deepEqual(messages[i].result, {
      protocolVersion, capabilities: { tools: {} }, serverInfo: MCP_SERVER_INFO, instructions: MCP_INSTRUCTIONS,
    });
  }
  assert.match(logs(), /测试客户端 3\.0.*2025-03-26/);
  assert.deepEqual(messages[2].result, {});
  assert.deepEqual(messages[3].result, { tools: MCP_TOOLS });
  assert.deepEqual(messages.slice(4).map(m => m.error?.code), [-32700, -32601, -32602, -32602]);
  input.end();
  await ended;
});

test('MCP 将 null 视为省略参数，仍拒绝其他非对象值', async t => {
  const { input, messages, call } = connect(t, undefined, async () => Response.json([]));
  input.write(line(0, 'tools/list', null) + line('bad', 'tools/list', false));
  await until(() => messages.length === 2);
  assert.deepEqual(messages[0].result, { tools: MCP_TOOLS });
  assert.equal(messages[1].error?.code, -32602);
  assert.equal(contentText(await call('studio_list_projects', null)), '[]');
  assert.match(toolError(await call('studio_list_projects', 0)), /arguments/);
});

test('MCP 输出断管时正常退出，清除等待写入的消息和监听器', async t => {
  const { input, output, messages, ended } = connect(t);
  input.write(line(1, 'ping') + line(2, 'ping'));
  assert.equal(output.listenerCount('drain'), 1);
  output.emit('error', Object.assign(new Error('断管'), { code: 'EPIPE' }));
  await ended;
  assert.equal(input.listenerCount('data'), 0);
  assert.equal(output.listenerCount('drain'), 0);
  assert.equal(output.listenerCount('error'), 0);
  assert.deepEqual(messages.map(m => m.id), [1]);
});

test('MCP 收到 HTML 或不符合约定的错误体时提示状态码和工作台地址', async t => {
  const url = 'http://127.0.0.1:18790';
  for (const body of ['<html>Bad Gateway</html>', '{}', '{"error":{"code":502,"message":"bad"}}',
    '{"error":{"code":"BAD","message":null}}']) {
    const { call } = connect(t, url, async () => new Response(body, { status: 502 }));
    const message = toolError(await call('studio_list_projects'));
    assert.ok(message.includes(url));
    assert.match(message, /502/);
    assert.match(message, /这个端口可能被别的程序占用，或者工作台没有在运行/);
  }
});

test('MCP 非法身份、参数错误、后端不可达和输入关闭时取消未完成请求', async t => {
  const stream = new PassThrough();
  for (const actor of ['', 'user', 'ai:', 'ai:bad.name']) {
    assert.throws(() => runMcp({ input: stream, output: stream, error: stream, actor, baseUrl: '' }), /actor/);
  }
  const url = 'http://127.0.0.1:8790';
  const { call } = connect(t, url, async () => { throw new TypeError('ECONNREFUSED'); });
  assert.equal(toolError(await call('studio_list_projects')), MCP_TEXT.serverDown(url));
  for (const args of [null, [], {}, { project }, { project, t: '2' }, { project, t: 3, variant: { a: 3 } }]) {
    assert.match(toolError(await call('studio_render_still', args)), /参数/);
  }
  assert.match(toolError(await call('studio_list_annotations', { project, status: ['bad'] })), /status/);
  for (const end of ['end', 'close']) {
    let aborted = false;
    const pending = connect(t, url, async (_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('取消')); });
    }));
    pending.input.write(tool(1, 'studio_list_projects'));
    if (end === 'end') pending.input.end();
    else pending.input.destroy();
    await pending.ended;
    assert.ok(aborted);
    assert.equal(pending.messages.length, 0);
  }
});

test('MCP 五个工具对接真实后端，任务书、改前图、压缩静帧、冲突和权限', async t => {
  const { dir, root, origin, post, mock } = await setup(t);
  const invalid = join(root, 'invalid');
  await cp(fixture, invalid, { recursive: true });
  await writeFile(join(invalid, 'studio/studio.json'), '{');
  const paths: string[] = [];
  const { call } = connect(t, origin, async (url, init) => {
    assert.equal(new Headers(init?.headers).get(ACTOR_HEADER), 'ai:codex');
    paths.push(String(url).slice(origin.length));
    return fetch(url, init);
  });
  const text = '灯'.repeat(59) + '💡太暗';
  const created = await post(base + '/annotations', {
    time: { start: 1.5, end: 2 }, text,
    source: { type: 'live', previewId: 'live', quality: 540, variant: { look: 'day' } },
  });
  assert.equal(created.status, 201);
  const { id } = await created.json() as Annotation;
  const shot = await fetch(origin + base + '/annotations/' + id + '/shots/before?t=1.5&w=960&h=540', {
    method: 'PUT', headers: { [ACTOR_HEADER]: 'user', 'Content-Type': 'image/webp' }, body: 'webp',
  });
  assert.equal(shot.status, 200);
  await shot.json();
  const rootDir = dir.replaceAll('\\', '/');
  const list = JSON.parse(contentText(await call('studio_list_projects')));
  assert.deepEqual(list[0], {
    id: project, title: '测试假作品', rootDir, counts: { open: 1, fixed: 0, accepted: 0, dismissed: 0, returned: 0 },
    livePreviews: [{ id: 'live', label: '实时', variants: { param: 'look', options: ['day', 'night'] } }],
  });
  assert.ok(list[1].configError && !list[1].rootDir);
  assert.ok(!paths.includes('/api/projects/invalid'));
  const records = await call('studio_list_annotations', { project });
  assert.deepEqual(JSON.parse(contentText(records)), [{
    id, rev: 2, time: '00:01.50 – 00:02.00', author: 'user', status: 'open', text: '灯'.repeat(59) + '💡…',
  }]);
  const got = await call('studio_get_annotation', { project, id });
  assert.match(contentText(got), /前奏.*\n.*第一句测试歌词/s);
  assert.match(contentText(got), /studio_mark_fixed/);
  assert.deepEqual(JSON.parse(contentText(got, 1)), {
    id, rev: 2, status: 'open', sourceType: 'live', previewId: 'live', variant: { look: 'day' },
    time: { start: 1.5, end: 2 }, beforeShotTime: 1.5, beforeShotPath: rootDir + '/studio/shots/' + id + '-before.webp',
  });
  assert.deepEqual(got.content[2], { type: 'image', mimeType: 'image/webp', data: Buffer.from('webp').toString('base64') });
  assert.ok(paths.includes(base + '/shots/' + id + '-before.webp'));
  mock.png = Buffer.alloc(MCP_INLINE_IMAGE_MAX_BYTES + 1);
  const still = await call('studio_render_still', { project, t: 1.5, height: 540 });
  const info = JSON.parse(contentText(still));
  assert.deepEqual(info, { path: info.path, t: 1.5, width: 960, height: 540, ms: info.ms, inlineIsPreview: true });
  assert.ok(info.path.endsWith('.png'));
  assert.ok(paths.at(-1)?.endsWith('.jpg'));
  assert.deepEqual(still.content[1], { type: 'image', mimeType: 'image/jpeg', data: mock.jpeg.toString('base64') });
  mock.jpeg = mock.png;
  const large = await call('studio_render_still', { project, t: 1 });
  assert.equal(contentText(large, 1), MCP_TEXT.inlineSkipped(JSON.parse(contentText(large)).path));
  const mark = (extra = {}) => call('studio_mark_fixed', { project, id, rev: 2, note: '调整灯光并验证静帧', ...extra });
  assert.match(toolError(await mark({ note: ' \t ' })), /note 不能为空/);
  assert.equal(toolError(await mark({ rev: 1 })), MCP_TEXT.conflict(2));
  assert.match(toolError(await mark({ to: 'accepted' })), /不支持/);
  assert.deepEqual(JSON.parse(contentText(await mark({ files: ['src/index.html'] }))), { id, status: 'fixed', rev: 3 });
  assert.match(toolError(await mark({ rev: 3 })), /FORBIDDEN_TRANSITION/);
  assert.equal(contentText(await call('studio_list_annotations', { project })), '[]');
  const record = await (await fetch(origin + base + '/annotations/' + id)).json() as Annotation;
  assert.deepEqual(record.history.at(-1)?.actor, { kind: 'ai', name: 'codex' });
  assert.deepEqual(record.history.at(-1)?.files, ['src/index.html']);
});

test('MCP 工具超时分别为 15 和 120 秒，取消 HTTP 并给出中文说明', async t => {
  const deadlines: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms);
    const controller = new AbortController();
    queueMicrotask(() => controller.abort());
    return controller.signal;
  });
  const { call } = connect(t, 'http://127.0.0.1:8790', (_, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('取消')));
  }));
  assert.match(toolError(await call('studio_list_projects')), /超时/);
  assert.match(toolError(await call('studio_render_still', { project, t: 2 })), /超时/);
  assert.deepEqual(deadlines, [15_000, 120_000]);
});

test('MCP 视频批注始终解码原视频，时间轴失败仍有任务书，超大截图只给路径', async t => {
  const { post, config, dir, origin, mock } = await setup(t);
  const cfg = JSON.parse(await readFile(config, 'utf8'));
  const video = { path: 'video.mp4', offset: 1.5 };
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=1',
    '-c:v', 'libx264', join(dir, video.path)], { windowsHide: true });
  cfg.previews.unshift({ type: 'video', id: 'v', label: '成片', ...video });
  cfg.timeline.timing.path = 'missing.json';
  await writeFile(config, JSON.stringify(cfg));
  const source = { type: 'video', previewId: 'v', ...video };
  for (const change of [{ path: 'other.mp4' }, { offset: 0 }]) {
    assert.equal((await post(base + '/annotations', {
      text: '调整亮度', time: { start: 2 }, source: { ...source, ...change },
    })).status, 400);
  }
  const { id } = await (await post(base + '/annotations', { text: '调整亮度', time: { start: 2 }, source })).json() as Annotation;
  const shot = await fetch(origin + base + '/annotations/' + id + '/shots/before?t=2&w=10&h=10', {
    method: 'PUT', headers: { [ACTOR_HEADER]: 'user', 'Content-Type': 'image/jpeg' },
    body: Buffer.alloc(MCP_INLINE_IMAGE_MAX_BYTES + 1),
  });
  assert.equal(shot.status, 200);
  await shot.json();
  const { call } = connect(t, origin);
  const result = await call('studio_get_annotation', { project, id });
  assert.match(contentText(result), /调整亮度/);
  assert.match(contentText(result), /成片 2.000 秒对应片内 0.500 秒/);
  assert.match(contentText(result), /不能用原片抽帧代替改后验证/);
  assert.doesNotMatch(contentText(result), /段落：|当时歌词/);
  const info = JSON.parse(contentText(result, 1));
  assert.equal(info.sourceType, 'video');
  assert.equal(info.previewId, 'v');
  assert.deepEqual(info.video, video);
  const render = () => call('studio_render_still', { project, previewId: info.previewId,
    video: info.video, t: info.beforeShotTime, height: 360 });
  assert.deepEqual(JSON.parse(contentText(await render())).video, { ...video, mediaTime: .5, frameTime: .5 });
  const boundary = await call('studio_render_still', { project, previewId: 'v', t: 1.533333, height: 360 });
  assert.equal(JSON.parse(contentText(boundary)).video.frameTime, 1 / 30);
  assert.equal(contentText(result, 2), MCP_TEXT.inlineSkipped(dir.replaceAll('\\', '/') + '/studio/shots/' + id + '-before.jpg'));
  cfg.previews.pop();
  await writeFile(config, JSON.stringify(cfg));
  assert.equal(JSON.parse(contentText(await call('studio_get_annotation', { project, id }), 1)).previewId, 'v');
  assert.equal((await render()).content[1].type, 'image');
  cfg.previews[0].offset = 0;
  await writeFile(config, JSON.stringify(cfg));
  assert.match(contentText(await call('studio_get_annotation', { project, id })), /偏移已变/);
  assert.match(toolError(await render()), /偏移不符/);
  assert.equal(mock.launches, 0);
});

test('MCP 并发大图返回两条完整的协议消息，遵守输出背压', async t => {
  const { mock, origin } = await setup(t);
  mock.png = Buffer.alloc(MCP_INLINE_IMAGE_MAX_BYTES, 7);
  let running = 0, peak = 0;
  const { input, messages } = connect(t, origin, async (url, init) => {
    peak = Math.max(peak, ++running);
    await delay(15);
    try { return await fetch(url, init); } finally { running--; }
  });
  input.write(tool(11, 'studio_render_still', { project, t: 1 }) + tool(12, 'studio_render_still', { project, t: 2 }));
  await until(() => messages.length === 2);
  assert.equal(peak, 2);
  assert.deepEqual(messages.map(m => m.id).sort(), [11, 12]);
  for (const { result } of messages) {
    const image = result.content[1];
    assert.equal(image.type, 'image');
    assert.equal(image.mimeType, 'image/png');
    assert.ok(image.data === mock.png.toString('base64'));
  }
});
