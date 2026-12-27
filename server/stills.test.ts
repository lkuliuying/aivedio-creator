import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { MCP_INLINE_IMAGE_MAX_BYTES } from '../shared/index.ts';
import type { ApiError, StillResult } from '../shared/index.ts';
import { Disconnected, launchChrome } from './chrome.ts';
import { base, setup, until } from './p2-test-utils.ts';

async function ok(response: Promise<Response>) {
  const res = await response;
  const text = await res.text();
  assert.equal(res.status, 200, text);
  return JSON.parse(text) as StillResult;
}

async function fails(response: Promise<Response>, status = 400, code = 'BAD_REQUEST') {
  const res = await response;
  const { error } = await res.json() as ApiError;
  assert.equal(res.status, status, JSON.stringify(error));
  assert.equal(error.code, code);
  return error.message;
}

test('静帧参数、身份、预览页类型和读取文件名校验', async t => {
  const { render, origin, config, mock } = await setup(t);
  const cfg = JSON.parse(await readFile(config, 'utf8'));
  cfg.previews.unshift({ id: 'video', type: 'video', label: '视频', path: 'out/test.mp4' });
  cfg.previews.push({ ...cfg.previews[1], id: 'simple', variants: undefined });
  await writeFile(config, JSON.stringify(cfg));
  await fails(fetch(origin + base + '/stills', { method: 'POST', body: '{"t":1}' }));
  for (const body of [
    null, [], {}, { t: null }, { t: '2' }, { t: -1 }, { t: 12.01 }, { t: 0, previewId: null },
    { t: 1, previewId: 'video', variant: {} }, { t: 1, previewId: 'simple', variant: { look: 'night' } },
    ...[0, 359, 2161, 360.5, '360', null].map(height => ({ t: 1, height })),
    ...[[], null, {}, 'day', { value: 'day' }, { look: 1 }, { look: 'invalid' }, { look: 'day', a: 'x' }]
      .map(variant => ({ t: 1, variant })),
  ]) await fails(render(body));
  await fails(render({ t: 0, previewId: 'missing' }), 404, 'NOT_FOUND');
  await fails(render({ t: 0, previewId: 'video' }), 404, 'NOT_FOUND');
  for (const name of ['x%2Fy.png', 'a..b.png', 'a%5Cx.jpg', 'a/b.png', 'studio.json', 's_1_1.000.png']) {
    await fails(fetch(origin + base + '/stills/' + name), 404, 'NOT_FOUND');
  }
  assert.equal(mock.launches, 0);
  await ok(render({ t: 12, previewId: 'simple', height: 360, variant: {} }));
  await ok(render({ t: 0, height: 2160 }));
});

test('真实视频取帧：成片偏移、两帧之间、边界和变更检查，始终不用实时页', async t => {
  const { config, dir, mock, render } = await setup(t);
  const cfg = JSON.parse(await readFile(config, 'utf8'));
  const video = { path: '短 片.mp4', offset: 3 };
  cfg.previews = [{ ...video, id: 'film', type: 'video', label: '成片' }];
  await writeFile(config, JSON.stringify(cfg));
  // 2 fps 的黑、白、黑三帧。工程帧率不同，按下一帧取图会把白色错取为黑色。
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-s', '64x36', '-pix_fmt', 'gray',
    '-r', '2', '-i', 'pipe:0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, video.path)], {
    windowsHide: true, input: Buffer.concat([0, 255, 0].map(x => Buffer.alloc(64 * 36, x))),
  });
  const frame = await ok(render({ t: 3.75, height: 360, previewId: 'film', video }));
  assert.deepEqual(frame.video, { ...video, mediaTime: .75, frameTime: .5 });
  const color = execFileSync('ffmpeg', ['-v', 'error', '-i', frame.path, '-vf', 'scale=1:1',
    '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { windowsHide: true });
  assert.ok(color[0] > 240);
  assert.equal((await ok(render({ t: 3, height: 360 }))).video?.frameTime, 0);
  assert.equal((await ok(render({ t: 4.5, height: 360 }))).video?.frameTime, 1);
  await fails(render({ t: 2.99 }));
  await fails(render({ t: 4.51 }));
  await fails(render({ t: 3, video: { ...video, offset: 0 } }));
  await fails(render({ t: 3, video: { ...video, path: 'other.mp4' } }));
  assert.equal(mock.launches, 0);
});

test('静帧默认风格、尺寸、页面参数、图片原样读取和未监听时强制重载', async t => {
  const { render, dir, mock, calls, origin } = await setup(t);
  const still = await ok(render({ t: 2.5 }));
  assert.match(still.file, /^s_\d{13}_2\.500\.png$/);
  assert.deepEqual(still, {
    file: still.file, url: base + '/stills/' + still.file,
    path: dir.replaceAll('\\', '/') + '/studio/cache/stills/' + still.file,
    t: 2.5, width: 1920, height: 1080, ms: still.ms,
  });
  assert.ok(Number.isInteger(still.ms) && still.ms >= 0);
  assert.deepEqual(calls[0], { method: 'Network.setCacheDisabled', params: { cacheDisabled: true } });
  assert.deepEqual(calls[1].params, { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  assert.equal(calls.find(x => x.method === 'Page.navigate')?.params.url,
    origin + '/files/demo-project/src/index.html?w=1920&h=1080&look=day');
  const res = await fetch(origin + still.url);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), mock.png);
  await ok(render({ t: 2.5 }));
  assert.equal(calls.filter(x => x.method === 'Page.navigate').length, 2);
  assert.equal(mock.launches, 1);
});

test('有监听时按版本、尺寸、风格、预览页复用，文件和配置变化后重载', async t => {
  const { subscribe, calls, render, dir, config } = await setup(t);
  const cfg = JSON.parse(await readFile(config, 'utf8'));
  cfg.previews.push({ ...cfg.previews[0], id: 'alternate' });
  await writeFile(config, JSON.stringify(cfg));
  const { events } = await subscribe();
  const loads = () => calls.filter(c => c.method === 'Page.navigate').length;
  await ok(render({ t: 1 }));
  await ok(render({ t: 1 }));
  await ok(render({ t: 3, variant: { look: 'day' } }));
  assert.equal(loads(), 1);
  await appendFile(join(dir, 'src/index.html'), ' ');
  await until(() => events.length > 0);
  await ok(render({ t: 3 }));
  assert.equal(loads(), 2);
  await appendFile(config, ' ');
  await until(() => events.length > 1);
  await ok(render({ t: 3 }));
  assert.equal(loads(), 3);
  await ok(render({ t: 3, variant: { look: 'night' } }));
  assert.equal(loads(), 4);
  assert.equal((await ok(render({ t: 3, height: 541, variant: { look: 'night' } }))).width, 962);
  await ok(render({ t: 3, height: 541, variant: { look: 'night' }, previewId: 'alternate' }));
  assert.equal(loads(), 6);
});

test('并发渲染串行执行，空闲后关闭并可重新启动', async t => {
  const { mock, render } = await setup(t, { idleMs: 60 });
  let running = 0, peak = 0;
  mock.frame = async () => {
    peak = Math.max(peak, ++running);
    await delay(80);
    running--;
  };
  const [a, b] = await Promise.all([ok(render({ t: 1 })), ok(render({ t: 2 }))]);
  assert.notEqual(a.file, b.file);
  assert.equal(peak, 1);
  assert.equal(mock.launches, 1);
  await until(() => mock.closes === 1);
  await ok(render({ t: 1 }));
  assert.equal(mock.launches, 2);
});

test('空闲关闭失败只告警，不打断下一批静帧的串行队列', async t => {
  const { mock, render } = await setup(t, { idleMs: 30 });
  const warn = t.mock.method(console, 'warn', () => {});
  mock.close = async () => { throw new Error('模拟关闭失败'); };
  await ok(render({ t: 0 }));
  await until(() => warn.mock.callCount() > 0);
  mock.close = async () => {};
  assert.match(String(warn.mock.calls[0].arguments[1]), /模拟关闭失败/);
  let running = false;
  mock.frame = async () => {
    assert.equal(running, false);
    running = true;
    await delay(50);
    running = false;
  };
  await Promise.all([ok(render({ t: 1 })), ok(render({ t: 2 }))]);
  assert.equal(mock.launches, 2);
});

test('服务退出结束 SSE、关闭监听器和仍在复用的浏览器', async t => {
  const { mock, server, render, subscribe } = await setup(t);
  await subscribe();
  await ok(render({ t: 2 }));
  await server.shutdown();
  assert.equal(server.listening, false);
  assert.equal(mock.closes, 1);
  assert.equal(server.watchers.version('demo-project'), undefined);
  await until(() => server.events.size === 0);
});

test('页面 __error、加载和绘制超时返回 RENDER_FAILED，不阻塞后续渲染', async t => {
  const { mock, render } = await setup(t, { frameMs: 40, loadMs: 50 });
  const fail = () => fails(render({ t: 0 }), 500, 'RENDER_FAILED');
  mock.error = '贴图加载失败';
  assert.match(await fail(), /贴图加载失败/);
  mock.error = '';
  mock.ready = false;
  assert.match(await fail(), /加载.*超时/);
  mock.ready = true;
  mock.frame = () => new Promise(() => {});
  assert.match(await fail(), /绘制.*超时/);
  mock.frame = async () => {};
  await ok(render({ t: 1 }));
});

test('真浏览器：主文档 404 在 5 秒内报错', async t => {
  const { config, render } = await setup(t, { launchBrowser: launchChrome, loadMs: 8000 });
  const cfg = JSON.parse(await readFile(config, 'utf8'));
  cfg.previews[0].page = 'src/missing.html';
  await writeFile(config, JSON.stringify(cfg));
  const start = performance.now();
  assert.match(await fails(render({ t: 0 }), 500, 'RENDER_FAILED'), /预览页打不开（HTTP 404）/);
  assert.ok(performance.now() - start < 5000);
});

test('真浏览器：语法错误后仍未就绪，约 3 秒报出首条异常', async t => {
  const { dir, render } = await setup(t, { launchBrowser: launchChrome, loadMs: 8000 });
  await writeFile(join(dir, 'src/index.html'), '<script>const broken = ;</script>');
  const start = performance.now();
  assert.match(await fails(render({ t: 0 }), 500, 'RENDER_FAILED'), /预览页报错 .*SyntaxError/);
  const elapsed = performance.now() - start;
  assert.ok(elapsed >= 2900 && elapsed < 6500, `实际耗时 ${elapsed} ms`);
});

test('真浏览器：子框架 404 和非致命异常不影响随后就绪的页面出图', async t => {
  const { dir, render } = await setup(t, { launchBrowser: launchChrome, loadMs: 8000 });
  await writeFile(join(dir, 'src/index.html'), `
    <iframe src="missing.html"></iframe>
    <script>throw new Error('非致命错误')</script>
    <script>
      window.renderFrame = () => {};
      setTimeout(() => window.__ready = true, 250);
    </script>`);
  const still = await ok(render({ t: 0, height: 360 }));
  assert.equal((await readFile(still.path)).toString('ascii', 1, 4), 'PNG');
});

test('调试连接异常只重试一次，启动失败保留错误原因', async t => {
  const { mock, render } = await setup(t);
  mock.frame = async () => { if (mock.launches === 1) throw new Disconnected(); };
  await ok(render({ t: 1 }));
  assert.equal(mock.launches, 2);
  mock.frame = async () => { throw new Disconnected(); };
  await fails(render({ t: 1 }), 500, 'RENDER_FAILED');
  assert.equal(mock.launches, 3);
  assert.equal(mock.closes, 3);
  const other = await setup(t, { launchBrowser: async () => { throw new Error('没有浏览器'); } });
  assert.match(await fails(other.render({ t: 0 }), 500, 'RENDER_FAILED'), /没有浏览器/);
});

test('原图超过 1 MB 同帧另截质量 85 的 JPEG，保留最近 50 张并清理对应压缩版', async t => {
  const { mock, calls, origin, render, dir } = await setup(t);
  mock.png = Buffer.alloc(MCP_INLINE_IMAGE_MAX_BYTES + 1);
  const first = await ok(render({ t: 0 }));
  assert.ok(first.preview);
  assert.equal(first.preview.file, first.file.replace('.png', '.jpg'));
  assert.equal(first.preview.path, first.path.replace('.png', '.jpg'));
  assert.equal(first.preview.mime, 'image/jpeg');
  const res = await fetch(origin + first.preview.url);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), mock.jpeg);
  assert.deepEqual(calls.filter(c => c.method === 'Page.captureScreenshot').map(c => c.params),
    [{ format: 'png' }, { format: 'jpeg', quality: 85 }]);
  mock.png = Buffer.alloc(MCP_INLINE_IMAGE_MAX_BYTES);
  const second = await ok(render({ t: 0 }));
  assert.equal(second.preview, undefined);
  mock.png = Buffer.from('small');
  for (let i = 0; i < 49; i++) await ok(render({ t: 0 }));
  const files = await readdir(join(dir, 'studio/cache/stills'));
  assert.equal(files.length, 50);
  assert.ok(files.includes(second.file));
  await fails(fetch(origin + first.url), 404, 'NOT_FOUND');
  await fails(fetch(origin + first.preview.url), 404, 'NOT_FOUND');
});
