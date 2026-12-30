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
    if (categoryName) await category.selectOption(categoryName);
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

  const item = name => page.getByRole('menuitem', { name, exact: true });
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
  assert.equal(await category.inputValue(), '商业短片');
  await button('取消').click();
  await closed();
  await filter('全部');
  await page.setViewportSize({ width: 1480, height: 930 });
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
  assert.equal(await category.inputValue(), '广告片');
  await button('删除作品').waitFor();
  await capture('06-edit-project-dialog-light-1480', light);
  await title.fill(editedTitle);
  await brief.fill(editedBrief);
  await category.selectOption('个人实验');
  await button('新建分类').click();
  const inline = field('新分类名称');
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
  assert.equal(await category.inputValue(), '个人实验');
  await button('保存更改').click();
  await closed();
  const edited = await saved(idea);
  assert.equal(edited.title, editedTitle);
  assert.equal(edited.brief, editedBrief);
  assert.equal(edited.category, '个人实验');
  assert.deepEqual((await settings()).categories, ['广告片', '个人实验']);

  await row(editedTitle, group('个人实验')).click();
  await titleBar.getByText(editedTitle).click();
  await opened('作品信息与工程');
  assert.equal(await brief.inputValue(), editedBrief);
  assert.equal(await category.inputValue(), '个人实验');
  const finalTitle = '谷雨 · 一盏春茶';
  await title.fill(finalTitle);
  await category.selectOption('广告片');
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
    home,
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
