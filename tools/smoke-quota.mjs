import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { smokeEnvironment } from './smoke-agents.mjs';

// The private PATH contains only the local Codex and Claude stand-ins. Also
// isolate the two home directories searched by locateAgent on Windows.
const target = resolve(process.env.VIDEOCUT_SMOKE_DIR || 'tmp/quota-check');
await mkdir(target, { recursive: true });
const home = await mkdtemp(join(target, 'quota-'));
const env = await smokeEnvironment(home);
// Electron resolves the Windows roaming profile before showing its first window.
const roaming = join(home, 'AppData', 'Roaming'), local = join(home, 'AppData', 'Local');
await mkdir(roaming, { recursive: true });
await mkdir(local, { recursive: true });
for (const key of Object.keys(env)) {
  if (/^(USERPROFILE|APPDATA|LOCALAPPDATA|ELECTRON_RUN_AS_NODE)$/i.test(key)) delete env[key];
}
Object.assign(env, { PATH: join(home, 'cli'), USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: local, VIDEOCUT_TEST_QUOTA: '1' });
if (process.platform !== 'win32') await symlink(process.execPath, join(env.PATH, 'node'));
const options = { args: ['.', '--use-angle=d3d11', '--user-data-dir=' + home], env, timeout: 25000 };
const log = join(home, 'invocations.log');
await writeFile(log, '');
const invocations = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean);
async function quota(exhausted) {
  const codex = {
    limitId: 'codex', primary: { usedPercent: exhausted ? 100 : 12, windowDurationMins: 300 },
    secondary: { usedPercent: 31, windowDurationMins: 10080 },
    rateLimitReachedType: exhausted ? 'rate_limit_reached' : null,
    credits: { hasCredits: true, unlimited: false, balance: '20' },
  };
  await writeFile(join(home, 'quota.json'), JSON.stringify({ rateLimits: codex, rateLimitsByLimitId: { codex } }));
}

async function inspect(restart) {
  const app = await electron.launch(options);
  const page = await app.firstWindow({ timeout: 16000 }).catch(async error => {
    await app.close();
    throw error;
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const button = name => page.getByRole('button', { name, exact: true });
  const policy = page.getByLabel('Codex 额度使用策略', { exact: true });
  const saved = () => page.evaluate(async () => (await window.studio.settings()).codexQuotaPolicy);
  const select = async value => {
    await policy.selectOption(value);
    await page.getByText('设置已保存', { exact: true }).waitFor();
    assert.equal(await saved(), value);
    assert.equal(await policy.inputValue(), value);
  };
  const snap = async name => {
    await policy.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(350);
    assert.ok(await policy.evaluate(el => {
      const r = el.getBoundingClientRect();
      const panel = el.closest('.fc-settings-body');
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
        && panel.scrollWidth <= panel.clientWidth + 1;
    }), '额度设置应在窗口内且无横向溢出');
    await page.screenshot({ path: join(target, name + '.png'), scale: 'css' });
  };
  try {
    await page.waitForSelector('#root > *');
    const agents = await page.evaluate(() => window.studio.agents());
    for (const id of ['codex', 'claude']) {
      assert.equal(agents.find(a => a.id === id)?.version, 'framecraft-smoke-' + id);
    }
    assert.equal(agents.find(a => a.id === 'agy')?.available, false);
    await page.keyboard.press('Control+,');
    await button('Agent 与模型').click();
    await policy.waitFor();
    assert.equal(await saved(), restart ? 'ask' : 'allow');
    assert.equal(await policy.inputValue(), await saved());
    if (restart) {
      assert.deepEqual(errors, []);
      return;
    }
    assert.deepEqual(await policy.evaluate(el => Object.fromEntries([...el.options].map(o => [o.value, o.text]))), {
      subscription: '仅使用订阅额度', ask: '额度不足时询问', allow: '允许使用额外余额',
    });
    await snap('quota-default');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
    await snap('quota-maximized');

    // Only the native prompt response is scripted. The real IPC handler, jobs,
    // quota query, routing and policy decisions run in the desktop main process.
    await app.evaluate(({ dialog }) => {
      const state = { response: 0, prompts: [] };
      globalThis.quotaTest = state;
      dialog.showMessageBox = async (...args) => {
        const { title, defaultId, cancelId, buttons } = args.at(-1);
        state.prompts.push({ title, defaultId, cancelId, buttons });
        return { response: state.response, checkboxChecked: false };
      };
    });
    const prompts = () => app.evaluate(() => globalThis.quotaTest.prompts);
    const answer = value => app.evaluate((_, response) => { globalThis.quotaTest.response = response; }, value);
    const id = await page.evaluate(async () => {
      const p = await window.studio.create({ kind: 'idea', title: '额度验证' });
      await window.studio.patch(p.id, { team: [{ agent: 'codex', role: '主创' }, { agent: 'claude', role: '画面' }], autonomy: 'auto' });
      return p.id;
    });
    async function send(agent = 'codex', crew = false, retry) {
      const jobId = await page.evaluate(async ({ id, agent, crew, retry }) => {
        if (retry) {
          await window.studio.crew(id, retry, { type: 'retry', agent });
          return retry;
        }
        const task = crew ? { agent, mode: 'crew', type: 'make', prompt: '试验分歧' }
          : { agent, type: 'chat', discussion: 'single', prompt: '请给一个镜头建议' };
        return (await window.studio.start(id, task)).jobs.at(-1).id;
      }, { id, agent, crew, retry });
      const until = Date.now() + 20000;
      let job;
      do {
        job = await page.evaluate(async ({ id, jobId }) => {
          const p = (await window.studio.list()).find(p => p.id === id);
          return p.jobs.find(j => j.id === jobId);
        }, { id, jobId });
        if (job && !['running', 'queued'].includes(job.status)) return job;
        await page.waitForTimeout(100);
      } while (Date.now() < until);
      throw Error('任务未结束 · ' + job?.message);
    }
    const done = async agent => {
      const result = await send(agent);
      assert.equal(result.status, 'done', result.message);
    };
    await done('codex');
    assert.deepEqual(await invocations(), ['codex']);
    assert.equal((await prompts()).length, 0);
    await select('subscription');
    await assert.rejects(page.evaluate(() => window.studio.updateSettings({ codexQuotaPolicy: 'bad' })));
    assert.equal(await saved(), 'subscription');
    const blocked = await send('codex', true);
    assert.equal(blocked.status, 'error', blocked.message);
    assert.deepEqual(await invocations(), ['codex']);
    await done('claude');
    assert.equal((await prompts()).length, 0);
    assert.deepEqual(await invocations(), ['codex', 'claude']);

    await select('ask');
    await quota(false);
    await done('codex');
    assert.equal((await prompts()).length, 0);
    await quota(true);
    await answer(0);
    assert.ok(['error', 'cancelled'].includes((await send()).status));
    assert.equal((await prompts()).length, 1);
    assert.deepEqual(await invocations(), ['codex', 'claude', 'codex']);
    await answer(1);
    const retried = await send('codex', true, blocked.id);
    assert.equal(retried.status, 'waiting', retried.message);
    await page.evaluate(({ id, job }) => window.studio.cancel(id, job), { id, job: retried.id });
    assert.equal((await prompts()).length, 2);
    await answer(0);
    assert.ok(['error', 'cancelled'].includes((await send()).status));
    const dialogs = await prompts();
    assert.equal(dialogs.length, 3, '同意一次不能授权后续调用');
    for (const d of dialogs) {
      assert.equal(d.title, 'Codex 额度使用确认');
      assert.equal(d.defaultId, 0);
      assert.equal(d.cancelId, 0);
      assert.equal(d.buttons.length, 2);
    }
    assert.deepEqual(await invocations(), ['codex', 'claude', 'codex', 'codex']);
    assert.equal(await saved(), 'ask');
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: join(target, 'quota-error.png'), scale: 'css' }).catch(() => {});
    throw error;
  } finally {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await app.close();
  }
}

await quota(true);
await inspect(false);
await inspect(true);
console.log('PASS · 隔离 CLI 额度策略、单次确认、剧组重试、其它成员、非法 IPC 与重启恢复', target);
