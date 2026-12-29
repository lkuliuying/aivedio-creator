import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { smokeEnvironment } from './smoke-agents.mjs';
import { inspectDialogs } from './smoke-dialog.mjs';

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
let diagnostics;
try {
  const page = await app.firstWindow({ timeout: 16000 });
  page.setDefaultTimeout(8000);
  diagnostics = await inspectDialogs(app, page, target, home);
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
    dialog.showOpenDialog = async () => ({ canceled: !path, filePaths: path ? [path] : [] });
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

  const song = join(home, '沿岸的风.wav');
  const lrc = join(home, '沿岸的风 · 双语.lrc');
  const txtName = '沿岸的风 · ' + '分段对照'.repeat(10) + ' · 中文初稿.txt';
  const txt = join(home, txtName);
  const raw = '[ti:岸边来信]\n[offset:+500]\n[00:00.90]Low tide\n[00:00.90]潮水退去\n[00:03.40][00:07]岸灯亮起';
  await copyFile('desktop/demo/wind.wav', song);
  await writeFile(lrc, raw);
  await writeFile(txt, Buffer.from('d6d0cec40ab8e8b4ca', 'hex')); // GBK
  const slot = dialog.getByRole('button', { name: /导入歌词（可选）/ });
  const loadSong = async () => {
    await pick(lrc);
    await slot.click();
    await dialog.getByText('3 句 · 带时间轴 · LRC').waitFor();
    assert.equal(await title.inputValue(), '岸边来信');
    assert.ok(await submit.isDisabled(), '只有歌词时不能创建歌曲 MV');
    await pick(song);
    await dialog.getByRole('button', { name: /选择一首歌/ }).click();
    await dialog.getByText('沿岸的风.wav').waitFor();
    assert.equal(await title.inputValue(), '沿岸的风');
    assert.ok(await submit.isEnabled());
  };
  const changeTheme = async name => {
    await button('取消').click();
    await dialog.waitFor({state:'detached'});
    await page.keyboard.press('Control+k');
    await page.getByRole('option', {name:new RegExp('切换为'+name)}).click();
    await page.locator('.dd-toast').click();
    await page.locator('.dd-toast').waitFor({state:'hidden'});
    await start();
    await button('歌曲 MV').click();
    await loadSong();
  };
  await start();
  await button('歌曲 MV').click();
  await slot.waitFor();
  await diagnostics.capture('maximized', 'daylight');
  await diagnostics.capture('01-create-music-empty-light-1480', 'daylight', 1480, 930);
  await assert.rejects(page.evaluate(path => window.studio.create({kind:'music', title:'绕过选择器', lyricsFile:path}), lrc),
    /请通过文件选择器重新选择歌词文件/);
  await pick(null);
  assert.equal(await page.evaluate(() => window.studio.pickLyrics()), null);
  await loadSong();
  await diagnostics.capture('02-create-music-with-lyrics-light-1480', 'daylight', 1480, 930);
  await changeTheme('专业暗');
  await diagnostics.capture('03-create-music-with-lyrics-dark-1480', 'studio-slate', 1480, 930);
  await changeTheme('清朗白');
  await diagnostics.capture('04-create-music-narrow-940', 'daylight', 940, 590);
  const brief = '让灯光跟着潮水亮起。';
  await notes.fill(brief);
  await title.fill('岸灯');
  for (const tab of ['一句灵感','文章改编','已有旁白','导入已有作品']) {
    await button(tab).click();
    assert.equal(await button('移除歌词').count(), 0);
    if (tab === '导入已有作品') await button('返回新建作品').click();
    else await button('歌曲 MV').click();
    assert.equal(await notes.inputValue(), brief);
    assert.equal(await title.inputValue(), '岸灯');
    await dialog.getByText('沿岸的风.wav').waitFor();
    await dialog.getByText('沿岸的风 · 双语.lrc').waitFor();
  }
  await pick(txt);
  await button('更换').click();
  await dialog.getByText('2 句 · 纯文本 · TXT').waitFor();
  const truncated = el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis';
  assert.ok(await dialog.getByText(txtName).evaluate(truncated));
  await button('移除歌词').click();
  await slot.waitFor();
  assert.ok(await submit.isEnabled());
  await pick(lrc);
  await slot.click();
  await button('移除歌词').waitFor();
  assert.equal(await title.inputValue(), '岸灯');
  await page.setViewportSize({width:1480,height:930});
  await submit.click();
  await page.locator('.dd-title').getByText('岸灯', {exact:true}).click();
  await page.getByRole('dialog', {name:'作品信息与工程'}).waitFor();
  await button('更换歌词').waitFor();
  await diagnostics.capture('05-project-dialog-lyrics-light-1480', 'daylight', 1480, 930);
  const dir = join(home, 'works', '岸灯');
  const saved = async () => JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'));
  const project = await saved();
  assert.equal(project.brief, brief);
  assert.equal(project.assets[0].name, '沿岸的风.wav');
  assert.match(project.lyrics.path, /^media\/[\da-f-]+\.lrc$/);
  assert.deepEqual(project.lyrics.lines, [
    {start:0.4, text:'Low tide', sub:'潮水退去'}, {start:2.9, text:'岸灯亮起'}, {start:6.5, text:'岸灯亮起'},
  ]);
  assert.equal(await readFile(join(dir, project.lyrics.path), 'utf8'), raw);
  await pick(null);
  await button('更换歌词').click();
  await dialog.getByRole('button', {name:'更换歌词', disabled:false}).waitFor();
  assert.equal(await dialog.locator('.dd-lyrics [role=status]').textContent(), '');
  assert.deepEqual((await saved()).lyrics, project.lyrics);
  await pick(txt);
  await button('更换歌词').click();
  await dialog.getByText('2 句 · 纯文本 · TXT').waitFor();
  assert.ok(await dialog.getByText(txtName).evaluate(truncated));
  const changed = (await saved()).lyrics;
  assert.equal(changed.name, txtName);
  assert.deepEqual(changed.lines, [{text:'中文'}, {text:'歌词'}]);
  assert.deepEqual(await readFile(join(dir, changed.path)), await readFile(txt));
  await button('移除').click();
  await button('导入歌词').waitFor();
  assert.equal((await saved()).lyrics, undefined);
  await pick(lrc);
  await button('导入歌词').click();
  await dialog.getByText('已导入歌词').waitFor();
  assert.deepEqual((await saved()).lyrics.lines, project.lyrics.lines);
  await button('保存更改').click();
  await dialog.waitFor({state:'detached'});
  await page.locator('.dd-home').click();
  await library.waitFor();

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
  assert.equal((await projects()).length, 6);
  diagnostics.check();
  console.log('PASS · 四类创建、取消、草稿保留、歌词选择/替换/移除、原件与项目落盘、主题和窗口布局');
} finally {
  await app.close();
  await diagnostics?.save();
}
