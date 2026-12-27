import {
  ACTOR_HEADER, ANNOTATION_ID_PATTERN, MCP_DEFAULT_STATUSES, MCP_INLINE_IMAGE_MAX_BYTES, MCP_TEXT,
} from '../shared/index.ts';
import type {
  Annotation, McpAnnotationInfo, McpAnnotationItem, McpContent, McpMarkFixedResult, McpProjectItem,
  McpStillInfo, McpTool, ProjectDetail, ProjectSummary, StillResult, TimelineData,
} from '../shared/index.ts';
import { buildTaskCard } from '../shared/taskCard.ts';
import { fmtTime2 } from '../shared/time.ts';
import { finite, isObject } from './config.ts';
import { validSegment } from './paths.ts';
import { isStatus } from './validation.ts';

export interface ToolContext {
  baseUrl: string;
  actor: string;
  fetch: typeof fetch;
  signal: AbortSignal;
}

function text(value: string): McpContent {
  return { type: 'text', text: value };
}
function json(value: unknown) {
  return text(JSON.stringify(value, null, 2));
}

function client(ctx: ToolContext) {
  async function request(path: string, body?: unknown) {
    const response = await ctx.fetch(ctx.baseUrl + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { [ACTOR_HEADER]: ctx.actor, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: JSON.stringify(body), signal: ctx.signal,
    }).catch(() => { throw new Error(MCP_TEXT.serverDown(ctx.baseUrl)); });
    if (!response.ok) {
      const data: unknown = await response.json().catch(() => null);
      const error = isObject(data) && data.error;
      if (!isObject(error) || typeof error.code !== 'string' || typeof error.message !== 'string') {
        throw new Error(`工作台地址 ${ctx.baseUrl} 返回了异常响应（HTTP ${response.status}）。这个端口可能被别的程序占用，或者工作台没有在运行。`);
      }
      if (error.code === 'CONFLICT') {
        throw new Error(MCP_TEXT.conflict(isObject(error.details) ? error.details.currentRev : undefined));
      }
      throw new Error(`${error.message}（错误码 ${error.code}）`);
    }
    return response;
  }

  async function api<T>(path: string, body?: unknown): Promise<T> {
    return (await request(path, body)).json() as Promise<T>;
  }
  async function image(url: string, mimeType: string, path: string): Promise<McpContent> {
    const bytes = Buffer.from(await (await request(url)).arrayBuffer());
    if (bytes.length > MCP_INLINE_IMAGE_MAX_BYTES) return text(MCP_TEXT.inlineSkipped(path));
    return { type: 'image', data: bytes.toString('base64'), mimeType };
  }
  return { api, image };
}

function item({ id, time, status, rev, author, text }: Annotation): McpAnnotationItem {
  const chars = [...text];
  return {
    id, time: fmtTime2(time.start) + (time.end === undefined ? '' : ' – ' + fmtTime2(time.end)),
    status, rev, author: author.kind === 'ai' && author.name ? `ai:${author.name}` : author.kind,
    text: chars.length > 60 ? chars.slice(0, 60).join('') + '…' : text,
  };
}

function invalid(field: string): never {
  throw new Error(`请按工具说明提供合法的 ${field} 参数后重试。`);
}

async function execute(tool: McpTool, args: unknown, ctx: ToolContext): Promise<McpContent[]> {
  if (!isObject(args)) invalid('arguments');
  for (const field of tool.inputSchema.required ?? []) if (!Object.hasOwn(args, field)) invalid(field);
  for (const field of Object.keys(args)) {
    if (!Object.hasOwn(tool.inputSchema.properties, field)) {
      throw new Error(`工具不支持 ${field} 参数，请移除后重试。`);
    }
  }
  const { api, image } = client(ctx);
  const projects = '/api/projects';
  if (tool.name === 'studio_list_projects') {
    const summaries = await api<ProjectSummary[]>(projects);
    const list = await Promise.all(summaries.map(async ({ id, title, counts, configError }): Promise<McpProjectItem> => {
      if (configError) return { id, title, counts, configError };
      const { rootDir, config } = await api<ProjectDetail>(projects + '/' + encodeURIComponent(id));
      const livePreviews = config.previews.filter(p => p.type === 'live').map(({ id, label, variants }) => ({
        id, label, variants: variants && { param: variants.param, options: variants.options.map(o => o.value) },
      }));
      return { id, title, rootDir, counts, livePreviews, ...(config.rehearsal && { rehearsal:true }) };
    }));
    return [json(list)];
  }

  const { project, id } = args;
  if (typeof project !== 'string' || !validSegment(project)) invalid('project');
  const base = projects + '/' + encodeURIComponent(project);
  if (tool.name === 'studio_get_rehearsal') {
    const { sheet, related, ...context } = await api<{sheet:string;related:{sheet:string}[]}>(base + '/rehearsal/context');
    const pictures = [sheet, ...related.map(item=>item.sheet)];
    return [json({...context, related:related.map(({sheet,...info})=>info),
      imageOrder:'第一张为 target，之后按 related 顺序。每张从左到右逐行，对应各自 frames。'}),
      ...pictures.map((data):McpContent=>({type:'image',data,mimeType:'image/jpeg'}))];
  }
  if (tool.name === 'studio_deliver_take') {
    return [json(await api(base + '/rehearsal/deliver', args))];
  }
  if (tool.name === 'studio_list_annotations') {
    const { status = MCP_DEFAULT_STATUSES } = args;
    if (!Array.isArray(status) || !status.every(isStatus)) invalid('status');
    if (!status.length) return [json([])];
    const records = await api<Annotation[]>(base + '/annotations?status=' + status.join(','));
    return [json(records.map(item))];
  }
  if (tool.name === 'studio_render_still') {
    const { t, previewId, variant, height, video } = args;
    if (!finite(t) || t < 0) invalid('t');
    if (previewId !== undefined && typeof previewId !== 'string') invalid('previewId');
    if (height !== undefined && (!Number.isInteger(height) || !finite(height) || height < 360 || height > 2160)) {
      invalid('height');
    }
    if (variant !== undefined && (!isObject(variant) || !Object.values(variant).every(v => typeof v === 'string'))) {
      invalid('variant');
    }
    if (video !== undefined && (!isObject(video) || typeof video.path !== 'string' || !finite(video.offset))) {
      invalid('video');
    }
    const still = await api<StillResult>(base + '/stills', { t, previewId, variant, height, video });
    const picture = await image(still.preview?.url ?? still.url, still.preview?.mime ?? 'image/png', still.path);
    const info: McpStillInfo = {
      path: still.path, width: still.width, height: still.height, t: still.t, ms: still.ms, video: still.video,
      inlineIsPreview: !!still.preview && picture.type === 'image',
    };
    return [json(info), picture];
  }

  if (typeof id !== 'string' || !ANNOTATION_ID_PATTERN.test(id)) invalid('id');
  const path = base + '/annotations/' + id;
  if (tool.name === 'studio_mark_fixed') {
    const { rev, note, files, commits } = args;
    if (!finite(rev) || !Number.isSafeInteger(rev) || rev < 1) invalid('rev');
    if (typeof note !== 'string' || !note.trim()) throw new Error('note 不能为空，请用中文说明改动、原因和验证结果。');
    for (const [key, list] of Object.entries({ files, commits })) {
      if (list !== undefined && (!Array.isArray(list) || !list.every(v => typeof v === 'string'))) invalid(key);
    }
    const result = await api<Annotation>(path + '/status', { rev, to: 'fixed', note, files, commits });
    return [json({ id: result.id, status: result.status, rev: result.rev } satisfies McpMarkFixedResult)];
  }

  const [annotation, detail] = await Promise.all([api<Annotation>(path), api<ProjectDetail>(base)]);
  const { duration, fps, previews } = detail.config;
  const timeline = await api<TimelineData>(base + '/timeline').catch(() => ({
    duration, fps, audioSpan: { start: 0, end: duration }, sections: [], cues: [], beats: [], warnings: [],
  }));
  const card = buildTaskCard({ project: detail, timeline, annotation, mode: 'mcp' });
  const { source, shots, status, rev, time } = annotation;
  const preview = previews.find(p => p.id === source.previewId);
  const beforeShotPath = shots.before && detail.rootDir + '/studio/' + shots.before.file;
  const info: McpAnnotationInfo = {
    id, status, rev, time, sourceType: source.type, beforeShotPath,
    previewId: source.previewId, markTime: source.markTime, beforeShotTime: shots.before?.t,
    variant: source.type === 'live' ? source.variant : undefined,
    video: source.type === 'video' ? {
      path: source.path, offset: source.offset ?? (preview?.type === 'video' ? preview.offset ?? 0 : 0),
    } : undefined,
  };
  const content = [text(card), json(info)];
  if (shots.before && beforeShotPath) {
    content.push(await image(base + '/' + shots.before.file, shots.before.mime, beforeShotPath));
  }
  return content;
}

export async function callTool(tool: McpTool, args: unknown, ctx: ToolContext) {
  const deadline = AbortSignal.timeout(tool.name === 'studio_render_still' ? 120_000 : 15_000);
  const signal = AbortSignal.any([ctx.signal, deadline]);
  try {
    const content = await execute(tool, args, { ...ctx, signal });
    signal.throwIfAborted();
    return { content };
  } catch (error) {
    const message = deadline.aborted ? '调用工作台超时，请检查工作台状态后重试。'
      : error instanceof Error ? error.message : '工具调用失败，请检查工作台后重试。';
    return { isError: true, content: [text(message)] };
  }
}
