import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { smokeEnvironment } from './smoke-agents.mjs';

const target = resolve(process.env.VIDEOCUT_SMOKE_DIR || 'tmp/return-check');
await mkdir(target, { recursive: true });
const home = await mkdtemp(join(target, 'return-'));
const env = await smokeEnvironment(home);
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: ['.', '--use-angle=d3d11', '--user-data-dir=' + home], env, timeout: 25000,
});
try {
  const page = await app.firstWindow({ timeout: 16000 });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const library = page.locator('.dd-library');
  const button = name => page.getByRole('button', { name, exact: true });
  const projects = () => page.evaluate(() => window.studio.list());
  const back = async title => {
    await page.locator('.dd-title').getByText(title, { exact: true }).waitFor();
    await page.locator('.dd-home').click();
    await library.waitFor();
  };

  const draft = '末班车';
  const idea = page.getByRole('textbox', { name: '创作灵感', exact: true });
  await idea.waitFor();
  assert.equal((await projects()).length, 0);
  await idea.fill(draft + '。站台上只剩一只等人的小狗。');
  await idea.press('Enter');
  await button('创建并进入工作台').click();
  await back(draft);
  const recent = library.getByRole('region', { name: '继续最近的作品' });
  const tree = page.getByRole('complementary', { name: '作品导航' });
  await recent.getByText('灵感草稿', { exact: false }).waitFor();
  assert.match(await recent.innerText(), /站台上只剩一只等人的小狗/);
  assert.doesNotMatch(await page.locator('body').innerText(), /0\s*镜|分镜总览/);
  await recent.getByText(draft, { exact: true }).click();
  await back(draft);

  const dialog = page.getByRole('dialog');
  const starts = library.getByRole('group', { name: '创作起点' });
  await starts.getByRole('button', { name: '一句灵感' }).click();
  assert.ok(await idea.evaluate(el => document.activeElement === el));
  await idea.fill('留在首页的草稿');
  for (const [entry, tab] of [
    ['歌曲 MV', '歌曲 MV'], ['已有旁白', '已有旁白'], ['文章改编', '文章改编'],
    ['新建作品', '一句灵感'], ['导入工程或视频', '工程目录'],
  ]) {
    await library.getByRole('button', { name: entry, exact: true }).click();
    await dialog.getByRole('button', { name: tab, exact: true, pressed: true }).waitFor();
    if (tab === '一句灵感') assert.equal(await dialog.getByLabel('创作灵感（可选）').inputValue(), '留在首页的草稿');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  }
  assert.equal(await idea.inputValue(), '留在首页的草稿');
  assert.equal((await projects()).length, 1, '取消新建和导入后仅保留原草稿');

  await button('打开《雾海来信》内置示例').click();
  await page.locator('.dd-title').getByText('雾海来信', { exact: true }).waitFor();
  const sample = (await projects()).find(p => p.sample === 'mist');
  assert.ok(sample && !sample.selected);
  await page.locator('.dp-image video').waitFor({ timeout: 60000 });
  const rendered = (await projects()).find(p => p.id === sample.id);
  assert.equal(rendered.jobs[0].status, 'done', rendered.jobs[0].message);
  assert.equal(rendered.versions.length, 1);
  await back(sample.title);
  const sampleTitle = library.getByText(sample.title, { exact: true });
  const more = button(sample.title + ' 的更多操作');
  const checkShelf = async () => {
    await recent.waitFor();
    await more.waitFor();
    assert.equal(await recent.getByRole('button').count(), 2);
    await recent.getByRole('button').first().getByText(draft, { exact: true }).waitFor();
    assert.equal(await sampleTitle.count(), 1, '示例不抢占主位或重复');
    assert.equal(await library.getByText(draft, { exact: true }).count(), 1);
    assert.equal(await tree.getByRole('button', { name: sample.title, exact: true }).count(), 1);
  };
  await checkShelf();

  const search = page.getByRole('searchbox', { name: '搜索作品' });
  await search.fill('雾海');
  await sampleTitle.waitFor();
  assert.doesNotMatch(await library.innerText(), /末班车|继续最近的作品/);
  assert.equal(await tree.getByText(draft, { exact: true }).count(), 0);
  await search.fill('小狗');
  await library.getByText(draft, { exact: true }).waitFor();
  assert.equal(await sampleTitle.count(), 0);
  await button('清空搜索').click();
  await checkShelf();
  await button('已定稿').click();
  await library.getByText('没有匹配当前条件的作品').waitFor();
  assert.equal(await sampleTitle.count(), 0);
  assert.equal(await library.getByText(draft, { exact: true }).count(), 0);
  await button('进行中').click();
  await sampleTitle.waitFor();
  await library.getByText(draft, { exact: true }).waitFor();
  await button('全部').click();
  await checkShelf();

  for (const menu of [() => more.click(), () => sampleTitle.click({ button: 'right' })]) {
    await menu();
    for (const name of ['打开作品', '分镜总览', '在资源管理器中查看']) {
      await page.getByRole('menuitem', { name, exact: true }).waitFor();
    }
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'hidden' });
  }
  await sampleTitle.click();
  await page.locator('.dp-image video').waitFor();
  await back(sample.title);
  await checkShelf();
  const all = await projects();
  assert.equal(all.length, 2);
  assert.equal(all.find(p => p.id === sample.id).selected, sample.selected, '审看不会自动采用');
  assert.deepEqual(errors, []);
  console.log('PASS · 单部草稿、创建入口、示例优先级、搜索筛选、菜单和回访审片');
} finally {
  await app.close();
}
