// 实时预览控制器的测试：假时钟、假 iframe，在 Node 里跑（P2 终审第 3、4 条）。
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// ---------- 假环境 ----------
let clock = 0; // 毫秒
let timers: { at: number; fn: () => void; id: number }[] = [];
let timerSeq = 0;
const g = globalThis as Record<string, unknown>;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true });
g.window = {
  setTimeout: (fn: () => void, ms: number) => { const id = ++timerSeq; timers.push({ at: clock + ms, fn, id }); return id; },
};
g.clearTimeout = (id: number) => { timers = timers.filter((t) => t.id !== id); };
g.location = { href: 'http://127.0.0.1:8790/' };

/** 把假时钟往前拨 ms，依次触发到期的定时器 */
function advance(ms: number) {
  const end = clock + ms;
  for (;;) {
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    timers = timers.filter((t) => t !== next);
    clock = next.at;
    next.fn();
  }
  clock = end;
}

const flush = () => new Promise<void>((r) => setImmediate(r));

interface FakeWin {
  __ready?: boolean;
  __error?: string;
  renderFrame?: (t: number) => unknown;
  name: string;
  document: { querySelector: () => unknown };
  winListeners: Map<string, (e: unknown) => void>;
  addEventListener: (type: string, fn: (e: unknown) => void) => void;
  removeEventListener: (type: string) => void;
  performance: { getEntriesByType: () => unknown[] };
}

class FakeIframe {
  className = '';
  tabIndex = 0;
  src = '';
  contentWindow: FakeWin;
  listeners = new Map<string, () => void>();
  classList = { add: () => {}, remove: () => {} };
  constructor(name: string) {
    const winListeners = new Map<string, (e: unknown) => void>();
    this.contentWindow = {
      name,
      document: { querySelector: () => ({ canvasOf: name }) },
      winListeners,
      addEventListener: (type, fn) => { winListeners.set(type, fn); },
      removeEventListener: (type) => { winListeners.delete(type); },
      performance: { getEntriesByType: () => [] },
    };
  }
  setAttribute() {}
  addEventListener(type: string, fn: () => void) { this.listeners.set(type, fn); }
  removeEventListener(type: string) { this.listeners.delete(type); }
  remove() {}
  /** 模拟页面加载完成 */
  load() { this.listeners.get('load')?.(); }
}

let frames: FakeIframe[] = [];
g.document = {
  createElement: () => {
    const f = new FakeIframe(`page${frames.length}`);
    frames.push(f);
    return f;
  },
};

const { LivePreview } = await import('./LivePreview.ts');
type Status = Parameters<ConstructorParameters<typeof LivePreview>[1]>[0];

const host = { prepend: () => {} } as unknown as HTMLElement;
let statuses: Status[] = [];
const last = () => statuses.at(-1);

beforeEach(() => {
  clock = 0;
  timers = [];
  frames = [];
  statuses = [];
});

/** 可控的 renderFrame：记下同时在画的个数，每次调用都要手动放行 */
function slowRender(win: FakeWin) {
  const calls: { t: number; done: () => void }[] = [];
  let active = 0;
  let maxActive = 0;
  win.renderFrame = (t: number) => new Promise<void>((resolve) => {
    active++;
    maxActive = Math.max(maxActive, active);
    calls.push({ t, done: () => { active--; resolve(); } });
  });
  return { calls, maxActive: () => maxActive };
}

function makeReady(f: FakeIframe) {
  f.contentWindow.__ready = true;
  f.contentWindow.renderFrame ??= () => {};
  f.load();
}

test('页面一直不触发 load：5 秒提醒，30 秒报错', () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/files/p/index.html', '#c', 0);
  advance(4900);
  assert.deepEqual(last(), { state: 'loading' });
  advance(300);
  assert.equal(last()?.state, 'loading');
  assert.match((last() as { note?: string }).note ?? '', /还没加载完/);
  advance(24_000); // 共 29.2 秒
  assert.equal(last()?.state, 'loading');
  advance(1_000);
  assert.equal(last()?.state, 'error');
  assert.match((last() as { message: string }).message, /30 秒内没有加载完/);
});

test('加载后还没就绪：提醒文字说已加载；之后就绪正常', () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/files/p/index.html', '#c', 0);
  frames[0].contentWindow.renderFrame = () => {};
  frames[0].load();
  advance(5200);
  assert.match((last() as { note?: string }).note ?? '', /已加载但还没就绪/);
  frames[0].contentWindow.__ready = true;
  advance(100);
  assert.deepEqual(last(), { state: 'ready' });
  // 就绪后不再计时
  advance(60_000);
  assert.deepEqual(last(), { state: 'ready' });
});

test('同时两次截图排队进行，不会同时画两帧', async () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/files/p/index.html', '#c', 0);
  const r = slowRender(frames[0].contentWindow);
  makeReady(frames[0]);
  await flush();
  r.calls.shift()?.done(); // 就绪后补画当前时间的那一帧
  await flush();

  const a = lp.capture(1, (c) => c);
  const b = lp.capture(2, (c) => c);
  await flush();
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].t, 1);
  r.calls.shift()!.done();
  await flush();
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].t, 2);
  r.calls.shift()!.done();
  assert.deepEqual(await a, { canvasOf: 'page0' });
  assert.deepEqual(await b, { canvasOf: 'page0' });
  assert.equal(r.maxActive(), 1);
});

test('草稿只绑当前可见画面：首帧、定位中、切换中、切换失败保留旧页时不能冒用新目标', async () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/a', '#c', 6);
  assert.equal(lp.visibleTime('/a'), null);
  const render = slowRender(frames[0].contentWindow);
  makeReady(frames[0]);
  assert.equal(lp.visibleTime('/a'), null);
  render.calls.shift()!.done();
  await flush();
  assert.equal(lp.visibleTime('/a'), 6);
  lp.requestRender(6.25);
  assert.equal(lp.visibleTime('/a'), null);
  render.calls.shift()!.done();
  await flush();
  assert.equal(lp.visibleTime('/a'), 6.25);
  lp.reload('/b');
  assert.equal(lp.visibleTime('/a'), null);
  assert.equal(lp.visibleTime('/b'), null);
  frames[1].contentWindow.__error = '加载失败';
  frames[1].load();
  assert.equal(lp.visibleTime('/b'), null);
  lp.reload('/b');
  makeReady(frames[2]);
  await flush();
  assert.equal(lp.visibleTime('/b'), 6.25);
  assert.equal(lp.visibleTime('/a'), null);
});

test('截图期间后台新页面换上：不允许把新风格截图交给旧草稿', async () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/files/p/index.html', '#c', 0);
  const old = slowRender(frames[0].contentWindow);
  makeReady(frames[0]);
  await flush();
  old.calls.shift()!.done();
  await flush();

  const shot = lp.capture(3, (c) => c);
  await flush();
  assert.equal(old.calls.length, 1); // 旧页面正在画截图那一帧

  lp.reload('/files/p/index.html?_studio_reload=1');
  const fresh = frames[1];
  const rendered: number[] = [];
  fresh.contentWindow.renderFrame = (t: number) => { rendered.push(t); };
  makeReady(fresh);
  await flush(); // 新页面画好当前时间后换上
  old.calls.shift()!.done(); // 旧页面这时才画完
  assert.equal(await shot, null);
  assert.ok(!rendered.includes(3));
});

test('截图期间整体换页（切换预览）：返回 null', async () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/files/p/a.html', '#c', 0);
  const r = slowRender(frames[0].contentWindow);
  makeReady(frames[0]);
  await flush();
  r.calls.shift()!.done();
  await flush();
  const shot = lp.capture(1, (c) => c);
  await flush();
  lp.load('/files/p/b.html', '#c', 0); // 新页面还在加载
  r.calls.shift()!.done();
  assert.equal(await shot, null);
});

test('就绪后的运行时错误照样报告，轮询停止', () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/files/p/index.html', '#c', 0);
  makeReady(frames[0]);
  assert.deepEqual(last(), { state: 'ready' });
  advance(60_000);
  assert.deepEqual(last(), { state: 'ready' }, '就绪后不会再报超时');
  assert.equal(timers.length, 0, '就绪后没有残留的轮询');
  frames[0].contentWindow.winListeners.get('error')?.({ message: 'boom' });
  assert.deepEqual(last(), { state: 'error', message: '预览页面出错：boom' });
});

test('出错后重新 load：旧页面的定时器全部清掉', () => {
  const lp = new LivePreview(host, (s) => statuses.push(s));
  lp.load('/files/p/a.html', '#c', 0);
  advance(1000);
  lp.load('/files/p/b.html', '#c', 0);
  advance(29_500);
  assert.equal(last()?.state, 'loading', '计时从第二个页面创建时算起');
  advance(1_000);
  assert.equal(last()?.state, 'error');
  assert.equal(statuses.filter((s) => s.state === 'error').length, 1, '第一个页面不会再报错');
});
