import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

interface ExceptionDetails {
  exception?: { description?: string };
  text: string;
}

export type PageEvent =
  | { method: 'Network.responseReceived'; params: {
      type: string; frameId?: string; loaderId: string; response: { status: number };
    } }
  | { method: 'Page.frameNavigated'; params: { frame: { id: string; loaderId: string } } }
  | { method: 'Runtime.exceptionThrown'; params: { exceptionDetails: ExceptionDetails } };

export interface Reply {
  targetId?: string;
  sessionId?: string;
  frameId?: string;
  loaderId?: string;
  errorText?: string;
  result?: { value?: unknown };
  exceptionDetails?: ExceptionDetails;
  data?: string;
}

export interface Browser {
  send(method: string, params?: Record<string, unknown>): Promise<Reply>;
  subscribe(listener: (event: PageEvent) => void): () => void;
  close(): Promise<void>;
}

export class Disconnected extends Error {
  constructor() { super('浏览器调试连接已断开'); }
}

export async function timeout<T>(task: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(label + '超时')), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function executable() {
  const dirs = [process.env.ProgramFiles ?? 'C:/Program Files',
    process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', process.env.LOCALAPPDATA];
  const candidates = [process.env.STUDIO_CHROME,
    ...dirs.map(dir => dir && join(dir, 'Google/Chrome/Application/chrome.exe')),
    ...dirs.map(dir => dir && join(dir, 'Microsoft/Edge/Application/msedge.exe'))];
  const path = candidates.find(path => path && existsSync(path));
  if (!path) throw new Error('找不到 Chrome 或 Edge，请设置 STUDIO_CHROME');
  return path;
}

// 使用浏览器级连接。页面命令带上目标会话，Browser.close 在页面崩溃后仍可用。
function connect(socket: WebSocket) {
  let next = 0;
  let sessionId: string | undefined;
  let listener: ((event: PageEvent) => void) | undefined;
  const pending = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
  let lost = false;
  function disconnect() {
    lost = true;
    for (const item of pending.values()) item.reject(new Disconnected());
    pending.clear();
  }
  socket.onclose = socket.onerror = disconnect;
  socket.onmessage = event => {
    const msg = JSON.parse(String(event.data));
    if (msg.method === 'Target.detachedFromTarget' && msg.params.sessionId === sessionId) disconnect();
    if (sessionId && msg.sessionId === sessionId && (msg.method === 'Network.responseReceived' ||
        msg.method === 'Page.frameNavigated' || msg.method === 'Runtime.exceptionThrown')) {
      listener?.(msg);
      return;
    }
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    if (msg.error) item.reject(new Error(msg.error.message));
    else item.resolve(msg.result);
  };
  const send: Browser['send'] = (method, params = {}) => new Promise((resolve, reject) => {
    const browser = method === 'Browser.close';
    if (socket.readyState !== WebSocket.OPEN || (lost && !browser)) return reject(new Disconnected());
    const id = ++next;
    socket.send(JSON.stringify({ id, method, params, sessionId: browser ? undefined : sessionId }));
    pending.set(id, { resolve, reject });
  });
  return {
    send,
    // 渲染串行执行，同一页面同时只有一次导航在等待就绪。
    subscribe(callback: (event: PageEvent) => void) {
      listener = callback;
      return () => { listener = undefined; };
    },
    async attach() {
      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve();
        socket.addEventListener('error', () => reject(new Disconnected()), { once: true });
        socket.addEventListener('close', () => reject(new Disconnected()), { once: true });
      });
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const reply = await send('Target.attachToTarget', { targetId, flatten: true });
      sessionId = reply.sessionId;
      await Promise.all([send('Network.enable'), send('Page.enable'), send('Runtime.enable')]);
    },
  };
}

export async function launchChrome(): Promise<Browser> {
  const path = executable();
  const profile = await mkdtemp(join(tmpdir(), 'studio-chrome-'));
  const start = () => spawn(path, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
    '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-unsafe-webgpu',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  async function cleanup() {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
      .catch(error => console.warn('删除浏览器临时目录失败', profile, error));
  }
  let child: ReturnType<typeof start>;
  try {
    child = start();
  } catch (error) {
    await cleanup();
    throw error;
  }
  const exited = new Promise<void>(resolve => {
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });
  let socket: WebSocket | undefined;
  let connection: ReturnType<typeof connect> | undefined;
  async function close() {
    void connection?.send('Browser.close').catch(() => {});
    try {
      await timeout(exited, 2000, '关闭浏览器');
    } catch {
      if (child.pid && child.exitCode === null && !child.signalCode) {
        try {
          if (process.platform === 'win32') {
            await promisify(execFile)('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
          } else child.kill('SIGKILL');
          await timeout(exited, 2000, '终止浏览器');
        } catch (error) {
          console.warn('终止浏览器失败', error);
        }
      }
    } finally {
      socket?.close();
      await cleanup();
    }
  }

  try {
    const address = await timeout(new Promise<string>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', code => reject(new Error(`浏览器启动后退出，退出码 ${code}`)));
      let log = '';
      function read(chunk: string) {
        log = (log + chunk).slice(-8192);
        const match = /DevTools listening on (ws:\/\/\S+)\s/.exec(log);
        if (!match) return;
        child.stderr.off('data', read);
        child.stderr.resume();
        resolve(match[1]);
      }
      child.stderr.setEncoding('utf8').on('data', read);
    }), 15_000, '启动浏览器');
    socket = new WebSocket(address);
    connection = connect(socket);
    await timeout(connection.attach(), 10_000, '连接浏览器');
    return { send: connection.send, subscribe: connection.subscribe, close };
  } catch (error) {
    await close();
    throw error;
  }
}
