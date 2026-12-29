import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppSettings, Job, Project, TaskInput } from '../../../../shared/desktop.ts';
import { createShortcuts } from '../../lib/shortcuts.ts';
import { resolveDirectionTarget, type Draft } from '../notebook/direction.ts';
import { briefExcerpt, chooseMode, confirmProposal, crewTarget, groupDispatches, recipients, submission, submitShortcut, workAction, type Action, type CrewJob } from './dispatch.ts';

const version = { id: 'original', label: '原版', created: 0, path: 'a.mp4', fps: 24 };
const project: Project = {
  id: 'p', title: '离港', kind: 'idea', brief: '', created: 0, updated: 0,
  assets: [], tracks: [], versions: [version], selected: version.id, jobs: [], marks: [],
  team: [{ agent: 'agy', role: '主创' }, { agent: 'codex', role: '画面' }],
  autonomy: 'key', grants: [], position: 0, stage: 'sample',
  shots: [{ id: 'x', title: '码头', start: 0, end: 2 }],
};
const crewJob: CrewJob = {
  id: 'order', agent: 'agy', type: 'make', base: version.id, status: 'waiting', prompt: '保留原声', created: 0,
  crew: {
    team: project.team, time: 0, end: 1.5, phase: 'plan', revision: 0, steps: [], batch: [],
    summary: '等导演答复', retries: 0, tracks: [], shots: project.shots, stage: 'sample',
  },
};
const draft: Draft = {
  targets: ['codex'], text: ' 晚半秒亮 ',
  attachments: [{ id: 'frame', type: 'image', name: '参考帧', size: 100, path: 'a.png' }],
};
const making: Project = { ...project, workMode: 'make' };
function plan(action: Action, form = draft, work = project, agentDefaults: AppSettings['agentDefaults'] = {}) {
  return submission(action, {
    project: work, draft: form, settings: { agentDefaults }, agentList: [],
    target: resolveDirectionTarget({ project: work, version, position: 1, marker: form.marker }),
  });
}

test('multiple members default to one assignment to the lead, discussion stays a single chat', () => {
  assert.equal(workAction(project, draft), 'chat');
  assert.equal(workAction(making, draft), 'make');
  assert.equal(plan('make'), undefined);
  assert.equal(plan('chat', draft, making), undefined);
  const result = plan('make', draft, making);
  assert.equal(result?.type, 'start');
  const task: TaskInput = {
    type: 'make', agent: 'agy', prompt: '晚半秒亮', mode: 'crew',
    attachments: draft.attachments, versionId: version.id, time: 1, end: 2,
  };
  assert.deepEqual(result.tasks, [task]);
  const chat = plan('chat');
  assert.equal(chat?.type, 'start');
  assert.equal(chat.tasks.length, 1);
  assert.equal(chat.tasks[0].type, 'chat');
  assert.equal(chat.tasks[0].agent, 'agy');
  assert.equal(chat.tasks[0].mode, undefined);
  assert.equal(chat.tasks[0].discussion, 'crew');
});

test('the lead brief leaves space for the candidate even when legacy review text spans multiple paragraphs', () => {
  assert.equal(briefExcerpt('审片通过。\r\n\r\n核对过程'), '审片通过。…');
  assert.equal(briefExcerpt(' 原声未改。 '), '原声未改。');
  assert.equal(briefExcerpt('具体意见'.repeat(250)).length, 140);
});

test('one member defaults to solo, explicit solo overrides teamwork without changing the draft', () => {
  const one = { ...project, team: project.team.slice(0, 1) };
  assert.equal(recipients(one, draft).mode, 'single');
  const manual = { ...draft, ...chooseMode(project, 'single', ['codex']) };
  const result = plan('make', manual, making);
  assert.equal(result?.type, 'start');
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].mode, undefined);
  assert.equal(result.tasks[0].agent, 'codex');
  assert.equal(manual.text, draft.text);
  assert.equal(manual.attachments, draft.attachments);
});

test('a parallel request groups independent proposals or productions, never dispatching to outsiders', () => {
  const form: Draft = { ...draft, mode: 'parallel', targets: ['codex', 'agy', 'claude', 'agy'] };
  const invalid: Draft = { ...form, targets: ['codex', 'claude'] };
  assert.equal(plan('chat', invalid), undefined);
  assert.equal(plan('make', invalid, making), undefined);
  const discussion = plan('chat', form, { ...project, jobs: [crewJob] });
  assert.equal(discussion?.type, 'start');
  assert.deepEqual(discussion.tasks.map(task => task.agent), ['codex', 'agy']);
  assert.ok(discussion.tasks.every(task => task.type === 'chat' && task.discussion === 'parallel'));
  assert.ok(discussion.tasks[0].dispatchId);
  assert.equal(discussion.tasks[0].dispatchId, discussion.tasks[1].dispatchId);
  const result = plan('make', form, making);
  assert.equal(result?.type, 'start');
  assert.deepEqual(result.tasks.map(task => task.agent), ['codex', 'agy']);
  assert.ok(result.tasks[0].dispatchId);
  assert.equal(result.tasks[0].dispatchId, result.tasks[1].dispatchId);
  assert.notEqual(result.tasks[0].dispatchId, discussion.tasks[0].dispatchId);
  assert.deepEqual(result.tasks.map(task => task.mode), [undefined, undefined]);
  const responses = result.tasks.map((task, i) => ({ ...task, id: String(i), status: 'done' as const, created: 0 }));
  assert.deepEqual(groupDispatches([responses[0], crewJob, responses[1]]), [responses, [crewJob]]);
});

test('local save keeps attachments and makes no task, both work modes retain zero-time selection and rectangle', () => {
  const rect = { x: 0, y: .1, w: .2, h: .3 };
  const form = { ...draft, marker: { time: 0, end: 1.25, versionId: version.id, rect } };
  const result = plan('save', form);
  assert.equal(result?.type, 'save');
  assert.equal(result.mark.text, draft.text.trim());
  assert.ok(!('tasks' in result));
  assert.equal(form.attachments.length, 1);
  for (const work of [project, making]) {
    const result = plan(workAction(work, form), form, work);
    assert.equal(result?.type, 'start');
    assert.equal(result.tasks.length, 1);
    assert.equal(result.tasks[0].time, 0);
    assert.equal(result.tasks[0].end, 1.25);
    assert.deepEqual(result.tasks[0].rect, rect);
    assert.deepEqual(result.tasks[0].attachments, draft.attachments);
  }
});

test('notes follow the chosen active crew, and never silently migrate after a stop or a newer assignment', () => {
  const next = { ...crewJob, id: 'new', status: 'running' as const };
  const work = { ...project, selected: 'elsewhere', shots: [], jobs: [crewJob, next] };
  const form: Draft = { ...draft, replyTo: crewJob.id, mode: 'parallel' };
  const expected = { type: 'note', jobId: crewJob.id, action: { type: 'note', text: draft.text.trim(), attachments: draft.attachments } };
  assert.equal(workAction(making, form), 'chat');
  assert.equal(plan('make', form, making), undefined);
  assert.equal(plan('chat', draft, work)?.type, 'start');
  assert.equal(plan('chat', { ...form, marker: { time: 0, versionId: version.id } }, work)?.type, 'notice');
  assert.deepEqual(plan('chat', form, work), expected);
  assert.equal(plan('chat', form, { ...work, jobs: [{ ...crewJob, status: 'cancelled' }, next] }), undefined);
  const target = crewTarget(work, crewJob);
  assert.equal(target?.title, '码头');
  assert.equal(target?.time, 0);
  assert.equal(target?.end, 1.5);
  assert.equal(target?.versionLabel, '原版');
});

test('each author uses their project model, including explicit CLI defaults, or inherits global settings', () => {
  const global: AppSettings['agentDefaults'] = {
    codex: { model: 'global', effort: 'medium' }, agy: { model: 'global-agy' },
  };
  const form: Draft = { ...draft, mode: 'parallel', targets: ['codex', 'agy'] };
  const work: Project = { ...project, agentModels: { codex: { model: 'local', effort: 'high' }, agy: {} } };
  for (const action of ['chat', 'make'] as const) {
    const result = plan(action, form, { ...work, workMode: action === 'chat' ? 'discuss' : 'make' }, global);
    assert.equal(result?.type, 'start');
    assert.deepEqual(result.tasks.map(t => [t.model, t.effort]), [['local', 'high'], ['', 'default']]);
  }
  const inherited = plan('chat', form, project, global);
  assert.equal(inherited?.type, 'start');
  assert.deepEqual(inherited.tasks.map(t => [t.model, t.effort]), [['global', 'medium'], ['global-agy', undefined]]);
  const invalid = { ...project, agentModels: { agy: { model: '--invalid' } } };
  assert.equal(plan('chat', form, invalid, global)?.type, 'notice');
});

const proposal: Job = {
  id: 'initial', type: 'chat', agent: 'agy', base: version.id, status: 'done', session: 'discussion',
  created: 1, prompt: '灯塔再晚一点亮', reply: '晚半秒亮。',
  proposal: { route: 'crew', status: 'pending', revision: 1, time: 0, end: 2 },
};
const approval: Draft = { ...draft, text: '同意', attachments: [] };

test('explicit approval and conditional approval go to the decision endpoint, never to an active production', () => {
  const work = { ...project, jobs: [proposal, crewJob] };
  for (const text of ['同意', '同意，但把灯再推迟一秒']) {
    assert.deepEqual(plan('chat', { ...approval, text }, work), { type: 'approve', jobId: proposal.id, text });
  }
  assert.equal(plan('chat', { ...approval, replyTo: crewJob.id }, work)?.type, 'note');
  assert.equal(plan('chat', { ...approval, attachments: draft.attachments }, work)?.type, 'notice');
  const marker = { versionId: version.id, time: .25, rect: { x: .1, y: .1, w: .2, h: .2 } };
  assert.equal(plan('chat', { ...approval, marker }, work)?.type, 'notice');
  assert.equal(plan('chat', { ...draft, marker, proposalId: proposal.id }, work)?.type, 'notice');
  const marked = plan('chat', { ...draft, marker, approvalTarget: proposal.id }, work);
  assert.equal(marked?.type, 'start');
  assert.equal(marked.tasks[0].proposalId, undefined);
  assert.deepEqual(marked.tasks[0].rect, marker.rect);
  const feedback = plan('chat', { ...approval, text: '我还没同意，先把方案改成晚一秒。' }, work);
  assert.equal(feedback?.type, 'start');
  assert.equal(feedback.tasks[0].type, 'chat');
  assert.equal(feedback.tasks[0].proposalId, proposal.id);
  assert.equal(feedback.tasks[0].session, proposal.session);
  assert.equal(feedback.tasks[0].time, 0);
  const fresh = plan('chat', { ...draft, fresh: true }, work);
  assert.equal(fresh?.type, 'start');
  assert.equal(fresh.tasks[0].proposalId, undefined);
  assert.equal(fresh.tasks[0].session, undefined);
});

test('approval never guesses a different shot, version, member, route or replacement proposal', () => {
  const work = { ...project, jobs: [proposal] };
  for (const changed of [
    { ...proposal, base: 'other' },
    { ...proposal, agent: 'codex' as const },
    { ...proposal, proposal: { ...proposal.proposal!, route: 'single' as const } },
    { ...proposal, proposal: { ...proposal.proposal!, time: 3 } },
    { ...proposal, proposal: { ...proposal.proposal!, status: 'approved' as const } },
  ]) assert.equal(plan('chat', approval, { ...work, jobs: [changed] })?.type, 'notice');
  const next = { ...proposal, id: 'revised' };
  assert.equal(plan('chat', approval, { ...work, jobs: [proposal, next] })?.type, 'notice');
  assert.equal(plan('chat', { ...approval, approvalTarget: null }, work)?.type, 'notice');
  const revising: Job = {
    ...next, status: 'running', proposal: { ...next.proposal!, previousId: proposal.id, revision: 2 },
  };
  assert.equal(plan('chat', { ...approval, proposalId: proposal.id }, { ...work, jobs: [proposal, revising] })?.type, 'notice');
  assert.equal(plan('chat', approval, { ...work, jobs: [proposal, revising] })?.type, 'notice');
  assert.equal(plan('chat', approval, { ...work, jobs: [proposal, { ...revising, status: 'error' }] })?.type, 'approve');
  for (const frozen of [{ proposalId: proposal.id }, { approvalTarget: proposal.id }]) {
    assert.equal(plan('chat', { ...approval, ...frozen }, { ...work, jobs: [next] })?.type, 'notice');
  }
  const other = plan('chat', draft, { ...work, jobs: [{ ...proposal, base: 'other' }] });
  assert.equal(other?.type, 'start');
  assert.equal(other.tasks[0].session, undefined);
});

test('a contest card binds approval to the clicked proposal while preserving the director’s conditions', () => {
  const a: Job = { ...proposal, dispatchId: 'contest', proposal: { ...proposal.proposal!, route: 'parallel' } };
  const b: Job = { ...a, agent: 'codex', id: 'b' };
  const work = { ...project, jobs: [a, b] };
  const form: Draft = { ...approval, mode: 'parallel', targets: ['agy', 'codex'], approvalTarget: null, text: '同意，但要改结局' };
  assert.deepEqual(confirmProposal(work, form, b.id), { type: 'approve', jobId: b.id, text: form.text });
  assert.deepEqual(confirmProposal(work, { ...form, text: '' }, b.id), { type: 'approve', jobId: b.id, text: undefined });
  for (const changed of [
    { replyTo: 'crew' }, { proposalId: a.id }, { approvalTarget: a.id }, { attachments: draft.attachments },
    { marker: { versionId: version.id, time: 0 } }, { text: '不同意' }, { text: '先不做，再说说结局' },
  ]) assert.equal(confirmProposal(work, { ...form, ...changed }, b.id).type, 'notice');
  assert.equal(confirmProposal(work, form, 'deleted').type, 'notice');
});

test('a contest requires explicit selection even with one remaining proposal and revises only its author', () => {
  const entry: Job = { ...proposal, dispatchId: 'contest', proposal: { ...proposal.proposal!, route: 'parallel' } };
  const done: Job = { ...entry, id: 'done', agent: 'codex', proposal: { ...entry.proposal!, status: 'approved' } };
  const work = { ...project, jobs: [entry, done] };
  const form: Draft = { ...approval, mode: 'parallel', targets: ['agy', 'codex'] };
  assert.equal(plan('chat', form, work)?.type, 'notice');
  const chosen = { ...form, proposalId: entry.id };
  assert.deepEqual(plan('chat', chosen, work), { type: 'approve', jobId: entry.id, text: '同意' });
  const revision = plan('chat', { ...chosen, assignees: { [entry.id]: 'codex' }, text: '请再描述一下灯塔的动作。' }, work);
  assert.equal(revision?.type, 'start');
  assert.equal(revision.tasks.length, 1);
  assert.equal(revision.tasks[0].discussion, 'parallel');
  assert.equal(revision.tasks[0].agent, entry.agent);
  assert.equal(revision.tasks[0].proposalId, entry.id);
  assert.equal(revision.tasks[0].proposedMaker, 'codex');
  assert.equal(revision.tasks[0].dispatchId, undefined);
});

test('composer keyboard commands are exclusive, configurable, ignore repeats and preserve IME input', () => {
  const actions: Action[] = [];
  const send = (marked: boolean, fields: Partial<KeyboardEvent>, keys = createShortcuts(), work = project) => {
    let prevented = false;
    const e = { key: 'Enter', ctrlKey: true, ...fields, preventDefault() { prevented = true; }, stopPropagation() {} };
    submitShortcut(e as KeyboardEvent, keys, marked, action => actions.push(action), workAction(work, draft));
    return prevented;
  };
  assert.ok(send(true, {}));
  assert.ok(send(false, {}));
  assert.ok(!send(true, { shiftKey: true }));
  assert.ok(!send(false, { shiftKey: true }));
  assert.ok(send(false, {}, undefined, making));
  assert.ok(send(true, {}, undefined, making));
  assert.ok(send(false, { repeat: true }));
  assert.ok(!send(false, { isComposing: true }));
  assert.ok(!send(false, { ctrlKey: false }));
  assert.ok(!send(false, { altKey: true }));
  const changed = createShortcuts({ 'save-mark': 'Ctrl+J', send: 'Ctrl+U' });
  assert.ok(!send(false, {}, changed));
  assert.ok(!send(false, { key: 'j' }, changed));
  assert.ok(send(true, { key: 'j' }, changed));
  assert.ok(!send(true, { key: 'u' }, changed));
  assert.ok(send(false, { key: 'u' }, changed));
  assert.ok(send(false, { key: 'u' }, changed, making));
  assert.deepEqual(actions, ['save', 'chat', 'make', 'save', 'save', 'chat', 'make']);
});
