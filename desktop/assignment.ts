import type { AgentId, AgentInfo, AppSettings, Project, TaskInput } from '../shared/desktop.ts';
import { AGENT_EFFORTS, MODEL_NAME_RE } from '../shared/desktop.ts';
import { resolveAgentModel } from '../shared/agentModels.ts';

type Models=AppSettings['agentDefaults'];

export function assignmentModel(p:Project, agent:AgentId, defaults:Models, list:AgentInfo[], task?:TaskInput) {
  const base=p.agentModels?.[agent] ?? defaults[agent];
  const model=(task?.model ?? base?.model ?? '').trim();
  const effort=task?.effort ?? base?.effort;
  if(model && !MODEL_NAME_RE.test(model))throw Error('模型名称格式无效，请检查后重试。');
  if(effort!==undefined&&!AGENT_EFFORTS[agent].includes(effort))throw Error('所选成员不支持该思考强度：'+effort);
  const resolved=resolveAgentModel(agent,{model,effort},list.find(info=>info.id===agent));
  return {...(resolved.model && {model:resolved.model}),...(resolved.effort && resolved.effort!=='default' && {effort:resolved.effort})};
}
