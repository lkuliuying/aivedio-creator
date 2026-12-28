/** The renderer only receives relative media references, never filesystem handles. */
export type AgentId = 'codex'|'claude'|'agy';
export type ThemeId = 'studio-slate'|'daylight'|'darkroom';
export type MotionMode = 'system'|'standard'|'reduced';
export type ReasoningEffort = 'default'|'none'|'low'|'medium'|'high'|'xhigh'|'max';
export type AgentDefaults = { model?: string; effort?: ReasoningEffort };
export type AppSettings = {
  theme: ThemeId;
  motion: MotionMode;
  worksRoot: string;
  externalWorks: string[];
  agentDefaults: Partial<Record<AgentId, AgentDefaults>>;
};
export type AgentInfo = {id: AgentId; name: string; available: boolean; version?: string; error?: string};
export type Kind = 'music'|'narration'|'article'|'idea'|'linked'|'video';
export type Role = { agent: AgentId; role: string };
export type TrackKind = 'original'|'voice'|'music'|'ambience'|'effect';
export type Asset = {id:string; name:string; path:string; type:'video'|'audio'|'image'; duration?:number; hasAudio?:boolean};
export type Track = {id:string; assetId:string; kind:TrackKind; gain:number; muted:boolean; start:number};
export type Shot = {id:string; title:string; start:number; end:number; description?:string; image?:string};
export type Version = {id:string; label:string; path:string; jobId?:string; parent?:string; created:number;
  duration?:number; fps?:number; width?:number; height?:number; hasAudio?:boolean; note?:string; poster?:string; shots?:Shot[]; tracks?:Track[]};
export type Mark = {id:string; versionId:string; time:number; text:string; end?:number; rect?:{x:number;y:number;w:number;h:number}};
export type Job = {id:string; type:'chat'|'make'|'export'|'preview'; agent?:AgentId; prompt:string;
  status:'queued'|'running'|'done'|'error'|'cancelled'|'interrupted'|'waiting';
  created:number; message?:string; reply?:string; versionId?:string; output?:string; session?:string; base?:string};
export type Grant = {service:string; category:string};
export type Project = {
  id:string; title:string; kind:Kind; brief:string; created:number; updated:number;
  source?:string; location?:string; missing?:string[]; live?:string; legacy?:boolean;
  assets:Asset[]; tracks:Track[]; versions:Version[]; selected?:string; jobs:Job[]; marks:Mark[];
  team:Role[]; autonomy:'ask'|'key'|'auto'; grants:Grant[];
  position:number; shots:Shot[]; stage:'idea'|'sample'|'film'|'approved';
};
export type ProjectPatch = Partial<Pick<Project,'title'|'brief'|'tracks'|'selected'|'team'|'autonomy'|'grants'|'position'|'marks'|'shots'|'stage'>>;
/** 独立音轨会让播放器静音画面文件。首次叠加时将片中原声转为可独立调节的音轨。 */
export function appendTrack(p:Project, added:Track):Track[] {
  if (p.tracks.length) return [...p.tracks, added];
  const path = p.versions.find(v => v.id === p.selected)?.path;
  const source = p.assets.find(a => a.path === path && a.hasAudio);
  if (!source || added.assetId === source.id) return [added];
  return [{id:crypto.randomUUID(),assetId:source.id,kind:'original',gain:1,muted:false,start:0},added];
}
export type CreateInput = {title:string; kind:Kind; brief?:string; file?:string; copy?:boolean; saveDir?:string};
export type SyncPlan = {files:string[]; conflicts:string[]; backup?:string};
export type TaskInput = {type:'chat'|'make'; prompt:string; agent:AgentId; time?:number; end?:number; versionId?:string; session?:string};
export type OutputOptions = {width?:number; height?:number; fps?:number};
export type LocalSound = {kind:'voice'|'ambience'|'effect';text:string;duration?:number};
export type StudioApi = {
  list():Promise<Project[]>;
  sample():Promise<Project>;
  agents():Promise<AgentInfo[]>;
  settings():Promise<AppSettings>;
  updateSettings(patch:Partial<AppSettings>):Promise<AppSettings>;
  pick(kind:'folder'|'audio'|'media'|'video'):Promise<string|null>;
  pickFolder(title?:string, defaultPath?:string):Promise<string|null>;
  openPath(target:string):Promise<void>;
  create(input:CreateInput):Promise<Project>;
  relink(id:string):Promise<Project>;
  patch(id:string,values:ProjectPatch):Promise<Project>;
  addAsset(id:string):Promise<Project>;
  sound(id:string,cue:LocalSound):Promise<Project>;
  receive(id:string):Promise<boolean>;
  start(id:string,task:TaskInput):Promise<Project>;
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
