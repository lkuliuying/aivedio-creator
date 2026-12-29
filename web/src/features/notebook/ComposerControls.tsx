import { CaretDown } from '@phosphor-icons/react';
import type { RefObject } from 'react';
import { EFFORT_LABELS, type AgentInfo, type AppSettings, type Project } from '../../../../shared/desktop.ts';
import { agents } from '../../director/model.ts';
import { Popover } from '../../ui/Popover/Popover.tsx';
import { MemberModels } from '../agents/MemberModels.tsx';
import { resolveModelCapabilities } from '../agents/modelCapability.ts';
import { chooseMode, modes, recipients, workAction, type Mode } from '../crew/dispatch.ts';
import type { Draft } from './direction.ts';
import type { ComposerPreferences } from './preferences.ts';
import { shortName } from './ProposalActions.tsx';
import styles from './Conversation.module.css';

type Props = ComposerPreferences & {
  project: Project; draft: Draft; busy: boolean;
  change: (values: Partial<Draft>) => void;
};

type PickerProps = Props & {
  anchor: RefObject<HTMLElement | null>;
  agentList: AgentInfo[];
  settings: AppSettings;
  checkingAgents?: boolean;
  maker?: string;
  onRetryDetect?: () => void;
};

export function RecipientPicker({
  anchor, maker, project, draft, change, busy, agentList, settings, pendingPreferences, savePreferences, checkingAgents, onRetryDetect,
}: PickerProps) {
  const { mode, targets, agent, names } = recipients(project, draft);
  const override = agent && project.agentModels?.[agent];
  const model = agent && resolveModelCapabilities(
    agent, agentList.find(a => a.id === agent), settings.agentDefaults[agent],
    override ? override.model ?? '' : undefined, override ? override.effort ?? 'default' : undefined,
  );
  const name = mode === 'parallel' ? targets.length + ' 人' : agent ? shortName(agent) : '请选择';
  const effort = model && model.effortValue !== 'default' && EFFORT_LABELS[model.effortValue];
  const title = maker ? '制作人 · ' + maker + ' · 成员模型'
    : [modes[mode], names || '请选择成员', model?.effectiveModelId, effort, '成员模型'].filter(Boolean).join(' · ');
  return (
    <Popover anchor={anchor} side="top" align="start" sideOffset={8} ariaLabel="成员模型设置" className={styles.models}
      trigger={
        <button type="button" aria-label={maker ? '成员模型' : '交办方式与成员'} className={styles.picker} title={title}>
          <span>{maker ? '制作人 · ' + maker : <>
            <span className={styles.mode}>{modes[mode]} · </span>{name}{effort && ' · ' + effort}
          </>}</span>
          <CaretDown size={12} />
        </button>
      }>
      {!maker && <>
        <div className={styles.modes} role="group" aria-label="交办方式">
          {(Object.keys(modes) as Mode[]).map(key => (
            <button type="button" key={key} aria-pressed={key === mode}
              disabled={busy || (key !== 'single' && project.team.length < 2)}
              onClick={() => { if (key !== mode) change(chooseMode(project, key)); }}>
              {modes[key]}
            </button>
          ))}
        </div>
        <small>{mode === 'crew' ? '主创负责提案，制作时按需分工。'
          : mode === 'parallel' ? '至少选两名成员，分别提案或制作。'
            : project.team.length < 2 ? '在团队中添加成员即可协作或比稿。' : '由选中的成员独立完成。'}</small>
        <div className={styles.recipients} role="group" aria-label={mode === 'crew' ? '制作班底' : '执行成员'}>
          {project.team.map(({ agent: id, role }) => {
            const chosen = targets.includes(id);
            return (
              <button key={id} type="button" title={role} disabled={busy || mode === 'crew'} aria-pressed={chosen}
                onClick={() => change(chooseMode(project, mode, mode === 'single' ? [id]
                  : chosen ? targets.filter(x => x !== id) : [...targets, id]))}>
                {mode === 'crew' && chosen && '主创 · '}{agents[id]}
              </button>
            );
          })}
        </div>
      </>}
      <div className={styles.modelHeading}>
        <strong>成员模型</strong>
        {pendingPreferences ? <SaveState {...{ pendingPreferences, savePreferences }} /> :
          onRetryDetect && <button disabled={checkingAgents || busy} onClick={onRetryDetect}>
            {checkingAgents ? '正在检测…' : '重新检测'}
          </button>}
      </div>
      <small>仅用于《{project.title}》，已开始的任务沿用原设置。</small>
      <MemberModels project={project} agents={agentList} settings={settings} disabled={busy}
        onChange={agentModels => savePreferences({ agentModels })} />
    </Popover>
  );
}

export function SaveState({ pendingPreferences, savePreferences }: ComposerPreferences) {
  if (!pendingPreferences) return null;
  return pendingPreferences.saving ? <span>正在保存…</span> :
    <button type="button" className={styles.retry} onClick={() => savePreferences({})}>未保存 · 重试</button>;
}

export function WorkModes({ project, draft, change, savePreferences, busy }: Props) {
  const action = workAction(project, draft);
  const pick = (workMode: 'discuss' | 'make') => {
    if (workMode === 'make' && (draft.replyTo || draft.proposalId)) {
      change({ replyTo: undefined, proposalId: undefined, session: undefined, approvalTarget: null });
    }
    if ((project.workMode ?? 'discuss') !== workMode) savePreferences({ workMode });
  };
  return (
    <div className={styles.workModes} role="group" aria-label="工作模式">
      <button type="button" disabled={busy} aria-pressed={action === 'chat'} onClick={() => pick('discuss')}>
        讨论
      </button>
      <button type="button" disabled={busy} aria-pressed={action === 'make'} onClick={() => pick('make')}>
        制作
      </button>
    </div>
  );
}
