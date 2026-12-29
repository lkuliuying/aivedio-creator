import { CaretDown, ChatCircle, FilmSlate, SlidersHorizontal } from '@phosphor-icons/react';
import type { AgentInfo, AppSettings, Project } from '../../../../shared/desktop.ts';
import { agents } from '../../director/model.ts';
import { Popover } from '../../ui/Popover/Popover.tsx';
import { MemberModels } from '../agents/MemberModels.tsx';
import { chooseMode, modes, recipients, workAction, type Mode } from '../crew/dispatch.ts';
import crewStyles from '../crew/Crew.module.css';
import type { Draft } from './direction.ts';
import type { ComposerPreferences } from './preferences.ts';
import styles from './Conversation.module.css';

type Props = ComposerPreferences & {
  project: Project; draft: Draft; busy: boolean;
  change: (values: Partial<Draft>) => void;
};

export function RecipientPicker({ project, draft, change, busy }: Omit<Props, keyof ComposerPreferences>) {
  const route = recipients(project, draft);
  const { mode, targets, agent, names } = route;
  const short = agent === 'agy' ? 'AGY' : agent === 'claude' ? 'Claude' : names;
  const name = mode === 'parallel' ? targets.length + ' 人' : short || '请选择';
  return (
    <Popover side="top" align="start" sideOffset={8} ariaLabel="交办设置"
      trigger={
        <button type="button" aria-label="交办方式与成员" className={styles.picker}
          title={modes[mode] + ' · ' + (names || '请选择成员')}>
          <span>{modes[mode]} · {name}</span><CaretDown size={12} />
        </button>
      }>
      <div className={`dd-model-popover ${crewStyles.controls}`}>
        <div className={crewStyles.modes} role="group" aria-label="交办方式">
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
        <div className="dd-mp-section">
          <span className="dd-mp-label">{mode === 'crew' ? '制作班底' : '执行成员'}</span>
          <div className="dd-recipients">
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
        </div>
      </div>
    </Popover>
  );
}

export function ModelsPicker({ project, agentList, settings, pendingPreferences, savePreferences, busy, checkingAgents, onRetryDetect }:
  ComposerPreferences & {
    project: Project; agentList: AgentInfo[]; settings: AppSettings; busy: boolean;
    checkingAgents?: boolean; onRetryDetect?: () => void;
  }) {
  return (
    <Popover side="top" align="end" sideOffset={8} ariaLabel="成员模型设置" className={styles.models}
      trigger={<button type="button" className={styles.modelsButton} aria-label="成员模型">
        <SlidersHorizontal size={15} />成员模型<CaretDown size={12} />
      </button>}>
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
        <ChatCircle size={15} />讨论
      </button>
      <button type="button" disabled={busy} aria-pressed={action === 'make'} onClick={() => pick('make')}>
        <FilmSlate size={15} />制作
      </button>
    </div>
  );
}
