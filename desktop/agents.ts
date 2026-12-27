import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { AgentId, AgentInfo } from '../shared/desktop.ts';

const names: Record<AgentId, string> = { codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const exec = promisify(execFile);

export type AgentOptions = {
  agent: AgentId;
  cwd: string;
  mode: 'chat' | 'make';
  prompt: string;
  session?: string;
  signal: AbortSignal;
  onProgress: (message: string) => void;
};
type AgentReply = { text: string; session?: string };
type Command = { file: string; prefix?: string[] };

// 用可信搜索路径中的绝对路径，不能从作品目录查找同名程序。绕开 npm 的
// .cmd / .ps1 包装，让会话参数和中文输入都不经过命令解释器。
export function locateAgent(id: AgentId): Command {
  const windows = process.platform === 'win32';
  const paths = (process.env.PATH ?? '').split(delimiter).map(p => p.replace(/^"(.*)"$/, '$1'));
  if (windows && process.env.LOCALAPPDATA) {
    paths.push(join(process.env.LOCALAPPDATA, 'Programs/OpenAI/Codex/bin'), join(process.env.LOCALAPPDATA, 'agy/bin'));
  }
  if (windows && process.env.USERPROFILE) paths.push(join(process.env.USERPROFILE, '.local/bin'));
  const exists = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile();
  for (const dir of paths) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, windows ? id + '.exe' : id);
    if (exists(file)) return { file };
    if (!windows || id === 'agy' || !exists(join(dir, id + '.cmd'))) continue;
    const bin = join(dir, 'node_modules', id === 'claude' ? '@anthropic-ai/claude-code' : '@openai/codex');
    const native = join(bin, 'bin', id + '.exe');
    if (exists(native)) return { file: native };
    const script = join(bin, id === 'claude' ? 'cli.js' : 'bin/codex.js');
    if (exists(script)) return { file: process.execPath, prefix: [script] };
  }
  throw new Error('未找到 ' + names[id] + '，请安装对应 CLI 并重新检测。');
}

function environment(command: Command) {
  const env = { ...process.env };
  // 复用 Agent 自己的登录。不要意外采用启动桌面应用的终端里设置的付费 API Key。
  for (const key of Object.keys(env)) {
    if (/^(?:(OPENAI|CODEX|ANTHROPIC|GOOGLE|GEMINI)_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY)|NODE_OPTIONS|ELECTRON_RUN_AS_NODE)$/i.test(key)) delete env[key];
    // 不把原生登录令牌转发到为另一份凭据指定的网关。
    if (/^(?:ANTHROPIC_(BASE_URL|MODEL|DEFAULT_.*_MODEL(?:_NAME)?)|OPENAI_BASE_URL|CODEX_BASE_URL)$/i.test(key)) delete env[key];
  }
  if (command.file === process.execPath && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}

const loginArgs: Record<AgentId, string[]> = {
  codex: ['login', 'status'],
  claude: ['--restricted', '--strict-mcp-config', 'auth', 'status', '--json'],
  agy: ['login', '--status'],
};
const routed: Record<AgentId, RegExp> = {
  codex: /^(CODEX|OPENAI)_(API_KEY|BASE_URL|ACCESS_TOKEN)$/,
  claude: /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY))$/,
  agy: /^(GOOGLE|GEMINI|AGY|ANTIGRAVITY)_(API_KEY|BASE_URL|CLOUD_PROJECT|GENAI_USE_VERTEXAI)$/,
};
export function hasCustomRoute(id: AgentId) {
  return Object.keys(process.env).some(key => routed[id].test(key.toUpperCase()) && process.env[key]);
}

/** 检查子进程实际会采用的登录方式。只保留分类，原始状态可能含账号资料。 */
export async function loginStatus(id: AgentId, cwd: string, signal?: AbortSignal, command = locateAgent(id)) {
  try {
    const { stdout, stderr } = await exec(command.file, [...command.prefix ?? [], ...loginArgs[id]], {
      cwd, env: environment(command), signal, windowsHide: true, timeout: 30000, maxBuffer: 128 * 1024,
    });
    const output = stdout + '\n' + stderr;
    if (id === 'claude') {
      const auth = JSON.parse(stdout);
      if (!auth.loggedIn) return 'unavailable';
      if (/api|token|third/i.test(auth.authMethod) || /bedrock|vertex|foundry/i.test(auth.apiProvider)) return 'metered';
      if (auth.authMethod === 'claude.ai' && /^(pro|max|ultra)$/i.test(auth.subscriptionType)) return 'native';
    } else {
      if (/pay-as-you-go|Cloud billing|API key/i.test(output)) return 'metered';
      if (id === 'codex' ? /Logged in using ChatGPT/i.test(output) : /Google AI (Pro|Plus|Ultra)/i.test(output)) return 'native';
    }
    return 'unknown';
  } catch {
    signal?.throwIfAborted();
    return 'unavailable';
  }
}

// Codex 的严格 schema 要求每个对象声明全部必填字段。文件交付时 draw 传空串。
function record(properties: Record<string, unknown>) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}
const numeric = { type: 'number' }, textField = { type: 'string' };
const deliverySchema = record({
  summary: textField, duration: numeric, width: { type: 'integer' }, height: { type: 'integer' }, fps: numeric,
  shots: { type: 'array', items: record({ title: textField, start: numeric, end: numeric, description: textField }) },
  cues: { type: 'array', items: record({
    kind: { type: 'string', enum: ['voice', 'ambience', 'effect'] }, text: textField, start: numeric,
    duration: { type: 'number', description: '0.05 到 600 秒。旁白填写预计时长，实际使用自然语速。' },
  }) },
  draw: { type: 'string', description: '完整可执行的 Canvas 绘制函数体。已交回文件时填空字符串。' },
});

function invocation({ agent, mode, session, prompt }: AgentOptions, schema?: string) {
  if (session !== undefined && !uuid.test(session)) throw new Error('无法识别会话编号，请发起新会话。');
  if (!prompt.trim()) throw new Error('请填写创作要求。');
  const make = mode === 'make';
  if (agent === 'codex') {
    const args = ['exec', '--json', '--skip-git-repo-check', '--ignore-user-config',
      '--sandbox', make ? 'workspace-write' : 'read-only', '--disable', 'shell_tool',
      '-c', 'web_search="disabled"', '-c', 'sandbox_workspace_write.network_access=false'];
    if (schema) args.push('--output-schema', schema);
    if (session) args.push('resume', session);
    args.push('-');
    return { args, input: prompt };
  }
  if (agent === 'claude') {
    const args = ['--print', '--verbose', '--output-format', 'stream-json', '--restricted',
      '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
      '--permission-mode', make ? 'acceptEdits' : 'plan',
      '--tools', make ? 'Read,Glob,Grep,Edit,Write' : 'Read,Glob,Grep'];
    if (session) args.push('--resume', session);
    return { args, input: prompt };
  }
  // agy 的 stream-json 输入是一行一条消息，不使用 -p 传递用户文本。
  const deny = ['command(*)', 'unsandboxed(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'];
  if (!make) deny.push('write_file(*)');
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands', '--no-server',
    '--mode', make ? 'accept-edits' : 'plan', '--settings', JSON.stringify({ permissions: { deny } })];
  if (session) args.push('--conversation', session);
  return { args, input: JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n' };
}

type Event = Record<string, unknown>;
function object(value: unknown): Event {
  return value && typeof value === 'object' ? value as Event : {};
}
function message(value: unknown) {
  return typeof value === 'string' ? value : typeof object(value).message === 'string' ? String(object(value).message) : '';
}

type Quota = 'limited' | 'extra' | 'available' | 'unknown';
function codexQuota(result: Event): Quota {
  // 保留对旧版单桶响应的支持。其他模型或独立审查额度不影响本次制作。
  const limit = object(object(result.rateLimitsByLimitId).codex ?? result.rateLimits);
  const windows = [object(limit.primary), object(limit.secondary)];
  // 有额外额度余额不等于已在使用额外额度。
  if (limit.usingCredits === true || limit.isUsingCredits === true || object(limit.credits).inUse === true) return 'extra';
  if (limit.rateLimitReachedType || limit.limitReached === true ||
      windows.some(w => w.limitReached === true || Number(w.usedPercent) >= 100)) return 'limited';
  return windows.some(w => Number.isFinite(w.usedPercent)) ? 'available' : 'unknown';
}

// app-server 的只读查询，不创建会话、不调用模型、不消费额度或触发额度重置。
async function readCodexQuota(command: Command, signal: AbortSignal): Promise<Quota> {
  const child = spawn(command.file, [...command.prefix ?? [], 'app-server', '--stdio'], {
    cwd: tmpdir(), env: environment(command), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const close = () => { lines.close(); child.kill(); };
  const timeout = setTimeout(close, 15000);
  signal.addEventListener('abort', close, { once: true });
  child.on('error', () => lines.close());
  child.stdin.on('error', () => lines.close());
  const send = (payload: Event) => child.stdin.write(JSON.stringify(payload) + '\n');
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'videocut', title: 'VideoCut', version: '1.0' }, capabilities: {} } });
    for await (const raw of lines) {
      let event: Event;
      try { event = object(JSON.parse(raw)); } catch { continue; }
      if (event.id === 1 && event.result) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'account/rateLimits/read' });
      } else if (event.id === 2) {
        return codexQuota(object(event.result));
      } else if (event.error) break;
    }
  } catch { /* 老版 CLI 可能不支持该协议。 */ }
  finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', close);
    close();
  }
  return 'unknown';
}

// 只展示任务阶段，不将工具参数、推理过程、认证信息或整段原始日志发往窗口。
function problem(name: string, reason: string) {
  if (/quota|rate.?limit|usage.?limit|429|额度/i.test(reason)) return new Error(name + ' 额度已用完或触发限流，请稍后重试或更换成员。');
  if (/unauthorized|login|log.?in|sign.?in|authenticat|401|not logged|未登录/i.test(reason)) return new Error('请先在 ' + name + ' 中登录，再重新交办。');
  if (/permission|denied|forbidden|403|拒绝/i.test(reason)) return new Error(name + ' 未获得所需权限。请检查任务目录、工具权限或账号状态。');
  if (/connection|network|fetch failed|ENOTFOUND|ETIMEDOUT|ECONN/i.test(reason)) return new Error(name + ' 连接失败，请检查网络后重试。');
  if (/unknown (option|argument|flag)|unrecognized|not defined|unexpected argument/i.test(reason)) return new Error(name + ' 当前版本不支持所需命令参数，请更新 CLI。');
  return new Error(name + ' 未能完成交办，请检查 CLI 版本、登录状态及任务权限。');
}

function reader(options: AgentOptions) {
  let session = options.session;
  let text = '', error = '', progress = '';
  let done = false;
  function report(value: string) {
    if (!done && progress !== value) options.onProgress(progress = value);
  }
  function line(raw: string) {
    let event: Event;
    try { event = object(JSON.parse(raw)); } catch { return; }
    const result = object(event.result);
    const id = event.thread_id ?? event.session_id ?? event.conversation_id ?? result.conversation_id;
    if (typeof id === 'string' && uuid.test(id)) session = id;
    if (options.agent === 'codex') {
      const item = object(event.item);
      if (event.type === 'turn.started') report('已接单，正在构思');
      if (event.type === 'item.started') report(item.type === 'file_change' ? '正在修改工作副本' : '正在处理任务');
      if (event.type === 'item.completed' && item.type === 'agent_message') text = message(item.text);
      if (event.type === 'turn.failed' || event.type === 'error') error = message(event.error) || message(event.message);
      // Codex 在网络重试时也会发出 error，最终结果以 turn 结束事件为准。
      if (event.type === 'turn.completed') { error = ''; done = true; }
    } else if (options.agent === 'claude') {
      if (event.type === 'system' && event.subtype === 'init') report('已接单，正在构思');
      if (event.type === 'assistant') report('正在处理任务');
      if (event.type === 'result') {
        done = event.subtype === 'success' && !event.is_error;
        if (done) text = message(event.result);
        else error = message(event.result) || String(event.errors ?? '');
      }
    } else {
      if (event.event === 'init') report('已接单，正在构思');
      if (event.event === 'step_update') report(object(event.step_update).step_type === 'agent_response' ? '正在整理回复' : '正在处理任务');
      if (event.event === 'result') {
        done = result.status === 'SUCCESS';
        if (done) text = message(result.response);
        else error = message(result.error);
      }
    }
  }
  function finish(code: number | null, diagnostic: string): AgentReply {
    if (code !== 0 || error || !done) throw problem(names[options.agent], error || diagnostic);
    if (!text.trim()) throw new Error(names[options.agent] + ' 没有返回有效内容，请重试。');
    return { text: text.trim(), session };
  }
  return { line, finish };
}

// 仅停止这次交办创建的进程树。直接终止 npm 包装层会遗留仍在写文件的子进程。
function stop(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const kill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/taskkill.exe');
    execFile(kill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 1500 }, error => { if (error) child.kill(); });
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); }
  }
}

function execute(command: Command, options: AgentOptions, schema?: string): Promise<AgentReply> {
  const { input, args } = invocation(options, schema);
  const { signal, agent } = options;
  const protocol = reader(options);
  const child = spawn(command.file, [...command.prefix ?? [], ...args], {
    cwd: options.cwd, env: environment(command), windowsHide: true, detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let tail = '', diagnostic = '', failure: Error | undefined;
    const abort = () => stop(child);
    signal.addEventListener('abort', abort, { once: true });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-4096); });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (failure || signal.aborted) return;
      const lines = (tail + chunk).split('\n');
      tail = lines.pop()!;
      if (tail.length > 8 * 1024 * 1024) {
        failure = new Error('单条回复过大，请将长片分段制作。');
        stop(child);
        return;
      }
      for (const line of lines) protocol.line(line);
    });
    child.once('error', () => { failure = new Error('启动 ' + names[agent] + ' 失败，请检查安装和工作目录。'); });
    child.stdin.on('error', () => { diagnostic += ' stdin closed'; });
    child.once('close', code => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) return reject(signal.reason);
      if (failure) return reject(failure);
      try {
        if (tail) protocol.line(tail);
        resolve(protocol.finish(code, diagnostic));
      } catch (e) { reject(e); }
    });
    child.stdin.end(input, 'utf8');
  });
}

/** 注入本地替身使协议测试无需账号，也不会误用真实命令。 */
export function createAgentBridge(find = locateAgent) {
  async function detectAgents(): Promise<AgentInfo[]> {
    return Promise.all((Object.keys(names) as AgentId[]).map(async id => {
      const name = names[id];
      try {
        const command = find(id);
        const { stdout } = await exec(command.file, [...command.prefix ?? [], '--version'], {
          windowsHide: true, env: environment(command), timeout: 8000, maxBuffer: 64 * 1024,
        });
        const version = stdout.trim().split(/\r?\n/)[0].slice(0, 100);
        if (version) return { id, name, available: true, version };
      } catch { /* 不向 UI 传递进程参数或日志 */ }
      return { id, name, available: false, error: '未找到可用的 ' + name + '，请检查安装及 PATH。' };
    }));
  }
  async function runAgent(options: AgentOptions) {
    options.signal.throwIfAborted();
    if (!Object.hasOwn(names, options.agent)) throw new Error('未知的 Agent。');
    if (!isAbsolute(options.cwd)) throw new Error('任务需要独立的绝对工作目录。');
    const command = find(options.agent);
    const status = await loginStatus(options.agent, options.cwd, options.signal, command);
    if (status === 'metered') throw new Error(names[options.agent] + ' 当前使用 API 或按量计费渠道，未发送任务。请使用已有订阅登录。');
    if (status === 'unavailable') {
      const reason = hasCustomRoute(options.agent) ? '检测到自定义网关，为避免额外计费，本次仅尝试原生订阅。' : '';
      throw new Error(reason + '未确认 ' + names[options.agent] + ' 登录状态，请检查本机 CLI 及订阅登录。');
    }
    options.signal.throwIfAborted();
    if (options.agent !== 'codex') return execute(command, options);
    const quota = await readCodexQuota(command, options.signal);
    options.signal.throwIfAborted();
    if (quota === 'limited') throw new Error('Codex 订阅额度已达上限，未发送任务。请等额度恢复后再试。');
    if (quota === 'extra') throw new Error('Codex 正在使用额外额度，为避免额外计费，未发送任务。');
    if (quota === 'unknown') {
      if (status !== 'native') throw new Error('无法确认 Codex 订阅与额度，未发送任务。');
      options.onProgress('无法读取用量，仅使用当前 ChatGPT 登录');
    }
    options.signal.throwIfAborted();
    if (options.mode === 'chat') return execute(command, options);
    // 临时 schema 与制作副本分开存放，不会被工作区扫描或同步回原工程。
    const dir = await mkdtemp(join(tmpdir(), 'videocut-contract-'));
    const schema = join(dir, 'delivery.json');
    try {
      await writeFile(schema, JSON.stringify(deliverySchema), { flag: 'wx' });
      options.signal.throwIfAborted();
      return await execute(command, options, schema);
    } finally {
      await unlink(schema).catch(() => {});
      await rmdir(dir).catch(() => {});
    }
  }
  return { detectAgents, runAgent };
}

export const { detectAgents, runAgent } = createAgentBridge();
