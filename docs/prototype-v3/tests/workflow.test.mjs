import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../workflow.js', import.meta.url), 'utf8');

function setup() {
  const s = { selected: 'a', jobs: [] };
  const song = { lo: 0, hi: 27.5 };
  const api = runInNewContext(source + '\n({Work, excerpt, restoreTarget, hasReturn})',
    { s, song, structuredClone }, { filename: 'workflow.js' });
  s.drafts = { a: api.Work.draft(), b: api.Work.draft() };
  const submit = (plan, note = '修改跑姿') => {
    s.selected = plan;
    s.drafts[plan].note = note;
    return api.Work.record(s, { source: plan, t: 11, range: [10, 22], loop: true });
  };
  return { ...api, s, song, submit };
}

test('提交冻结原版、区域、范围、意见和保留项，退回后编辑不污染原单', () => {
  const { Work, s, restoreTarget } = setup();
  const mark = { source: 'a', t: 12, range: [10, 15], loop: false, x: .2, y: .3, w: .1, h: .2 };
  const original = structuredClone(mark);
  Object.assign(s.drafts.a, { note: ' 改手臂 ', keep: ' 留下萤火 ', mark });
  const job = Work.record(s, mark);
  mark.range[0] = 0;
  mark.x = .8;
  assert.equal(Work.move(s, job, 'review'), true);
  assert.equal(Work.move(s, job, 'returned'), true);
  const d = s.drafts.a;
  assert.deepEqual(d.mark, original);
  d.mark.range[1] = 18;
  d.note = d.keep = '新意见';
  assert.deepEqual(job.mark, original);
  assert.deepEqual([job.note, job.keep], ['改手臂', '留下萤火']);
  restoreTarget(job.mark);
  assert.deepEqual([s.t, s.start, s.end, s.loop, s.take], [12, 10, 15, false, 'before']);
});

test('两案分别交回，切案不能操作另一案，撤回通过仍可验同一个候选', () => {
  const { Work, s, submit, hasReturn } = setup();
  const a = submit('a'), b = submit('b');
  assert.equal(Work.move(s, a, 'review'), false);
  assert.equal(Work.move(s, b, 'accepted'), false);
  assert.equal(Work.move(s, b, 'review'), true);
  assert.equal(Work.move(s, b, 'accepted'), true);
  s.selected = 'a';
  assert.equal(Work.move(s, a, 'review'), true);
  assert.equal(Work.move(s, a, 'returned'), true);
  assert.equal(hasReturn(a), false);
  assert.equal(b.status, 'accepted');
  s.selected = 'b';
  assert.equal(Work.move(s, b, 'review'), true);
  assert.equal(hasReturn(b), true);
  assert.deepEqual([a.candidate, b.candidate], ['ar', 'br']);
  assert.deepEqual([...b.events], ['waiting', 'review', 'accepted', 'review']);
});

test('退回后重新提交，即使重开也不能将旧片当成新交回', () => {
  const { Work, s, submit } = setup();
  const first = submit('b');
  Work.move(s, first, 'review');
  Work.move(s, first, 'returned');
  const second = submit('b', '再改一次');
  const restored = JSON.parse(JSON.stringify(s));
  const job = Work.latest(restored, 'b');
  assert.equal(job.id, second.id);
  assert.equal(Work.delivered(restored, 'b').id, first.id);
  assert.equal(Work.move(restored, job, 'review'), false);
  assert.deepEqual([job.status, job.candidate], ['waiting', null]);
});

test('拒绝错版和重复提交，交回前撤回不会消耗历史样片', () => {
  const { Work, s, submit } = setup();
  s.drafts.a.note = '改动作';
  assert.equal(Work.record(s, { source: 'b' }), undefined);
  const first = submit('a');
  assert.equal(submit('a'), undefined);
  assert.equal(Work.move(s, first, 'cancelled'), true);
  const second = submit('a');
  assert.equal(Work.move(s, second, 'review'), true);
  assert.equal(second.candidate, 'ar');
});

test('连看片段按方案和音频范围裁切，出点不含提示，不改工作选区', () => {
  const { s, song, excerpt } = setup();
  Object.assign(s, { start: 11, end: 12, loop: true });
  const a = excerpt();
  assert.deepEqual([a.start, a.end, ...a.cues.map(([t]) => t)], [9, 15, 9.6, 323 / 30, 13.5]);
  s.selected = 'b';
  const b = excerpt();
  assert.deepEqual([b.start, b.end], [14, 22]);
  assert.equal(b.cues[2][0], 626 / 30);
  Object.assign(song, { lo: 17.5, hi: 20 });
  assert.deepEqual(structuredClone(excerpt()), { start: 17.5, end: 20, cues: [[17.5, '撑叶']] });
  Object.assign(song, { lo: 0, hi: 12 });
  const empty = excerpt();
  assert.ok(empty.end <= empty.start);
  assert.equal(empty.cues.length, 0);
  assert.deepEqual([s.start, s.end, s.loop], [11, 12, true]);
});
