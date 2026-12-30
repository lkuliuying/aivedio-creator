import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preferenceWriter, type PendingPreferences } from './preferences.ts';

test('different projects save independently and a rapid set of changes flushes the latest values in order', async () => {
  let finish!: () => void;
  const first = new Promise<boolean>(resolve => { finish = () => resolve(true); });
  let rows: Record<string, PendingPreferences> = {};
  const saved: unknown[] = [];
  const change = preferenceWriter(async (id, values) => {
    saved.push([id, values]);
    return saved.length === 1 ? first : true;
  }, next => { rows = next; });
  const start = change('a', { workMode: 'make' });
  const models = { agy: { model: 'neon' } };
  await change('a', { agentModels: models });
  await change('a', { workMode: 'discuss' });
  await change('b', { workMode: 'make' });
  assert.deepEqual(rows, { a: { saving: true, values: { workMode: 'discuss', agentModels: models } } });
  finish();
  await start;
  assert.deepEqual(saved, [
    ['a', { workMode: 'make' }], ['b', { workMode: 'make' }], ['a', { workMode: 'discuss', agentModels: models }],
  ]);
  assert.deepEqual(rows, {});
});

test('save failure preserves even an explicit return to local defaults until retry succeeds', async () => {
  let rows: Record<string, PendingPreferences> = {};
  let failed = true;
  const change = preferenceWriter(async (id, values) => {
    assert.equal(id, 'a');
    assert.deepEqual(values, { agentModels: {} });
    return !failed;
  }, next => { rows = next; });
  await change('a', { agentModels: {} });
  assert.deepEqual(rows, { a: { saving: false, values: { agentModels: {} } } });
  failed = false;
  await change('a', {});
  assert.deepEqual(rows, {});
});

test('移除作品丢弃排队的偏好，迟到的失败不会重新显示或触发下一次保存', async () => {
  let fail!: () => void;
  const gate = new Promise<boolean>(resolve => { fail = () => resolve(false); });
  const saved: string[] = [];
  let rows: Record<string, PendingPreferences> = {};
  const change = preferenceWriter(async id => {
    saved.push(id);
    return id === 'a' ? gate : false;
  }, next => { rows = next; });
  const pending = change('a', { workMode: 'make' });
  await change('a', { workMode: 'discuss' });
  await change('b', { workMode: 'make' });
  change.discard('a');
  fail();
  await pending;
  assert.deepEqual(saved, ['a', 'b']);
  assert.deepEqual(rows, { b: { saving: false, values: { workMode: 'make' } } });
});
