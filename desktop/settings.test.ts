import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { MODEL_NAME_RE, normalizeSettings, SettingsStore } from './settings.ts';

test('SettingsStore returns defaults, persists atomically, and deduplicates externalWorks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fc-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const defaultRoot = join(dir, 'works');
  const customRoot = join(dir, 'custom-works');
  const extA = join(dir, 'ext-a');
  const store = new SettingsStore(dir, defaultRoot);

  const initial = await store.load();
  assert.equal(initial.theme, 'studio-slate');
  assert.equal(initial.motion, 'system');
  assert.equal(initial.worksRoot, resolve(defaultRoot));
  assert.deepEqual(initial.externalWorks, []);
  assert.deepEqual(initial.agentDefaults, {});

  const updated = await store.update({
    theme: 'daylight',
    motion: 'reduced',
    worksRoot: customRoot,
    agentDefaults: {
      codex: { model: 'gpt-5.4', effort: 'high' },
      agy: { effort: 'medium' },
    },
  });
  assert.equal(updated.theme, 'daylight');
  assert.equal(updated.motion, 'reduced');
  assert.equal(updated.worksRoot, resolve(customRoot));
  assert.deepEqual(updated.agentDefaults.codex, { model: 'gpt-5.4', effort: 'high' });

  await store.addExternalWork(extA);
  await store.addExternalWork(extA);
  const reloaded = new SettingsStore(dir, defaultRoot);
  const persisted = await reloaded.load();
  assert.equal(persisted.theme, 'daylight');
  assert.equal(persisted.externalWorks.length, 1);
  assert.equal(persisted.externalWorks[0], resolve(extA));

  const raw = JSON.parse(await readFile(store.file, 'utf8'));
  assert.equal(raw.theme, 'daylight');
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
  assert.equal(loaded.theme, 'studio-slate');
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
  assert.equal(normalized.theme, 'studio-slate');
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
    store.update({ agentDefaults: { codex: { model: 'gpt-5.4' } } }),
    store.update({ agentDefaults: { codex: { effort: 'high' } } }),
    store.update({ agentDefaults: { claude: { model: 'claude-sonnet-4-5', effort: 'medium' } } }),
  ]);

  const reloaded = new SettingsStore(dir, defaultRoot);
  const finalSettings = await reloaded.load();
  const historyRoots = await reloaded.getHistoryRoots();
  assert.equal(finalSettings.theme, 'darkroom');
  assert.deepEqual(finalSettings.agentDefaults.codex, { model: 'gpt-5.4', effort: 'high' });
  assert.deepEqual(finalSettings.agentDefaults.claude, { model: 'claude-sonnet-4-5', effort: 'medium' });
  assert.deepEqual(historyRoots, [resolve(prevRoot)]);
});
