// 实时预览控制器（P1 设计稿 3.2，P2 设计稿 3.2）：管理嵌入的作品页面，按“只保留最新目标”的方式调用 renderFrame。
//
// 两种加载：
// - load：直接替换（首次打开、出错后重试）。加载期间显示“加载中”。
// - reload：双缓冲（AI 改了代码、换画质或风格）。新页面全尺寸叠在旧页面下面、完全透明，
//   就绪并画好当前时间的帧后才换上；新页面出错就丢掉它、保留旧画面，并报告错误。
import type { LivePageProtocol } from '../../../shared/studio-config.ts';

export type LiveStatus =
  | { state: 'loading'; note?: string }
  /** stale：新代码出错，仍在显示旧页面的画面 */
  | { state: 'ready'; stale?: string }
  | { state: 'error'; message: string };

type PageWindow = Window & Partial<LivePageProtocol>;

const POLL_MS = 100;
const SOFT_WAIT_MS = 5000;
const HARD_TIMEOUT_MS = 30000;

interface PageHandlers {
  ready: () => void;
  fail: (message: string) => void;
  /** 5 秒还没就绪；loaded 表示页面的 load 事件是否已经触发 */
  soft: (loaded: boolean) => void;
}

interface Page {
  url: string;
  iframe: HTMLIFrameElement;
  dispose: () => void;
}

export class LivePreview {
  private host: HTMLElement;
  private onStatus: (s: LiveStatus) => void;
  /** 正在显示的页面 */
  private page: Page | null = null;
  /** 双缓冲：后台加载中的新页面 */
  private pending: Page | null = null;
  private generation = 0;
  private ready = false;
  private canvasSelector = '#c';

  private target: number | null = null;
  private rendered: number | null = null;
  private busy = false;
  /** 排队中和进行中的截图个数；大于 0 时暂停跟随播放的绘制 */
  private capturing = 0;
  /** 截图串行队列：同一时刻只有一次截图 */
  private captureQueue: Promise<unknown> = Promise.resolve();
  private inFlight: Promise<void> | null = null;
  private lastRenderMs = 0;

  constructor(host: HTMLElement, onStatus: (s: LiveStatus) => void) {
    this.host = host;
    this.onStatus = onStatus;
  }

  get isReady(): boolean { return this.ready; }
  /** 双缓冲期间、刷新失败留着旧页、目标时间还没画出来时，都不能按新目标落批注。 */
  visibleTime(url: string): number | null {
    return this.ready && !this.pending && !this.capturing && this.page?.url === url &&
      this.target === this.rendered ? this.rendered : null;
  }
  /** 最近一次 renderFrame 的耗时（毫秒），供界面显示 */
  get renderMs(): number { return this.lastRenderMs; }

  /** 直接加载（或整体替换）作品页面。initialTime 为就绪后立即要画的时间。 */
  load(url: string, canvasSelector: string, initialTime: number): void {
    this.dropPending();
    this.unload();
    this.generation++;
    this.canvasSelector = canvasSelector;
    this.resetDrawState();
    this.target = initialTime;
    this.onStatus({ state: 'loading' });

    let page: Page | null = null;
    page = this.openPage(url, {
      ready: () => {
        if (page !== this.page) return;
        this.ready = true;
        this.onStatus({ state: 'ready' });
        void this.drain(); // 作品自己会先画第 0 秒，这里立即补画当前时间
      },
      fail: (message) => {
        if (page !== this.page) return;
        this.ready = false;
        this.onStatus({ state: 'error', message });
      },
      soft: (loaded) => {
        if (page === this.page && !this.ready) {
          this.onStatus({
            state: 'loading',
            note: loaded ? '页面已加载但还没就绪，可能脚本出错，继续等待…' : '页面 5 秒还没加载完，可能有脚本或文件读不到，继续等待…',
          });
        }
      },
    });
    this.page = page;
    this.host.prepend(page.iframe);
  }

  /**
   * 双缓冲刷新：在后台加载 url，就绪并画好当前时间后替换旧页面。
   * 旧页面不可用（还没就绪或已出错）时直接 load。后台加载期间再次调用会丢掉进行中的那个重新来。
   */
  reload(url: string): void {
    if (!this.page || !this.ready) {
      this.load(url, this.canvasSelector, this.target ?? 0);
      return;
    }
    this.dropPending();
    let page: Page | null = null;
    page = this.openPage(url, {
      ready: () => { if (page && page === this.pending) void this.promote(page); },
      fail: (message) => {
        if (page === this.pending) {
          this.dropPending();
          if (this.ready) this.onStatus({ state: 'ready', stale: message });
        } else if (page === this.page) {
          // 已经换上之后的运行时错误，和直接加载时一样处理
          this.ready = false;
          this.onStatus({ state: 'error', message });
        }
      },
      // 语法错误发生在作品脚本运行之前，页面不会设 __error，只能靠超时发现：5 秒没就绪先提醒，就绪后提醒自动消失
      soft: () => {
        if (page === this.pending && this.ready) {
          this.onStatus({ state: 'ready', stale: '新页面 5 秒还没就绪，可能脚本有语法错误（继续等待，按 F12 看控制台）' });
        }
      },
    });
    page.iframe.classList.add('pending');
    this.pending = page;
    this.host.prepend(page.iframe); // 排在最前 = 叠在旧页面下面
  }

  /** 卸载全部页面：清掉轮询和监听，先换成空白页再移除，尽快释放 WebGL */
  unload(): void {
    this.dropPending();
    this.generation++;
    this.ready = false;
    if (this.page) {
      const old = this.page;
      this.page = null;
      disposePage(old);
    }
  }

  /** 请求画时间 t 的帧：正在画就只记下最新目标，画完立刻补画 */
  requestRender(t: number): void {
    this.target = t;
    if (this.ready && !this.busy && !this.capturing) void this.drain();
  }

  /**
   * 截图：等进行中的绘制画完，独占地画一次时间 t，紧接着把画布交给 use（同步取像素，避免画布被清空）。
   * 多次截图排队依次进行。每次只截发起时的页面，期间换页就放弃。
   * 页面被卸载、正在加载或出错时返回 null。
   */
  capture<T>(t: number, use: (canvas: HTMLCanvasElement) => T): Promise<T | null> {
    const gen = this.generation;
    this.capturing++;
    const run = this.captureQueue.then(() => this.captureOnce(gen, t, use));
    this.captureQueue = run.catch(() => {});
    return run.finally(() => {
      this.capturing--;
      if (!this.capturing && this.target !== this.rendered) void this.drain();
    });
  }

  // ---------- 内部 ----------

  private async captureOnce<T>(gen: number, t: number, use: (canvas: HTMLCanvasElement) => T): Promise<T | null> {
    while (this.inFlight && gen === this.generation) await this.inFlight;
    if (gen !== this.generation || !this.ready || !this.page) return null;
    const win = this.page.iframe.contentWindow as PageWindow | null;
    if (!win?.renderFrame) return null;
    await this.callRender(gen, t);
    if (gen !== this.generation || !this.ready) return null;
    this.rendered = t;
    const canvas = win.document.querySelector(this.canvasSelector) as HTMLCanvasElement | null;
    return canvas ? use(canvas) : null;
  }

  private resetDrawState(): void {
    this.ready = false;
    this.rendered = null;
    this.busy = false; // 旧页面的绘制循环会因代号变化自行退出
    this.inFlight = null; // 旧截图会按代号变化自行放弃
  }

  private dropPending(): void {
    if (!this.pending) return;
    const p = this.pending;
    this.pending = null;
    disposePage(p);
  }

  /** 后台页面就绪：先画好当前时间，再换上 */
  private async promote(page: Page): Promise<void> {
    const win = page.iframe.contentWindow as PageWindow | null;
    const t = this.target ?? 0;
    try {
      const r = win?.renderFrame?.(t) as unknown;
      if (r && typeof (r as Promise<unknown>).then === 'function') await r;
    } catch (e) {
      if (page !== this.pending) return;
      this.dropPending();
      if (this.ready) this.onStatus({ state: 'ready', stale: `renderFrame(${t.toFixed(3)}) 出错：${errMsg(e)}` });
      return;
    }
    if (page !== this.pending) return; // 期间又有新的刷新
    const old = this.page;
    this.pending = null;
    this.page = page;
    this.generation++;
    this.resetDrawState();
    this.ready = true;
    this.rendered = t;
    page.iframe.classList.remove('pending');
    if (old) disposePage(old);
    this.onStatus({ state: 'ready' });
    if (this.target !== this.rendered) void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const gen = this.generation;
    try {
      while (this.ready && !this.capturing && gen === this.generation && this.target !== null && this.target !== this.rendered) {
        const t = this.target;
        await this.callRender(gen, t);
        if (gen !== this.generation) return;
        this.rendered = t;
      }
    } finally {
      if (gen === this.generation) this.busy = false;
    }
  }

  /** 调用一次 renderFrame；记下进行中的那次，截图会等它画完，保证同一时刻只有一次在画 */
  private callRender(gen: number, t: number): Promise<void> {
    const run = (async () => {
      const win = this.page?.iframe.contentWindow as PageWindow | null;
      if (!win?.renderFrame) return;
      const a = performance.now();
      try {
        const r = win.renderFrame(t) as unknown;
        if (r && typeof (r as Promise<unknown>).then === 'function') await r;
      } catch (e) {
        if (gen !== this.generation) return; // 旧页面的错误不影响新页面
        this.ready = false;
        this.onStatus({ state: 'error', message: `renderFrame(${t.toFixed(3)}) 出错：${errMsg(e)}` });
      }
      this.lastRenderMs = performance.now() - a;
    })();
    this.inFlight = run;
    void run.finally(() => { if (this.inFlight === run) this.inFlight = null; });
    return run;
  }

  /** 新建一个 iframe 并盯着它直到就绪或失败；返回的 Page 还没放进页面 */
  private openPage(url: string, h: PageHandlers): Page {
    const iframe = document.createElement('iframe');
    iframe.className = 'stage-media';
    iframe.tabIndex = -1;
    iframe.setAttribute('aria-hidden', 'true');
    iframe.src = url;

    const timers: number[] = [];
    let disposed = false;
    let done = false;
    let detachWinListeners: (() => void) | null = null;
    // 就绪后的运行时错误照样上报，所以 fail 不看 done
    const fail = (m: string) => { if (!disposed) { done = true; h.fail(m); } };
    const ready = () => { if (!disposed && !done) { done = true; h.ready(); } };

    // 从创建页面就开始计时（不等 load 事件）：脚本或文件一直读不完时，也能 5 秒提醒、30 秒报错
    const started = performance.now();
    let softShown = false;
    /** load 事件触发后才有值 */
    let loadedWin: PageWindow | null = null;
    const poll = () => {
      if (disposed || done) return;
      const win = loadedWin;
      if (win) {
        if (win.__error) return fail(`预览页面初始化失败：${win.__error}`);
        if (win.__ready && typeof win.renderFrame === 'function') return ready();
      }
      const waited = performance.now() - started;
      if (waited > HARD_TIMEOUT_MS) {
        return fail(win
          ? '预览页面 30 秒内没有就绪。可能是脚本出错，可以按 F12 看控制台。'
          : '预览页面 30 秒内没有加载完。可能有脚本或文件一直读不到，可以按 F12 看网络和控制台。');
      }
      if (!softShown && waited > SOFT_WAIT_MS) {
        softShown = true;
        h.soft(win !== null);
      }
      timers.push(window.setTimeout(poll, POLL_MS));
    };
    timers.push(window.setTimeout(poll, POLL_MS));

    const onLoad = () => {
      if (disposed) return;
      const win = iframe.contentWindow as PageWindow | null;
      if (!win) return fail('无法访问预览页面。');
      detachWinListeners?.(); // 页面自己重新导航时，换到新窗口上监听
      // 之后的运行时错误
      const onErr = (e: ErrorEvent) => fail(`预览页面出错：${e.message}`);
      const onRej = (e: PromiseRejectionEvent) => fail(`预览页面出错：${String(e.reason)}`);
      win.addEventListener('error', onErr);
      win.addEventListener('unhandledrejection', onRej);
      detachWinListeners = () => {
        try { win.removeEventListener('error', onErr); win.removeEventListener('unhandledrejection', onRej); } catch { /* 已卸载 */ }
      };
      // 加载阶段的 404：页面本身读不到立即报错；子资源只有脚本读不到才判失败
      //（图标、可选贴图等读不到不影响就绪，继续等 __ready）
      try {
        type WithStatus = { responseStatus?: number };
        const nav = win.performance.getEntriesByType('navigation')[0] as (PerformanceEntry & WithStatus) | undefined;
        if (nav?.responseStatus && nav.responseStatus >= 400) {
          return fail(`预览页面读取失败（${nav.responseStatus}）：${decodeURIComponent(new URL(url, location.href).pathname)}。请检查 studio.json 里的 page。`);
        }
        const badScripts = (win.performance.getEntriesByType('resource') as (PerformanceResourceTiming & WithStatus)[])
          .filter((r) => (r.responseStatus ?? 0) >= 400)
          .map((r) => decodeURIComponent(new URL(r.name).pathname))
          .filter((path) => /\.m?js$/i.test(path));
        if (badScripts.length && !win.__ready) return fail(`预览页面的脚本读取失败：${badScripts.join('、')}`);
      } catch { /* 浏览器不支持就跳过 */ }

      loadedWin = win;
      if (done) return;
      // 换成立即检查：先停掉已排好的那次，保证只有一条轮询
      for (const id of timers) clearTimeout(id);
      timers.length = 0;
      poll();
    };
    iframe.addEventListener('load', onLoad);

    return {
      url,
      iframe,
      dispose: () => {
        disposed = true;
        iframe.removeEventListener('load', onLoad);
        detachWinListeners?.();
        for (const id of timers) clearTimeout(id);
      },
    };
  }
}

function disposePage(p: Page): void {
  p.dispose();
  try { p.iframe.src = 'about:blank'; } catch { /* 忽略 */ }
  p.iframe.remove();
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
