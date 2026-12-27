import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { liveUrl, MCP_INLINE_IMAGE_MAX_BYTES } from '../shared/index.ts';
import type { StillResult, StudioConfig } from '../shared/index.ts';
import { Disconnected, launchChrome, timeout } from './chrome.ts';
import type { Browser, PageEvent, Reply } from './chrome.ts';
import { finite, isObject, readConfig } from './config.ts';
import { badRequest, HttpError } from './errors.ts';
import type { Project } from './projects.ts';
import { atomicWrite, removeWithRetry, stillDir, stillName } from './storage.ts';
import { videoFrame } from './video-frame.ts';

export interface StillOptions {
  launchBrowser?: () => Promise<Browser>;
  idleMs?: number;
  loadMs?: number;
  frameMs?: number;
}

function settings(input: unknown, config: StudioConfig, id: string, origin: string) {
  if (!isObject(input)) badRequest('静帧参数必须为 JSON 对象');
  const { t, height = 1080, previewId, variant, video } = input;
  if (!finite(t) || t < 0 || t > config.duration) badRequest('静帧时间 t 必须在成片范围内');
  if (!finite(height) || !Number.isInteger(height) || height < 360 || height > 2160) {
    badRequest('高度 height 必须是 360 到 2160 的整数');
  }
  if (previewId !== undefined && typeof previewId !== 'string') badRequest('previewId 必须是字符串');
  const src = previewId === undefined
    ? config.previews.find(p => p.type === 'live') ?? config.previews[0]
    : config.previews.find(p => p.id === previewId);
  if (!src) throw new HttpError(404, 'NOT_FOUND', '找不到指定的预览页');
  const width = Math.round(height * config.frame.width / config.frame.height);
  if (video !== undefined && (!isObject(video) || src.type !== 'video' ||
      src.path !== video.path || (src.offset ?? 0) !== video.offset)) {
    badRequest('批注与当前视频路径或偏移不符，请核对原片');
  }
  if (src.type === 'video') {
    if (variant !== undefined) badRequest('视频没有风格选项，请省略 variant');
    const offset = src.offset ?? 0;
    if (t < offset) badRequest('成片时间早于视频起点，请核对片段偏移');
    return { type: 'video' as const, video: { path: src.path, offset, mediaTime: t - offset }, width, height, t };
  }
  const { variants } = src;
  let value = variants?.options[0]?.value;
  if (variant !== undefined) {
    if (!isObject(variant)) badRequest('variant 必须是风格参数对象');
    const keys = Object.keys(variant);
    if (variants) {
      if (keys.length !== 1 || keys[0] !== variants.param ||
          !variants.options.some(option => option.value === variant[variants.param])) {
        badRequest('variant 的参数名或风格选项不合法');
      }
      value = variant[variants.param] as string;
    } else if (keys.length) badRequest('预览页没有风格选项，请省略 variant');
  }
  const url = origin + liveUrl(`/files/${encodeURIComponent(id)}/`, src, config.frame, height, value);
  return { type: 'live' as const, url, previewId: src.id, width, height, t };
}

type LivePage = Extract<ReturnType<typeof settings>, { type: 'live' }>;

async function evaluate(browser: Browser, expression: string) {
  const { exceptionDetails, result } = await browser.send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result?.value;
}

async function load(browser: Browser, page: LivePage, ms: number) {
  const { url, width, height } = page;
  const deadline = performance.now() + ms;
  const wait = <T>(task: Promise<T>) => timeout(task, deadline - performance.now(), '加载预览页');
  await wait(browser.send('Network.setCacheDisabled', { cacheDisabled: true }));
  await wait(browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }));
  // 同一 URL 再次导航时，旧文档在提交新文档之前可能仍然就绪。
  await wait(evaluate(browser, 'window.__studioLeaving = true'));
  // 导航响应有时晚于文档事件。拿到本次导航的标识后再按原顺序处理。
  const early: PageEvent[] = [];
  let nav: Reply | undefined;
  let committed = false;
  let grace: NodeJS.Timeout | undefined;
  let fail!: (error: Error) => void;
  const failure = new Promise<never>((_, reject) => { fail = reject; });
  function onEvent(event: PageEvent) {
    if (!nav) {
      early.push(event);
      return;
    }
    if (event.method === 'Network.responseReceived') {
      const { type, frameId, loaderId, response } = event.params;
      if (type === 'Document' && frameId === nav.frameId && loaderId === nav.loaderId && response.status >= 400) {
        fail(new Error(`预览页打不开（HTTP ${response.status}）`));
      }
    } else if (event.method === 'Page.frameNavigated') {
      const { frame } = event.params;
      if (frame.id === nav.frameId) committed = frame.loaderId === nav.loaderId;
    } else if (committed && !grace) {
      const { exception, text } = event.params.exceptionDetails;
      grace = setTimeout(() => fail(new Error('预览页报错 ' + (exception?.description ?? text))), 3000);
    }
  }
  const unsubscribe = browser.subscribe(onEvent);
  try {
    nav = await wait(browser.send('Page.navigate', { url }));
    for (const event of early) onEvent(event);
    if (nav.errorText) {
      fail(new Error('无法打开预览页 ' + nav.errorText));
      return failure;
    }
    await waitForReady(browser, deadline, failure);
  } finally {
    unsubscribe();
    clearTimeout(grace);
  }
}

async function waitForReady(browser: Browser, deadline: number, failure: Promise<never>) {
  do {
    const check = evaluate(browser,
      '!window.__studioLeaving && ({ ready: window.__ready === true, error: window.__error })'
    ).catch(error => {
      if (/context was destroyed|Cannot find context/i.test(error.message)) return;
      throw error;
    });
    const state = await timeout(Promise.race([failure, check]), deadline - performance.now(), '加载预览页');
    if (isObject(state)) {
      if (state.error) throw new Error('预览页报错 ' + String(state.error));
      if (state.ready) return;
    }
    await Promise.race([failure, delay(Math.min(100, deadline - performance.now()))]);
  } while (performance.now() < deadline);
  throw new Error('加载预览页超时');
}

async function capture(browser: Browser, format: 'png' | 'jpeg') {
  const { data } = await browser.send('Page.captureScreenshot', {
    format, ...(format === 'jpeg' && { quality: 85 }),
  });
  if (!data) throw new Error('浏览器没有返回图片');
  return Buffer.from(data, 'base64');
}

async function save(project: Project, t: number, png: Buffer, jpeg?: Buffer) {
  const dir = await stillDir(project.root, true);
  const originals = (await readdir(dir)).filter(file => stillName.test(file) && file.endsWith('.png'));
  const stamp = (file: string) => Number(file.split('_')[1]);
  originals.sort((a, b) => stamp(b) - stamp(a));
  const now = Math.max(Date.now(), originals.length ? stamp(originals[0]) + 1 : 0);
  const name = `s_${now}_${t.toFixed(3)}`;
  function ref(file: string) {
    const url = `/api/projects/${encodeURIComponent(project.id)}/stills/${file}`;
    return { file, url, path: join(dir, file).replaceAll('\\', '/') };
  }
  const original = ref(name + '.png');
  const preview = jpeg && { ...ref(name + '.jpg'), mime: 'image/jpeg' as const };
  await atomicWrite(original.path, png);
  if (jpeg && preview) await atomicWrite(preview.path, jpeg);
  for (const file of originals.slice(49)) {
    await removeWithRetry(join(dir, file.replace(/\.png$/, '.jpg')));
    await removeWithRetry(join(dir, file));
  }
  return { ...original, preview };
}

export function createStillRenderer(
  version: (id: string) => Promise<string | undefined> | undefined,
  { launchBrowser = launchChrome, idleMs = 300_000, loadMs = 60_000, frameMs = 30_000 }: StillOptions = {},
) {
  let browser: Browser | undefined;
  let loaded: string | undefined;
  let idle: NodeJS.Timeout | undefined;
  let queue = Promise.resolve();
  let stopped = false;

  async function discard() {
    loaded = undefined;
    const old = browser;
    browser = undefined;
    await old?.close();
  }

  async function draw(project: Project, page: LivePage) {
    const { t, width, height, url, previewId } = page;
    for (let attempt = 0; ; attempt++) {
      try {
        if (stopped) throw new Error('工作台正在关闭');
        browser ??= await launchBrowser();
        const stamp = await version(project.id);
        if (stopped) throw new Error('工作台正在关闭');
        const key = JSON.stringify([url, previewId, width, height, stamp]);
        if (!stamp || key !== loaded) {
          await load(browser, page, loadMs);
          loaded = stamp ? key : undefined;
        }
        await timeout(evaluate(browser, `(async () => { await window.renderFrame(${t}); })()`), frameMs, '绘制静帧');
        const png = await timeout(capture(browser, 'png'), frameMs, '截图');
        const jpeg = png.length > MCP_INLINE_IMAGE_MAX_BYTES
          ? await timeout(capture(browser, 'jpeg'), frameMs, '压缩截图') : undefined;
        return { png, jpeg };
      } catch (error) {
        await discard();
        if (!stopped && !attempt && error instanceof Disconnected) continue;
        throw new HttpError(500, 'RENDER_FAILED', `静帧渲染失败，${error instanceof Error ? error.message : error}`);
      }
    }
  }

  function render(project: Project, input: unknown, origin: string): Promise<StillResult> {
    const task = queue.then(async () => {
      if (stopped) throw new HttpError(500, 'RENDER_FAILED', '工作台正在关闭');
      const start = performance.now();
      const page = settings(input, await readConfig(project.configFile.path), project.id, origin);
      const { t, width, height } = page;
      if (page.type === 'video') {
        const { png, jpeg, frameTime } = await videoFrame(project.root, page.video.path, page.video.mediaTime, width, height);
        const files = await save(project, t, png, jpeg);
        return { ...files, width, height, t, video: { ...page.video, frameTime }, ms: Math.round(performance.now() - start) };
      }
      const { png, jpeg } = await draw(project, page);
      const files = await save(project, t, png, jpeg);
      return { ...files, width, height, t, ms: Math.round(performance.now() - start) };
    });
    clearTimeout(idle);
    const tail = task.then(() => {}, () => {});
    queue = tail;
    void tail.then(() => {
      if (!browser || stopped || queue !== tail) return;
      idle = setTimeout(() => {
        queue = discard().catch(error => console.warn('空闲关闭浏览器失败', error));
      }, idleMs);
      idle.unref();
    });
    return task;
  }

  function close() {
    if (!stopped) {
      stopped = true;
      clearTimeout(idle);
      // 中断仍在等待页面的 CDP 调用，避免退出时再等完整加载超时。
      queue = Promise.all([queue, discard()]).then(() => {});
    }
    return queue;
  }
  return { render, close };
}
