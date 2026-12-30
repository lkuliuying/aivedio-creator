import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { smokeEnvironment } from './smoke-agents.mjs';
import { inspectDialogs } from './smoke-dialog.mjs';

const target = resolve(process.env.VIDEOCUT_SMOKE_DIR || 'tmp/library-manage-smoke');
await mkdir(target, { recursive: true });
const home = await realpath(await mkdtemp(join(target, 'manage-')));
const works = join(home, 'works');
const custom = join(home, '自选外部目录');
const source = join(home, '外部原工程');
const sink = join(home, '_trash_sink');
await mkdir(custom);
await mkdir(sink);
await cp('fixtures/demo-project', source, { recursive: true });
const original = join(source, 'studio', 'studio.json');
const originalBytes = await readFile(original);
const metadata = dir => readFile(join(dir, 'project.json'));
const saved = async p => JSON.parse(await metadata(p.location));
const light = 'daylight';
const dark = 'studio-slate';
const env = await smokeEnvironment(home);
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: ['.', '--use-angle=d3d11', '--user-data-dir=' + home], env, timeout: 25000,
});
let page, diagnostics;
try {
  page = await app.firstWindow({ timeout: 16000 });
  page.setDefaultTimeout(8000);
  diagnostics = await inspectDialogs(app, page, target, home);
  const library = page.locator('.dd-library');
  const sidebar = page.getByRole('complementary', { name: '作品导航' });
  const titleBar = page.locator('.dd-title');
  const dialog = page.getByRole('dialog');
  const opened = name => page.getByRole('dialog', { name, exact: true }).waitFor();
  const closed = () => dialog.waitFor({ state: 'detached' });
  const button = (name, within = dialog) => within.getByRole('button', { name, exact: true });
  const field = name => dialog.getByRole('textbox', { name, exact: true });
  const category = dialog.getByRole('combobox', { name: '所属分类' });
  const group = name => sidebar.getByRole('region', { name, exact: true });
  const row = (title, within = sidebar) => button(title, within);
  const tile = p => library.locator('.dd-tile').filter({ has: page.getByText(p.title, { exact: true }) });
  const projects = () => page.evaluate(() => window.studio.list());
  const settings = () => page.evaluate(() => window.studio.settings());
  const capture = (name, theme, surface = 'dialog') => diagnostics.capture(name, theme, 1480, 930, surface);
  const listbox = page.getByRole('listbox');
  const option = name => listbox.getByRole('option', { name, exact: true });
  // A popup can mount between pointerdown and pointerup. Use actual mouse coordinates and hold the press.
  const center = async locator => {
    const box = await locator.boundingBox();
    assert.ok(box, '控件不可见：' + locator);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const clickWithHold = async locator => {
    const { x, y } = await center(locator);
    await page.mouse.click(x, y, { delay: 80 });
  };
  const checkCategoryState = async (step, expanded) => {
    await page.waitForTimeout(350); // Check after the dialog's 160 ms exit transition.
    assert.equal(await page.locator('dialog[open]').count(), 1, step + '：弹窗意外关闭');
    assert.ok(await category.isVisible(), step + '：所属分类不可见');
    assert.equal(await category.getAttribute('aria-expanded'), String(expanded), step + '：分类按钮展开状态错误');
    assert.equal(await listbox.isVisible(), expanded, step + '：下拉列表状态错误');
  };
  const openCategory = async step => {
    await category.click({ trial: true });
    await clickWithHold(category);
    await checkCategoryState(step + '展开分类', true);
  };
  const checkUncategorized = async step => {
    assert.equal(await category.textContent(), '未分类');
    await openCategory(step);
    assert.deepEqual(await listbox.getByRole('option').allTextContents(), ['未分类']);
    await clickWithHold(option('未分类'));
    await checkCategoryState(step + '选择未分类', false);
    assert.equal(await category.textContent(), '未分类');
  };
  const checkCategoryDismissal = async (step, adjacent, revealed) => {
    const previous = await category.textContent();
    await openCategory(step);
    assert.ok(await listbox.getByRole('option').count() >= 3, '应有未分类和至少两个自定义分类');
    await page.keyboard.press('Escape');
    await checkCategoryState(step + '按 Escape', false);
    assert.equal(await category.textContent(), previous);
    await openCategory(step);
    assert.equal(await adjacent.getAttribute('aria-expanded'), 'false');
    await clickWithHold(adjacent);
    await checkCategoryState(step + '直接点击相邻按钮', false);
    assert.equal(await adjacent.getAttribute('aria-expanded'), 'true');
    assert.ok(await revealed.isVisible(), step + '：相邻按钮未生效');
    assert.equal(await category.textContent(), previous);
  };
  const checkBackdrop = async () => {
    const { x, y } = await center(field('作品名称'));
    const box = await dialog.boundingBox();
    assert.ok(box.x > 20, '拖选终点必须在弹窗外');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(20, 120, { steps: 12 });
    await page.mouse.up();
    await checkCategoryState('从作品名称拖到遮罩', false);
    await page.mouse.click(20, 120, { delay: 60 });
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
  };
  const select = async (trigger, label, screenshot, mode = light) => {
    const previous = await trigger.textContent();
    assert.equal(await trigger.evaluate(el => el.tagName), 'BUTTON');
    await trigger.click();
    await option(label).waitFor();
    assert.equal(await option(previous).getAttribute('aria-selected'), 'true');
    await option(previous).locator('svg').waitFor();
    if (screenshot) await capture(screenshot, mode, trigger === category ? 'dialog' : 'library');
    if (trigger === category) {
      const placement = await listbox.evaluate(async list => {
        await Promise.all(list.parentElement.getAnimations().map(animation => animation.finished));
        const dialog = list.closest('dialog:modal');
        if (!dialog) return '分类浮层不在活动弹窗中';
        const box = dialog.getBoundingClientRect();
        const popup = list.parentElement.getBoundingClientRect();
        const anchor = dialog.querySelector('[role="combobox"]').getBoundingClientRect();
        const gap = Math.max(anchor.top - popup.bottom, popup.top - anchor.bottom);
        if (popup.left < box.left || popup.top < box.top || popup.right > box.right || popup.bottom > box.bottom ||
            gap < 0 || gap > 6 || Math.abs(popup.left - anchor.left) > 1) return { box, popup, anchor };
        const hit = document.elementFromPoint(popup.left + popup.width / 2, popup.top + popup.height / 2);
        return list.contains(hit) ? 'ok' : '分类浮层被遮挡';
      });
      assert.equal(placement, 'ok', JSON.stringify(placement));
    }
    await option(label).click();
    await listbox.waitFor({ state: 'detached' });
    assert.equal(await trigger.textContent(), label);
  };
  const checkProjectControls = async () => {
    const metrics = locator => locator.evaluate(el => {
      const css = getComputedStyle(el);
      return [css.height, css.borderRadius, css.paddingInline, css.fontSize];
    });
    assert.deepEqual(await metrics(category), await metrics(field('作品名称')));
    const remove = button('删除作品');
    assert.deepEqual(await metrics(remove), await metrics(button('取消')));
    assert.deepEqual(await metrics(remove), await metrics(button('保存更改')));
    const borderAlpha = () => remove.evaluate(el => {
      const css = getComputedStyle(el);
      if (css.borderStyle !== 'solid' || !parseFloat(css.borderWidth)) return 0;
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.fillStyle = css.borderColor;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3] / 255;
    });
    await page.mouse.move(8, 48);
    assert.ok(Math.abs(await borderAlpha() - 0.32) < 0.01, '删除作品常态边框');
    await remove.hover();
    await remove.evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
    });
    assert.ok(Math.abs(await borderAlpha() - 0.48) < 0.01, '删除作品悬停边框');
  };
  const leave = async () => {
    await page.locator('.dd-home').click();
    await library.waitFor();
  };
  const theme = async id => {
    await button(id === dark ? '深色模式' : '浅色模式', sidebar).click();
    await page.waitForFunction(id => document.documentElement.dataset.theme === id, id);
  };
  await library.waitFor();
  assert.deepEqual(await projects(), []);
  assert.equal((await settings()).worksRoot, works);

  // Replace only OS boundaries in this instance. IPC, folder registration and Library.remove stay live.
  const installed = await app.evaluate(({ app, shell }, home) => {
    if (process.env.VIDEOCUT_TEST_HOME !== home || app.getPath('userData') !== home) return false;
    const fs = process.getBuiltinModule('fs').promises;
    const path = process.getBuiltinModule('path');
    const trash = async from => {
      const to = path.join(home, '_trash_sink', path.basename(from) + '-' + Date.now());
      trash.calls.push({ from, to });
      if (path.dirname(await fs.realpath(from)) !== path.join(home, 'works')) {
        throw Error('拒绝移动测试作品库之外的目录');
      }
      await fs.rename(from, to);
    };
    trash.calls = [];
    shell.trashItem = trash;
    return shell.trashItem === trash;
  }, home);
  assert.ok(installed, '未能接管隔离实例的系统回收站操作');
  const trashCalls = () => app.evaluate(({ shell }) => shell.trashItem.calls);
  const pick = path => app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, path);
  const create = async (kind, title, brief, { parent = works, categoryName } = {}) => {
    if (kind === 'linked') {
      await button('导入工程或视频', page.getByRole('banner')).click();
      await opened('打开已有作品');
      await button('工程目录').click();
      await pick(source);
      await dialog.getByRole('button', { name: /选择工程目录/ }).click();
      await dialog.getByText(basename(source), { exact: true }).waitFor();
      const link = dialog.getByRole('radio', { name: /关联原目录/ });
      await link.check();
      assert.ok(await link.isChecked());
    } else {
      await button('新建作品', library).click();
      await opened('新建作品');
      if (kind === 'article') await button('文章改编').click();
      await field(kind === 'article' ? '文章原文' : '创作灵感（可选）').fill(brief);
      if (parent === custom) {
        await pick(custom);
        await button('更改').click();
        await button(basename(custom)).waitFor();
      }
    }
    await field('作品名称').fill(title);
    if (categoryName) {
      assert.equal(await category.textContent(), '未分类');
      await select(category, categoryName);
      await select(category, '未分类');
      await select(category, categoryName);
    }
    await button(kind === 'linked' ? '加入作品库' : '创建并进入工作台').click();
    await titleBar.getByText(title, { exact: true }).waitFor();
    if (categoryName) await row(title, group(categoryName)).waitFor();
    await leave();
    const p = (await projects()).find(item => item.title === title);
    assert.ok(p, title + ' 未登记到作品库');
    assert.equal(p.kind, kind);
    assert.equal(p.location, join(parent, title));
    assert.equal(p.external === true, parent === custom);
    assert.equal(p.category, categoryName);
    assert.equal((await saved(p)).id, p.id);
    return p;
  };

  const linked = await create('linked', '沿海列车');
  assert.equal(linked.source, source);
  const article = await create('article', '巷口的放映机', '爷爷把白布挂在巷口。天一黑，整条街就变成了电影院。');
  const idea = await create('idea', '山间茶事', '用清晨的第一束光，拍一杯春茶从山间来到桌前。');

  const manage = async () => {
    await button('管理分类', sidebar).click();
    await opened('管理作品分类');
  };
  const categoryRow = name => dialog.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
  const add = async name => {
    await field('新分类名称').fill(name);
    await button('新建分类').click();
  };
  const item = name => page.getByRole('menuitem', { name, exact: true });
  const sortButton = button('排序作品', sidebar);
  const sortField = library.getByRole('combobox', { name: '作品排序' });
  const sortLabels = { title: '作品名称', updated: '最近更新', created: '创建时间' };
  const asc = 'A → Z（升序）';
  const desc = 'Z → A（降序）';
  const sortMenu = async (label, screenshot, mode = light, surface = 'library') => {
    const sort = await sortButton.boundingBox();
    const manage = await button('管理分类', sidebar).boundingBox();
    assert.ok(Math.abs(sort.y - manage.y) < 1 && Math.abs(manage.x - sort.x - sort.width - 4) < 1);
    await sortButton.click();
    await item(label).waitFor();
    assert.equal(await page.getByRole('menuitem').count(), 5);
    assert.equal(await page.getByRole('menuitem').locator('svg').count(), 2);
    if (screenshot) await capture(screenshot, mode, surface);
    await item(label).click();
    await page.getByRole('menu').waitFor({ state: 'detached' });
  };
  const checkSort = async (by, order) => {
    const direction = by === 'title' ? (order === 'asc' ? 'A → Z' : 'Z → A') : (order === 'asc' ? '最早优先' : '最新优先');
    assert.equal(await sortButton.getAttribute('title'), '排序方式：' + sortLabels[by] + '（' + direction + '）');
    assert.equal(await sortButton.getAttribute('aria-pressed'), by === 'updated' && order === 'desc' ? null : 'true');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('fc.library.sort'))), { by, order });
    if (await sortField.count()) assert.equal(await sortField.textContent(), sortLabels[by]);
  };
  const checkRows = async (expected, scope = sidebar) => {
    const rows = expected.map(p => row(p.title, scope)).reduce((a, b) => a.or(b));
    assert.deepEqual(await rows.evaluateAll(els => els.map(el => el.title)), expected.map(p => p.title));
  };
  const checkTiles = async expected => {
    assert.deepEqual(await library.locator('.dd-tile b').allTextContents(), expected.map(p => p.title));
  };
  const more = async p => {
    await row(p.title).hover();
    await button(p.title + ' 的更多操作', sidebar).click();
  };
  const submenu = async via => {
    const trigger = item('移动到分类');
    await trigger.hover();
    await item('新建分类…').waitFor();
    const parent = page.getByRole('menu').filter({ has: trigger });
    const child = page.getByRole('menu').filter({ has: item('新建分类…') });
    const [main, sub, anchor] = await Promise.all([parent.boundingBox(), child.boundingBox(), trigger.boundingBox()]);
    const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    for (const box of [main, sub]) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1,
        via + ' 菜单超出窗口');
    }
    const gap = Math.max(sub.x - main.x - main.width, main.x - sub.x - sub.width);
    assert.ok(gap >= -2 && gap <= 12 && sub.y < anchor.y + anchor.height && sub.y + sub.height > anchor.y,
      via + ' 子菜单未贴合触发项 ' + JSON.stringify({ main, sub, anchor }));
  };
  const dismissNotice = async () => {
    await page.locator('.dd-toast').click();
    await page.locator('.dd-toast').waitFor({ state: 'hidden' });
  };
  const projectRow = p => row(p.title).locator('..');
  const pinButton = (p, pinned, within = projectRow(p)) => button((pinned ? '取消置顶 ' : '置顶 ') + p.title, within);
  const pinLog = [];
  const checkPin = async (p, pinned) => {
    await page.locator('.dd-toast').getByText(pinned ? '已置顶作品' : '已取消置顶', { exact: true }).waitFor();
    await dismissNotice();
    const disk = await saved(p);
    assert.equal(disk.updated, p.updated);
    if (pinned) assert.equal(disk.pinned, true);
    else assert.ok(!('pinned' in disk));
    const surfaces = [projectRow(p)];
    if (await library.count()) surfaces.push(tile(p));
    for (const surface of surfaces) {
      const unpin = pinButton(p, true, surface);
      assert.equal(await unpin.locator('svg[aria-hidden="true"]').isVisible(), pinned);
      if (pinned) assert.equal(await unpin.getAttribute('aria-pressed'), 'true');
    }
    pinLog.push({ title: p.title, pinned, before: p.updated, after: disk.updated });
  };
  const quickPin = async (p, surface, checkState, hoverShot) => {
    const pin = pinButton(p, false, surface);
    const unpin = pinButton(p, true, surface);
    await page.mouse.move(8, 48);
    assert.equal(await pin.isVisible(), false);
    await surface.hover();
    await pin.hover();
    assert.equal(await surface.locator('button button').count(), 0);
    assert.equal(await pin.getAttribute('aria-pressed'), 'false');
    assert.equal(await pin.getAttribute('title'), '置顶作品');
    const outline = await pin.locator('svg path').getAttribute('d');
    // diagnostics.capture moves the pointer off the target before taking its screenshot.
    if (hoverShot) await page.screenshot({ path: join(target, hoverShot + '.png'), scale: 'css' });
    for (const pinned of [true, false]) {
      const control = pinned ? pin : unpin;
      const { width, height } = await control.boundingBox();
      assert.deepEqual([width, height], [24, 24]);
      assert.ok(await surface.evaluate(el => el.scrollWidth <= el.clientWidth), '图钉挤出作品行或卡片');
      await control.click();
      await checkPin(p, pinned);
      await checkState(pinned);
      if (pinned) {
        assert.equal(await unpin.getAttribute('title'), '取消置顶');
        assert.notEqual(await unpin.locator('svg path').getAttribute('d'), outline);
      }
    }
    assert.equal(await pin.isVisible(), false);
    await button(p.title, surface).press('Tab');
    assert.ok(await pin.evaluate(el => el.matches(':focus')), 'Tab 应从片名进入图钉');
  };

  assert.deepEqual((await settings()).categories, []);
  await row(idea.title).click();
  await titleBar.getByText(idea.title).click();
  await opened('作品信息与工程');
  await checkUncategorized('审片工作台');
  await checkBackdrop();
  await leave();
  console.log('PASS · 审片工作台仅未分类时 80ms 展开与选择、拖选到遮罩不关闭、60ms 点击遮罩关闭');

  // Change the middle work so that creation time and last edit give different orders.
  await more(article);
  await item('编辑作品信息…').click();
  await opened('作品信息与工程');
  await checkUncategorized('作品库');
  console.log('PASS · 作品库仅未分类时 80ms 展开与选择保留编辑弹窗');
  await field('创作要求与简报').fill(article.brief + ' 银幕上映出第一束光。');
  await button('保存更改').click();
  await closed();
  const flat = (await projects()).find(p => p.id === article.id);
  assert.ok(flat.updated > idea.updated);
  await button('进行中', sidebar).click();
  await sortField.waitFor();
  for (const [label, by, order, expected] of [
    ['作品名称', 'title', 'asc', [idea, flat, linked]],
    [desc, 'title', 'desc', [linked, flat, idea]],
    ['作品名称', 'title', 'desc', [linked, flat, idea]],
    ['创建时间', 'created', 'desc', [idea, flat, linked]],
    ['最早优先', 'created', 'asc', [linked, flat, idea]],
    ['最近更新', 'updated', 'desc', [flat, idea, linked]],
    ['最早优先', 'updated', 'asc', [linked, idea, flat]],
  ]) {
    await sortMenu(label);
    await checkSort(by, order);
    await checkRows(expected);
    await checkTiles(expected);
  }
  await select(sortField, '作品名称');
  await checkSort('title', 'asc');
  await button('切换为降序', library).click();
  await checkSort('title', 'desc');
  await quickPin(flat, tile(flat), async pinned => {
    assert.ok(await library.isVisible(), '点击卡片图钉误打开作品');
    const order = pinned ? [flat, linked, idea] : [linked, flat, idea];
    await checkRows(order);
    await checkTiles(order);
    if (pinned) await diagnostics.capture('18-library-quick-pin-maximized-light', light, undefined, undefined, 'library');
  });
  await tile(flat).click({ position: { x: 8, y: 8 } });
  await titleBar.getByText(flat.title, { exact: true }).waitFor();
  await leave();
  console.log('PASS · 卡片图钉切换不打开作品、键盘聚焦、排序归位、磁盘时间不变及点击卡片留白打开作品');
  await tile(flat).click({ button: 'right' });
  await item('置顶作品').click();
  await checkPin(flat, true);
  await checkRows([flat, linked, idea]);
  await checkTiles([flat, linked, idea]);
  await page.reload();
  await row(flat.title).waitFor();
  await checkSort('title', 'desc');
  await checkRows([flat, linked, idea]);
  await checkTiles([flat, linked]);
  await pinButton(flat, true).locator('svg[aria-hidden="true"]').waitFor();
  await sortMenu(asc);
  await checkRows([flat, idea, linked]);
  await checkTiles([flat, idea]);
  await more(flat);
  await item('取消置顶').click();
  await checkPin(flat, false);
  await checkRows([idea, flat, linked]);
  await checkTiles([idea, flat]);
  await sortMenu('最近更新');
  console.log('PASS · 六种排序、选择器与侧栏联动、刷新保留偏好、平铺置顶与取消后归位');

  await manage();
  await add('未分类');
  await dialog.getByRole('alert').filter({ hasText: '保留名称' }).waitFor();
  assert.deepEqual((await settings()).categories, []);
  for (const name of ['商业短片', 'MV 制作']) {
    await add(name);
    await categoryRow(name).waitFor();
  }
  await add('商业短片');
  await dialog.getByRole('alert').filter({ hasText: '已存在' }).waitFor();
  assert.deepEqual((await settings()).categories, ['商业短片', 'MV 制作']);
  await button('完成').click();
  await closed();

  const moved = async (p, name) => {
    await row(p.title, group(name)).waitFor();
    assert.equal((await saved(p)).category, name);
    await dismissNotice();
  };
  await tile(idea).click({ button: 'right' });
  await submenu('作品卡片右键');
  await item('商业短片').click();
  await moved(idea, '商业短片');
  await more(article);
  await submenu('侧栏更多操作');
  await item('新建分类…').click();
  await opened('管理作品分类');
  await dialog.getByText('创建后将自动把《' + article.title + '》移入新分类').waitFor();
  await add('个人实验');
  await closed();
  await moved(article, '个人实验');
  const external = await create('idea', '夏夜回声', '蝉鸣渐远，屋顶上的乐队开始排练。', {
    parent: custom, categoryName: 'MV 制作',
  });
  assert.equal((await projects()).length, 4);
  await row(linked.title, group('未分类')).waitFor();
  console.log('PASS · 默认库灵感和文章、带分类的自选保存位置、关联原目录');
  console.log('PASS · 保留名、重名、右键和更多菜单移动、新建后自动归类');

  const heading = group('商业短片').getByTitle('商业短片', { exact: true });
  const verifyCollapsed = async () => {
    await heading.waitFor();
    assert.equal(await heading.getAttribute('aria-expanded'), 'false');
    assert.equal(await row(idea.title).count(), 0);
  };
  await heading.click();
  await verifyCollapsed();
  await page.reload();
  await verifyCollapsed();
  await row(article.title).click();
  await titleBar.getByText(article.title).waitFor();
  await verifyCollapsed();
  await leave();
  await verifyCollapsed();
  await heading.click();
  await row(idea.title, group('商业短片')).waitFor();
  assert.equal(await heading.getAttribute('aria-expanded'), 'true');

  const tabs = library.getByRole('group', { name: '按分类筛选作品' });
  const filter = async name => {
    const tab = tabs.getByTitle(name, { exact: true });
    await tab.click();
    assert.equal(await tab.getAttribute('aria-pressed'), 'true');
  };
  const result = async title => {
    const tiles = library.getByRole('region', { name: '筛选结果' }).locator('.dd-tile b');
    await tiles.filter({ hasText: title }).waitFor();
    assert.deepEqual(await tiles.allTextContents(), [title]);
  };
  await filter('未分类');
  await result(linked.title);
  await filter('全部');
  await library.getByRole('region', { name: '继续最近的作品' }).waitFor();
  const search = sidebar.getByRole('searchbox', { name: '搜索作品' });
  await search.fill('商业短片');
  await result(idea.title);
  await search.clear();
  await tile(article).getByText('个人实验', { exact: true }).waitFor();
  await tile(external).getByText('MV 制作', { exact: true }).waitFor();
  await page.getByText('正在检测本机助手…').waitFor({ state: 'hidden' });
  // Maximize before enabling Playwright's fixed viewport emulation.
  await diagnostics.capture('04-library-maximized-light', light, undefined, undefined, 'library');
  await capture('01-library-grouped-light-1480', light, 'library');
  await theme(dark);
  await capture('02-library-grouped-dark-1480', dark, 'library');
  await manage();
  await categoryRow('MV 制作').getByText('1 部').waitFor();
  await capture('07-category-dialog-dark-1480', dark);
  await button('完成').click();
  await closed();
  await more(idea);
  await item('编辑作品信息…').click();
  await opened('作品信息与工程');
  await checkProjectControls();
  await select(category, '未分类', '11-edit-select-dark-1480', dark);
  await select(category, '商业短片');
  await button('取消').click();
  await closed();
  await row(idea.title).click();
  await titleBar.getByText(idea.title).waitFor();
  await row(idea.title, group('商业短片')).waitFor();
  await row(article.title, group('个人实验')).waitFor();
  await row(external.title, group('MV 制作')).waitFor();
  await capture('09-workspace-grouped-sidebar-dark-1480', dark, 'workspace');
  await leave();
  await theme(light);
  await filter('商业短片');
  await result(idea.title);
  await diagnostics.capture('03-library-filtered-narrow-940', light, 940, 590, 'library');
  assert.equal(await sidebar.count(), 0);
  await button('在此分类新建', library).click();
  await opened('新建作品');
  assert.equal(await category.textContent(), '商业短片');
  await select(category, '未分类');
  await select(category, 'MV 制作');
  await button('取消').click();
  await closed();
  await filter('全部');
  await page.setViewportSize({ width: 1480, height: 930 });
  await button('新建作品', library).click();
  await opened('新建作品');
  await page.waitForFunction(() => document.activeElement === document.querySelector('dialog textarea'));
  await select(category, '商业短片', '12-create-select-light-1480');
  await category.press('Enter');
  await option('商业短片').waitFor();
  await page.keyboard.press('Escape');
  await checkCategoryState('新建作品键盘展开后按 Escape', false);
  assert.equal(await category.textContent(), '商业短片');
  await checkCategoryDismissal('新建作品', button('默认作品库'), dialog.getByText(works, { exact: true }));
  console.log('PASS · 新建作品多分类 80ms 展开、Escape 仅收起列表、直接点击默认作品库展开路径');
  await button('取消').click();
  await closed();
  await row(idea.title).click({ button: 'right' });
  await submenu('侧栏右键');
  await capture('05-menu-move-submenu-light-1480', light, 'menu');
  await item('商业短片').click();
  await page.getByRole('menu').first().waitFor({ state: 'detached' });
  console.log('PASS · 刷新和跨工作台折叠状态、分类筛选、搜索和新建预选、双主题和多窗口布局');

  const beforeRename = await saved(idea);
  const beforeDelete = await saved(external);
  assert.ok(Number.isFinite(beforeRename.updated) && Number.isFinite(beforeDelete.updated));
  assert.equal(beforeRename.category, '商业短片');
  assert.equal(beforeDelete.category, 'MV 制作');
  await manage();
  await button('重命名', categoryRow('商业短片')).click();
  await field('重命名分类「商业短片」').fill('广告片');
  await button('保存').click();
  await categoryRow('广告片').waitFor();
  const renamed = await saved(idea);
  assert.equal(renamed.category, '广告片');
  assert.equal(renamed.updated, beforeRename.updated);
  await button('删除', categoryRow('MV 制作')).click();
  await dialog.getByText('确定删除分类「MV 制作」？该分类下的 1 部作品将移回未分类。').waitFor();
  assert.equal((await saved(external)).category, 'MV 制作');
  await button('确认删除').click();
  await button('确认删除').waitFor({ state: 'detached' });
  const cleared = await saved(external);
  assert.equal(cleared.category, undefined);
  assert.equal(cleared.updated, beforeDelete.updated);
  assert.deepEqual((await settings()).categories, ['广告片', '个人实验']);
  await button('完成').click();
  await closed();
  await row(idea.title, group('广告片')).waitFor();
  await row(external.title, group('未分类')).waitFor();
  console.log('PASS · 重命名和删除非空分类均保持磁盘 updated 不变', renamed.updated, cleared.updated);

  const title = field('作品名称');
  const brief = field('创作要求与简报');
  const editedTitle = '山间茶事 · 谷雨';
  const editedBrief = '跟随采茶人的脚步，从晨雾中的茶园拍到窗边的一杯新茶。';
  await more(idea);
  await item('编辑作品信息…').click();
  await opened('作品信息与工程');
  assert.equal(await title.inputValue(), idea.title);
  assert.equal(await category.textContent(), '广告片');
  await button('删除作品').waitFor();
  await capture('06-edit-project-dialog-light-1480', light);
  await checkProjectControls();
  await select(category, '未分类', '10-edit-select-light-1480');
  console.log('PASS · 新建与编辑的自定义分类选择器、未分类往返、双主题浮层与删除按钮尺寸');
  await title.fill(editedTitle);
  await brief.fill(editedBrief);
  await select(category, '个人实验');
  const inline = field('新分类名称');
  await checkCategoryDismissal('作品信息与工程', button('新建分类'), inline);
  console.log('PASS · 作品信息与工程多分类 80ms 展开、Escape 仅收起列表、直接点击新建分类展开输入框');
  await inline.fill('取消的草稿');
  // Preventing the native cancel alone would still let application shortcuts receive Escape.
  await page.evaluate(() => {
    window.escapeReachedPage = false;
    document.addEventListener('keydown', event => { window.escapeReachedPage = event.key === 'Escape'; }, { once: true });
  });
  await inline.press('Escape');
  await inline.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.escapeReachedPage), false);
  await opened('作品信息与工程');
  assert.equal(await button('新建分类').getAttribute('aria-expanded'), 'false');
  assert.equal(await category.textContent(), '个人实验');
  await button('保存更改').click();
  await closed();
  const edited = await saved(idea);
  assert.equal(edited.title, editedTitle);
  assert.equal(edited.brief, editedBrief);
  assert.equal(edited.category, '个人实验');
  assert.deepEqual((await settings()).categories, ['广告片', '个人实验']);

  const personal = group('个人实验');
  const grouped = (await projects()).find(p => p.id === article.id);
  await button('进行中', sidebar).click();
  await select(sortField, '作品名称', '17-library-sort-select-light-1480');
  await checkRows([edited, grouped], personal);
  await checkTiles([edited, external, grouped, linked]);
  await sortMenu(desc, '13-library-sort-menu-light-1480');
  await checkRows([grouped, edited], personal);
  await checkTiles([linked, grouped, external, edited]);
  await sortMenu(asc);
  await more(grouped);
  await item('置顶作品').click();
  await checkPin(grouped, true);
  await checkRows([grouped, edited], personal);
  await checkTiles([grouped, edited, external, linked]);
  await capture('15-library-pinned-light-1480', light, 'library');
  await sortMenu(desc);
  await checkTiles([grouped, linked, external, edited]);
  await button('清空筛选', library).click();
  await checkTiles([grouped, linked]);
  await theme(dark);
  await row(editedTitle, personal).click();
  await titleBar.getByText(editedTitle).waitFor();
  await checkSort('title', 'desc');
  await checkRows([grouped, edited], personal);
  assert.equal(await row(editedTitle).getAttribute('aria-current'), 'true');
  await sortMenu(asc, '14-workspace-sort-menu-dark-1480', dark, 'workspace');
  await checkSort('title', 'asc');
  await checkRows([grouped, edited], personal);
  await pinButton(grouped, true).locator('svg[aria-hidden="true"]').waitFor();
  await capture('16-workspace-pinned-dark-1480', dark, 'workspace');
  await row(grouped.title).click({ button: 'right' });
  await item('取消置顶').click();
  await checkPin(grouped, false);
  await checkRows([edited, grouped], personal);
  await quickPin(grouped, projectRow(grouped), async pinned => {
    assert.ok(await titleBar.getByText(editedTitle, { exact: true }).isVisible(), '点击侧栏图钉误切作品');
    assert.equal(await row(editedTitle).getAttribute('aria-current'), 'true');
    await checkRows(pinned ? [grouped, edited] : [edited, grouped], personal);
    if (pinned) await capture('20-workspace-quick-pin-dark-1480', dark, 'workspace');
  }, '19-workspace-pin-hover-dark-1480');
  console.log('PASS · 工作台悬停置顶、常驻图钉取消、未切换作品、键盘聚焦及磁盘时间不变');
  await sortMenu('创建时间');
  await checkSort('created', 'desc');
  await checkRows([edited, grouped], personal);
  await sortMenu('最早优先');
  await checkRows([grouped, edited], personal);
  await sortMenu('最近更新');
  await checkSort('updated', 'desc');
  await checkRows([edited, grouped], personal);
  console.log('PASS · 分类内置顶、作品库与工作台排序共享、当前作品不强制提前');

  await titleBar.getByText(editedTitle).click();
  await opened('作品信息与工程');
  assert.equal(await brief.inputValue(), editedBrief);
  assert.equal(await category.textContent(), '个人实验');
  const finalTitle = '谷雨 · 一盏春茶';
  await title.fill(finalTitle);
  await select(category, '广告片');
  await button('保存更改').click();
  await closed();
  await titleBar.getByText(finalTitle).waitFor();
  const current = await saved(idea);
  assert.equal(current.title, finalTitle);
  assert.equal(current.category, '广告片');
  assert.equal(current.brief, editedBrief);
  const palette = async () => {
    await page.keyboard.press('Control+k');
    await opened('命令面板');
  };
  const command = name => dialog.getByRole('option', { name, exact: true });
  const active = { ...current, location: idea.location };
  for (const pinned of [true, false]) {
    await palette();
    await field('搜索命令').fill('pin');
    const action = command(pinned ? '置顶当前作品' : '取消置顶当前作品');
    await action.waitFor();
    await action.click();
    await closed();
    await checkPin(active, pinned);
  }
  console.log('PASS · Ctrl+K 置顶与取消置顶当前作品、磁盘标记删除及修改时间不变');
  await palette();
  for (const label of ['管理作品分类', '编辑当前作品信息', '删除当前作品']) {
    assert.ok(await command(label).isEnabled(), label);
  }
  const projectOption = dialog.getByRole('option').filter({ has: page.getByText(finalTitle, { exact: true }) });
  assert.equal(await projectOption.locator('small').textContent(), '一句灵感 · 广告片');
  await command('管理作品分类').click();
  await opened('管理作品分类');
  await button('完成').click();
  await closed();
  await palette();
  await command('编辑当前作品信息').click();
  await opened('作品信息与工程');
  assert.equal(await title.inputValue(), finalTitle);
  await button('取消').click();
  await closed();
  await leave();
  await checkSort('updated', 'desc');
  await theme(light);
  console.log('PASS · 行内 Escape 保留弹窗和草稿、双入口编辑落盘、命令面板与工程分类');

  const deleteDialog = async p => {
    await more(p);
    await item('删除作品…').click();
    await opened('删除作品');
    await dialog.getByRole('heading', { name: p.title, exact: true }).waitFor();
    assert.equal(await dialog.getByTitle('工作区目录').textContent(), p.location);
  };
  const confirmRemoval = async (p, confirm) => {
    assert.ok(Array.isArray(await trashCalls()), '确认前必须已接管系统回收站');
    await button(confirm).click();
    await closed();
    await library.waitFor();
    await page.locator('.dd-work').waitFor({ state: 'detached' });
    await dismissNotice();
    assert.equal(await row(p.title).count(), 0);
    assert.equal(await tile(p).count(), 0);
    assert.ok(!(await projects()).some(item => item.id === p.id));
  };
  const verifyMove = async (p, count) => {
    const calls = await trashCalls();
    assert.equal(calls.length, count);
    const { from, to } = calls.at(-1);
    assert.equal(from, p.location);
    assert.equal(dirname(to), sink);
    assert.ok(basename(to).startsWith(basename(from) + '-'));
    await assert.rejects(stat(from), { code: 'ENOENT' });
    assert.equal(JSON.parse(await metadata(to)).id, p.id);
  };

  const externalBytes = await metadata(external.location);
  await deleteDialog(external);
  const radio = name => dialog.getByRole('radio', { name, exact: true });
  assert.equal(await dialog.getByRole('radio').count(), 2);
  assert.ok(await radio('移入系统回收站').isChecked());
  await radio('仅从作品库移除').check();
  assert.ok(await radio('仅从作品库移除').isChecked());
  await capture('08-delete-dialog-external-linked-light-1480', light);
  await confirmRemoval(external, '从作品库移除');
  assert.deepEqual(await trashCalls(), []);
  assert.ok(!(await settings()).externalWorks.includes(external.location));
  assert.ok((await stat(external.location)).isDirectory());
  assert.deepEqual(await metadata(external.location), externalBytes);

  await deleteDialog(linked);
  await dialog.getByText('不会删除你关联的原工程目录').waitFor();
  assert.equal(await dialog.getByTitle('关联的原工程目录').textContent(), linked.source);
  assert.equal(await dialog.getByRole('radio').count(), 0);
  await capture('08b-delete-dialog-linked-protected-light-1480', light);
  await confirmRemoval(linked, '移入回收站');
  await verifyMove(linked, 1);
  assert.deepEqual(await readFile(original), originalBytes);

  await row(finalTitle, group('广告片')).click();
  await titleBar.getByText(finalTitle).waitFor();
  await palette();
  await command('删除当前作品').click();
  await opened('删除作品');
  await dialog.getByRole('heading', { name: finalTitle, exact: true }).waitFor();
  assert.equal(await dialog.getByRole('radio').count(), 0);
  await confirmRemoval({ ...idea, title: finalTitle }, '移入回收站');
  await verifyMove(idea, 2);
  await row(article.title, group('个人实验')).waitFor();
  assert.deepEqual((await projects()).map(p => p.id), [article.id]);
  assert.deepEqual(await metadata(external.location), externalBytes);
  assert.deepEqual(await readFile(original), originalBytes);
  diagnostics.check();
  await writeFile(join(target, 'assertions.json'), JSON.stringify({
    home, pinLog,
    rename: { before: beforeRename.updated, after: renamed.updated, category: renamed.category },
    deleteCategory: { before: beforeDelete.updated, after: cleared.updated, category: cleared.category ?? null },
    externalPreserved: external.location, originalPreserved: original,
    trashCalls: await trashCalls(), remaining: article.title,
  }, null, 2));
  console.log('PASS · 仅移除登记、关联原工程字节一致、两次工作区转移、删除当前作品自动返回作品库');
  console.log('PASS · Electron 诊断与截图', target);
} catch (error) {
  console.error('本次隔离目录', home);
  await page?.screenshot({ path: join(home, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await app.close();
  await diagnostics?.save();
}
