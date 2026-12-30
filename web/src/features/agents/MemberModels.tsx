import { useState, type RefObject } from 'react';
import { ArrowCounterClockwise } from '@phosphor-icons/react';
import type { AgentDefaults, AgentInfo, AppSettings, Project, ReasoningEffort } from '../../../../shared/desktop.ts';
import { inspectAgentModel } from '../../../../shared/agentModels.ts';
import { EffortPicker } from './EffortPicker.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import styles from './MemberModels.module.css';

type Models = AppSettings['agentDefaults'];
type MemberProps = {
  project: Project;
  agents: AgentInfo[];
  settings: AppSettings;
  onChange: (next: Models) => void;
  topBoundary?: RefObject<HTMLElement | null>;
  disabled?: boolean;
};

type FieldProps = {
  agent: AgentInfo;
  topBoundary?: RefObject<HTMLElement | null>;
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
  agent, value, draft, disabled, checking, error, topBoundary, onRetryDetect, onDraft, onCommit,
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
      <div className={styles.effort}>
        {onRetryDetect && <span>思考强度</span>}
        <EffortPicker ariaLabel={agent.name + ' 思考强度'} levels={shown.efforts}
          value={shown.error ? null : shown.effort} unknown={!!unknown} disabled={disabled}
          topBoundary={topBoundary} onChange={level => commit(draft ?? shown.model, level)} />
      </div>
      {invalid ? <span role="alert" className={styles.error}>{invalid}</span>
        : draft === undefined && unknown && <span className={styles.hint}>未在清单中找到，将按原 ID 调用。</span>}
    </div>
  );
}

export function MemberModels({ project, agents, settings, onChange, disabled, topBoundary }: MemberProps) {
  const saved = project.agentModels ?? {};
  const [edits, setEdits] = useState<Partial<Record<AgentInfo['id'], { draft?: string; error?: string }>>>({});
  if (!project.team.length) return <small>请先在「团队」中添加制作成员。</small>;
  return (
    <div className={styles.members}>
      {project.team.map(({ agent: id, role }) => {
        const agent = agents.find(a => a.id === id) ?? { id, name: id, available: false };
        const override = saved[id];
        const edit = edits[id];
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
              <div className={styles.status}>
                <small>{edit ? '未保存' : override ? '本作品' : '继承全局'}</small>
                {override || edit ? (
                  <button type="button" disabled={disabled} aria-label={agent.name + ' 恢复全局'}
                    onMouseDown={e => e.preventDefault()} onClick={() => save()}>
                    <ArrowCounterClockwise size={12} aria-hidden="true" />恢复全局
                  </button>
                ) : (
                  <button type="button" disabled={disabled} aria-label={agent.name + ' 使用 CLI 默认'}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => save({ model: '', effort: 'default' })}>CLI 默认</button>
                )}
              </div>
            </div>
            <ModelFields
              topBoundary={topBoundary}
              agent={agent} value={override ?? settings.agentDefaults[id] ?? {}} disabled={disabled}
              draft={edit?.draft} error={edit?.error}
              onDraft={(draft, error) => setEdits(prev => ({ ...prev, [id]: draft === undefined ? undefined : { draft, error } }))}
              onCommit={next => save(next)}
            />
          </section>
        );
      })}
    </div>
  );
}
