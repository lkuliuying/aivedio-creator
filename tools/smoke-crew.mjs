import { strict as assert } from 'node:assert';

// The caller launches Electron with isolated storage and local, deterministic CLI stand-ins.
export async function exerciseCrew(page, snap) {
  const sample = await page.evaluate(async () => (await window.studio.list()).find(p => p.sample === 'mist'));
  assert.ok(sample, '缺少独立的雾海来信示例');
  const id = sample.id;
  const project = () => page.evaluate(async id => (await window.studio.list()).find(p => p.id === id), id);
  const wait = async (test, label) => {
    const until = Date.now() + 25_000;
    let p;
    do {
      p = await project();
      if (test(p)) return p;
      await page.waitForTimeout(100);
    } while (Date.now() < until);
    const last = p.jobs.at(-1);
    throw Error(label + ' · ' + JSON.stringify({ marks:[sample.marks.length,p.marks.length], jobs:[sample.jobs.length,p.jobs.length], status:last?.status, message:last?.message,
      phase:last?.crew?.phase, steps:last?.crew?.steps.map(s => [s.kind,s.agent,s.status]) }));
  };
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const input = page.getByRole('textbox', { name:'导演要求', exact:true });
  const picker = button('交办方式与成员');
  const composer = page.locator('.dd-compose');
  const workModes = composer.getByRole('group', { name:'工作模式' });
  const card = job => page.locator('[data-proposal="' + job.id + '"]');
  const work = async name => {
    await button(name, workModes).click();
    await wait(p => p.workMode === (name === '制作' ? 'make' : 'discuss'), name + '模式未保存');
    await composer.getByText('正在保存…', { exact:true }).waitFor({ state:'hidden' });
    assert.equal(await button(name, workModes).getAttribute('aria-pressed'), 'true');
  };
  const open = async () => {
    await page.reload();
    await page.locator('.dd-tile').filter({ hasText: sample.title }).first().click({ timeout: 8000 });
    await page.waitForFunction(() => {
      const v = document.querySelector('.dp-image video');
      return v && !v.seeking && v.readyState >= 2;
    }, null, { timeout: 8000 });
  };
  const repeatedEnter = async () => {
    await input.focus();
    await page.keyboard.down('Control');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.keyboard.up('Control');
  };
  const mode = async name => {
    await picker.click();
    await button(name).click();
    if (name === '剧组协作') await snap('crew-picker');
    await page.keyboard.press('Escape');
    await button(name).waitFor({ state:'hidden' });
  };
  const mark = async () => {
    const b = await page.locator('.dp-image').boundingBox();
    await page.mouse.move(b.x + b.width * .28, b.y + b.height * .34);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * .47, b.y + b.height * .58, { steps:6 });
    await page.mouse.up();
    await button('保存批注').waitFor({ timeout:4000 });
  };
  let count = sample.jobs.length;
  const submitted = async (size, label) => {
    const p = await wait(p => p.jobs.length >= count + size &&
      p.jobs.slice(count).every(j => !['running','queued'].includes(j.status)), label);
    assert.equal(p.jobs.length, count + size, '同次操作不得重复派单');
    count += size;
    return p.jobs.slice(-size);
  };
  const selected = sample.selected;
  const versions = sample.versions.length;
  await page.evaluate(id => window.studio.patch(id, {
    team:[{ agent:'codex', role:'主创' }, { agent:'claude', role:'画面' }], autonomy:'auto',
  }), id);
  await open();
  assert.match(await picker.textContent(), /剧组协作.*Codex/);
  assert.equal(await button('讨论', workModes).getAttribute('aria-pressed'), 'true');
  await button('交办方式与成员', composer).click();
  const model = page.getByLabel('Codex 模型', { exact:true });
  await model.fill('smoke-codex');
  await model.press('Tab');
  await wait(p => p.agentModels?.codex?.model === 'smoke-codex', '未能保存手动选择的模型');
  for (const [agent, name, level] of [['codex','Codex','high'], ['claude','Claude Code','medium']]) {
    await page.getByLabel(name + ' 思考强度', { exact:true }).selectOption(level);
    await wait(p => p.agentModels?.[agent]?.effort === level, name + ' 的模型偏好未保存');
  }
  await snap('crew-models');
  await model.focus();
  await model.press('Escape');
  await page.locator('[aria-label="成员模型设置"]').waitFor({ state:'hidden' });
  assert.equal((await project()).agentModels?.codex?.model, 'smoke-codex', '关闭面板时清空了模型');
  await mark();
  await page.locator('.dd-compose').getByRole('button',{name:/截取当前画面帧/}).click();
  await page.locator('.dd-att-pending').waitFor();
  await input.fill('保留这帧的轮廓');
  await repeatedEnter();
  const saved = await wait(p => p.marks.length === sample.marks.length + 1, '批注未保存');
  assert.equal(saved.jobs.length, count, '本地保存不得提交任务');
  assert.equal(await page.locator('.dd-att-pending').count(), 1);
  await button('保存批注').waitFor({ state:'hidden' });
  const chat = '试验提问 · 单独讨论';
  await input.fill(chat);
  await mode('单独交办');
  assert.equal(await input.inputValue(), chat);
  await repeatedEnter();
  const [single] = await submitted(1, '单独讨论未完成');
  assert.equal(single.status, 'done');
  assert.equal(single.type, 'chat');
  assert.equal(single.proposal?.route, 'single');
  assert.equal(single.proposal?.status, 'pending');
  assert.equal(single.attachments?.length, 1);
  assert.equal(single.agent, 'codex');
  assert.equal(single.model, 'smoke-codex');
  assert.equal(single.effort, 'high');
  await button('同意并制作', card(single)).click();
  const [singleOrder] = await submitted(1, '同意单份提案后未派单');
  assert.equal(singleOrder.approvedProposalId, single.id);
  assert.equal(singleOrder.agent, single.agent);
  assert.equal(singleOrder.attachments?.length, 1);

  const pitches = '试验比稿 · 两人独立提案';
  await input.fill(pitches);
  await mode('并行比稿');
  assert.match(await picker.getAttribute('title'), /Codex.*Claude/);
  await input.press('Control+Shift+Enter');
  assert.equal(await input.inputValue(), pitches);
  assert.equal((await project()).jobs.length, count, '旧按键不得绕过工作模式');
  await repeatedEnter();
  const options = await submitted(2, '未收到两份独立提案');
  assert.ok(options[0].dispatchId && options.every(j => j.dispatchId === options[0].dispatchId &&
    j.type === 'chat' && j.status === 'done' && j.proposal?.route === 'parallel' && j.proposal.status === 'pending'));
  const chosen = options.find(j => j.agent === 'claude');
  const other = options.find(j => j.agent === 'codex');
  assert.equal(chosen?.effort, 'medium');
  assert.equal(other?.effort, 'high');
  await card(chosen).waitFor();
  await card(other).waitFor();
  await page.locator('[data-proposal]').last().evaluate(el=>el.scrollIntoView({block:'end'}));
  await page.waitForTimeout(250);
  await snap('parallel-proposals');
  await input.fill('同意');
  await input.press('Control+Enter');
  const choices = page.locator('[aria-label="待确认方案"]');
  await choices.waitFor({ timeout:4000 });
  assert.equal((await project()).jobs.length, count, '未选定具体方案不得自动派单');
  assert.equal(await input.inputValue(), '同意');
  await page.keyboard.press('Escape');
  await choices.waitFor({ state:'hidden' });
  const maker = card(chosen).getByLabel('制作人', { exact:true });
  assert.equal(await maker.inputValue(), chosen.agent);
  await maker.selectOption('codex');
  await input.fill('同意，但要改结局');
  await button('同意并制作', card(chosen)).click();
  const [revision] = await submitted(1, '卡片确认未带上导演的修改意见');
  assert.equal(revision.type, 'chat');
  assert.equal(revision.proposal.previousId, chosen.id);
  assert.equal(revision.proposal.status, 'pending');
  assert.equal(revision.prompt, '同意，但要改结局');
  assert.equal(await input.inputValue(), '');
  await work('制作');
  await open();
  assert.equal(await card(revision).getByLabel('制作人', { exact:true }).inputValue(), 'codex');
  const reviewed = page.locator('article[data-job="' + revision.id + '"]');
  assert.match(await reviewed.locator('.dd-step-line strong').textContent(), /Codex 评估/);
  await card(revision).evaluate(el=>el.scrollIntoView({block:'center'}));
  await page.waitForTimeout(350);
  await snap('reviewed-proposal');
  await button('继续讨论', card(revision)).click();
  await wait(p => p.workMode === 'discuss', '继续讨论后未保持讨论模式');
  await input.fill('同意');
  await button('同意并制作', composer).waitFor();
  await repeatedEnter();
  // The CLI stand-ins accept orders without creating footage. Verify the order, not a render.
  const [order] = await submitted(1, '选定的比稿方案没有进入制作');
  assert.equal(order.type, 'make');
  assert.equal(order.approvedProposalId, revision.id);
  assert.equal(order.agent, 'codex');
  assert.equal(order.effort, 'high');
  const approved = await project();
  assert.equal(approved.jobs.find(j => j.id === chosen.id).proposal.status, 'superseded');
  assert.equal(approved.jobs.find(j => j.id === revision.id).proposal.productionId, order.id);
  assert.equal(approved.jobs.find(j => j.id === other.id).proposal.status, 'pending');
  assert.equal(approved.versions.length, versions);

  await work('制作');
  await open();
  assert.equal(await button('制作', workModes).getAttribute('aria-pressed'), 'true', '重载未恢复制作模式');

  const parallel = '试验比稿 · 两人独立制作';
  await input.fill(parallel);
  await mode('并行比稿');
  assert.match(await picker.getAttribute('title'), /Codex.*Claude/);
  await repeatedEnter();
  const pair = await submitted(2, '制作模式比稿未结束');
  assert.deepEqual(pair.map(j => j.agent).sort(), ['claude','codex']);
  assert.ok(pair[0].dispatchId && pair.every(j => j.dispatchId === pair[0].dispatchId && j.type === 'make' && !j.crew));
  await page.locator('.dd-request').filter({ hasText:parallel }).first().waitFor();
  assert.equal(await page.locator('.dd-request').filter({ hasText:parallel }).count(), 1, '同次比稿重复展示要求');

  await mode('剧组协作');
  await mark();
  const request = '试验分歧 · 灯塔晚半秒亮，保留风声。';
  await input.fill(request);
  await button('开始制作', composer).click();
  const waiting = await wait(p => p.jobs.at(-1)?.crew?.decision && p.jobs.at(-1).status === 'waiting', '未出现剧组裁决');
  const job = waiting.jobs.at(-1);
  count += 1;
  assert.equal(waiting.jobs.length, count);
  assert.equal(job.agent, 'codex');
  assert.equal(job.prompt, request);
  assert.equal(job.base, waiting.marks.at(-1).versionId);
  assert.equal(job.crew.time, waiting.marks.at(-1).time);
  const current = p => p.jobs.find(item => item.id === job.id);
  const brief = page.locator('.dd-crew[data-job="' + job.id + '"]');
  await button('后台任务中心').click();
  await button('去拍板').waitFor({ timeout:6000 });
  await page.waitForTimeout(300);
  await snap('crew-tasks');
  await button('去拍板').click();
  const decide = button('确认决定', brief);
  await decide.waitFor({ timeout:6000 });
  assert.ok(await decide.isDisabled());
  const checkDecision = async name => {
    const issue = brief.getByRole('region', { name:'待拍板' });
    await issue.evaluate(el => el.scrollIntoView({ block:'center' }));
    const overflow = await page.evaluate(() => {
      const nodes = document.querySelectorAll('.dd-crew,.dd-crew section,.dd-work,.dd-top,.dd-compose,.dd-submit,.dd-input');
      return [...nodes].filter(el => {
        const b = el.getBoundingClientRect();
        return b.left < -.5 || b.right > innerWidth + .5 || el.scrollWidth > el.clientWidth + 1;
      }).map(el => el.className);
    });
    assert.deepEqual(overflow, [], name + ' 横向溢出 ' + overflow);
    assert.ok(await issue.evaluate(el => {
      const b = el.getBoundingClientRect(), feed = el.closest('.dd-feed').getBoundingClientRect();
      return b.top >= feed.top - 1 && b.bottom <= feed.bottom + 1;
    }), name + ' 测试决策卡未完整显示');
    await snap(name);
    await decide.scrollIntoViewIfNeeded();
    assert.ok(await decide.evaluate(el => {
      const b = el.getBoundingClientRect(), feed = el.closest('.dd-feed').getBoundingClientRect();
      return b.top >= feed.top - .5 && b.bottom <= feed.bottom + .5;
    }), '无法滚动到确认决定按钮');
  };
  const original = await page.evaluate(() => ({ width:innerWidth, height:innerHeight }));
  await page.setViewportSize({ width:940, height:590 });
  await page.waitForTimeout(250);
  await checkDecision('crew-decision-small');
  await page.setViewportSize(original);
  for (const [id, name] of [['daylight','清朗白'],['darkroom','深邃暗房'],['studio-slate','专业暗']]) {
    await page.keyboard.press('Control+k');
    await page.getByRole('option', { name:new RegExp('切换为' + name) }).click();
    await page.waitForFunction(id => document.documentElement.dataset.theme === id, id, { timeout:4000 });
    await page.locator('.dd-toast').waitFor({ state:'hidden', timeout:6000 });
    if (id !== 'studio-slate') await checkDecision('crew-decision-' + id);
  }
  await brief.scrollIntoViewIfNeeded();
  await snap('crew-decision');
  await button('查看剧组讨论', brief).click();
  await button('收起剧组讨论', brief).evaluate(el => el.scrollIntoView({ block:'center' }));
  await snap('crew-discussion');
  await button('收起剧组讨论', brief).click();
  const custom = brief.getByLabel('我的处理方式');
  await custom.fill('灯亮时她已经走远。');
  assert.ok(await decide.isEnabled());
  await work('讨论');
  await input.fill('独立讨论 · 如果把这一幕换到清晨，先给方向。');
  await repeatedEnter();
  const [independent] = await submitted(1, '制作期间的讨论没有独立提案');
  assert.equal(independent.type, 'chat');
  assert.equal(independent.proposal?.route, 'crew');
  assert.equal(independent.status, 'done');
  const unaffected = current(await project());
  assert.equal(unaffected.status, 'waiting');
  assert.equal(unaffected.crew.decision.id, job.crew.decision.id);
  assert.equal(unaffected.crew.steps.length, job.crew.steps.length, '讨论不应自动插话或修改旧任务');
  await work('制作');
  const supplement = '试验提问 · 为什么推荐这个结尾？';
  await button('向主创插话', brief).click();
  await input.fill(supplement);
  await button('发送插话', composer).waitFor();
  await repeatedEnter();
  const answered = await wait(p => current(p).crew.steps.some(s => s.kind === 'note' && s.status === 'done'), '主创没有处理插话');
  assert.equal(answered.jobs.length, count);
  assert.equal(current(answered).crew.steps.filter(s => s.kind === 'note').length, 1);
  assert.equal(current(answered).crew.decision?.id, job.crew.decision.id);
  assert.equal(await custom.inputValue(), '灯亮时她已经走远。', '普通插话不应抹掉暂存决定');
  const option = job.crew.decision.options[0];
  await brief.getByRole('button').filter({ hasText:option }).first().click();
  await decide.click();
  const blocked = await wait(p => current(p).status === 'error', '未捕获画面制作异常');
  const first = current(blocked).crew;
  assert.ok(first.steps.some(s => s.kind === 'decision' && s.reply === option));
  assert.equal(first.steps.find(s => s.id === first.failedStep)?.agent, 'claude');
  await brief.getByLabel('改派成员').selectOption('codex');
  await snap('crew-reassign');
  await button('改派并重试', brief).click();
  const retried = await wait(p => {
    const j = current(p);
    return j?.status === 'error' && j.crew.failedStep && j.crew.failedStep !== first.failedStep;
  }, '未执行改派');
  const second = current(retried).crew;
  assert.equal(second.steps.find(s => s.id === second.failedStep)?.agent, 'codex');
  await button('重试', brief).click();
  await wait(p => current(p).status === 'running' && current(p).crew.steps.length > second.steps.length, '未执行重试');
  await button('叫停本次协作', brief).click();
  const stopped = await wait(p => current(p).status === 'cancelled', '剧组未停止');
  assert.equal(stopped.jobs.length, count);
  assert.equal(stopped.versions.length, versions, '被叫停的任务不应交回候选');
  assert.equal(stopped.selected, selected, '协作不得自动采用');
  assert.equal(current(stopped).crew.steps.filter(s => s.kind === 'decision').length, 1);
  await brief.getByText('已取消', { exact:true }).waitFor();
  await snap('crew-stopped');
  console.log('本地 CLI 替身已验证工作模式、成员偏好、框选保存、并行提案与批准派单、显式插话、拍板、改派重试及叫停');
}
