import {
  AGENT_EFFORTS, MODEL_NAME_RE,
  type AgentDefaults, type AgentId, type AgentInfo, type AgentModelOption, type ReasoningEffort,
} from './desktop.ts';

type ModelChoice = AgentModelOption & {
  /** Exact IDs from the CLI. Never build a model ID by concatenating user input. */
  variants?: Partial<Record<ReasoningEffort, string>>;
};
const agyVariant = /^(.+)-(none|low|medium|high|xhigh|max)$/;

export function validateModelInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed && !MODEL_NAME_RE.test(trimmed)) {
    return '模型名称仅支持字母、数字及 . _ : / -，且须以字母或数字开头';
  }
  return null;
}

/** A suffixed ID alone is not evidence of a reasoning family, e.g. a custom "studio-max". */
function agyModels(models: AgentModelOption[]): ModelChoice[] {
  const families = new Map<string, Required<Pick<ModelChoice, 'id' | 'label' | 'variants'>>>();
  for (const { id, label } of models) {
    const match = agyVariant.exec(id);
    const name = label?.match(/^(.+?)\s+\((\w+)\)$/);
    if (!match || !name || name[2].toLowerCase() !== match[2]) continue;
    const [, base, suffix] = match;
    const family = families.get(base) ?? { id: base, label: name[1], variants: {} };
    family.variants[suffix as ReasoningEffort] = id;
    families.set(base, family);
  }
  const byId = new Map<string, ModelChoice>();
  for (const family of families.values()) {
    const { variants } = family;
    if (models.some(m => m.id === family.id)) variants.default = family.id;
    const choice = { ...family, efforts: AGENT_EFFORTS.agy.filter(level => variants[level]) };
    for (const id of Object.values(variants)) byId.set(id, choice);
  }
  return [...new Set(models.map(m => byId.get(m.id) ?? m))];
}

/** The renderer and main process both resolve against the unmodified CLI inventory. */
export function inspectAgentModel(agent: AgentId, raw: AgentDefaults, info?: AgentInfo) {
  const listed = info?.models ?? [];
  const options: ModelChoice[] = agent === 'agy' ? agyModels(listed) : listed;
  const id = raw.model?.trim() ?? '';
  const variant = agent === 'agy' && agyVariant.exec(id);
  const key = id || (agent !== 'agy' ? info?.defaultModel : undefined);
  const selected = options.find(m => m.id === key)
    ?? (variant ? options.find(m => m.variants && m.id === variant[1]) : undefined);
  const variants = selected?.variants;
  const encoded = variant && variants && selected?.id === variant[1] ? variant[2] as ReasoningEffort : undefined;
  const model = encoded ? selected!.id : id;
  const independent = raw.effort && raw.effort !== 'default' ? raw.effort : undefined;
  const requested = independent ?? encoded ?? 'default';
  let efforts: readonly ReasoningEffort[] = AGENT_EFFORTS[agent];
  if (variants) efforts = selected!.efforts!;
  else if (selected?.efforts?.length) efforts = ['default', ...selected.efforts.filter(e => e !== 'default')];
  else if (agent === 'agy' && id) efforts = ['default'];

  let error = validateModelInput(id) ?? undefined;
  if (encoded && independent && independent !== encoded) {
    error = '旧模型等级 ' + encoded + ' 与独立设置 ' + independent + ' 冲突，请重新选择思考等级。';
  } else if (!error && !efforts.includes(requested)) {
    error = requested === 'default' ? '该模型未标明默认等级，请选择思考等级。'
      : agent === 'agy' && !selected ? '未检测到该模型的思考等级，请重新检测或恢复 CLI 默认。'
        : '该模型不支持当前思考等级，请重新选择。';
  }
  const effort = error ? 'default' : requested;
  const wireModel = variants ? variants[effort] : model;
  const args: AgentDefaults = {};
  if (wireModel) args.model = wireModel;
  if (!variants && effort !== 'default') args.effort = effort;
  return { options, model, effort, efforts, error, args };
}

/** Validate before enqueuing and freeze the exact model for every member of a task. */
export function resolveAgentModel(agent: AgentId, raw: AgentDefaults, info?: AgentInfo): AgentDefaults {
  const { error, args } = inspectAgentModel(agent, raw, info);
  if (error) throw new Error(error);
  return args;
}
