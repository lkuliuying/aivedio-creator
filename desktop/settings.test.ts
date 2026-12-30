import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { MAX_CATEGORIES } from '../shared/categories.ts';
import { MODEL_NAME_RE, normalizeSettings, SettingsStore } from './settings.ts';

test('Codex 额度策略默认允许额外余额，旧配置沿用默认值，三种选择都能独立保存', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-quota-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reopen = () => new SettingsStore(dir, join(dir, 'works'));
  assert.equal((await reopen().load()).codexQuotaPolicy, 'allow');
  const store = reopen();
  await writeFile(store.file, JSON.stringify({ theme: 'daylight', agentDefaults: { codex: { model: 'custom' } } }));
  assert.equal((await store.load()).codexQuotaPolicy, 'allow');
  for (const codexQuotaPolicy of ['subscription', 'ask', 'allow'] as const) {
    await store.update({ codexQuotaPolicy });
    const stored = await reopen().load();
    assert.equal(stored.codexQuotaPolicy, codexQuotaPolicy);
    assert.equal(stored.theme, 'daylight');
    assert.equal(stored.agentDefaults.codex?.model, 'custom');
  }
});

test('非法额度策略拒绝整次更新，损坏的设置文件不会自动启用额外余额', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-quota-invalid-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reopen = () => new SettingsStore(dir, join(dir, 'works'));
  const store = reopen();
  const saved = await store.update({ codexQuotaPolicy: 'ask' });
  for (const invalid of ['auto', ' allow ', false, null, 0, ['allow']]) {
    await assert.rejects(store.update({ codexQuotaPolicy: invalid as never, theme: 'darkroom' }), /额度使用策略/);
    assert.deepEqual(await store.load(), saved);
    assert.deepEqual(await reopen().load(), saved);
    assert.equal(normalizeSettings({ codexQuotaPolicy: invalid }, dir).codexQuotaPolicy, 'subscription');
  }
  for (const contents of ['{"codexQuotaPolicy":', 'null', '[]', '{"codexQuotaPolicy":"invalid"}']) {
    await writeFile(store.file, contents);
    assert.equal((await reopen().load()).codexQuotaPolicy, 'subscription');
  }
});

test('快捷键差异整组保存，旧设置可读，重启后保留交换和清空状态', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-keys-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reopen = () => new SettingsStore(dir, join(dir, 'works'));
  const store = reopen();
  await writeFile(store.file, JSON.stringify({ theme: 'daylight' }));
  assert.deepEqual((await store.load()).shortcuts, {});
  const shortcuts = { mute: 'P', sidebar: 'M', 'next-alt': '' };
  await Promise.all([store.update({ shortcuts }), store.update({ motion: 'reduced' })]);
  const restored = await reopen().load();
  assert.deepEqual(restored.shortcuts, shortcuts);
  assert.equal(restored.theme, 'daylight');
  assert.equal(restored.motion, 'reduced');
  for (const invalid of [{ mute: 'P' }, { make: 'Ctrl+Enter' }, { make: 'V' }, { sidebar: 'Escape' }]) {
    await assert.rejects(store.update({ shortcuts: invalid }), /快捷键/);
    assert.deepEqual((await reopen().load()).shortcuts, shortcuts);
  }
  await store.update({ shortcuts: {} });
  assert.deepEqual((await reopen().load()).shortcuts, {});
});

test('旧讨论键随设置迁移到发送，制作键退出且不影响其他自定义或显式解绑', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-keys-migrate-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reopen = () => new SettingsStore(dir, join(dir, 'works'));
  for (const discuss of ['Ctrl+J', '']) {
    const store = reopen();
    const other = { 'save-mark': 'Ctrl+U', mute: 'P', sidebar: 'M', 'previous-alt': '' };
    await writeFile(store.file, JSON.stringify({ shortcuts: { ...other, discuss, make: 'Ctrl+H' } }));
    const expected = { ...other, send: discuss };
    assert.deepEqual((await store.load()).shortcuts, expected);
    await store.update({ motion: 'reduced' });
    assert.deepEqual(JSON.parse(await readFile(store.file, 'utf8')).shortcuts, expected);
    assert.deepEqual((await reopen().load()).shortcuts, expected);
  }
  assert.deepEqual(normalizeSettings({ shortcuts: { make: 'Ctrl+U', mute: '' } }, dir).shortcuts, { mute: '' });
  assert.deepEqual(normalizeSettings({ shortcuts: { send: '', discuss: 'Ctrl+U' } }, dir).shortcuts, { send: '' });
});

test('SettingsStore returns defaults, persists atomically, and deduplicates externalWorks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const defaultRoot = join(dir, 'works');
  const customRoot = join(dir, 'custom-works');
  const extA = join(dir, 'ext-a');
  const store = new SettingsStore(dir, defaultRoot);

  const initial = await store.load();
  assert.equal(initial.theme, 'daylight');
  assert.equal(initial.motion, 'system');
  assert.equal(initial.worksRoot, resolve(defaultRoot));
  assert.deepEqual(initial.externalWorks, []);
  assert.deepEqual(initial.categories, []);
  assert.deepEqual(initial.agentDefaults, {});

  const updated = await store.update({
    theme: 'studio-slate',
    motion: 'reduced',
    worksRoot: customRoot,
    agentDefaults: {
      codex: { model: 'gpt-5.4', effort: 'high' },
      agy: { effort: 'medium' },
    },
  });
  assert.equal(updated.theme, 'studio-slate');
  assert.equal(updated.motion, 'reduced');
  assert.equal(updated.worksRoot, resolve(customRoot));
  assert.deepEqual(updated.agentDefaults.codex, { model: 'gpt-5.4', effort: 'high' });

  await store.addExternalWork(extA);
  await store.addExternalWork(extA);
  const reloaded = new SettingsStore(dir, defaultRoot);
  const persisted = await reloaded.load();
  assert.equal(persisted.theme, 'studio-slate');
  assert.equal(persisted.externalWorks.length, 1);
  assert.equal(persisted.externalWorks[0], resolve(extA));

  const raw = JSON.parse(await readFile(store.file, 'utf8'));
  assert.equal(raw.theme, 'studio-slate');
});

test('normalizeSettings falls back on invalid values and rejects unsafe model names', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-invalid-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const defaultRoot = join(dir, 'works');
  await writeFile(join(dir, 'settings.json'), JSON.stringify({
    theme: 'neon-party',
    motion: 'hyper',
    worksRoot: 'relative/path',
    externalWorks: ['relative/bad', join(dir, 'ok-dir')],
    categories: [null, ' MV   预告 ', 'mv 预告', '全部', 'A\nB', '甲'.repeat(33), 123, '短片'],
    agentDefaults: {
      codex: { model: '--inject evil', effort: 'super' },
      claude: { model: 'claude-sonnet-4-5', effort: 'high' },
    },
  }));
  const store = new SettingsStore(dir, defaultRoot);
  const loaded = await store.load();
  assert.equal(loaded.theme, 'daylight');
  assert.equal(loaded.motion, 'system');
  assert.equal(loaded.worksRoot, resolve(defaultRoot));
  assert.deepEqual(loaded.externalWorks, [resolve(join(dir, 'ok-dir'))]);
  assert.deepEqual(loaded.categories, ['MV 预告', '短片']);
  assert.equal(loaded.agentDefaults.codex, undefined);
  assert.deepEqual(loaded.agentDefaults.claude, { model: 'claude-sonnet-4-5', effort: 'high' });

  assert.equal(MODEL_NAME_RE.test('gpt-5.4-codex'), true);
  assert.equal(MODEL_NAME_RE.test('gemini/pro:latest'), true);
  assert.equal(MODEL_NAME_RE.test('bad model name'), false);
  assert.equal(MODEL_NAME_RE.test('-m evil'), false);
  assert.equal(MODEL_NAME_RE.test('--flag'), false);
  await assert.rejects(store.update({ agentDefaults: { codex: { model: 'a b; rm -rf' } } }), /模型名称格式无效/);
  await assert.rejects(store.update({ agentDefaults: { codex: { model: '--danger' } } }), /模型名称格式无效/);
  await assert.rejects(store.update({ agentDefaults: { codex: { effort: 'none' } } }), /不支持所选思考强度/);
  await assert.rejects(store.update({ agentDefaults: { claude: { effort: 'ultra' } } }), /不支持所选思考强度/);

  const unsupportedDisk = normalizeSettings({
    agentDefaults: {
      codex: { model: 'gpt-6.3-astra', effort: 'ultra' },
      claude: { model: 'claude-sonnet-5-5', effort: 'none' },
      agy: { model: 'gemini-4-neon-high', effort: 'none' },
    },
  }, defaultRoot);
  assert.deepEqual(unsupportedDisk.agentDefaults.codex, { model: 'gpt-6.3-astra', effort: 'ultra' });
  assert.deepEqual(unsupportedDisk.agentDefaults.claude, { model: 'claude-sonnet-5-5' });
  assert.deepEqual(unsupportedDisk.agentDefaults.agy, { model: 'gemini-4-neon-high', effort: 'none' });

  const normalized = normalizeSettings(null, defaultRoot);
  assert.equal(normalized.theme, 'daylight');
  assert.deepEqual(normalized.categories, []);
});

test('分类操作串行保存，重复登记保留首次拼写，通用更新无法覆盖分类', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-categories-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reopen = () => new SettingsStore(dir, join(dir, 'works'));
  const store = reopen();
  await writeFile(store.file, JSON.stringify({ theme: 'darkroom' }));
  assert.deepEqual((await store.load()).categories, []);
  await Promise.all([
    store.addCategory(' MV   预告 '), store.ensureCategory('mv 预告'), store.ensureCategory('短片'),
    store.update({ motion: 'reduced' }), store.update({ categories: ['覆盖'] }),
  ]);
  await assert.rejects(store.addCategory('  mv 预告 '), /已存在/);
  await assert.rejects(store.addCategory('全部'), /保留/);
  await assert.rejects(store.ensureCategory('ALL'), /保留/);
  const restored = await reopen().load();
  assert.deepEqual(restored.categories, ['MV 预告', '短片']);
  assert.equal(restored.motion, 'reduced');
  assert.equal(restored.theme, 'darkroom');
});

test('重命名分类保持顺序、允许仅改大小写，拒绝冲突，支持未登记分类和重复删除', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-rename-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reopen = () => new SettingsStore(dir, join(dir, 'works'));
  const store = reopen();
  await writeFile(store.file, JSON.stringify({ categories: ['MV', '电影', 'Vlog'] }));
  assert.deepEqual((await store.renameCategory(' mv ', 'mv')).categories, ['mv', '电影', 'Vlog']);
  assert.deepEqual((await store.renameCategory('电影', ' 科幻   电影 ')).categories, ['mv', '科幻 电影', 'Vlog']);
  await assert.rejects(store.renameCategory('MV', 'vlog'), /已存在/);
  await assert.rejects(store.renameCategory('旧作品', 'MV'), /已存在/);
  await assert.rejects(store.renameCategory('全部', '新分类'), /保留/);
  await assert.rejects(store.renameCategory('mv', '未分类'), /保留/);
  assert.deepEqual((await reopen().load()).categories, ['mv', '科幻 电影', 'Vlog']);
  await store.renameCategory('旧作品', '外部作品');
  for (const name of ['VLOG', 'Vlog', '不存在']) {
    assert.deepEqual((await store.deleteCategory(name)).categories, ['mv', '科幻 电影', '外部作品']);
  }
  assert.deepEqual((await reopen().load()).categories, ['mv', '科幻 电影', '外部作品']);
});

test('分类满额时新增报错，自动登记跳过，已有分类仍可重命名', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-full-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new SettingsStore(dir, join(dir, 'works'));
  const categories = Array.from({ length: MAX_CATEGORIES }, (_, i) => '分类' + i);
  await writeFile(store.file, JSON.stringify({ categories }));
  await assert.rejects(store.addCategory('额外分类'), /上限/);
  await assert.rejects(store.renameCategory('未登记', '额外分类'), /上限/);
  assert.deepEqual((await store.ensureCategory('额外分类')).categories, categories);
  assert.deepEqual((await store.renameCategory('分类0', '新分类')).categories, ['新分类', ...categories.slice(1)]);
});

test('取消外部作品登记按平台路径大小写规则匹配，保留其他目录', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-external-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reopen = () => new SettingsStore(dir, join(dir, 'works'));
  const store = reopen();
  const target = join(dir, 'External');
  const other = join(dir, 'External-2');
  await store.addExternalWork(target);
  await store.addExternalWork(other);
  const removed = await store.removeExternalWork(join(dir, 'external'));
  assert.deepEqual(removed.externalWorks, process.platform === 'win32' ? [other] : [target, other]);
  await store.removeExternalWork(target);
  assert.deepEqual((await reopen().load()).externalWorks, [other]);
});

test('SettingsStore deep-merges concurrent agentDefaults and preserves historyRoots before load()', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-conc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const defaultRoot = join(dir, 'works');
  const prevRoot = join(dir, 'old-works');
  await writeFile(join(dir, 'settings.json'), JSON.stringify({
    theme: 'studio-slate',
    motion: 'system',
    worksRoot: defaultRoot,
    externalWorks: [],
    agentDefaults: {},
    historyRoots: [prevRoot],
  }));

  // Update directly without calling load() first
  const store = new SettingsStore(dir, defaultRoot);
  await Promise.all([
    store.update({ theme: 'darkroom' }),
    store.update({ codexQuotaPolicy: 'ask' }),
    store.update({ agentDefaults: { codex: { model: 'gpt-5.4' } } }),
    store.update({ agentDefaults: { codex: { effort: 'high' } } }),
    store.update({ agentDefaults: { claude: { model: 'claude-sonnet-4-5', effort: 'medium' } } }),
  ]);

  const reloaded = new SettingsStore(dir, defaultRoot);
  const finalSettings = await reloaded.load();
  const historyRoots = await reloaded.getHistoryRoots();
  assert.equal(finalSettings.theme, 'darkroom');
  assert.equal(finalSettings.codexQuotaPolicy, 'ask');
  assert.deepEqual(finalSettings.agentDefaults.codex, { model: 'gpt-5.4', effort: 'high' });
  assert.deepEqual(finalSettings.agentDefaults.claude, { model: 'claude-sonnet-4-5', effort: 'medium' });
  assert.deepEqual(historyRoots, [resolve(prevRoot)]);
});
