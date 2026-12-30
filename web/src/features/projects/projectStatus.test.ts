import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Project } from '../../../../shared/desktop.ts';
import { getProjectStatus } from './projectStatus.ts';

function baseProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    title: '雾海来信',
    kind: 'music',
    brief: '',
    created: 1,
    updated: 1,
    assets: [],
    tracks: [],
    versions: [],
    jobs: [],
    marks: [],
    team: [{ agent: 'codex', role: '主创' }],
    autonomy: 'key',
    grants: [],
    position: 0,
    shots: [],
    stage: 'film',
    ...overrides,
  };
}

describe('getProjectStatus', () => {
  it('prioritizes missing assets into attention group', () => {
    const status = getProjectStatus(baseProject({ missing: ['audio.mp3'] }));
    assert.equal(status.group, 'attention');
    assert.equal(status.tone, 'missing');
    assert.equal(status.label, '缺少素材');
  });

  it('groups active running jobs into working group', () => {
    const status = getProjectStatus(baseProject({
      jobs: [{ id: 'j1', type: 'make', prompt: 'test', status: 'running', created: 10 }],
    }));
    assert.equal(status.group, 'working');
    assert.equal(status.tone, 'working');
  });

  it('groups newly returned versions into attention group', () => {
    const status = getProjectStatus(baseProject({
      selected: 'v1',
      versions: [
        { id: 'v1', label: 'v1', path: 'a.mp4', created: 10 },
        { id: 'v2', label: 'v2', path: 'b.mp4', jobId: 'j1', created: 20 },
      ],
    }));
    assert.equal(status.group, 'attention');
    assert.equal(status.tone, 'pending');
    assert.equal(status.pendingCount, 1);
    assert.equal(status.label, '1 版待审');
  });

  it('groups idle approved project into settled group', () => {
    const status = getProjectStatus(baseProject({ stage: 'approved' }));
    assert.equal(status.group, 'settled');
    assert.equal(status.tone, 'approved');
    assert.equal(status.label, '已定稿');
  });

  it('respects explicit reviewStatus over creation timestamps', () => {
    const status = getProjectStatus(baseProject({
      selected: 'v1',
      versions: [
        { id: 'v1', label: 'v1', path: 'a.mp4', created: 20, reviewStatus: 'reviewed' },
        { id: 'v2', label: 'v2', path: 'b.mp4', jobId: 'j1', created: 30, reviewStatus: 'rejected' },
        { id: 'v3', label: 'v3', path: 'c.mp4', jobId: 'j2', created: 40, reviewStatus: 'reviewed' },
      ],
    }));
    assert.equal(status.group, 'settled');
    assert.equal(status.pendingCount, 0);

    const restored = getProjectStatus(baseProject({
      selected: 'v2',
      versions: [
        { id: 'v1', label: 'v1', path: 'a.mp4', jobId: 'j0', created: 10, reviewStatus: 'pending' },
        { id: 'v2', label: 'v2', path: 'b.mp4', created: 30, reviewStatus: 'reviewed' },
      ],
    }));
    assert.equal(restored.group, 'attention');
    assert.equal(restored.pendingCount, 1);
  });
});
