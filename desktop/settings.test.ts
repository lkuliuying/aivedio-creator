import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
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
