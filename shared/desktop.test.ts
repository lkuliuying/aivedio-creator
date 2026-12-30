import assert from 'node:assert/strict';
import test from 'node:test';
import { isVersionPending, type Version } from './desktop.ts';
import { bindingError, conflicts, parseShortcuts, restoreShortcuts, SHORTCUTS } from './shortcuts.ts';

test('待审以显式状态为准，旧稿仅推断比主版更新的任务交片', () => {
  const version: Version = {id:'a', label:'甲', path:'a.mp4', created:10};
  assert.ok(isVersionPending({...version, reviewStatus:'pending'}, 20));
  assert.ok(!isVersionPending(version, 5));
  const delivery = {...version, jobId:'job'};
  assert.ok(isVersionPending(delivery, 5));
  assert.ok(!isVersionPending(delivery, 10));
  assert.ok(!isVersionPending(delivery, 20));
  for (const reviewStatus of ['reviewed','rejected'] as const) {
    assert.ok(!isVersionPending({...delivery, reviewStatus}, 5));
  }
});

test('时间轴缩放默认键合法且互不冲突，旧的自定义绑定优先', () => {
  for (const [id, key, repeat] of [['zoom-in','=',true], ['zoom-out','-',true], ['zoom-fit','Shift+Z',false]] as const) {
    const row = SHORTCUTS[id];
    assert.deepEqual([row.group,row.scope,row.key,row.repeat], ['播放与逐帧','review',key,repeat]);
    assert.equal(bindingError(id,key), undefined);
    assert.deepEqual(conflicts({},id,key), []);
  }
  const old = {play:'=', palette:'-', snapshot:'Shift+Z', mute:'', search:'='};
  const restored = {...old, 'zoom-in':'', 'zoom-out':'', 'zoom-fit':''};
  assert.deepEqual(restoreShortcuts(old), restored);
  assert.deepEqual(parseShortcuts(restored), restored);
  assert.deepEqual(restoreShortcuts({search:'=', 'zoom-out':'K'}), {search:'=', 'zoom-out':'K'});
  assert.equal(parseShortcuts({play:'='}), undefined);
});
