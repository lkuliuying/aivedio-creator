// node tools/desktop-agents.ts                     只检查本机登录入口
// node tools/desktop-agents.ts --smoke codex       仅用选定的已登录订阅发一次固定文本
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge, hasCustomRoute, loginStatus } from '../desktop/agents.ts';
import type { AgentId } from '../shared/desktop.ts';

const agents: AgentId[] = ['codex', 'claude', 'agy'];
// This standalone connectivity check is explicitly subscription-only.
const { runAgent } = createAgentBridge(undefined, { policy: async () => 'subscription' });

// 不读取配置文件或密钥，不记录 CLI 的原始输出，无法确认订阅时不发请求。
async function status(id: AgentId, cwd: string) {
  try {
    const result = await loginStatus(id, cwd);
    if (hasCustomRoute(id)) return '存在自定义网关或 API 配置，未验证计费方式';
    if (result === 'native') return null;
    if (result === 'metered') return '检测到按量计费方式';
    if (result === 'unavailable') return '登录状态检查失败，未确认可用账号';
    return '未能确认已有订阅';
  } catch {
    return '登录状态检查失败，未确认可用账号';
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === '--smoke' && agents.includes(args[1] as AgentId))) {
    console.error('用法：node tools/desktop-agents.ts [--smoke codex|claude|agy]');
    process.exitCode = 2;
    return;
  }
  const cwd = await mkdtemp(join(tmpdir(), 'videocut-agent-check-'));
  try {
    for (const id of args.length ? [args[1] as AgentId] : agents) {
      const issue = await status(id, cwd);
      if (issue) {
        console.log(id, issue, '· 未发送请求');
        if (args.length) process.exitCode = 2;
        continue;
      }
      console.log(id, '已登录订阅入口');
      if (!args.length) continue;
      const signal = AbortSignal.timeout(90000);
      try {
        const reply = await runAgent({
          agent: id, mode: 'chat', cwd, signal,
          prompt: '试片室连通性检查。不要调用工具或访问文件。只回复大写英文 READY。',
          onProgress: message => console.log(id, message),
        });
        const ok = reply.text === 'READY' && !!reply.session;
        console.log(id, ok ? '固定文本与会话编号校验通过' : '有回复，未通过文本或会话编号校验');
        if (!ok) process.exitCode = 1;
      } catch (error) {
        console.error(id, signal.aborted ? '等待回应超时' : error instanceof Error ? error.message : '交办失败');
        process.exitCode = 1;
      }
    }
  } finally {
    await rmdir(cwd).catch(() => console.warn('检查目录非空，保留本次临时目录。'));
  }
}
await main();
