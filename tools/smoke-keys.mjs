import assert from 'node:assert/strict';

function shortcutPanel(page) {
  const button = name => page.getByRole('button', { name, exact: true });
  const search = page.getByLabel('搜索快捷键', { exact: true });
  const row = id => page.locator(`[data-shortcut="${id}"]`);
  const record = id => row(id).locator('[data-record]');
  const expectKey = (id, value) => page.waitForFunction(([id, value]) => {
    const key = document.querySelector(`[data-shortcut="${id}"] [data-record]`);
    return key && !key.disabled && key.textContent === value;
  }, [id, value], { timeout: 4000 });
  const bind = async (id, key) => {
    await record(id).click();
    assert.equal(await record(id).getAttribute('aria-pressed'), 'true');
    await page.keyboard.press(key);
  };
  const open = async () => {
    await page.keyboard.press('Control+,');
    await button('快捷键').click();
    await search.waitFor();
  };
  const close = async () => {
    await button('完成').click();
    await search.waitFor({ state: 'detached' });
  };
  return { button, search, row, record, expectKey, bind, open, close };
}

export async function inspectConflict(page, snap, theme) {
  const { open, bind, close, button, search } = shortcutPanel(page);
  await open();
  await search.fill('静音');
  await bind('mute', 'p');
  await page.getByRole('alertdialog', {name:'快捷键冲突'}).waitFor();
  await page.waitForTimeout(200);
  await snap('shortcuts-conflict-'+theme);
  await button('取消').click();
  await close();
}

/** Runs in the open sample, leaving the final M/P swap for the restart check. */
export async function exerciseShortcuts(page, snap) {
  const original = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const { button, search, row, record, expectKey, bind, open, close } = shortcutPanel(page);
  const collision = page.getByRole('alertdialog', { name: '快捷键冲突' });
  const rail = page.locator('.dd-rail');
  const volume = page.locator('.dp-sound button');
  const initialMute = (await volume.getAttribute('title')).startsWith('开启声音');
  const keys = async () => page.evaluate(async () => (await window.studio.settings()).shortcuts);
  const reset = async () => {
    await button('全部恢复默认').click();
    await button('确认恢复').click();
    await expectKey('mute', 'M');
    assert.deepEqual(await keys(), {});
  };

  await open();
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => document.querySelector('.fc-settings-body').getAnimations({ subtree: true })
    .every(a => a.playState !== 'running'));
  await snap('shortcuts');
  await search.fill('Ctrl + Enter');
  assert.equal(await page.locator('[data-record]').count(), 2);
  await expectKey('send', 'Ctrl+Enter');
  await expectKey('save-mark', 'Ctrl+Enter');
  await search.fill('');
  assert.equal(await row('make').count() + await row('discuss').count(), 0, '不再保留旧模式快捷键');
  await bind('send', 'Control+u');
  await expectKey('send', 'Ctrl+U');
  await expectKey('save-mark', 'Ctrl+Enter');
  await row('send').locator('[data-reset]').click();
  await expectKey('send', 'Ctrl+Enter');
  await search.fill('静音');
  assert.equal(await page.locator('[data-record]').count(), 1);
  await bind('mute', 'Escape');
  await expectKey('mute', 'M');
  await bind('mute', 'p');
  await collision.waitFor();
  assert.match(await collision.innerText(), /右栏/);
  assert.ok(await button('交换').isEnabled());
  await snap('shortcuts-conflict');
  await button('取消').click();
  await expectKey('mute', 'M');
  assert.deepEqual(await keys(), {});
  await bind('mute', 'p');
  await button('替换').click();
  await search.fill('');
  await expectKey('mute', 'P');
  await expectKey('sidebar', '未绑定');
  await reset();

  await search.fill('命令面板');
  await bind('palette', 'Control+Enter');
  await collision.waitFor();
  assert.ok(await button('交换').isDisabled());
  assert.match(await collision.innerText(), /保存本地批注/);
  assert.match(await collision.innerText(), /按当前模式发送/);
  assert.deepEqual(await keys(), {});
  await page.setViewportSize({ width: 940, height: 590 });
  await collision.scrollIntoViewIfNeeded();
  assert.ok(await collision.evaluate(d => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight));
  await snap('shortcuts-submit-conflict');
  await button('替换').click();
  await search.fill('');
  await expectKey('palette', 'Ctrl+Enter');
  await expectKey('save-mark', '未绑定');
  await expectKey('send', '未绑定');
  await reset();
  await row('peek').locator('[data-clear]').click();
  await expectKey('peek', '未绑定');
  await row('peek').locator('[data-reset]').click();
  await expectKey('peek', 'Q');
  await search.fill('静音');
  await bind('mute', 'p');
  await button('交换').click();
  await expectKey('mute', 'P');
  await search.fill('');
  await expectKey('sidebar', 'M');
  await record('mute').scrollIntoViewIfNeeded();
  assert.ok(await search.evaluate(el => {
    const dialog = el.closest('dialog');
    const position = el.getBoundingClientRect();
    return position.top >= dialog.querySelector('header').getBoundingClientRect().bottom
      && position.bottom < dialog.querySelector('footer').getBoundingClientRect().top
      && dialog.scrollHeight <= dialog.clientHeight + 1;
  }), '快捷键长列表应独立滚动，保留搜索和设置导航');
  await page.mouse.move(0, 0);
  await snap('shortcuts-small');
  assert.deepEqual(await keys(), { mute: 'P', sidebar: 'M' });
  await close();
  await page.setViewportSize(original);
  assert.ok(await rail.isVisible(), '录键不得折叠侧栏');
  const checkMute = async muted => {
    const title = (muted ? '开启声音' : '静音') + '　P';
    await page.waitForFunction(title => document.querySelector('.dp-sound button').title === title, title, { timeout: 3000 });
  };
  await checkMute(initialMute);
  await page.keyboard.press('Control+k');
  const commandInput = page.getByLabel('搜索命令');
  await commandInput.waitFor();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('role')), 'option');
  await page.keyboard.press('Control+Shift+Enter');
  await page.keyboard.press('m');
  await page.keyboard.press('p');
  await page.keyboard.press('Tab');
  assert.ok(await commandInput.evaluate(el => document.activeElement === el));
  await page.keyboard.press('Escape');
  assert.ok(await rail.isVisible(), '命令面板不可触发改键后的侧栏操作');
  await checkMute(initialMute);
  const input = page.getByLabel('导演要求', { exact: true });
  const draft = await input.inputValue();
  await input.focus();
  await page.keyboard.press('p');
  await page.keyboard.press('m');
  assert.equal(await input.inputValue(), draft + 'pm');
  await input.fill(draft);
  await input.blur();
  await page.evaluate(() => {
    for (const key of ['p', 'm']) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, isComposing: true }));
    }
  });
  await checkMute(initialMute);
  assert.ok(await rail.isVisible(), '输入法组合键不得折叠侧栏');
  await page.keyboard.press('p');
  await checkMute(!initialMute);
  await page.keyboard.press('p');
  await checkMute(initialMute);
  await page.keyboard.press('m');
  await rail.waitFor({ state: 'hidden', timeout: 3000 });
  await page.keyboard.press('m');
  await rail.waitFor({ state: 'visible', timeout: 3000 });
  await page.waitForFunction(w => innerWidth === w && document.querySelector('.dd-rail').getBoundingClientRect().width > 300, original.width);
  console.log('快捷键录入、冲突处理、恢复、输入保护与即时生效通过');
}

export async function exercisePeek(page) {
  const { open, close, search, bind, expectKey, row } = shortcutPanel(page);
  const current = () => page.locator('.dp-compare [aria-pressed="true"]').getAttribute('title');
  const original = await current();
  const waitForMode = title => page.waitForFunction(
    title => document.querySelector('.dp-compare [aria-pressed="true"]')?.title === title,
    title, { timeout: 3000 });
  await open();
  await search.fill('暂看');
  await bind('peek', 'j');
  await expectKey('peek', 'J');
  await close();
  const peek = await page.locator('.dp-cmp-b').getAttribute('title');
  assert.match(peek, /按住 J 暂看/);
  assert.notEqual(original, peek);
  await page.keyboard.down('q');
  assert.equal(await current(), original, '旧暂看键不得继续生效');
  await page.keyboard.up('q');
  await page.keyboard.down('j');
  await waitForMode(peek);
  await page.keyboard.up('j');
  await waitForMode(original);
  await page.keyboard.down('j');
  await waitForMode(peek);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await waitForMode(original);
  await page.keyboard.up('j');
  await open();
  await search.fill('暂看');
  await row('peek').locator('[data-reset]').click();
  await expectKey('peek', 'Q');
  await close();
  console.log('暂看 B 改键、松键、模拟窗口失焦恢复与单项重置通过');
}
