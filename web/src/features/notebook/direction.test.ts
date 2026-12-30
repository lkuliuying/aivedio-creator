import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ATTACHMENTS, type AttachmentRef, type Project, type Version } from '../../../../shared/desktop.ts';
import {
  buildRetryDraft, buildReviseDraft, directionRange, directionTime, mergeAttachments, removeAttachment,
  resolveDirectionTarget, type Draft,
} from './direction.ts';

const a: Version = { id: 'a', label: '初版', created: 0, path: 'a.mp4' };
const b: Version = {
  id: 'b', label: '候选', created: 1, path: 'b.mp4',
  shots: [{ id: 'b1', title: '渡船', start: 0, end: 6 }],
};
const project: Project = {
  id: 'p', title: '离港', kind: 'idea', brief: '', created: 0, updated: 0,
  assets: [], tracks: [], versions: [a, b], selected: a.id, jobs: [], marks: [],
  team: [], autonomy: 'ask', grants: [], position: 0, stage: 'sample',
  shots: [{ id: 'a1', title: '码头', start: 0, end: 3 }, { id: 'a2', title: '港湾', start: 3, end: 6 }],
};
const context = { project, version: a, position: 4 };
const file = (id: string): AttachmentRef => ({ id, type: 'image', path: id + '.png', name: id, size: 128 });
const draft: Draft = { text: '', targets: ['codex'], attachments: [file('ordinary')] };

test('point annotation at zero takes precedence over the current loop and resolves the annotated cut', () => {
  const marker = { versionId: 'b', time: 0 };
  const loop = [2, 5] as const;
  const target = resolveDirectionTarget({ ...context, marker, loop });
  assert.deepEqual(target, {
    kind: 'mark', time: 0, end: undefined, index: 1, title: '渡船', versionId: b.id, versionLabel: b.label,
  });
  assert.equal(resolveDirectionTarget({ ...context, marker: { ...marker, end: 1 }, loop }).end, 1);
});

test('a loop spanning a cut wins over a snapshot and keeps both bounds including zero', () => {
  const withSnapshot = mergeAttachments(draft, [file('snap')], { versionId: b.id, time: 1 });
  const target = resolveDirectionTarget({ ...context, ...withSnapshot, loop: [0, 5] });
  assert.deepEqual(target, {
    kind: 'loop', time: 0, end: 5, index: 1, title: '码头', versionId: a.id, versionLabel: a.label,
  });
});

test('removing a later screenshot restores the previous source, ordinary files never inherit frame metadata', () => {
  const first = mergeAttachments(draft, [file('one')], { versionId: a.id, time: 0 });
  const both = mergeAttachments(first, [file('two')], { versionId: b.id, time: 3 });
  const latest = resolveDirectionTarget({ ...context, ...both, storyTime: 0 });
  assert.deepEqual(latest, {
    kind: 'snapshot', time: 3, end: undefined, index: 1, title: '渡船', versionId: b.id, versionLabel: b.label,
  });
  const dropped = removeAttachment(both, 'two');
  const previous = resolveDirectionTarget({ ...context, ...dropped });
  assert.equal(previous.time, 0);
  assert.equal(previous.versionId, 'a');
  assert.deepEqual(dropped.snapshotMeta, first.snapshotMeta);
  const remaining = removeAttachment({ ...both, ...dropped }, 'one');
  assert.equal(remaining.snapshotMeta, undefined);
  assert.deepEqual(remaining.attachments, draft.attachments);
  const cursor = resolveDirectionTarget({ ...context, ...remaining, snapshotMeta: both.snapshotMeta });
  assert.deepEqual(cursor, {
    kind: 'position', time: 4, end: 6, index: 2, title: '港湾', versionId: a.id, versionLabel: a.label,
  });
});

test('storyboard time zero selects the first shot, a cut belongs to the following shot', () => {
  const target = resolveDirectionTarget({ ...context, storyTime: 0, version: undefined });
  assert.equal(target.kind, 'story');
  assert.equal(target.time, 0);
  assert.equal(target.end, 3);
  assert.equal(target.versionId, undefined);
  assert.equal(resolveDirectionTarget({ ...context, position: 3 }).index, 2);
  assert.equal(resolveDirectionTarget({ ...context, position: 6 }).end, undefined);
});

test('duplicate and over-limit files cannot replace the active target', () => {
  const meta = { versionId: b.id, time: 3 };
  const duplicate = mergeAttachments(draft, [file('ordinary'), file('second')]);
  assert.equal(duplicate.attachments.length, 2);
  assert.equal(mergeAttachments(duplicate, [file('ordinary')], meta).snapshotMeta, undefined);
  const full = mergeAttachments(draft, Array.from({ length: MAX_ATTACHMENTS }, (_, i) => file(String(i))));
  assert.equal(full.attachments.length, MAX_ATTACHMENTS);
  assert.equal(mergeAttachments(full, [file('extra')], meta).snapshotMeta, undefined);
});

test('a cleared cursor still sends the watched version, a new explicit anchor overrides that choice', () => {
  const cleared = { ...draft, omitTarget: true };
  const cursor = resolveDirectionTarget(context);
  assert.deepEqual(directionRange(cursor, cleared), { versionId: a.id });
  assert.deepEqual(directionRange(cursor, draft), { versionId: a.id, time: 4, end: 6 });
  const loop = resolveDirectionTarget({ ...context, loop: [0, 3] });
  assert.deepEqual(directionRange(loop, cleared), { versionId: a.id, time: 0, end: 3 });
  const marker = resolveDirectionTarget({ ...context, marker: { versionId: b.id, time: 0 } });
  assert.deepEqual(directionRange(marker, cleared), { versionId: b.id, time: 0, end: undefined });
});

test('the dispatch bar uses the source frame rate, with full timecodes available across a minute rollover', () => {
  const framed = { ...b, fps: 24 };
  const target = resolveDirectionTarget({
    ...context, project: { ...project, versions: [a, framed] },
    marker: { versionId: b.id, time: 179 / 24, end: 9 },
  });
  assert.deepEqual(directionTime(target), { short: '07:11 – 09:00', full: '00:00:07:11 – 00:00:09:00' });
  assert.equal(directionTime({ ...target, end: 59.999 }).short, '00:07:11 – 01:00:00');
  assert.equal(directionTime({ ...target, fps: 23.976 }).short, '00:07.46 – 00:09.00');
  assert.equal(directionTime({ ...target, fps: undefined, end: undefined }).short, '00:07.46');
});

test('retry draft clears stale markers, attachments, and snapshot metadata so loop scope wins cleanly', () => {
  const retried = buildRetryDraft(
    { targets: ['codex'], mode: 'single', session: undefined, fresh: true },
    '调整渡船速度',
    [],
    undefined,
  );
  assert.deepEqual(retried.attachments, []);
  assert.equal(retried.marker, undefined);
  assert.equal(retried.snapshotMeta, undefined);
  assert.equal(retried.omitTarget, false);
  const resolved = resolveDirectionTarget({
    project, version: b, position: 2, loop: [2, 4],
    marker: retried.marker, attachments: retried.attachments, snapshotMeta: retried.snapshotMeta,
  });
  assert.equal(resolved.kind, 'loop');
  assert.equal(resolved.versionId, b.id);
  assert.equal(resolved.time, 2);
  assert.equal(resolved.end, 4);
});

test('revise draft strips stale markers, attachments, and sessions from a rejected candidate', () => {
  const stale: Draft = {
    text: '旧草稿',
    targets: ['claude'],
    mode: 'single',
    session: 'old-session',
    proposalId: 'prop-1',
    attachments: [file('shot-b')],
    snapshotMeta: { 'shot-b': { versionId: b.id, time: 5 } },
    marker: { versionId: b.id, time: 5, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
    omitTarget: true,
  };
  const next = buildReviseDraft(stale, '退回对照候选「候选」，保留主版「初版」，换个方向，');
  assert.deepEqual(next.targets, ['claude']);
  assert.equal(next.marker, undefined);
  assert.deepEqual(next.attachments, []);
  assert.equal(next.snapshotMeta, undefined);
  assert.equal(next.proposalId, undefined);
  assert.equal(next.session, undefined);
  assert.equal(next.omitTarget, false);
  const target = resolveDirectionTarget({
    project, version: a, position: 4,
    marker: next.marker, attachments: next.attachments, snapshotMeta: next.snapshotMeta,
  });
  assert.equal(target.versionId, a.id);
  assert.equal(target.kind, 'position');
});
