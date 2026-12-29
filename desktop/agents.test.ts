import assert from 'node:assert/strict';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAgentBridge, type AgentOptions } from './agents.ts';
import { resolveAgentModel } from '../shared/agentModels.ts';

const session = '019ac44e-318a-79ea-b24d-c95736c7093e';
const prompt = '半秒后再举杯。\n"雨夜" & %PATH% | @() $变量 <脚本> /model';
const answer = '镜头 甲 丨《晚雨》';
const opts: AgentOptions = {
  cwd: process.cwd(), prompt, mode: 'make', agent: 'codex',
  signal: new AbortController().signal, onProgress() {},
};

// 使用独立的本地 Node 子进程，走完整的 stdin/stdout、退出状态和取消逻辑。
// 测试不查找本机 CLI，不接触令牌、用户配置和网络。
type Billing = NonNullable<Parameters<typeof createAgentBridge>[1]>;
function fake(script: string, quota: object | null = { rateLimits: { primary: { usedPercent: 15 } } }, billing?: Billing) {
  return createAgentBridge(() => ({
    file: process.execPath,
    prefix: ['-e', `
      const assert = require('node:assert/strict');
      const args = process.argv.slice(1);
      const valueOf = key => args[args.indexOf(key) + 1];
      const emit = data => process.stdout.write(JSON.stringify(data) + '\\r\\n');
      const session = ${JSON.stringify(session)};
      const prompt = ${JSON.stringify(prompt)};
      const answer = ${JSON.stringify(answer)};
      if (args.includes('status') || args.includes('--status')) {
        if (args.includes('auth')) emit({loggedIn:true,authMethod:'claude.ai',subscriptionType:'pro'});
        else if (args.includes('--status')) console.log('Google AI Pro');
        else console.log('Logged in using ChatGPT');
        process.exit(0);
      }
      if (args.includes('app-server')) {
        const quota = ${JSON.stringify(quota)};
        if (!quota) process.exit(2);
        require('node:readline').createInterface({input:process.stdin}).on('line', raw => {
          const msg = JSON.parse(raw);
          if (msg.method === 'initialize') emit({id:msg.id,result:{}});
          else if (msg.method === 'account/rateLimits/read') emit({id:msg.id,result:quota});
          else assert.equal(msg.method, 'initialized');
        });
      } else {
      const input = require('node:fs').readFileSync(0, 'utf8');
      assert.ok(!args.includes(prompt));
      assert.ok(!args.some(v => v.includes('dangerously')));
      ${script}
      }
    `, '--'],
  }), billing);
}

test('Codex 能在中文和空格路径中通过 stdin 交办及恢复，处理分块与没有换行的最后一条', async t => {
  const cwd = await mkdtemp(join(tmpdir(), '试片室 交办 '));
  t.after(() => rmdir(cwd));
  const updates: string[] = [];
  const bridge = fake(`
    assert.match(process.cwd(), /试片室 交办 /);
    assert.equal(input, prompt);
    assert.equal(valueOf('--sandbox'), 'workspace-write');
    assert.ok(args.includes('--ignore-user-config'));
    assert.ok(args.includes('web_search="disabled"'));
    assert.equal(valueOf('--disable'), 'shell_tool');
    assert.deepEqual(args.slice(-3), ['resume', session, '-']);
    const schemaFile = valueOf('--output-schema');
    assert.ok(require('node:path').isAbsolute(schemaFile));
    assert.ok(!schemaFile.startsWith(process.cwd()));
    const schema = JSON.parse(require('node:fs').readFileSync(schemaFile, 'utf8'));
    for (const obj of [schema, schema.properties.shots.items, schema.properties.cues.items]) {
      assert.equal(obj.additionalProperties, false);
      assert.deepEqual(obj.required, Object.keys(obj.properties));
    }
    assert.equal(schema.properties.draw.type, 'string');
    assert.deepEqual(schema.properties.cues.items.properties.kind.enum, ['voice','ambience','effect']);
    emit({type:'thread.started',thread_id:session});
    emit({type:'turn.started'});
    emit({type:'error',message:'connection lost, retrying'});
    emit({type:'item.completed',item:{type:'reasoning',text:'private'}});
    emit({type:'item.started',item:{type:'file_change'}});
    const data = Buffer.from(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:answer}})+'\\n');
    const splitAt = data.indexOf(Buffer.from(answer))+1;
    process.stdout.write(data.subarray(0,splitAt));
    setTimeout(() => {
      process.stdout.write(data.subarray(splitAt));
      process.stdout.write(JSON.stringify({type:'turn.completed'}));
    }, 10);
  `);
  const result = await bridge.runAgent({ ...opts, session, cwd, onProgress: s => updates.push(s) });
  assert.deepEqual(result, { text: answer, session });
  assert.deepEqual(updates, ['已接单，正在构思', '正在修改工作副本']);
});

test('Claude 只读讨论使用受限模式，以最终结果为准，支持会话恢复', async () => {
  const bridge = fake(`
    assert.equal(input,prompt);
    assert.equal(valueOf('--resume'), session);
    assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config'));
    assert.equal(valueOf('--permission-mode'), 'plan');
    assert.equal(valueOf('--tools'), 'Read,Glob,Grep');
    assert.ok(args.includes('--verbose'));
    emit({type:'system',subtype:'init',session_id:session});
    emit({type:'assistant',message:{content:[{type:'text',text:'draft'}]}});
    emit({type:'result',subtype:'success',is_error:false,result:answer});
    emit({type:'system',subtype:'task_notification'});
  `);
  assert.deepEqual(await bridge.runAgent({ ...opts, agent: 'claude', mode: 'chat', session }), { text: answer, session });
});

test('Antigravity 用单条 NDJSON 发送多行文本，按 result.response 和 conversation_id 收片', async () => {
  const bridge = fake(`
    assert.equal(input.trim().split('\\n').length,1);
    assert.deepEqual(JSON.parse(input), {event:'user',message:{content:prompt}});
    assert.equal(valueOf('--input-format'),'stream-json');
    assert.equal(valueOf('--output-format'),'stream-json');
    assert.equal(valueOf('--conversation'),session);
    assert.ok(JSON.parse(valueOf('--settings')).permissions.deny.includes('mcp(*)'));
    emit({event:'init',conversation_id:session});
    emit({event:'step_update',step_update:{step_type:'agent_response',text_delta:'draft'}});
    emit({event:'result',result:{status:'SUCCESS',conversation_id:session,response:answer}});
  `);
  assert.deepEqual(await bridge.runAgent({ ...opts, agent: 'agy', session }), { text: answer, session });
});

test('三种 Agent 新会话都能返回自己的会话 ID', async () => {
  const bridge = fake(`
    assert.ok(!args.includes('resume') && !args.includes('--resume') && !args.includes('--conversation'));
    if (args.includes('exec')) {
      assert.equal(valueOf('--sandbox'),'read-only');
      assert.ok(!args.includes('--output-schema'));
      emit({type:'thread.started',thread_id:session});
      emit({type:'item.completed',item:{type:'agent_message',text:answer}});
      emit({type:'turn.completed'});
    } else if (args.includes('--print')) {
      emit({type:'result',subtype:'success',result:answer,session_id:session});
    } else {
      assert.ok(JSON.parse(valueOf('--settings')).permissions.deny.includes('write_file(*)'));
      emit({event:'result',result:{conversation_id:session,status:'SUCCESS',response:answer}});
    }
  `);
  for (const agent of ['codex','claude','agy'] as const) {
    assert.deepEqual(await bridge.runAgent({ ...opts, agent, mode: 'chat' }), { text: answer, session });
  }
});

test('失败事件、截断、非零退出和无效会话不会登记为成功或暴露错误原文', async () => {
  const run = (script: string, agent: AgentOptions['agent']) => fake(script).runAgent({ ...opts, agent });
  await assert.rejects(run("emit({type:'turn.failed',error:{message:'quota exceeded secret'}})", 'codex'), /额度(?!.*secret)/);
  await assert.rejects(run("emit({type:'item.completed',item:{type:'agent_message',text:'partial'}})", 'codex'), /未能完成/);
  await assert.rejects(run("emit({type:'result',subtype:'success',is_error:true,result:'not logged in'})", 'claude'), /登录/);
  await assert.rejects(run("emit({event:'result',result:{status:'ERROR',error:'permission denied'}})", 'agy'), /权限/);
  await assert.rejects(run("emit({event:'result',result:{status:'SUCCESS',response:answer}});process.exitCode=1", 'agy'), /未能完成/);
  await assert.rejects(fake('').runAgent({ ...opts, session: '--remote' }), /会话编号/);
});

test('可取消运行中的任务及尚未启动的任务，不影响其他子进程', { timeout: 15000 }, async () => {
  const controller = new AbortController();
  const input = { ...opts, signal: controller.signal, onProgress: () => controller.abort() };
  const bridge = fake("emit({type:'turn.started'}); setTimeout(()=>process.exit(1),10000)");
  await assert.rejects(bridge.runAgent(input), { name: 'AbortError' });
  await assert.rejects(bridge.runAgent(input), { name: 'AbortError' });
});

test('探测只读版本号，单个命令缺失不影响其余结果', async () => {
  const bridge = createAgentBridge(id => {
    if (id === 'agy') throw new Error('missing');
    return { file: process.execPath, prefix: ['-e', "if (process.argv[1] === '--version') console.log('1.2.3')", '--'] };
  });
  const agents = await bridge.detectAgents();
  assert.deepEqual(agents.map(a => [a.id, a.available, a.version]), [
    ['codex', true, '1.2.3'], ['claude', true, '1.2.3'], ['agy', false, undefined],
  ]);
});

test('明确检测到按量计费渠道时，拒绝交办且错误不包含原始认证信息', async () => {
  const bridge = createAgentBridge(() => ({
    file: process.execPath,
    prefix: ['-e', `
      if (process.argv.includes('auth')) console.log(JSON.stringify({loggedIn:true,authMethod:'api_key',private:'secret'}));
      else console.log('Logged in using an API key secret');
    `, '--'],
  }));
  for (const agent of ['codex', 'claude', 'agy'] as const) {
    await assert.rejects(bridge.runAgent({ ...opts, agent }), /按量计费(?!.*secret)/);
  }
});

const subscription: Billing = { policy: async () => 'subscription' };
const limited = { rateLimits: { primary: { usedPercent: 100 }, secondary: { usedPercent: 31 },
  rateLimitReachedType: 'rate_limit_reached', credits: { hasCredits: true, balance: '20' } } };
const reply = `
  assert.ok(args.includes('exec'));
  assert.ok(args.includes('--ignore-user-config'));
  assert.equal(process.env.OPENAI_API_KEY, undefined);
  emit({type:'thread.started',thread_id:session});
  emit({type:'item.completed',item:{type:'agent_message',text:answer}});
  emit({type:'turn.completed'});
`;

test('仅订阅时拦截任一额度窗口耗尽、正在使用余额及用量未知', async () => {
  const unused = 'throw new Error("不应派发模型请求")';
  const limits = [
    { rateLimits: { rateLimitReachedType: 'rate_limit_reached' } },
    { rateLimits: { limitReached: true, primary: { usedPercent: 97 } } },
    { rateLimitsByLimitId: { codex: { secondary: { usedPercent: 100 } } } },
    { rateLimitsByLimitId: { codex: { primary: { usedPercent: 104 } } } },
  ];
  for (const quota of limits) {
    await assert.rejects(fake(unused, quota, subscription).runAgent(opts), /已达上限，未发送任务/);
  }
  await assert.rejects(fake(unused, { rateLimits: { usingCredits: true } }, subscription).runAgent(opts), /额外计费/);
  await assert.rejects(fake(unused, null, subscription).runAgent(opts), /无法读取用量/);
  await assert.rejects(fake(unused, limited, subscription).runAgent(opts), /已达上限/);
});

test('默认允许已登录账户使用余额，讨论与制作都能通过，明确余额不足或支出受限时停止', async () => {
  for (const mode of ['make','chat'] as const) {
    const updates: string[] = [];
    const res = await fake(reply, limited).runAgent({ ...opts, mode, onProgress: m => updates.push(m) });
    assert.equal(res.text, answer);
    assert.match(updates[0], /额外余额/);
  }
  assert.equal((await fake(reply, { rateLimits: { credits: { inUse: true } } }).runAgent(opts)).text, answer);
  assert.equal((await fake(reply, null).runAgent(opts)).text, answer);
  for (const credits of [{ hasCredits: false }, { balance: '0.000' }]) {
    await assert.rejects(fake('', { rateLimits: { ...limited.rateLimits, credits } }).runAgent(opts), /额外余额不足/);
  }
  await assert.rejects(fake('', { rateLimits: { ...limited.rateLimits, spendControlReached: true } }).runAgent(opts), /支出上限/);
});

test('询问只授权当次调用，传入作品和步骤，不把提示词或原始用量带入弹窗', async () => {
  let requests = 0;
  const billing: Billing = {
    policy: async () => 'ask',
    confirm: async request => {
      assert.equal(request.activity, '《灯塔》 · 审片');
      assert.equal(request.model, 'gpt-studio');
      assert.deepEqual(Object.keys(request).sort(), ['activity','model','reason','signal']);
      return ++requests === 1;
    },
  };
  const input = { ...opts, activity: '《灯塔》 · 审片', model: 'gpt-studio' };
  const bridge = fake(reply, limited, billing);
  assert.equal((await bridge.runAgent(input)).text, answer);
  await assert.rejects(bridge.runAgent(input), /已取消/);
  await assert.rejects(fake('', null, billing).runAgent(input), /已取消/);
  await assert.rejects(fake('', { rateLimits: { credits: { inUse: true } } }, billing).runAgent(input), /已取消/);
  assert.equal(requests, 4);
});

test('等待确认期间叫停、收紧策略或无法询问时，均不发送模型请求', async () => {
  const controller = new AbortController();
  let strict = false;
  const policy: Billing['policy'] = async () => strict ? 'subscription' : 'ask';
  await assert.rejects(fake('', limited, { policy }).runAgent(opts), /未发送/);
  await assert.rejects(fake('', limited, { policy, confirm: async () => { controller.abort(); return true; } })
    .runAgent({ ...opts, signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(fake('', limited, { policy, confirm: async () => { strict = true; return true; } })
    .runAgent(opts), /仅使用订阅额度/);
});

test('Codex 不误判未超限、有余额或独立审查桶耗尽', async () => {
  const quota = { rateLimitsByLimitId: {
    codex: { primary: { usedPercent: 96 }, credits: { hasCredits: true } },
    review: { primary: { usedPercent: 100 } },
  }};
  const updates: string[] = [];
  const input: AgentOptions = { ...opts, mode: 'chat', onProgress: s => updates.push(s) };
  assert.equal((await fake(reply, quota, subscription).runAgent(input)).text, answer);
  assert.equal((await fake(reply, quota, { policy: async () => 'ask' }).runAgent(input)).text, answer);
  assert.deepEqual(updates, []);
  assert.equal((await fake(reply, null).runAgent(input)).text, answer);
  assert.match(updates[0], /无法读取用量/);
});

test('passes model, effort, and image flags safely across codex/claude/agy and probes agy models', async t => {
  const cwd = await mkdtemp(join(tmpdir(), '帧匠 模型 测试 '));
  const img = join(cwd, 'ref 1.png');
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(img, Buffer.from([137, 80, 78, 71]));

  const codexBridge = fake(`
    assert.equal(valueOf('-m'), 'gpt-6.3-astra');
    assert.ok(args.includes('model_reasoning_effort="ultra"'));
    assert.ok(args.includes('--image=' + ${JSON.stringify(img)}));
    assert.deepEqual(args.slice(-3), ['resume', session, '-']);
    emit({type:'thread.started',thread_id:session});
    emit({type:'item.completed',item:{type:'agent_message',text:answer}});
    emit({type:'turn.completed'});
  `);
  await codexBridge.runAgent({
    ...opts, cwd, mode: 'chat', session, model: 'gpt-6.3-astra', effort: 'ultra', images: [img],
  });

  const claudeBridge = fake(`
    assert.equal(valueOf('--model'), 'claude-sonnet-5-5');
    assert.equal(valueOf('--effort'), 'max');
    emit({type:'system',subtype:'init',session_id:session});
    emit({type:'result',subtype:'success',is_error:false,result:answer});
  `);
  await claudeBridge.runAgent({
    ...opts, cwd, agent: 'claude', mode: 'chat', model: 'claude-sonnet-5-5', effort: 'max',
  });

  const agyBridge = fake(`
    assert.equal(valueOf('--model'), 'gemini-4-neon-high');
    assert.equal(args.includes('--effort'), false);
    emit({event:'init',conversation_id:session});
    emit({event:'result',result:{status:'SUCCESS',conversation_id:session,response:answer}});
  `);
  await agyBridge.runAgent({
    ...opts, cwd, agent: 'agy', mode: 'chat',
    ...resolveAgentModel('agy', { model: 'gemini-4-neon', effort: 'high' }, {
      id: 'agy', name: 'Antigravity', available: true,
      models: [{ id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' }],
    }),
  });
  await assert.rejects(agyBridge.runAgent({
    ...opts, cwd, agent: 'agy', mode: 'chat', model: 'gemini-4-neon-high', effort: 'none',
  }), /思考等级/);

  await assert.rejects(
    codexBridge.runAgent({ ...opts, cwd, model: '--inject' }),
    /模型名称格式无效/,
  );
  await assert.rejects(
    codexBridge.runAgent({ ...opts, cwd, effort: 'none' }),
    /不支持所选思考强度/,
  );
  await assert.rejects(
    codexBridge.runAgent({ ...opts, cwd, images: [join(tmpdir(), 'outside.png')] }),
    /工作目录内/,
  );

  // Test detectAgents probing Codex app-server model/list, Claude control_request initialize, and agy models
  const probeBridge = createAgentBridge(id => ({
    file: process.execPath,
    prefix: ['-e', `
      const rl = require('node:readline');
      const args = process.argv.slice(1);
      if (args.includes('--version')) { console.log('${id} 1.2.3'); process.exit(0); }
      if ('${id}' === 'codex' && args.includes('app-server')) {
        rl.createInterface({ input: process.stdin }).on('line', raw => {
          const msg = JSON.parse(raw);
          if (msg.method === 'initialize') console.log(JSON.stringify({ id: msg.id, result: {} }));
          else if (msg.method === 'model/list') console.log(JSON.stringify({
            id: msg.id,
            result: {
              data: [
                { id: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', hidden: false, isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }, { reasoningEffort: 'persistent' }] },
                { id: 'gpt-hidden', displayName: 'Hidden', hidden: true, supportedReasoningEfforts: [] },
                { id: '--bad-id', displayName: 'Bad', hidden: false, supportedReasoningEfforts: [] },
              ],
            },
          }));
        });
      } else if ('${id}' === 'claude' && args.includes('--input-format')) {
        rl.createInterface({ input: process.stdin }).on('line', raw => {
          const msg = JSON.parse(raw);
          if (msg.type === 'control_request' && msg.request?.subtype === 'initialize') {
            console.log(JSON.stringify({
              type: 'control_response',
              response: {
                request_id: msg.request_id,
                response: {
                  models: [
                    { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default' },
                    { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus', supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
                    { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet', supportedEffortLevels: ['low', 'medium', 'high'] },
                  ],
                },
              },
            }));
          }
        });
      } else if ('${id}' === 'agy' && args.includes('models')) {
        console.log('Fetching available models...');
        console.log('gemini-4-neon-high\\tGemini Neon (High)');
        console.log('--bad-flag\\tIgnored');
        console.log('claude-sonnet-5-5-low\\tClaude Sonnet 5.5 (Low)');
        process.exit(0);
      } else {
        process.exit(1);
      }
    `, '--'],
  }));
  const detected = await probeBridge.detectAgents();
  const codexInfo = detected.find(a => a.id === 'codex')!;
  const claudeInfo = detected.find(a => a.id === 'claude')!;
  const agyInfo = detected.find(a => a.id === 'agy')!;
  assert.equal(codexInfo.defaultModel, 'gpt-6.3-astra');
  assert.deepEqual(codexInfo.models, [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', isDefault: true, efforts: ['low', 'ultra', 'persistent'] },
  ]);
  assert.equal(claudeInfo.defaultModel, 'claude-opus-5-5');
  assert.deepEqual(claudeInfo.models, [
    { id: 'claude-opus-5-5', label: 'Opus (opus)', isDefault: true, efforts: ['low', 'medium', 'high', 'max'] },
    { id: 'claude-sonnet-5-5', label: 'Sonnet (sonnet)', efforts: ['low', 'medium', 'high'] },
  ]);
  assert.deepEqual(agyInfo.models, [
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
  ]);
});

test('AGY passes a standalone level only when the CLI selects the model', async () => {
  for (const effort of ['default', 'none'] as const) {
    const bridge = fake(`
      assert.equal(args.includes('--model'), false);
      assert.equal(args.includes('--effort'), ${effort !== 'default'});
      if (args.includes('--effort')) assert.equal(valueOf('--effort'), 'none');
      emit({event:'init',conversation_id:session});
      emit({event:'result',result:{status:'SUCCESS',conversation_id:session,response:answer}});
    `);
    await bridge.runAgent({ ...opts, agent: 'agy', mode: 'chat', model: '', effort });
  }
});
