import type {Crew, CrewAction} from './crew.ts';
import type { ShortcutOverrides } from './shortcuts.ts';

/** The renderer only receives relative media references, never filesystem handles. */
export type AgentId = 'codex'|'claude'|'agy';
export type ThemeId = 'studio-slate'|'daylight'|'darkroom';
export type MotionMode = 'system'|'standard'|'reduced';
export type ReasoningEffort = 'default'|'none'|'low'|'medium'|'high'|'xhigh'|'max'|'ultra'|'persistent';
export type AttachmentType = 'image'|'audio'|'video'|'text';
export type AttachmentRef = {
  id: string;
  name: string;
  path: string;
  type: AttachmentType;
  size: number;
  mime?: string;
};
export type StagedAttachmentInput = { name: string; mime?: string; data: Uint8Array };
export type AgentModelOption = {
  id: string;
  label?: string;
  isDefault?: boolean;
  efforts?: ReasoningEffort[];
};
export type AgentDefaults = { model?: string; effort?: ReasoningEffort };
export type CodexQuotaPolicy = 'subscription' | 'ask' | 'allow';
export const DEFAULT_CODEX_QUOTA_POLICY: CodexQuotaPolicy = 'allow';
export function isCodexQuotaPolicy(value: unknown): value is CodexQuotaPolicy {
  return value === 'subscription' || value === 'ask' || value === 'allow';
}
export type AppSettings = {
  codexQuotaPolicy: CodexQuotaPolicy;
  shortcuts?: ShortcutOverrides;
  theme: ThemeId;
  motion: MotionMode;
  worksRoot: string;
  externalWorks: string[];
  categories: string[];
  agentDefaults: Partial<Record<AgentId, AgentDefaults>>;
};
export const MODEL_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,99}$/;
export const MAX_ATTACHMENTS = 6;
export const ATTACHMENT_LIMITS: Record<AttachmentType, { exts: readonly string[]; maxBytes: number; label: string }> = {
  image: { exts: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp'], maxBytes: 20 * 1024 * 1024, label: '图片' },
  audio: { exts: ['.mp3', '.wav', '.flac', '.m4a'], maxBytes: 100 * 1024 * 1024, label: '音频' },
  video: { exts: ['.mp4', '.mov', '.webm'], maxBytes: 100 * 1024 * 1024, label: '视频' },
  text: { exts: ['.txt', '.md', '.json', '.srt', '.lrc', '.vtt', '.csv'], maxBytes: 5 * 1024 * 1024, label: '文本' },
};
export const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  default: 'CLI 默认',
  none: '关闭思考',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
  ultra: '超强',
  persistent: '持久',
};
export const AGENT_EFFORTS: Record<AgentId, readonly ReasoningEffort[]> = {
  codex: ['default', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
  claude: ['default', 'low', 'medium', 'high', 'xhigh', 'max'],
  agy: ['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max'],
};
export const AGENT_MODEL_PRESETS: Record<AgentId, readonly AgentModelOption[]> = {
  codex: [],
  claude: [],
  agy: [],
};
export type AgentInfo = {
  id: AgentId;
  name: string;
  available: boolean;
  version?: string;
  error?: string;
  models?: AgentModelOption[];
  defaultModel?: string;
};
export type Kind = 'music'|'narration'|'article'|'idea'|'linked'|'video';
export type LyricFormat = 'lrc' | 'srt' | 'vtt' | 'ass' | 'txt';
export type LyricLine = { start?: number; end?: number; text: string; sub?: string };
export type LyricsMeta = { title?: string; artist?: string; album?: string; offsetMs?: number };
export type LyricsData = {
  name: string; path: string; format: LyricFormat; timed: boolean; lines: LyricLine[]; meta?: LyricsMeta;
};
export type LyricsPreview = Pick<LyricsData, 'path' | 'name' | 'format' | 'timed'> & {
  lineCount: number; titleHint?: string;
};
export type Role = { agent: AgentId; role: string };
export type TrackKind = 'original'|'voice'|'music'|'ambience'|'effect';
export type Asset = {id:string; name:string; path:string; type:'video'|'audio'|'image'; duration?:number; hasAudio?:boolean};
export type Track = {id:string; assetId:string; kind:TrackKind; gain:number; muted:boolean; start:number};
export type Shot = {id:string; title:string; start:number; end:number; description?:string; image?:string;
  scale?:string; composition?:string; camera?:string; sound?:string};
export type VersionReviewStatus = 'pending' | 'reviewed' | 'rejected';
export type Version = {id:string; label:string; path:string; jobId?:string; parent?:string; created:number;
  reviewStatus?:VersionReviewStatus; reviewedAt?:number;
  duration?:number; fps?:number; width?:number; height?:number; hasAudio?:boolean; note?:string; poster?:string; shots?:Shot[]; tracks?:Track[]};
export function isVersionPending(version: Version, selectedCreated: number): boolean {
  if (version.reviewStatus !== undefined) return version.reviewStatus === 'pending';
  return Boolean(version.jobId && version.created > selectedCreated);
}
export type ApprovedSnapshot = {
  versionId: string;
  versionLabel: string;
  tracks: Track[];
  shots: Shot[];
  approvedAt: number;
};
export type Mark = {id:string; versionId:string; time:number; text:string; end?:number; rect?:{x:number;y:number;w:number;h:number}};
export type JobScope = {
  time?: number;
  end?: number;
  rect?: Mark['rect'];
};
export type Proposal = {
  route:'crew'|'single'|'parallel';
  status:'pending'|'approved'|'superseded';
  revision:number;
  previousId?:string;
  /** The lead who assessed an amendment. The original proposal author remains job.agent. */
  reviewer?:AgentId;
  productionId?:string;
  assignedTo?:AgentId|'crew';
  relatedCrewId?:string;
  time?:number;
  end?:number;
  rect?:Mark['rect'];
};
export type Job = {id:string; type:'chat'|'make'|'export'|'preview'; agent?:AgentId; prompt:string;
  scope?: JobScope;
  crew?: Crew;
  proposal?:Proposal;
  approvedProposalId?:string;
  dispatchId?: string;
  status:'queued'|'running'|'done'|'error'|'cancelled'|'interrupted'|'waiting';
  created:number; message?:string; reply?:string; versionId?:string; output?:string; session?:string; base?:string;
  model?:string; effort?:ReasoningEffort; attachments?:AttachmentRef[]};
export type Grant = {service:string; category:string};
export type Project = {
  readonly approvedSnapshot?: ApprovedSnapshot;
  sample?:'mist';
  workMode?:'discuss'|'make';
  agentModels?:AppSettings['agentDefaults'];
  id:string; title:string; kind:Kind; brief:string; created:number; updated:number;
  category?:string;
  pinned?:boolean;
  /** 仅由作品库根据实际目录派生，不写入 project.json。 */
  external?:boolean;
  source?:string; location?:string; missing?:string[]; live?:string; legacy?:boolean;
  lyrics?:LyricsData;
  assets:Asset[]; tracks:Track[]; versions:Version[]; selected?:string; jobs:Job[]; marks:Mark[];
  team:Role[]; autonomy:'ask'|'key'|'auto'; grants:Grant[];
  position:number; shots:Shot[]; stage:'idea'|'sample'|'film'|'approved';
};
export type ProjectPatch = Partial<Pick<Project,'title'|'brief'|'category'|'pinned'|'tracks'|'selected'|'team'|'autonomy'|'grants'|'position'|'marks'|'shots'|'stage'|'workMode'|'agentModels'>>;
/** 独立音轨会让播放器静音画面文件。首次叠加时将片中原声转为可独立调节的音轨。 */
export function appendTrack(p:Project, added:Track):Track[] {
  if (p.tracks.length) return [...p.tracks, added];
  const path = p.versions.find(v => v.id === p.selected)?.path;
  const source = p.assets.find(a => a.path === path && a.hasAudio);
  if (!source || added.assetId === source.id) return [added];
  return [{id:crypto.randomUUID(),assetId:source.id,kind:'original',gain:1,muted:false,start:0},added];
}
export type CreateInput = {title:string; kind:Kind; brief?:string; category?:string; file?:string; lyricsFile?:string; copy?:boolean; saveDir?:string};
export type RemoveProjectMode = 'trash' | 'unlink';
export type SyncPlan = {files:string[]; conflicts:string[]; backup?:string};
export type TaskInput = {
  mode?:'crew';
  discussion?:Proposal['route'];
  proposalId?:string;
  proposedMaker?:Proposal['assignedTo'];
  rect?:Mark['rect'];
  dispatchId?:string;
  type:'chat'|'make'; prompt:string; agent:AgentId;
  time?:number; end?:number; versionId?:string; session?:string;
  model?:string; effort?:ReasoningEffort; attachments?:AttachmentRef[];
};
export type OutputOptions = {width?:number; height?:number; fps?:number};
export type LocalSound = {kind:'voice'|'ambience'|'effect';text:string;duration?:number};
export type StudioApi = {
  list():Promise<Project[]>;
  sample(shotId?:string):Promise<Project>;
  agents():Promise<AgentInfo[]>;
  settings():Promise<AppSettings>;
  updateSettings(patch:Partial<AppSettings>):Promise<AppSettings>;
  createCategory(name:string):Promise<AppSettings>;
  renameCategory(from:string,to:string):Promise<AppSettings>;
  deleteCategory(name:string):Promise<AppSettings>;
  pick(kind:'folder'|'audio'|'media'|'video'):Promise<string|null>;
  pickLyrics():Promise<LyricsPreview|null>;
  setLyrics(id:string):Promise<Project|null>;
  clearLyrics(id:string):Promise<Project>;
  pickFolder(title?:string, defaultPath?:string):Promise<string|null>;
  pickAttachments(id:string):Promise<AttachmentRef[]>;
  stageAttachment(id:string, input:StagedAttachmentInput):Promise<AttachmentRef>;
  checkAttachments(id:string, refs:AttachmentRef[]):Promise<{valid:AttachmentRef[]; missing:string[]}>;
  exportChat(id:string):Promise<boolean>;
  openPath(target:string):Promise<void>;
  create(input:CreateInput):Promise<Project>;
  remove(id:string,mode?:RemoveProjectMode):Promise<void>;
  relink(id:string):Promise<Project>;
  patch(id:string,values:ProjectPatch):Promise<Project>;
  reviewVersions(id:string,versionIds:string[],status:VersionReviewStatus):Promise<Project>;
  updateVersionTracks(id:string,versionId:string,tracks:Track[]):Promise<Project>;
  restoreApproved(id:string):Promise<Project>;
  addAsset(id:string, targetVersionId?:string, targetRole?:'master'|'candidate'):Promise<Project>;
  sound(id:string,cue:LocalSound):Promise<Project>;
  receive(id:string):Promise<boolean>;
  start(id:string,task:TaskInput):Promise<Project>;
  approve(id:string,jobId:string,assignee?:AgentId|'crew',text?:string):Promise<Project>;
  crew(id:string,jobId:string,action:CrewAction):Promise<Project>;
  cancel(id:string,jobId:string):Promise<void>;
  exportFilm(id:string,options?:OutputOptions):Promise<boolean>;
  preview(id:string):Promise<void>;
  sync(id:string,versionId:string,apply:boolean):Promise<SyncPlan>;
  restore(id:string):Promise<void>;
  legacy(id:string):Promise<void>;
  reveal(id:string,jobId?:string):Promise<void>;
  media(id:string,ref:string):string;
  onChange(callback:(projectId?:string,focus?:boolean,jobId?:string)=>void):()=>void;
};
declare global {interface Window {studio?: StudioApi}}
