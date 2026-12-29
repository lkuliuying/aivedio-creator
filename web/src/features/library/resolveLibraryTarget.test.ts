import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Project, Version } from '../../../../shared/desktop.ts';
import { mistDefaults, mistNote, mistShots } from '../../../../shared/mist.ts';
import { libraryShelf, resolveLibraryTarget } from './resolveLibraryTarget.ts';

const shot = { id: 's', title: '山谷', start: 0, end: 2 };
const original: Version = { id: 'a', label: '原剪', path: 'a.mp4', created: 10, poster: 'a.jpg', shots: [] };
const candidate: Version = {
  id: 'b', label: '新剪', path: 'b.mp4', created: 20, jobId: 'j',
  shots: [{ ...shot, image: 'b.jpg' }, { ...shot, id: 's2', start: 2, end: 4 }],
};
function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'one', title: '夜行', kind: 'linked', brief: '夜深了', created: 1, updated: 1,
    assets: [], tracks: [], jobs: [], marks: [], team: [], autonomy: 'ask', grants: [],
    selected: 'a', versions: [original, candidate], shots: [shot], position: 0, stage: 'film',
    ...overrides,
  };
}

describe('resolveLibraryTarget', () => {
  it('reviews the newest returned cut regardless of list order, without adopting it', () => {
    const newer = { ...candidate, id: 'c', created: 30, poster: 'c.jpg', shots: [] };
    const p = project({ versions: [original, newer, candidate] });
    const target = resolveLibraryTarget(p, { watchId: 'a' }, 'review');
    assert.equal(target.version?.id, 'c');
    assert.equal(target.cover, 'c.jpg');
    assert.deepEqual(target.shots, []);
    assert.equal(target.review, true);
    assert.equal(p.selected, 'a');
  });

  it('resumes a preview with its own shot count and image, even when it is not adopted', () => {
    const target = resolveLibraryTarget(project(), { watchId: 'b' }, 'resume');
    assert.equal(target.version?.id, 'b');
    assert.equal(target.shots.length, 2);
    assert.equal(target.cover, 'b.jpg');
  });

  it('never borrows the original imagery or storyboard for a bare alternate cut', () => {
    const p = project({
      versions: [original, { ...candidate, shots: undefined }], shots: [{ ...shot, image: 'old.jpg' }],
      assets: [{ type: 'image', name: 'other', id: 'x', path: 'other.jpg' }],
    });
    const target = resolveLibraryTarget(p, undefined, 'review');
    assert.equal(target.cover, undefined);
    assert.deepEqual(target.shots, []);
  });

  it('falls back to current storyboard edits for invalid sessions, skipping older deliveries', () => {
    const p = project({ versions: [original, { ...candidate, created: 5 }] });
    const target = resolveLibraryTarget(p, { watchId: 'gone' }, 'review');
    assert.equal(target.version, original);
    assert.equal(target.cover, 'a.jpg');
    assert.equal(target.shots, p.shots);
    assert.equal(target.review, false);
  });

  it('uses the first version for a work without a selection and preserves unrendered drafts', () => {
    const p = project({ selected: undefined });
    assert.equal(resolveLibraryTarget(p, undefined, 'resume').version, original);
    const draft = project({ selected: undefined, versions: [] });
    assert.equal(resolveLibraryTarget(draft, undefined, 'review').shots, draft.shots);
  });
});

describe('libraryShelf', () => {
  const review = project();
  const newest = project({ id: 'two', title: '海浪', brief: '清晨', versions: [original], updated: 50, stage: 'approved' });
  const oldest = project({ id: 'three', title: '风铃', versions: [], updated: 0, created: 2 });
  const all = [oldest, review, newest];
  const preset = { ...mistNote, id: 'light', versionId: candidate.id };
  const sample = project({ ...mistDefaults, id: 'sample', sample: 'mist', selected: undefined,
    shots: structuredClone(mistShots), versions: [{ ...candidate, shots: mistShots, tracks: [] }],
    marks: [preset], updated: 100, position: 2 });

  it('keeps a built-in preview and its preset note behind personal work, including before the first render', () => {
    const rendering = { ...sample, versions: [], marks: [] };
    for (const demo of [rendering, sample]) {
      assert.deepEqual(libraryShelf([demo], 'all', '', 'updated'), { lead: demo, items: [] });
      assert.deepEqual(libraryShelf([demo, oldest], 'all', '', 'updated'), { lead: oldest, items: [demo] });
    }
    assert.equal(libraryShelf([sample, ...all], 'all', '', 'updated').lead, review);
    assert.deepEqual(libraryShelf([sample, oldest], 'all', '雾海', 'updated'), { lead: undefined, items: [sample] });
    assert.deepEqual(libraryShelf([sample, oldest], 'active', '', 'updated').items, [sample, oldest]);
  });

  it('treats edits to a sample as personal work without confusing playback with editing', () => {
    const edits: Partial<Project>[] = [
      { title: '那封信' }, { brief: '雨夜的海边' },
      { stage: 'approved' }, { selected: candidate.id },
      { shots: mistShots.map(shot => ({ ...shot, camera: '慢推' })) },
      { tracks: [{ id: 't', assetId: 'sea', kind: 'ambience', gain: 1, muted: false, start: 0 }] },
      { marks: [{ ...preset, text: '让光束慢一点' }] },
      { marks: [preset, { ...preset, id: 'second', time: 4 }] },
      { versions: [original, candidate] },
      { jobs: [{ id: 'j', type: 'make', versionId: candidate.id, prompt: '新剪', status: 'done', created: 2, message: '' }] },
    ];
    for (const edit of edits) {
      const personal = { ...sample, ...edit };
      assert.equal(libraryShelf([personal, newest], 'all', '', 'updated').lead, personal);
    }
  });

  it('promotes a pending cut once and independently sorts other works without mutating the library', () => {
    const shelf = libraryShelf(all, 'all', ' ', 'updated');
    assert.equal(shelf.lead, review);
    assert.deepEqual(shelf.items, [newest, oldest]);
    assert.deepEqual(libraryShelf(all, 'all', '', 'created').items, [oldest, newest]);
    assert.deepEqual(all, [oldest, review, newest]);
  });

  it('falls back to the most recent work and includes the lead again on search or filtering', () => {
    assert.equal(libraryShelf([oldest, newest], 'all', '', 'updated').lead, newest);
    assert.deepEqual(libraryShelf(all, 'all', '夜深', 'updated'), { lead: undefined, items: [review, oldest] });
    assert.deepEqual(libraryShelf(all, 'active', '夜行', 'updated').items, [review]);
    assert.deepEqual(libraryShelf(all, 'approved', '', 'updated').items, [newest]);
    assert.deepEqual(libraryShelf([], 'all', '', 'updated').items, []);
  });
});
