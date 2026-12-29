import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveModelCapabilities, validateModelInput } from './modelCapability.ts';
import { resolveAgentModel } from '../../../../shared/agentModels.ts';
import type { AgentInfo } from '../../../../shared/desktop.ts';

const codexInfo = {
  id: 'codex' as const,
  name: 'Codex CLI',
  available: true,
  defaultModel: 'gpt-5.4',
  models: [
    { id: 'gpt-5.4', label: 'GPT-5.4', efforts: ['low', 'medium', 'high'] as const as ('low' | 'medium' | 'high')[] },
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', efforts: ['low', 'medium'] as const as ('low' | 'medium')[] },
  ],
};

describe('resolveModelCapabilities', () => {
  it('inherits defaults when draft values are undefined', () => {
    const res = resolveModelCapabilities('codex', codexInfo, { model: 'gpt-5.4', effort: 'high' }, undefined, undefined);
    assert.equal(res.displayModel, 'gpt-5.4');
    assert.equal(res.submitModel, 'gpt-5.4');
    assert.equal(res.submitEffort, 'high');
    assert.deepEqual([...res.effortOptions], ['default', 'low', 'medium', 'high']);
  });

  it('preserves explicit empty string to override default back to CLI default', () => {
    const res = resolveModelCapabilities('codex', codexInfo, { model: 'gpt-5.4-mini', effort: 'medium' }, '', undefined);
    assert.equal(res.displayModel, '');
    assert.equal(res.submitModel, '');
    assert.equal(res.effectiveModelId, 'gpt-5.4');
    assert.equal(res.effortValue, 'medium');
  });

  it('clamps effort to default when model does not support it', () => {
    const res = resolveModelCapabilities('codex', codexInfo, { model: 'gpt-5.4', effort: 'high' }, 'gpt-5.4-mini', undefined);
    assert.equal(res.effectiveModelId, 'gpt-5.4-mini');
    assert.equal(res.effortValue, 'default');
    assert.equal(res.submitEffort, 'default');
  });

  it('falls back to full agent efforts for custom unknown model IDs', () => {
    const res = resolveModelCapabilities('codex', codexInfo, undefined, 'custom/model:v2', 'xhigh');
    assert.equal(res.submitModel, 'custom/model:v2');
    assert.equal(res.effortValue, 'xhigh');
    assert.ok(res.effortOptions.includes('ultra'));
  });
});

describe('validateModelInput', () => {
  it('accepts empty string and valid identifiers, rejects illegal characters', () => {
    assert.equal(validateModelInput(''), null);
    assert.equal(validateModelInput('  claude-sonnet-4-5  '), null);
    assert.equal(validateModelInput('org/model:latest'), null);
    assert.ok(validateModelInput('invalid model name') !== null);
    assert.ok(validateModelInput('-leading-dash') !== null);
  });
});

describe('AGY model inventory', () => {
  const families = [
    ['gemini-4-neon', 'Gemini Neon', true],
    ['gemini-4-carbon', 'Gemini Carbon', false],
    ['gemini-helium', 'Gemini Helium', true],
    ['gemini-4-hydrogen', 'Gemini Hydrogen', true],
    ['claude-opus-5-5', 'Claude Opus 5.5', false],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5', false],
  ] as const;
  const info: AgentInfo = {
    id: 'agy', name: 'Antigravity', available: true,
    models: [
      ...families.flatMap(([id, name, extended]) =>
        (extended ? ['High', 'XHigh', 'Medium', 'Low'] : ['Medium', 'High', 'Low']).map(grade => ({
          id: id + '-' + grade.toLowerCase(), label: name + ' (' + grade + ')',
        }))),
      { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
      { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
    ],
  };
  it('groups only supported families and sends the exact variant from the CLI', () => {
    const cap = resolveModelCapabilities('agy', info, { model: 'gemini-4-neon-high' }, undefined, undefined);
    assert.equal(info.models!.length, 23);
    assert.deepEqual(cap.modelOptions.map(m => m.id), [
      ...families.map(([id]) => id), 'gemini-pro-orchestrator-neon', 'gemini-pro-orchestrator',
    ]);
    for (const { id } of info.models!) {
      const model = resolveModelCapabilities('agy', info, { model: id }, undefined, undefined);
      assert.deepEqual(resolveAgentModel('agy', { model: model.displayModel, effort: model.effortValue }, info), { model: id });
    }
    assert.equal(cap.displayModel, 'gemini-4-neon');
    assert.equal(cap.effortValue, 'high');
    assert.deepEqual(cap.effortOptions, ['low', 'medium', 'high', 'xhigh']);
    assert.deepEqual(resolveAgentModel('agy', { model: cap.submitModel, effort: cap.submitEffort }, info),
      { model: 'gemini-4-neon-high' });
    assert.deepEqual(resolveAgentModel('agy', { model: cap.displayModel, effort: 'xhigh' }, info),
      { model: 'gemini-4-neon-xhigh' });
    const carbon = resolveModelCapabilities('agy', info, undefined, 'gemini-4-carbon', 'xhigh');
    assert.deepEqual(carbon.effortOptions, ['low', 'medium', 'high']);
    assert.match(carbon.error!, /不支持/);
    assert.throws(() => resolveAgentModel('agy', { model: 'gemini-4-carbon', effort: 'xhigh' }, info), /不支持/);
    assert.throws(() => resolveAgentModel('agy', { model: 'gemini-4-carbon-xhigh' }, info), /不支持/);
  });

  it('preserves ungraded and unknown IDs without stripping custom suffixes or inventing levels', () => {
    const custom: AgentInfo = { ...info, models: [
      { id: 'studio-low', label: 'Custom Studio' },
      { id: 'studio-high', label: 'Custom Studio (Low)' },
      { id: 'studio-max' },
    ] };
    const detected = resolveModelCapabilities('agy', custom, undefined, 'studio-high', 'default');
    assert.deepEqual(detected.modelOptions, custom.models);
    for (const model of ['gemini-pro-orchestrator-neon', 'gemini-pro-orchestrator', 'org/camera-max', 'custom/studio-high']) {
      const display = resolveModelCapabilities('agy', info, undefined, model, 'default');
      assert.equal(display.displayModel, model);
      assert.deepEqual(display.effortOptions, ['default']);
      assert.deepEqual(resolveAgentModel('agy', { model }, info), { model });
      assert.throws(() => resolveAgentModel('agy', { model, effort: 'high' }, info), /思考等级/);
    }
    assert.deepEqual(resolveAgentModel('agy', { model: 'gemini-4-neon-high' }), { model: 'gemini-4-neon-high' });
    assert.throws(() => resolveAgentModel('agy', { model: 'gemini-4-neon', effort: 'high' }), /重新检测/);
  });

  it('does not infer a default variant from order, and distinguishes CLI default from inherited settings', () => {
    const global = { model: 'gemini-4-neon-high' };
    const explicit = resolveModelCapabilities('agy', info, global, '', 'default');
    assert.equal(explicit.submitModel, '');
    assert.equal(explicit.submitEffort, 'default');
    assert.deepEqual(resolveAgentModel('agy', { model: '', effort: 'default' }, info), {});
    assert.throws(() => resolveAgentModel('agy', { model: 'gemini-4-neon' }, info), /请选择思考等级/);
    assert.deepEqual(resolveAgentModel('agy', { model: 'gemini-4-neon' }, {
      ...info, models: [...info.models!, { id: 'gemini-4-neon' }],
    }), { model: 'gemini-4-neon' });
  });

  it('blocks conflicting legacy grades until a valid pair is chosen', () => {
    const old = { model: 'gemini-4-neon-high', effort: 'low' as const };
    assert.match(resolveModelCapabilities('agy', info, old, undefined, undefined).error!, /冲突/);
    assert.throws(() => resolveAgentModel('agy', old, info), /冲突/);
    assert.deepEqual(resolveAgentModel('agy', { ...old, effort: 'high' }, info), { model: old.model });
    assert.deepEqual(resolveAgentModel('agy', { model: 'gemini-4-neon', effort: 'low' }, info),
      { model: 'gemini-4-neon-low' });
  });
});
