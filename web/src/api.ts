// 前端访问后端的唯一入口。类型全部来自 shared/ 契约。
import type { ApiError, ProjectDetail, ProjectSummary } from '../../shared/api.ts';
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

async function getJson<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { cache: 'no-store' });
  } catch {
    throw new ApiRequestError(0, null, '连不上后端。请确认后端已经启动（npm run server）。');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(res.status, body, `请求失败（${res.status}）`);
  }
  return (await res.json()) as T;
}

const enc = encodeURIComponent;

export const api = {
  projects: () => getJson<ProjectSummary[]>('/api/projects'),
  project: (id: string) => getJson<ProjectDetail>(`/api/projects/${enc(id)}`),
  timeline: (id: string) => getJson<TimelineData>(`/api/projects/${enc(id)}/timeline`),
};
