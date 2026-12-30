import {
  isVersionPending, type AgentId, type Job, type Kind, type LyricsData, type LyricsPreview,
  type Project, type ProjectPatch, type Track, type TrackKind, type Version,
} from '../../../shared/desktop.ts';

export const kinds: Record<Kind, string> = {
  music: '歌曲 MV', narration: '已有旁白', article: '文章改编', idea: '一句灵感', linked: '已有工程', video: '视频',
};
export const agents: Record<AgentId, string> = {
  codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity',
};
export const tracks: Record<TrackKind, string> = {
  original: '原声', voice: '配音', music: '配乐', ambience: '环境音', effect: '动作音效',
};
export function balanceTracks(input: Track[]):Track[] {
  const voice = input.some(t => t.kind === 'voice' && !t.muted && t.gain > 0);
  const levels = {original:voice ? .48 : .9,voice:1,music:voice ? .22 : .65,ambience:.2,effect:.48};
  return input.map(t => t.muted || !t.gain ? t : {...t,gain:levels[t.kind]});
}
export const stages: Record<Project['stage'], string> = {
  idea: '创意', sample: '样片', film: '全片', approved: '已定稿',
};
export const running = (job: Job) => ['queued', 'running'].includes(job.status);
export const selected = (p: Project) => p.versions.find(v => v.id === p.selected);
export function linked(p: Project) {
  if (!p.source) return false;
  const normalize = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  const source = normalize(p.source);
  return p.location ? source !== normalize(p.location) + '/source' : !source.endsWith('/' + p.id.toLowerCase() + '/source');
}
export const basename = (path: string) => path.split(/[/\\]/).pop() || path;
export function lyricsSummary(lyrics: LyricsData | LyricsPreview) {
  const count = 'lineCount' in lyrics ? lyrics.lineCount : lyrics.lines.length;
  return `${count} 句 · ${lyrics.timed ? '带时间轴' : '纯文本'} · ${lyrics.format.toUpperCase()}`;
}
export const stamp = (version: Version) =>
  [version.width && version.height ? version.width + ' × ' + version.height : '',
    version.fps ? Number(version.fps.toFixed(2)) + ' fps' : '',
    version.duration ? version.duration.toFixed(1) + ' 秒' : ''].filter(Boolean).join('   ·   ');

export type Run = <T>(task: () => Promise<T>, message?: string) => Promise<T | undefined>;
export type Common = {
  project: Project;
  patch: (values: ProjectPatch) => Promise<Project | undefined>;
  update: (task: () => Promise<Project | null>) => Promise<Project | undefined>;
  run: Run;
};
export function sessionFor(p: Project, agent:AgentId) {
  return p.jobs.findLast(j => j.agent === agent && j.type === 'chat' && !!j.session)?.session;
}
export function mergeProjects(previous:Project[] | undefined, incoming: Project[]) {
  const fresh = new Map(incoming.map(p => [p.id,p]));
  for (const item of previous ?? []) {
    const remote = fresh.get(item.id);
    if (!remote || item.updated > remote.updated) fresh.set(item.id,item);
  }
  return [...fresh.values()];
}
/** The full library owns membership, even if a newer local save raced the read. */
export function reconcileProjects(previous: Project[] | undefined, incoming: Project[]): Project[] {
  const local = new Map(previous?.map(p => [p.id, p]));
  return incoming.map(remote => {
    const saved = local.get(remote.id);
    return saved && saved.updated > remote.updated ? saved : remote;
  });
}
export function removeProject(previous: Project[] | undefined, id: string): Project[] {
  return (previous ?? []).filter(p => p.id !== id);
}
export const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
export const jobLabel = (job: Job) => job.type === 'export' ? '成片导出' : job.type === 'preview' ? '生成预览'
  : job.proposal?.reviewer ? agents[job.proposal.reviewer] + ' · 评估修改'
  : (job.agent ? agents[job.agent] : '团队') + (job.crew ? ' · 剧组协作' : job.dispatchId ? ' · 并行比稿' : job.type === 'chat' ? ' · 讨论' : ' · 制作');

export const states: Record<Job['status'], string> = {
  queued: '排队中', running: '进行中', done: '已完成', cancelled: '已取消', interrupted: '已中断',
  error: '未完成', waiting: '待确认',
};
export function currentShot(p: Project, version: Version | undefined, time: number) {
  const shots = version && version.id !== p.selected ? version.shots ?? [] : p.shots;
  const index = shots.findIndex((shot, i) => shot.start <= time && (shot.end > time || (i === shots.length - 1 && shot.end === time)));
  return { shots, index, shot: shots[index] };
}
export function adopt(version: Version, position: number): ProjectPatch {
  const seconds = Math.min(position, version.duration ?? Infinity);
  return { selected: version.id, position: seconds, ...(version.shots && { shots: version.shots }),
    ...(version.tracks && {tracks:version.tracks}) };
}

export type VersionDisplayStatus = {
  kind: 'approved' | 'adopted' | 'rejected' | 'pending' | 'reviewed';
  label: string;
  tone?: 'master' | 'rejected' | 'preview';
};

export function versionStatusInfo(project: Project, version: Version): VersionDisplayStatus {
  if (version.id === project.selected) {
    return project.stage === 'approved'
      ? { kind: 'approved', label: '已定稿', tone: 'master' }
      : { kind: 'adopted', label: '已采用', tone: 'master' };
  }
  if (version.reviewStatus === 'rejected') {
    return { kind: 'rejected', label: '已退回', tone: 'rejected' };
  }
  const masterCreated = selected(project)?.created ?? 0;
  if (isVersionPending(version, masterCreated)) {
    return { kind: 'pending', label: '待审', tone: 'preview' };
  }
  return { kind: 'reviewed', label: '已阅' };
}

export type ExportNotice = { tone: 'info' | 'warn'; text: string };

/** Match FFmpeg scale=force_original_aspect_ratio=decrease:force_divisible_by=2 + pad math. */
export function exportTransformNotices(version: Version | undefined, size: string): ExportNotice[] {
  if (!version?.width || !version?.height || !size) return [];
  const [targetW, targetH] = size.split('x').map(Number);
  if (!Number.isFinite(targetW) || !Number.isFinite(targetH) || targetW <= 0 || targetH <= 0) return [];
  const notices: ExportNotice[] = [];
  const scale = Math.min(targetW / version.width, targetH / version.height);
  const scaledW = Math.min(targetW, Math.max(2, Math.round((version.width * scale) / 2) * 2));
  const scaledH = Math.min(targetH, Math.max(2, Math.round((version.height * scale) / 2) * 2));
  if (scaledW > version.width || scaledH > version.height) {
    notices.push({
      tone: 'info',
      text: `当前版本为 ${version.width} × ${version.height}，导出 ${targetW} × ${targetH} 将进行像素放大转码，不会重新绘制高分辨率源码。`,
    });
  }
  if (scaledW < targetW || scaledH < targetH) {
    notices.push({
      tone: 'warn',
      text: '目标画幅比例与当前版本不同，将按等比缩放并补黑边输出（不包含画面重构图）。',
    });
  }
  return notices;
}
