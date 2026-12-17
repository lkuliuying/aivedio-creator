// 实时预览控制器（设计稿 3.2）：管理嵌入的作品页面，按“只保留最新目标”的方式调用 renderFrame。
import type { LivePageProtocol } from '../../../shared/studio-config.ts';

export type LiveStatus =
  | { state: 'loading'; note?: string }
  | { state: 'ready' }
  | { state: 'error'; message: string };

type PageWindow = Window & Partial<LivePageProtocol>;

const POLL_MS = 100;
const SOFT_WAIT_MS = 5000;
const HARD_TIMEOUT_MS = 30000;

export class LivePreview {
  private host: HTMLElement;
  private onStatus: (s: LiveStatus) => void;
  private iframe: HTMLIFrameElement | null = null;
  private generation = 0;
  private cleanup: (() => void) | null = null;
  private ready = false;
  private canvasSelector = '#c';

  private target: number | null = null;
  private rendered: number | null = null;
  private busy = false;
  private capturing = false;
  private inFlight: Promise<void> | null = null;
  private lastRenderMs = 0;

  constructor(host: HTMLElement, onStatus: (s: LiveStatus) => void) {
    this.host = host;
    this.onStatus = onStatus;
  }

  get isReady(): boolean { return this.ready; }
  /** 最近一次 renderFrame 的耗时（毫秒），供界面显示 */
  get renderMs(): number { return this.lastRenderMs; }

  /** 加载（或整体替换）作品页面。initialTime 为就绪后立即要画的时间。 */
  load(url: string, canvasSelector: string, initialTime: number): void {
    this.unload();
    const gen = ++this.generation;
    this.canvasSelector = canvasSelector;
    this.ready = false;
    this.rendered = null;
    this.busy = false; // 旧页面的绘制循环会因代号变化自行退出
    this.capturing = false;
    this.inFlight = null;
    this.target = initialTime;
    this.onStatus({ state: 'loading' });

    const iframe = document.createElement('iframe');
    iframe.className = 'stage-media';
    iframe.tabIndex = -1;
    iframe.setAttribute('aria-hidden', 'true');
    iframe.src = url;
    this.iframe = iframe;

    const timers: number[] = [];
    let detachWinListeners: (() => void) | null = null;
    const alive = () => gen === this.generation;
    const fail = (message: string) => {
      if (!alive()) return;
      this.ready = false;
      this.onStatus({ state: 'error', message });
    };

    const onLoad = () => {
      if (!alive()) return;
      const win = iframe.contentWindow as PageWindow | null;
      if (!win) return fail('无法访问预览页面。');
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

      const started = performance.now();
      let softShown = false;
      const poll = () => {
        if (!alive()) return;
        if (win.__error) return fail(`预览页面初始化失败：${win.__error}`);
        if (win.__ready && typeof win.renderFrame === 'function') {
          this.ready = true;
          this.onStatus({ state: 'ready' });
          void this.drain(); // 作品自己会先画第 0 秒，这里立即补画当前时间
          return;
        }
        const waited = performance.now() - started;
        if (waited > HARD_TIMEOUT_MS) return fail('预览页面 30 秒内没有就绪。可能是脚本出错，可以按 F12 看控制台。');
        if (!softShown && waited > SOFT_WAIT_MS) {
          softShown = true;
          this.onStatus({ state: 'loading', note: '页面已加载但还没就绪，可能脚本出错，继续等待…' });
        }
        timers.push(window.setTimeout(poll, POLL_MS));
      };
      poll();
    };
    iframe.addEventListener('load', onLoad);

    this.cleanup = () => {
      iframe.removeEventListener('load', onLoad);
      detachWinListeners?.();
      for (const id of timers) clearTimeout(id);
    };
    this.host.prepend(iframe);
  }

  /** 卸载当前页面：清掉轮询和监听，先换成空白页再移除，尽快释放 WebGL */
  unload(): void {
    this.generation++;
    this.cleanup?.();
    this.cleanup = null;
    this.ready = false;
    if (this.iframe) {
      const old = this.iframe;
      this.iframe = null;
      try { old.src = 'about:blank'; } catch { /* 忽略 */ }
      old.remove();
    }
  }

  /** 请求画时间 t 的帧：正在画就只记下最新目标，画完立刻补画 */
  requestRender(t: number): void {
    this.target = t;
    if (this.ready && !this.busy && !this.capturing) void this.drain();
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
      const win = this.iframe?.contentWindow as PageWindow | null;
      if (!win?.renderFrame) return;
      const a = performance.now();
      try {
        const r = win.renderFrame(t) as unknown;
        if (r && typeof (r as Promise<unknown>).then === 'function') await r;
      } catch (e) {
        if (gen !== this.generation) return; // 旧页面的错误不影响新页面
        this.ready = false;
        this.onStatus({ state: 'error', message: `renderFrame(${t.toFixed(3)}) 出错：${e instanceof Error ? e.message : String(e)}` });
      }
      this.lastRenderMs = performance.now() - a;
    })();
    this.inFlight = run;
    void run.finally(() => { if (this.inFlight === run) this.inFlight = null; });
    return run;
  }

  /**
   * 截图：等进行中的绘制画完，独占地画一次时间 t，紧接着把画布交给 use（同步取像素，避免画布被清空）。
   * 页面被替换或出错时返回 null。
   */
  async capture<T>(t: number, use: (canvas: HTMLCanvasElement) => T): Promise<T | null> {
    const gen = this.generation;
    this.capturing = true;
    try {
      while (this.inFlight) await this.inFlight;
      if (gen !== this.generation || !this.ready || !this.iframe) return null;
      const win = this.iframe.contentWindow as PageWindow | null;
      if (!win?.renderFrame) return null;
      await this.callRender(gen, t);
      if (gen !== this.generation || !this.ready) return null;
      this.rendered = t;
      const canvas = win.document.querySelector(this.canvasSelector) as HTMLCanvasElement | null;
      return canvas ? use(canvas) : null;
    } finally {
      if (gen === this.generation) {
        this.capturing = false;
        if (this.target !== this.rendered) void this.drain();
      }
    }
  }
}
