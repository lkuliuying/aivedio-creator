import { useState } from 'react';
import { ArrowCounterClockwise, CaretDown } from '@phosphor-icons/react';
import {
  EFFORT_LABELS, type AgentDefaults, type AgentInfo, type AppSettings, type Project, type ReasoningEffort,
} from '../../../../shared/desktop.ts';
import { inspectAgentModel } from '../../../../shared/agentModels.ts';
import { ModelPicker } from './ModelPicker.tsx';
import styles from './MemberModels.module.css';

type Models = AppSettings['agentDefaults'];
type MemberProps = {
  project: Project;
  agents: AgentInfo[];
  settings: AppSettings;
  onChange: (next: Models) => void;
  disabled?: boolean;
};

type FieldProps = {
  agent: AgentInfo;
  value: AgentDefaults;
  draft?: string;
  disabled?: boolean;
  checking?: boolean;
  error?: string;
  onRetryDetect?: () => void;
  onDraft: (model: string | undefined, error?: string) => void;
  onCommit: (next: Required<AgentDefaults>, submitted: string) => void;
};

/** The fields commit a valid pair together. A family awaiting its level is only a local edit. */
export function ModelFields({
  agent, value, draft, disabled, checking, error, onRetryDetect, onDraft, onCommit,
}: FieldProps) {
  const current = inspectAgentModel(agent.id, value, agent);
  function preview(raw: string) {
    if (raw.trim() === current.model && draft === undefined) return current;
    const next = inspectAgentModel(agent.id, { model: raw }, agent);
    if (agent.id !== 'agy' && next.model && next.efforts.includes(current.effort)) {
      return { ...next, effort: current.effort };
    }
    return next;
  }
  const shown = draft === undefined ? current : preview(draft);
  const invalid = error || (draft === undefined ? current.error : undefined);
  const ungraded = shown.efforts.length === 1 && shown.efforts[0] === 'default';
  const unknown = shown.model && !shown.options.some(m => m.id === shown.model) && shown.model !== agent.defaultModel;
  const commit = (raw: string, picked?: ReasoningEffort) => {
    const selected = preview(raw);
    const next = picked === undefined ? selected : inspectAgentModel(agent.id, { model: selected.model, effort: picked }, agent);
    if (next.error) {
      onDraft(raw, next.error);
      return;
    }
    if (!current.error && current.model === next.model && current.effort === next.effort) {
      onDraft(undefined);
      return;
    }
    onCommit({ model: next.model, effort: next.effort }, raw.trim());
  };
  return (
    <div className={styles.fields}>
      <div className={styles.model}>
        {onRetryDetect && <span>默认模型</span>}
        <ModelPicker
          value={draft ?? shown.model} options={shown.options} defaultModel={agent.defaultModel}
          checking={checking} disabled={disabled} invalid={!!invalid} onRetryDetect={onRetryDetect}
          ariaLabel={agent.name + (onRetryDetect ? ' 默认模型' : ' 模型')}
          onChange={onDraft} onCommit={raw => commit(raw)}
        />
      </div>
      <label className={styles.effort}>
        {onRetryDetect && <span>思考强度</span>}
        <select
          aria-label={agent.name + ' 思考强度'}
          value={shown.error ? '' : shown.effort} disabled={disabled || (ungraded && !shown.error)}
          onChange={e => commit(draft ?? shown.model, e.target.value as ReasoningEffort)}
        >
          {shown.error && <option value="" disabled>选择等级</option>}
          {shown.efforts.map(level => (
            <option key={level} value={level}>{ungraded && !shown.error ? (unknown ? '未探测' : '不分级') : EFFORT_LABELS[level]}</option>
          ))}
        </select>
        <CaretDown size={12} aria-hidden="true" />
      </label>
      {invalid ? <span role="alert" className={styles.error}>{invalid}</span>
        : draft === undefined && unknown && <span className={styles.hint}>未在清单中找到，将按原 ID 调用。</span>}
    </div>
  );
}

export function MemberModels({ project, agents, settings, onChange, disabled }: MemberProps) {
  const saved = project.agentModels ?? {};
  const [edits, setEdits] = useState<Partial<Record<AgentInfo['id'], { draft?: string; error?: string }>>>({});
  if (!project.team.length) return <small>请先在「团队」中添加制作成员。</small>;
  return (
    <div className={styles.members}>
      {project.team.map(({ agent: id, role }) => {
        const agent = agents.find(a => a.id === id) ?? { id, name: id, available: false };
        const override = saved[id];
        const useCli = !!override && !override.model && (!override.effort || override.effort === 'default');
        const save = (value?: AgentDefaults) => {
          const next = { ...saved };
          if (value) next[id] = value;
          else delete next[id];
          setEdits(prev => ({ ...prev, [id]: undefined }));
          if (value || override) onChange(next);
        };
        return (
          <section key={id} className={styles.member}>
            <div className={styles.meta}>
              <strong>{agent.name}</strong>
              <span title={role}>{role}</span>
              <small>{edits[id]?.draft !== undefined ? '未保存' : !override ? '继承全局' : '本作品'}</small>
              <button type="button" disabled={disabled} aria-label={agent.name + ' 使用 CLI 默认'}
                aria-pressed={useCli} onMouseDown={e => e.preventDefault()}
                onClick={() => save({ model: '', effort: 'default' })}>CLI 默认</button>
              <button type="button" disabled={disabled || (!override && !edits[id])}
                onMouseDown={e => e.preventDefault()}
                aria-label={agent.name + ' 恢复全局'} onClick={() => save()}>
                <ArrowCounterClockwise size={13} />恢复全局
              </button>
            </div>
            <ModelFields
              agent={agent} value={override ?? settings.agentDefaults[id] ?? {}} disabled={disabled}
              draft={edits[id]?.draft} error={edits[id]?.error}
              onDraft={(draft, error) => setEdits(prev => ({ ...prev, [id]: draft === undefined ? undefined : { draft, error } }))}
              onCommit={next => save(next)}
            />
          </section>
        );
      })}
    </div>
  );
}
