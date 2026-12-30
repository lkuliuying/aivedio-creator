import { randomUUID } from 'node:crypto';
import { constants, copyFile, lstat, mkdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute } from 'node:path';
import { atomicWrite } from '../server/storage.ts';
import {
  ATTACHMENT_LIMITS,
  EFFORT_LABELS,
  MAX_ATTACHMENTS,
  type AgentId,
  type AttachmentRef,
  type AttachmentType,
  type Project,
  type StagedAttachmentInput,
} from '../shared/desktop.ts';
import { checked } from './library-files.ts';

const AGENT_NAMES: Record<AgentId, string> = {
  codex: 'Codex',
  claude: 'Claude Code',
  agy: 'Antigravity',
};

const STAGE_LABELS: Record<Project['stage'], string> = {
  idea: '构思',
  sample: '样片',
  film: '成片',
  approved: '已定稿',
};

const STATUS_LABELS: Record<Project['jobs'][number]['status'], string> = {
  queued: '排队中',
  running: '进行中',
  done: '已完成',
  error: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
  waiting: '等待确认',
};

const TYPE_SPECS: Record<AttachmentType, { exts: ReadonlySet<string>; maxBytes: number; label: string }> = {
  image: { exts: new Set(ATTACHMENT_LIMITS.image.exts), maxBytes: ATTACHMENT_LIMITS.image.maxBytes, label: ATTACHMENT_LIMITS.image.label },
  audio: { exts: new Set(ATTACHMENT_LIMITS.audio.exts), maxBytes: ATTACHMENT_LIMITS.audio.maxBytes, label: ATTACHMENT_LIMITS.audio.label },
  video: { exts: new Set(ATTACHMENT_LIMITS.video.exts), maxBytes: ATTACHMENT_LIMITS.video.maxBytes, label: ATTACHMENT_LIMITS.video.label },
  text: { exts: new Set(ATTACHMENT_LIMITS.text.exts), maxBytes: ATTACHMENT_LIMITS.text.maxBytes, label: ATTACHMENT_LIMITS.text.label },
};

const MIME_EXT_FALLBACK: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const ATTACHMENT_REL_RE = /^discussions\/attachments\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[a-z0-9]{1,8}$/i;

export const ATTACHMENT_FILTERS = [
  {
    name: '支持的参考附件',
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'mp3', 'wav', 'flac', 'm4a', 'mp4', 'mov', 'webm', 'txt', 'md', 'json', 'srt', 'lrc', 'vtt', 'csv'],
  },
  { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'] },
  { name: '音视频', extensions: ['mp3', 'wav', 'flac', 'm4a', 'mp4', 'mov', 'webm'] },
  { name: '文本与字幕', extensions: ['txt', 'md', 'json', 'srt', 'lrc', 'vtt', 'csv'] },
];

export type CopiedAttachmentInfo = { name: string; relPath: string; type: AttachmentType };

function cleanDisplayName(rawName: string, fallbackExt: string): string {
  const base = basename(String(rawName || '')).replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_').trim();
  const safe = base.slice(0, 120).trim();
  return safe || ('attachment' + fallbackExt);
}

/** Validate and classify a filename (with safe MIME fallback when extensionless). */
export function classifyAttachment(filename: string, mime?: string): {
  type: AttachmentType;
  ext: string;
  maxBytes: number;
  label: string;
} {
  let ext = extname(filename || '').toLowerCase();
  if (!ext && mime) {
    ext = MIME_EXT_FALLBACK[mime.split(';')[0].trim().toLowerCase()] ?? '';
  }
  for (const [type, spec] of Object.entries(TYPE_SPECS) as [AttachmentType, (typeof TYPE_SPECS)[AttachmentType]][]) {
    if (spec.exts.has(ext)) {
      return { type, ext, maxBytes: spec.maxBytes, label: spec.label };
    }
  }
  throw new Error(`不支持的附件格式：${ext || filename || '未知文件'}`);
}

function assertSize(size: number, type: AttachmentType, maxBytes: number, label: string) {
  if (!Number.isFinite(size) || size < 0) throw new Error('附件大小无效');
  if (type !== 'text' && size === 0) throw new Error(`${label}附件为空文件`);
  if (size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`${label}附件超过大小上限（最大 ${mb} MB）`);
  }
}

export async function importAttachmentFromFile(projectDir: string, sourceFile: string): Promise<AttachmentRef> {
  if (typeof sourceFile !== 'string' || !isAbsolute(sourceFile)) throw new Error('请选择有效的本机文件');
  const info = await lstat(sourceFile);
  if (!info.isFile()) throw new Error('附件必须是普通文件，不支持文件夹或符号链接');
  const { type, ext, maxBytes, label } = classifyAttachment(sourceFile);
  assertSize(info.size, type, maxBytes, label);
  const id = randomUUID();
  const rel = `discussions/attachments/${id}${ext}`;
  const dest = await checked(projectDir, rel);
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(sourceFile, dest, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  return {
    id,
    name: cleanDisplayName(basename(sourceFile), ext),
    path: rel,
    type,
    size: info.size,
  };
}

export async function stageAttachmentFromBytes(projectDir: string, input: StagedAttachmentInput): Promise<AttachmentRef> {
  if (!input || typeof input !== 'object') throw new Error('附件参数无效');
  const data = input.data instanceof Uint8Array
    ? input.data
    : ArrayBuffer.isView(input.data)
      ? new Uint8Array((input.data as ArrayBufferView).buffer, (input.data as ArrayBufferView).byteOffset, (input.data as ArrayBufferView).byteLength)
      : null;
  if (!data) throw new Error('附件数据格式无效');
  const mime = typeof input.mime === 'string' ? input.mime.slice(0, 100) : undefined;
  const { type, ext, maxBytes, label } = classifyAttachment(input.name, mime);
  assertSize(data.byteLength, type, maxBytes, label);
  const id = randomUUID();
  const rel = `discussions/attachments/${id}${ext}`;
  const dest = await checked(projectDir, rel);
  await mkdir(dirname(dest), { recursive: true });
  await atomicWrite(dest, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  return {
    id,
    name: cleanDisplayName(input.name, ext),
    path: rel,
    type,
    size: data.byteLength,
    ...(mime ? { mime } : {}),
  };
}

export async function filterValidAttachments(
  projectDir: string,
  refs?: AttachmentRef[],
): Promise<{ valid: AttachmentRef[]; missing: string[] }> {
  if (!Array.isArray(refs) || !refs.length) return { valid: [], missing: [] };
  const valid: AttachmentRef[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const ref of refs.slice(0, MAX_ATTACHMENTS)) {
    const labelName = typeof ref?.name === 'string' && ref.name.trim() ? ref.name.trim() : String(ref?.path ?? '未知附件');
    if (!ref || typeof ref !== 'object' || typeof ref.path !== 'string' || !ATTACHMENT_REL_RE.test(ref.path)) {
      missing.push(labelName);
      continue;
    }
    if (seen.has(ref.path)) continue;
    seen.add(ref.path);
    try {
      const full = await checked(projectDir, ref.path);
      const info = await lstat(full);
      if (!info.isFile()) { missing.push(labelName); continue; }
      const { type, ext, maxBytes, label } = classifyAttachment(ref.path);
      assertSize(info.size, type, maxBytes, label);
      const fileId = basename(ref.path, extname(ref.path));
      valid.push({
        id: typeof ref.id === 'string' && ref.id.trim() ? ref.id.slice(0, 64) : fileId,
        name: cleanDisplayName(typeof ref.name === 'string' ? ref.name : basename(ref.path), ext),
        path: ref.path,
        type,
        size: info.size,
        ...(typeof ref.mime === 'string' && ref.mime ? { mime: ref.mime.slice(0, 100) } : {}),
      });
    } catch {
      missing.push(labelName);
    }
  }
  for (const ref of refs.slice(MAX_ATTACHMENTS)) {
    const labelName = typeof ref?.name === 'string' && ref.name.trim() ? ref.name.trim() : String(ref?.path ?? '超出数量上限的附件');
    missing.push(labelName);
  }
  return { valid, missing };
}

export async function validateAttachmentRefs(projectDir: string, refs?: AttachmentRef[]): Promise<AttachmentRef[]> {
  if (!refs?.length) return [];
  if (!Array.isArray(refs) || refs.length > MAX_ATTACHMENTS) {
    throw new Error(`单条消息最多附带 ${MAX_ATTACHMENTS} 个附件`);
  }
  const clean: AttachmentRef[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object' || typeof ref.path !== 'string' || !ATTACHMENT_REL_RE.test(ref.path)) {
      throw new Error('附件路径无效或越界');
    }
    if (seen.has(ref.path)) continue;
    seen.add(ref.path);
    const full = await checked(projectDir, ref.path);
    const info = await lstat(full).catch(() => undefined);
    if (!info?.isFile()) throw new Error(`找不到附件文件：${typeof ref.name === 'string' ? ref.name : ref.path}`);
    const { type, ext, maxBytes, label } = classifyAttachment(ref.path);
    assertSize(info.size, type, maxBytes, label);
    const fileId = basename(ref.path, extname(ref.path));
    clean.push({
      id: typeof ref.id === 'string' && ref.id.trim() ? ref.id.slice(0, 64) : fileId,
      name: cleanDisplayName(typeof ref.name === 'string' ? ref.name : basename(ref.path), ext),
      path: ref.path,
      type,
      size: info.size,
      ...(typeof ref.mime === 'string' && ref.mime ? { mime: ref.mime.slice(0, 100) } : {}),
    });
  }
  return clean;
}

export async function copyAttachmentsToWorkDir(
  projectDir: string,
  targetRelDir: string,
  promptRelPrefix: string,
  refs: AttachmentRef[],
): Promise<{ items: CopiedAttachmentInfo[]; imageAbsPaths: string[] }> {
  const valid = await validateAttachmentRefs(projectDir, refs);
  const items: CopiedAttachmentInfo[] = [];
  const imageAbsPaths: string[] = [];
  const normalizedTarget = targetRelDir.replace(/^\/+|\/+$/g, '');
  const normalizedPrefix = promptRelPrefix.replace(/^\/+|\/+$/g, '');
  const destDir = await checked(projectDir, normalizedTarget);
  await mkdir(destDir, { recursive: true });
  for (const ref of valid) {
    const src = await checked(projectDir, ref.path);
    const fileName = basename(ref.path);
    const dest = await checked(projectDir, normalizedTarget + '/' + fileName);
    const srcInfo = await stat(src);
    if (!srcInfo.isFile()) continue;
    await copyFile(src, dest, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    const relPath = normalizedPrefix + '/' + fileName;
    items.push({ name: ref.name, relPath, type: ref.type });
    if (ref.type === 'image') imageAbsPaths.push(dest);
  }
  return { items, imageAbsPaths };
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatStamp(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false });
}

export function formatChatMarkdown(project: Project): string {
  const lines: string[] = [
    `# ${project.title} · 对话与制作记录`,
    '',
    `- **导出时间**：${formatStamp(Date.now())}`,
    `- **当前阶段**：${STAGE_LABELS[project.stage] ?? project.stage}`,
    ...(project.location ? [`- **作品目录**：\`${project.location}\``] : []),
    '',
  ];
  if (project.brief.trim()) {
    lines.push('## 创作简报', '', project.brief.trim(), '');
  }
  const jobs = project.jobs.filter(j => j.agent).sort((a, b) => a.created - b.created);
  lines.push(`## 记录（共 ${jobs.length} 条）`, '');
  if (!jobs.length) {
    lines.push('暂无 Agent 对话或交办记录。', '');
    return lines.join('\n');
  }
  jobs.forEach((job, index) => {
    const member = job.agent ? AGENT_NAMES[job.agent] : '系统';
    const mode = job.crew ? '剧组协作' : job.type === 'chat' ? '讨论' : '交办';
    const status = STATUS_LABELS[job.status] ?? job.status;
    lines.push(`### ${index + 1}. ${member} · ${mode}（${status}）`, '');
    lines.push(`- **时间**：${formatStamp(job.created)}`);
    if (job.model || job.effort) {
      const parts = [
        job.model ? `模型 \`${job.model}\`` : '',
        job.effort ? `思考强度 ${EFFORT_LABELS[job.effort] ?? job.effort}` : '',
      ].filter(Boolean);
      lines.push(`- **参数**：${parts.join(' · ')}`);
    }
    if (job.attachments?.length) {
      lines.push(`- **附件**：${job.attachments.map(a => `${a.name}（${TYPE_SPECS[a.type]?.label ?? a.type}，${formatSize(a.size)}）`).join('、')}`);
    }
    const version = project.versions.find(v => v.id === job.versionId || v.jobId === job.id);
    if (version) {
      lines.push(`- **交回版本**：${version.label}`);
    }
    lines.push('', '**导演要求**', '', job.prompt.trim(), '');
    const reply = (job.reply || job.message || '').trim();
    if (reply && !job.crew) {
      lines.push(`**${member} 回复**`, '', reply, '');
    }
    if (job.crew) {
      lines.push('**主创简报**', '', job.crew.summary, '');
      const labels = {plan:'方案',direct:'分工',discuss:'讨论',picture:'画面',sound:'声音',review:'审片',decision:'导演拍板',note:'导演插话'};
      lines.push('#### 剧组讨论', '');
      for (const s of job.crew.steps) {
        lines.push(`**${labels[s.kind]} · 修订 ${s.revision} · ${s.agent ? AGENT_NAMES[s.agent] : '导演'} · ${STATUS_LABELS[s.status]}**`, '', s.instruction, '');
        if (s.attachments?.length) lines.push(s.attachments.map(a => a.name).join('、'), '');
        if (s.reply) lines.push(s.reply, '');
      }
      const d = job.crew.decision;
      if (d) lines.push('**待拍板**', '', d.question, ...d.options.map(o => '- ' + o), '', d.recommendation, '');
    }
    lines.push('---', '');
  });
  return lines.join('\n');
}
