import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CATEGORY_ALL, CATEGORY_UNCATEGORIZED, UNCATEGORIZED_LABEL } from '../../../../shared/categories.ts';
import type { Project, Version } from '../../../../shared/desktop.ts';
import { mistDefaults, mistNote, mistShots } from '../../../../shared/mist.ts';
import { categoryCounts, groupProjectsByCategory, libraryShelf, resolveLibraryTarget } from './resolveLibraryTarget.ts';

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

  it('keeps all category matches in the requested order, including the pending lead', () => {
    const pending = { ...review, category: '个人 MV' };
    const draft = { ...oldest, category: '个人 mv' };
    const works = [pending, newest, draft];
    assert.equal(libraryShelf(works, 'all', '', 'created', CATEGORY_ALL).lead, pending);
    assert.deepEqual(libraryShelf(works, 'all', '', 'created', '个人 Mv'), { lead: undefined, items: [draft, pending] });
    assert.deepEqual(libraryShelf(works, 'all', '', 'updated', CATEGORY_UNCATEGORIZED), { lead: undefined, items: [newest] });
    assert.deepEqual(libraryShelf(works, 'all', '', 'updated', '空分类'), { lead: undefined, items: [] });
  });

  it('searches category names without case sensitivity and combines all active filters', () => {
    const active = { ...review, category: 'MV 演出' };
    const approved = { ...newest, category: 'MV 演出' };
    const works = [oldest, active, approved];
    assert.deepEqual(libraryShelf(works, 'all', ' mv ', 'updated'), { lead: undefined, items: [approved, active] });
    assert.deepEqual(libraryShelf(works, 'approved', '演出', 'updated', 'mv 演出').items, [approved]);
    assert.deepEqual(libraryShelf(works, 'active', '夜深', 'updated', 'MV 演出').items, [active]);
    assert.deepEqual(libraryShelf(works, 'all', '演出', 'updated', CATEGORY_UNCATEGORIZED).items, []);
  });
});

describe('groupProjectsByCategory', () => {
  const target = (id: string, category?: string) => resolveLibraryTarget(project({ id, category }), undefined, 'resume');
  const targets = [target('a'), target('b', '旧工程'), target('c', 'mv'), target('d', 'MV'), target('e')];
  const categories = ['短片', 'MV', 'mv'];

  it('counts both spellings and uncategorized works consistently across the bar and management dialog', () => {
    const counts = categoryCounts(targets.map(t => t.project));
    assert.equal(counts.get('mv'), 2);
    assert.equal(counts.get('旧工程'), 1);
    assert.equal(counts.get(CATEGORY_UNCATEGORIZED), 2);
    assert.equal(counts.size, 3);
  });

  it('uses configured labels and order, appends discovered categories and puts uncategorized works last', () => {
    assert.deepEqual(groupProjectsByCategory(targets, categories), [
      { key: '短片', name: '短片', isUncategorized: false, items: [] },
      { key: 'mv', name: 'MV', isUncategorized: false, items: [targets[2], targets[3]] },
      { key: '旧工程', name: '旧工程', isUncategorized: false, items: [targets[1]] },
      { key: CATEGORY_UNCATEGORIZED, name: UNCATEGORIZED_LABEL, isUncategorized: true, items: [targets[0], targets[4]] },
    ]);
  });

  it('hides empty groups on request and never adds an empty uncategorized group', () => {
    const filtered = groupProjectsByCategory(targets.slice(1, 3), categories, { showEmpty: false });
    assert.deepEqual(filtered.map(g => g.name), ['MV', '旧工程']);
    assert.deepEqual(groupProjectsByCategory([], categories).map(g => g.name), ['短片', 'MV']);
    assert.deepEqual(groupProjectsByCategory([], categories, { showEmpty: false }), []);
  });
});
