import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { smokeEnvironment } from './smoke-agents.mjs';

const target = resolve(process.env.VIDEOCUT_SMOKE_DIR || 'tmp/create-check');
await mkdir(target, { recursive: true });
const home = await realpath(await mkdtemp(join(target, 'create-')));
const custom = join(home, '自选目录');
await mkdir(custom);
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
  const projects = () => page.evaluate(() => window.studio.list());
  const dialog = page.getByRole('dialog');
  const button = name => dialog.getByRole('button', { name, exact: true });
  const field = name => dialog.getByRole('textbox', { name, exact: true });
  const title = field('作品名称');
  const idea = field('创作灵感（可选）');
  const notes = field('创作要求（可选）');
  const article = field('文章原文');
  const submit = button('创建并进入工作台');
  const start = async () => {
    await library.getByRole('button', { name: '新建作品', exact: true }).click();
    await page.getByRole('dialog', { name: '新建作品', exact: true }).waitFor();
    await page.waitForFunction(() => document.activeElement === document.querySelector('dialog textarea'));
    assert.ok(await submit.isDisabled());
  };
  // Replace only the native OS picker. Actual selection, import and persistence go through Electron IPC.
  const pick = file => app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, file);
  const create = async (kind, name, brief, parent = join(home, 'works')) => {
    await submit.click();
    await page.locator('.dd-title').getByText(name, { exact: true }).waitFor();
    await page.locator('.dd-home').click();
    await library.waitFor();
    const project = (await projects()).find(p => p.title === name);
    assert.equal(project.kind, kind);
    assert.equal(project.brief, brief);
    assert.equal(project.location, join(parent, name));
    assert.equal(project.jobs.length, 0, '创建作品不应自动交办');
    return project;
  };

  await start();
  const story = '末班车开走以后，站台上只剩一只等人的小狗。';
  await page.keyboard.insertText(story);
  assert.equal(await idea.inputValue(), story);
  assert.equal(await title.inputValue(), '末班车开走以后');
  await title.fill('站台');
  await idea.fill(story + '灯光渐暗。');
  assert.equal(await title.inputValue(), '站台', '手动片名不随正文变化');
  await button('歌曲 MV').click();
  assert.equal(await notes.inputValue(), '');
  await notes.fill('跟随木吉他的节奏。');
  assert.ok(await submit.isDisabled());
  await button('文章改编').click();
  assert.equal(await article.inputValue(), '');
  await title.fill('纸船');
  assert.ok(await submit.isDisabled(), '只填片名不能改编文章');
  await article.fill('纸船漂过小巷。');
  await button('导入已有作品').click();
  await page.getByRole('dialog', { name: '打开已有作品' }).waitFor();
  await button('单个视频').click();
  assert.ok(await button('加入作品库').isDisabled());
  await button('返回新建作品').click();
  assert.equal(await article.inputValue(), '纸船漂过小巷。');
  assert.equal(await title.inputValue(), '纸船');
  await button('歌曲 MV').click();
  assert.equal(await notes.inputValue(), '跟随木吉他的节奏。');
  await button('一句灵感').click();
  assert.equal(await title.inputValue(), '站台');
  await pick(custom);
  await button('更改').click();
  await button('默认').click();
  await button('更改').click();
  await button('默认').waitFor();
  await create('idea', '站台', story + '灯光渐暗。', custom);

  await start();
  await title.fill('远山');
  await create('idea', '远山', '');
  await start();
  await button('文章改编').click();
  const original = '窗外有雨。远处有人撑伞。';
  await article.fill(original);
  await create('article', '窗外有雨', original);

  for (const [mode, label, picker, name] of [
    ['music', '歌曲 MV', /选择一首歌/, '风声'],
    ['narration', '已有旁白', /选择一段旁白录音/, '独白'],
  ]) {
    await start();
    await button(label).click();
    assert.ok(await submit.isDisabled());
    const file = join(home, name + '.wav');
    await copyFile('desktop/demo/wind.wav', file);
    await pick(file);
    await dialog.getByRole('button', { name: picker }).click();
    await dialog.getByRole('button', { name: '创建并进入工作台', disabled: false }).waitFor();
    assert.equal(await title.inputValue(), name);
    const project = await create(mode, name, '');
    assert.equal(project.assets[0].name, name + '.wav');
    assert.equal(project.tracks[0].assetId, project.assets[0].id);
  }
  await start();
  await idea.fill('仅试写，不创建。');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await projects()).length, 5);
  assert.deepEqual(errors, []);
  console.log('PASS · 新建焦点、分模式草稿、导入返回、片名、保存目录、四类创建和取消');
} finally {
  await app.close();
}
