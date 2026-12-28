// 一次把工作台接到 Claude Code 和 Codex（docs/p2/接入.md 第 2 节）。
//
//   npm run mcp:connect               注册两个 AI（已经接好的跳过）
//   npm run mcp:connect -- --check    只检查，不改任何配置
//   npm run mcp:connect -- --force    已有一个不一样的 studio 时，换成工作台的
//   npm run mcp:connect -- --remove   从两个 AI 里去掉 studio
//
// 改的是两个 AI 的用户级配置，只动名为 studio 的那一项。
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const NAME = 'studio';
const MCP_PATH = resolve(import.meta.dirname, '../server/mcp.ts').replaceAll('\\', '/');
const MIN_NODE = [24, 2];

interface Agent {
  label: string;
  cli: string;
  actor: string;
  get(): Current;
  add(): Result;
  remove(): Result;
}

interface Result { ok: boolean; output: string }

/** 当前配置：none 没有；ok 和工作台的一致；other 有同名但不一样（detail 说明哪里不同） */
type Current =
  | { state: 'none' }
  | { state: 'ok' }
  | { state: 'other'; detail: string; removable: boolean }
  | { state: 'error'; detail: string };

/** Windows 上 claude、codex 是 .cmd，要经过命令行解释器；拼成一条命令，参数有空格就加引号 */
function run(args: string[]): Result {
  const line = args.map((a) => (/^[\w\-./:=@]+$/.test(a) ? a : `"${a.replaceAll('"', '\\"')}"`)).join(' ');
  const r = spawnSync(line, { shell: true, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function installed(cli: string): boolean {
  return run([cli, '--version']).ok;
}

const samePath = (a: string, b: string) => a.replaceAll('\\', '/').toLowerCase() === b.replaceAll('\\', '/').toLowerCase();

function expectedArgs(actor: string) {
  return [MCP_PATH, '--actor', actor];
}

const claude: Agent = {
  label: 'Claude Code',
  cli: 'claude',
  actor: 'ai:claude',
  get() {
    const r = run(['claude', 'mcp', 'get', NAME]);
    if (!r.ok) return /No MCP server named/i.test(r.output) ? { state: 'none' } : { state: 'error', detail: r.output };
    const field = (name: string) => new RegExp(`^\\s*${name}:\\s*(.*)$`, 'm').exec(r.output)?.[1].trim() ?? '';
    const scope = field('Scope');
    const command = field('Command');
    const args = field('Args').split(/\s+/);
    const want = expectedArgs(this.actor);
    const user = /^User/i.test(scope);
    if (user && command === 'node' && args.length === want.length && samePath(args[0], want[0]) && args.slice(1).join(' ') === want.slice(1).join(' ')) {
      return { state: 'ok' };
    }
    return {
      state: 'other',
      detail: `范围：${scope || '未知'}；命令：${command} ${args.join(' ')}`,
      // 只自动处理用户级的；作品目录里的项目级配置要你自己决定
      removable: user,
    };
  },
  add() {
    return run(['claude', 'mcp', 'add', '-s', 'user', NAME, '--', 'node', ...expectedArgs(this.actor)]);
  },
  remove() {
    return run(['claude', 'mcp', 'remove', NAME, '-s', 'user']);
  },
};

const codex: Agent = {
  label: 'Codex',
  cli: 'codex',
  actor: 'ai:codex',
  get() {
    const r = run(['codex', 'mcp', 'get', NAME, '--json']);
    if (!r.ok) return /No MCP server named/i.test(r.output) ? { state: 'none' } : { state: 'error', detail: r.output };
    let cfg: { transport?: { type?: string; command?: string; args?: string[] } };
    try {
      cfg = JSON.parse(r.output.slice(r.output.indexOf('{')));
    } catch {
      return { state: 'error', detail: '读不懂 codex 的输出：' + r.output.slice(0, 200) };
    }
    const t = cfg.transport ?? {};
    const args = t.args ?? [];
    const want = expectedArgs(this.actor);
    if (t.type === 'stdio' && t.command === 'node' && args.length === want.length && samePath(args[0], want[0]) && args.slice(1).join(' ') === want.slice(1).join(' ')) {
      return { state: 'ok' };
    }
    return { state: 'other', detail: `类型：${t.type ?? '未知'}；命令：${t.command ?? ''} ${args.join(' ')}`, removable: true };
  },
  add() {
    return run(['codex', 'mcp', 'add', NAME, '--', 'node', ...expectedArgs(this.actor)]);
  },
  remove() {
    return run(['codex', 'mcp', 'remove', NAME]);
  },
};

function nodeOk(): boolean {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

/** 处理一个 AI，返回是否成功（没装这个 AI 不算失败） */
function handle(agent: Agent, mode: 'add' | 'check' | 'remove', force: boolean): boolean {
  const say = (text: string) => console.log(`${agent.label}：${text}`);
  if (!installed(agent.cli)) {
    say(`没找到 ${agent.cli} 命令，跳过（没装这个 AI 就不用管）。`);
    return true;
  }
  const cur = agent.get();
  if (cur.state === 'error') {
    say('检查失败：' + cur.detail);
    return false;
  }

  if (mode === 'check') {
    if (cur.state === 'ok') say('已接好。');
    else if (cur.state === 'none') say('还没接入，运行 npm run mcp:connect。');
    else say(`有一个不一样的 ${NAME}（${cur.detail}）。要换成工作台的，运行 npm run mcp:connect -- --force。`);
    return cur.state === 'ok';
  }

  if (mode === 'remove') {
    if (cur.state === 'none') { say('本来就没有，不用去掉。'); return true; }
    if (cur.state === 'other' && !cur.removable) { say(`这个 ${NAME} 不是用户级配置（${cur.detail}），没有动它。`); return false; }
    const r = agent.remove();
    say(r.ok ? '已去掉。' : '去掉失败：' + r.output);
    return r.ok;
  }

  if (cur.state === 'ok') { say('已接好，跳过。'); return true; }
  if (cur.state === 'other') {
    if (!force) {
      say(`已经有一个不一样的 ${NAME}（${cur.detail}），没有动它。确认要换成工作台的，运行 npm run mcp:connect -- --force。`);
      return false;
    }
    if (!cur.removable) { say(`这个 ${NAME} 不是用户级配置（${cur.detail}），没法自动替换，请手动处理。`); return false; }
    const r = agent.remove();
    if (!r.ok) { say('去掉旧配置失败：' + r.output); return false; }
  }
  const r = agent.add();
  if (!r.ok) { say('接入失败：' + r.output); return false; }
  const after = agent.get();
  say(after.state === 'ok' ? '已接入。' : '命令运行了，但检查结果不对，请把上面的输出发给 Claude。');
  return after.state === 'ok';
}

const { values } = parseArgs({
  options: { check: { type: 'boolean' }, force: { type: 'boolean' }, remove: { type: 'boolean' } },
});
const mode = values.remove ? 'remove' : values.check ? 'check' : 'add';

if (!nodeOk()) {
  console.log(`Node 版本是 ${process.versions.node}，工作台需要 ${MIN_NODE.join('.')} 以上，请先升级 Node。`);
  process.exit(1);
}

let ok = true;
for (const agent of [claude, codex]) ok = handle(agent, mode, !!values.force) && ok;

if (mode === 'add' && ok) {
  console.log('\n完成。已经打开的 Claude Code 或 Codex 要关掉重开才会看到 studio 工具。');
  console.log('用之前记得先运行 npm run server（工作台要开着）。');
}
process.exitCode = ok ? 0 : 1;
