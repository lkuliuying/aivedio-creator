import {
  type AgentDefaults,
  type AgentId,
  type AgentInfo,
  type ReasoningEffort,
} from '../../../../shared/desktop.ts';
import { inspectAgentModel } from '../../../../shared/agentModels.ts';
export { validateModelInput } from '../../../../shared/agentModels.ts';

export type ResolvedModelCapabilities = {
  /** Controlled input value shown to user ('' means CLI default). */
  displayModel: string;
  /** Model ID used to look up supported efforts (trimmed input or CLI defaultModel). */
  effectiveModelId: string;
  /** Options discovered from local agent CLI. */
  modelOptions: NonNullable<AgentInfo['models']>;
  /** Supported reasoning efforts for the effective model. */
  effortOptions: readonly ReasoningEffort[];
  /** Validated effort value clamped to effortOptions. */
  effortValue: ReasoningEffort;
  /** Model payload for task dispatch: undefined = inherit default, '' = explicit CLI default. */
  submitModel: string | undefined;
  /** Effort payload for task dispatch: undefined = inherit default. */
  submitEffort: ReasoningEffort | undefined;
  error?: string;
};

/**
 * Single source of truth for resolving model & reasoning effort across Composer, Settings, and dispatch.
 * Preserves the distinction between `undefined` (inherit saved default) and `""` (explicit CLI default).
 */
export function resolveModelCapabilities(
  agent: AgentId,
  info: AgentInfo | undefined,
  defaults: AgentDefaults | undefined,
  draftModel: string | undefined,
  draftEffort: ReasoningEffort | undefined,
): ResolvedModelCapabilities {
  const model = draftModel?.trim() ?? defaults?.model;
  const effort = draftEffort ?? (draftModel !== undefined && agent === 'agy' ? undefined : defaults?.effort);
  let state = inspectAgentModel(agent, { model, effort }, info);
  // Invalid stored entries stay intact for validation in the main process. A partial
  // edit of a different model may discard an incompatible level from its predecessor.
  if (draftModel !== undefined && draftEffort === undefined && effort && !state.efforts.includes(effort)) {
    state = inspectAgentModel(agent, { model }, info);
  }
  const { error } = state;

  return {
    displayModel: state.model,
    effectiveModelId: state.model || info?.defaultModel || '',
    modelOptions: state.options,
    effortOptions: state.efforts,
    effortValue: state.effort,
    submitModel: error || model === undefined ? model : state.model,
    submitEffort: error || (effort === undefined && state.effort === 'default') ? effort : state.effort,
    error,
  };
}
