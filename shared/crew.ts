import type { AgentId, AgentInfo, Asset, AttachmentRef, Project, Role, Shot, Track, Version } from './desktop.ts';

export function defaultRoleFor(agent: AgentId) {
  return { codex: '制作', claude: '画面', agy: '分镜' }[agent];
}

export function sampleTeam(agents: readonly Pick<AgentInfo, 'id' | 'available'>[]): Role[] {
  const ready = agents.filter(info => info.available).map(info => info.id);
  const lead = ready.includes('codex') ? 'codex' : ready[0] ?? 'codex';
  return [
    { agent: lead, role: '主创' },
    ...ready.filter(id => id !== lead).map(agent => ({ agent, role: defaultRoleFor(agent) })),
  ];
}

export type CrewKind = 'plan' | 'discuss' | 'direct' | 'picture' | 'sound' | 'review' | 'note' | 'decision';
export type CrewStep = {
  id: string;
  kind: CrewKind;
  agent?: AgentId;
  instruction: string;
  revision: number;
  status: 'running' | 'done' | 'error' | 'cancelled' | 'queued' | 'interrupted';
  created: number;
  reply?: string;
  session?: string;
  inputs?: string[];
  version?: Version;
  reviewPath?: string;
  assets?: Asset[];
  tracks?: Track[];
  attachments?: AttachmentRef[];
};

export type CrewDecision = {
  id: string;
  question: string;
  options: string[];
  recommendation: string;
  kind: 'creative' | 'checkpoint' | 'limit';
  target?: 'picture'|'sound'|'both';
};
export type Assignment = {agent: AgentId; instruction: string};
export type CrewPhase = 'plan' | 'discuss' | 'direct' | 'produce' | 'review' | 'publish';
export type Crew = {
  team: Role[];
  agentModels?:Project['agentModels'];
  rect?:NonNullable<Project['marks'][number]['rect']>;
  time?: number;
  end?: number;
  revision: number;
  summary: string;
  phase: CrewPhase;
  /** Current assignments only. Earlier attempts stay in steps for the notebook. */
  batch: string[];
  redo?: 'picture'|'sound'|'both';
  pendingChange?: 'picture'|'sound'|'both';
  feedback?: Partial<Record<'picture'|'sound',string[]>>;
  steps: CrewStep[];
  decision?: CrewDecision;
  decisions?: CrewDecision[];
  failedStep?: string;
  picture?: Assignment;
  sound?: Assignment;
  review?: Assignment;
  discussions?: Assignment[];
  pictureId?: string;
  soundId?: string;
  retries: number;
  stage: Project['stage'];
  tracks: Track[];
  shots: Shot[];
};
export type CrewAction =
  | {type:'note'; text:string; attachments?:AttachmentRef[]}
  | {type:'decide'; decisionId:string; text:string}
  | {type:'retry'; agent?:AgentId};

/** Match the exact same assignment in the notebook and in the desktop process. */
export function blockedSteps(crew:Crew) {
  return crew.steps.filter(s=>(crew.batch.includes(s.id)||s.kind==='note')&&
    (s.status==='error'||s.status==='interrupted'));
}
