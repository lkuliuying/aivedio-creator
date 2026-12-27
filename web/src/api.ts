// 前端访问后端的唯一入口。类型全部来自 shared/ 契约。
// 所有写请求自动带 X-Studio-Actor: user（契约 api.ts）。
import type { Annotation, AnnotationCreateInput, AnnotationEditInput, AnnotationStatusInput, ShotRef, ShotSlot } from '../../shared/annotation.ts';
import type { ApiError, ProjectDetail, ProjectSummary, StillRequest, StillResult } from '../../shared/api.ts';
import type { StudioEvent } from '../../shared/events.ts';
import type { TimelineData } from '../../shared/timeline.ts';

export class ApiRequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;
  constructor(status: number, body: ApiError | null, fallback: string) {
    super(body?.error.message ?? fallback);
    this.code = body?.error.code ?? 'INTERNAL';
    this.status = status;
    this.details = body?.error.details;
  }
}

async function request<T>(method: string, path: string, body?: BodyInit, contentType?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['X-Studio-Actor'] = 'user';
  if (contentType) headers['Content-Type'] = contentType;
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body, cache: 'no-store' });
  } catch {
    throw new ApiRequestError(0, null, '连不上后端。请确认后端已经启动（npm run server）。');
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(res.status, err, `请求失败（${res.status}）`);
  }
  return (await res.json()) as T;
}

const json = (v: unknown) => JSON.stringify(v);
const enc = encodeURIComponent;
const P = (id: string) => `/api/projects/${enc(id)}`;

export const api = {
  projects: () => request<ProjectSummary[]>('GET', '/api/projects'),
  project: (id: string) => request<ProjectDetail>('GET', P(id)),
  timeline: (id: string) => request<TimelineData>('GET', `${P(id)}/timeline`),

  annotations: (id: string) => request<Annotation[]>('GET', `${P(id)}/annotations`),
  annotation: (id: string, aid: string) => request<Annotation>('GET', `${P(id)}/annotations/${enc(aid)}`),
  createAnnotation: (id: string, input: AnnotationCreateInput) =>
    request<Annotation>('POST', `${P(id)}/annotations`, json(input), 'application/json'),
  editAnnotation: (id: string, aid: string, input: AnnotationEditInput) =>
    request<Annotation>('PATCH', `${P(id)}/annotations/${enc(aid)}`, json(input), 'application/json'),
  /** 后端无头浏览器渲染一张高清静帧（契约 v0.5），可能要几十秒 */
  renderStill: (id: string, input: StillRequest) =>
    request<StillResult>('POST', `${P(id)}/stills`, json(input), 'application/json'),
  setStatus: (id: string, aid: string, input: AnnotationStatusInput) =>
    request<Annotation>('POST', `${P(id)}/annotations/${enc(aid)}/status`, json(input), 'application/json'),
  uploadShot: (id: string, aid: string, slot: ShotSlot, shot: { blob: Blob; width: number; height: number; t: number }) =>
    request<{ annotation: Annotation; shot: ShotRef }>(
      'PUT',
      `${P(id)}/annotations/${enc(aid)}/shots/${slot}?t=${shot.t}&w=${shot.width}&h=${shot.height}`,
      shot.blob,
      shot.blob.type,
    ),
};

/** 截图地址。加 rev 参数，保证截图更新后浏览器不显示旧图。 */
export function shotUrl(projectId: string, file: string, rev: number): string {
  return `${P(projectId)}/shots/${enc(file.replace(/^shots\//, ''))}?v=${rev}`;
}

/**
 * 订阅某个作品的变化推送。连接建立（含断线重连）时调用 onOpen，调用方应重新拉取批注列表。
 * 返回取消订阅的函数。
 */
/**
 * 订阅变化推送。projectId 为 null 时接收所有作品的事件（不会触发后端监听作品文件）；
 * 指定作品时后端开始监听这个作品的文件（契约 events.ts）。
 */
export function subscribeEvents(
  projectId: string | null,
  handlers: { onEvent: (e: StudioEvent) => void; onOpen?: () => void; onError?: () => void },
): () => void {
  const es = new EventSource(projectId ? `/api/events?project=${enc(projectId)}` : '/api/events');
  const types: StudioEvent['type'][] = [
    'hello', 'annotation.changed', 'project.files_changed', 'project.config_changed', 'project.git_changed', 'rehearsal.delivered',
  ];
  for (const type of types) {
    es.addEventListener(type, (ev) => {
      try {
        handlers.onEvent(JSON.parse((ev as MessageEvent).data) as StudioEvent);
      } catch {
        /* 忽略格式不对的消息 */
      }
    });
  }
  es.onopen = () => handlers.onOpen?.();
  es.onerror = () => handlers.onError?.();
  return () => es.close();
}
