import type { Readable, Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import {
  ACTOR_HEADER_PATTERN, DEFAULT_SERVER_PORT, MCP_INSTRUCTIONS, MCP_PROTOCOL_VERSIONS, MCP_SERVER_INFO, MCP_TOOLS,
} from '../shared/index.ts';
import { isObject } from './config.ts';
import { callTool } from './mcp-tools.ts';

interface McpOptions {
  input: Readable;
  output: Writable;
  error: Writable;
  actor: string;
  baseUrl: string;
  fetch?: typeof fetch;
}

export function runMcp({ input, output, error, actor, baseUrl, fetch = globalThis.fetch }: McpOptions) {
  if (!actor.startsWith('ai:') || !ACTOR_HEADER_PATTERN.test(actor)) {
    throw new Error('请提供 --actor ai:<名字>，名字限 1 至 32 个英文字母、数字、下划线或短横线');
  }
  const controller = new AbortController();
  const { signal } = controller;
  const context = { actor, baseUrl: baseUrl.replace(/\/+$/, ''), fetch, signal };
  const pending: string[] = [];
  let blocked = false;
  function flush() {
    blocked = false;
    while (pending.length) {
      if (!output.write(pending.shift()!)) {
        blocked = true;
        output.once('drain', flush);
        return;
      }
    }
  }
  function reply(id: unknown, body: object) {
    if (signal.aborted) return;
    pending.push(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
    if (!blocked) flush();
  }
  function fail(id: unknown, code: number, message: string) {
    reply(id, { error: { code, message } });
  }
  function handle(line: string) {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return fail(null, -32700, '无法解析 JSON 消息');
    }
    if (!isObject(msg) || !('id' in msg)) return;
    const { id, method } = msg;
    const params = msg.params ?? {};
    const ok = (result: unknown) => reply(id, { result });
    if (typeof method !== 'string' || !isObject(params)) return fail(id, -32602, '方法名或参数格式不正确');
    switch (method) {
      case 'initialize': {
        const { protocolVersion, clientInfo } = params;
        if (typeof protocolVersion !== 'string' || (clientInfo !== undefined &&
            (!isObject(clientInfo) || typeof clientInfo.name !== 'string' || typeof clientInfo.version !== 'string'))) {
          return fail(id, -32602, '请提供协议版本和正确的客户端信息');
        }
        error.write(`客户端 ${clientInfo?.name ?? '未知'} ${clientInfo?.version ?? '未知'}，请求协议版本 ${protocolVersion}\n`);
        return ok({
          protocolVersion: MCP_PROTOCOL_VERSIONS.find(v => v === protocolVersion) ?? MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} }, serverInfo: MCP_SERVER_INFO, instructions: MCP_INSTRUCTIONS,
        });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: MCP_TOOLS });
      case 'tools/call': {
        const tool = MCP_TOOLS.find(item => item.name === params.name);
        if (!tool) return fail(id, -32602, '工具名缺失或不存在，请先调用 tools/list');
        void callTool(tool, params.arguments ?? {}, context).then(ok);
        return;
      }
      default: fail(id, -32601, '不支持该方法');
    }
  }

  return new Promise<void>(resolve => {
    let buffer = '';
    function read(chunk: string) {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) if (line.trim()) handle(line);
    }
    function stop() {
      input.off('data', read);
      input.off('end', stop);
      input.off('close', stop);
      output.off('error', stop);
      output.off('drain', flush);
      pending.length = 0;
      controller.abort();
      resolve();
    }
    output.once('error', stop);
    input.once('end', stop).once('close', stop);
    input.setEncoding('utf8').on('data', read);
  });
}

if (import.meta.main) {
  console.log = console.info = console.error;
  try {
    const { values } = parseArgs({ options: { actor: { type: 'string' }, url: { type: 'string' } } });
    const baseUrl = values.url ?? process.env.STUDIO_URL ?? `http://127.0.0.1:${DEFAULT_SERVER_PORT}`;
    await runMcp({
      input: process.stdin, output: process.stdout, error: process.stderr, actor: values.actor ?? '', baseUrl,
    });
    process.exit(0);
  } catch (error) {
    console.error('MCP 启动失败，' + (error instanceof Error ? error.message : error));
    process.exitCode = 2;
  }
}
