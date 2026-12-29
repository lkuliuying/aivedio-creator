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
  await library.getByText('创作简报', { exact: true }).waitFor();
  assert.doesNotMatch(await library.innerText(), /0\s*镜|分镜总览/);
  await button('继续创作').click();
  await back(draft);

  const dialog = page.getByRole('dialog');
  for (const [entry, tab] of [
    ['选一首歌', '歌曲 MV'], ['导入旁白', '已有旁白'], ['改编文章', '文章改编'],
    ['写一句灵感', '一句灵感'], ['导入工程或视频', '工程目录'],
  ]) {
    await library.getByRole('button', { name: entry }).click();
    await dialog.getByRole('button', { name: tab, exact: true, pressed: true }).waitFor();
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  }
  assert.equal((await projects()).length, 1, '取消新建和导入后仅保留原草稿');

  const sample = await page.evaluate(() => window.studio.sample('4'));
  await page.waitForFunction(async id => {
    const project = (await window.studio.list()).find(p => p.id === id);
    const failure = project?.jobs.find(job => job.status === 'error');
    if (failure) throw new Error(failure.message);
    return !!project?.versions.length;
  }, sample.id, { timeout: 60000, polling: 400 });
  const sampleTitle = library.getByText(sample.title, { exact: true });
  const more = button(sample.title + ' 的更多操作');
  const checkShelf = async () => {
    await library.getByText('其他作品', { exact: true }).waitFor();
    await button('继续创作').waitFor();
    await more.waitFor();
    assert.equal(await sampleTitle.count(), 1, '示例留在其他作品，不抢占主位或重复');
    assert.equal(await library.getByText(draft, { exact: true }).count(), 1);
  };
  await checkShelf();

  const search = page.getByRole('searchbox', { name: '搜索作品' });
  await search.fill('雾海');
  await sampleTitle.waitFor();
  assert.doesNotMatch(await library.innerText(), /末班车|继续创作/);
  await search.fill('小狗');
  await library.getByText(draft, { exact: true }).waitFor();
  assert.equal(await sampleTitle.count(), 0);
  await button('清空搜索').click();
  await checkShelf();
  await button('已定稿').click();
  assert.equal(await sampleTitle.count(), 0);
  assert.equal(await library.getByText(draft, { exact: true }).count(), 0);
  await button('进行中').click();
  await sampleTitle.waitFor();
  await library.getByText(draft, { exact: true }).waitFor();
  await button('全部').click();
  await checkShelf();

  await more.click();
  await page.getByRole('menuitem', { name: '打开作品' }).waitFor();
  await page.getByRole('menuitem', { name: '分镜总览' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });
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
