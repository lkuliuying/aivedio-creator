// 契约：HTTP 接口。
// 后端默认监听 http://127.0.0.1:8790，只监听本机。
// 开发时前端由 Vite（5173）提供，并把 /api 和 /files 代理到 8790，保证和作品页面同源。
// 正式运行时后端同时提供前端页面（web/dist），同样同源。
//
// 请求方是谁：网页请求默认是 user；AI（经由 MCP）请求必须带请求头
//   X-Studio-Actor: ai:<名字>      例如 ai:codex
// 后端据此执行 STATUS_TRANSITIONS 的权限检查。

import type { StudioConfig } from './studio-config.ts';
import type { TimelineData } from './timeline.ts';
import type {
  Annotation,
  AnnotationCreateInput,
  AnnotationEditInput,
  AnnotationStatus,
  AnnotationStatusInput,
  ShotRef,
} from './annotation.ts';

export const DEFAULT_SERVER_PORT = 8790;
export const ACTOR_HEADER = 'X-Studio-Actor';

// ---------- 错误格式 ----------
// 所有非 2xx 响应的正文都是 ApiError。message 用中文，能直接显示给我看。

export type ErrorCode =
  | 'BAD_REQUEST' //          400 参数不合法
  | 'NOT_FOUND' //            404 作品、批注、文件不存在
  | 'CONFLICT' //             409 rev 不一致，需要先重新读取
  | 'FORBIDDEN_TRANSITION' // 403 不允许的状态变化（例如 AI 想设为 accepted）
  | 'PAYLOAD_TOO_LARGE' //    413 截图超过上限
  | 'UNSUPPORTED_FORMAT' //   422 studio.json 声明了不认识的数据格式
  | 'CONFIG_INVALID' //       422 studio.json 内容不合法
  | 'INTERNAL'; //            500 其他错误

export interface ApiError {
  error: { code: ErrorCode; message: string; details?: unknown };
}

// ---------- 作品 ----------

export interface ProjectSummary {
  /** 作品文件夹名，例如 "nerverforget"；同时用作网址里的 :id */
  id: string;
  title: string;
  kind: StudioConfig['kind'];
  /** 各状态的批注数量 */
  counts: Record<AnnotationStatus, number>;
  /** studio.json 有问题时的中文说明；正常时省略 */
  configError?: string;
}

export interface ProjectDetail {
  id: string;
  config: StudioConfig;
  /** 作品文件的网址前缀，例如 "/files/nerverforget/"。预览页地址 = filesBase + preview.page */
  filesBase: string;
  git?: { head: string; dirty: boolean; branch?: string };
}

// ---------- 路由表 ----------
// 网址里的 :id 是作品 id，:aid 是批注 id。所有正文都是 JSON，截图上传除外。

export interface Routes {
  /** 健康检查 */
  'GET /api/health': { res: { ok: true; version: string } };

  /** 扫描作品总目录，列出所有带 studio/studio.json 的作品 */
  'GET /api/projects': { res: ProjectSummary[] };
  'GET /api/projects/:id': { res: ProjectDetail };
  /** 标准时间轴模型（后端缓存，数据文件变化后失效） */
  'GET /api/projects/:id/timeline': { res: TimelineData };

  /** 列出批注，按 time.start 升序；可用 ?status=open,returned 过滤 */
  'GET /api/projects/:id/annotations': { query: { status?: string }; res: Annotation[] };
  'GET /api/projects/:id/annotations/:aid': { res: Annotation };
  'POST /api/projects/:id/annotations': { body: AnnotationCreateInput; res: Annotation };
  'PATCH /api/projects/:id/annotations/:aid': { body: AnnotationEditInput; res: Annotation };
  'POST /api/projects/:id/annotations/:aid/status': { body: AnnotationStatusInput; res: Annotation };
  // 不提供删除：误标的批注设为 dismissed。

  /**
   * 上传截图。正文是图片二进制，Content-Type 为 image/webp 或 image/jpeg，上限 2 MB。
   * 网址参数：?t=<成片秒数>&w=<宽>&h=<高>
   * :slot 为 before 或 after。同一位置重复上传会覆盖，并使批注 rev 加 1。
   */
  'PUT /api/projects/:id/annotations/:aid/shots/:slot': {
    query: { t: string; w: string; h: string };
    res: { annotation: Annotation; shot: ShotRef };
  };
  /** 读取截图，:file 为 ShotRef.file 去掉 "shots/" 前缀 */
  'GET /api/projects/:id/shots/:file': { res: 'image' };

  /** 变化推送（Server-Sent Events），见 events.ts */
  'GET /api/events': { query: { project?: string }; res: 'event-stream' };
}

// ---------- 作品文件 ----------
// GET /files/:id/<相对路径>
// - 原样提供作品目录里的文件（预览页、脚本、数据、音频、视频）。
// - 一律 Cache-Control: no-store，支持 Range（音视频拖动需要）。
// - 路径必须严格解码和校验，禁止跳出作品目录（..）。
// - 不提供 studio/ 和 .git/ 下的内容（批注和截图走 /api）。

// ---------- P2 预留（P0、P1 不实现） ----------
// POST /api/projects/:id/stills   后端无头渲染一张高清静帧
// POST /api/projects/:id/clips    后端渲染一小段视频
// GET  /api/jobs/:jobId           渲染任务进度
