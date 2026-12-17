// 契约：HTTP 接口。
// 后端默认监听 http://127.0.0.1:8790，只监听本机。
// 开发时前端由 Vite（5173）提供，并把 /api 和 /files 代理到 8790，保证和作品页面同源。
// 正式运行时后端同时提供前端页面（web/dist），同样同源。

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

// ---------- 请求方身份 ----------
// 所有写操作（POST / PATCH / PUT）必须带请求头 X-Studio-Actor：
//   网页：user
//   AI（经由 MCP）：ai:<名字>，名字匹配 [a-zA-Z0-9_-]+，例如 ai:codex
// 缺少或格式不对 → 400 BAD_REQUEST，绝不默认当成 user。
// 读操作（GET）不要求带，方便 <img>、<audio>、<video> 和事件推送直接使用。
export const ACTOR_HEADER = 'X-Studio-Actor';
export const ACTOR_HEADER_PATTERN = /^(user|ai:[a-zA-Z0-9_-]{1,32})$/;

// ---------- 错误格式 ----------
// 所有非 2xx 响应的正文都是 ApiError。message 用中文，能直接显示给我看。

export type ErrorCode =
  | 'BAD_REQUEST' //          400 参数不合法、缺少身份请求头；也用于 416（Range 超出文件范围，附 Content-Range: bytes */<大小>）
  | 'NOT_FOUND' //            404 作品、批注、文件不存在；也用于禁止访问的路径（不区分“没有”和“不许看”）
  | 'CONFLICT' //             409 rev 不一致，details 为 { currentRev: number }，需要先重新读取
  | 'FORBIDDEN_TRANSITION' // 403 无权执行：不允许的状态变化、AI 改别人的批注、AI 覆盖已有截图
  | 'PAYLOAD_TOO_LARGE' //    413 截图超过 2 MB
  | 'UNSUPPORTED_FORMAT' //   422 studio.json 声明了不认识的数据格式
  | 'CONFIG_INVALID' //       422 studio.json 内容不合法（见下方“校验范围”）
  | 'INTERNAL'; //            500 其他错误

export interface ApiError {
  error: { code: ErrorCode; message: string; details?: unknown };
}

// studio.json 的校验范围（不通过 → CONFIG_INVALID）：
// - 是合法 JSON；schemaVersion === 1；title 非空；kind 合法；duration、fps 为正数；
//   frame.width、frame.height 为正整数；previews 至少一个且 id 不重复；各字段类型正确。
// - 不检查被引用的文件是否存在。某个预览视频或数据文件缺失，只影响用到它的地方
//   （例如时间轴接口返回 NOT_FOUND），不妨碍打开作品。
// - audio.offset 必须满足 0 <= offset < duration。
// 时间轴接口读取数据文件时：文件不存在 → NOT_FOUND；文件存在但不是合法 JSON 或结构不符合声明的格式
//   → CONFIG_INVALID（message 写明是哪个文件、哪里不对）。

// ---------- 作品 ----------

export interface ProjectSummary {
  /** 作品文件夹名，例如 "nerverforget"；同时用作网址里的 :id */
  id: string;
  /** studio.json 有问题时回退为 id */
  title: string;
  /** studio.json 有问题时省略 */
  kind?: StudioConfig['kind'];
  /** 各状态的批注数量；studio.json 有问题时照样统计已有批注 */
  counts: Record<AnnotationStatus, number>;
  /** studio.json 有问题时的中文说明；正常时省略 */
  configError?: string;
}

export interface ProjectDetail {
  id: string;
  config: StudioConfig;
  /** 作品在本机磁盘的绝对路径，正斜杠，例如 "F:/Program/videocut/nerverforget"。用于生成任务书 */
  rootDir: string;
  /** 作品文件的网址前缀，始终以 / 开头和结尾，例如 "/files/nerverforget/"。拼接规则见下方“作品文件” */
  filesBase: string;
  /** 作品不是 git 仓库时省略 */
  git?: { head: string; dirty: boolean; branch?: string };
}

// ---------- 路由表 ----------
// 网址里的 :id 是作品 id，:aid 是批注 id（按 ANNOTATION_ID_PATTERN 校验）。
// 正文都是 JSON（UTF-8），截图上传除外。成功时返回 200，新建批注返回 201。

export interface Routes {
  /** 健康检查 */
  'GET /api/health': { res: { ok: true; version: string } };

  /** 扫描作品总目录（一层子文件夹），列出所有带 studio/studio.json 的作品，按 id 排序 */
  'GET /api/projects': { res: ProjectSummary[] };
  /** studio.json 不合法时返回 CONFIG_INVALID */
  'GET /api/projects/:id': { res: ProjectDetail };
  /** 标准时间轴模型（后端缓存，数据文件或 studio.json 变化后失效） */
  'GET /api/projects/:id/timeline': { res: TimelineData };

  /**
   * 列出批注，按 time.start 升序，相同时按 createdAt 升序。
   * ?status=open,returned 过滤，含不认识的状态 → BAD_REQUEST。
   */
  'GET /api/projects/:id/annotations': { query: { status?: string }; res: Annotation[] };
  'GET /api/projects/:id/annotations/:aid': { res: Annotation };
  /** 201 */
  'POST /api/projects/:id/annotations': { body: AnnotationCreateInput; res: Annotation };
  'PATCH /api/projects/:id/annotations/:aid': { body: AnnotationEditInput; res: Annotation };
  'POST /api/projects/:id/annotations/:aid/status': { body: AnnotationStatusInput; res: Annotation };
  // 不提供删除：误标的批注设为 dismissed。

  /**
   * 上传截图。正文是图片二进制，Content-Type 为 image/webp 或 image/jpeg，上限 2 MB。
   * 网址参数：?t=<成片秒数>&w=<宽>&h=<高>
   * :slot 为 before 或 after，权限见 annotation.ts 的 SHOT_RULES。
   * 不需要带 rev；成功后批注 rev 加 1、不写 history，返回最新批注。
   * 覆盖时删除该位置的旧文件（包括扩展名不同的旧文件）。
   */
  'PUT /api/projects/:id/annotations/:aid/shots/:slot': {
    query: { t: string; w: string; h: string };
    res: { annotation: Annotation; shot: ShotRef };
  };
  /**
   * 读取截图。:file 为 ShotRef.file 去掉 "shots/" 前缀，只能是单层文件名（不含 / \ ..）。
   * 响应头 Cache-Control: no-store。
   */
  'GET /api/projects/:id/shots/:file': { res: 'image' };

  /** 变化推送（Server-Sent Events），见 events.ts */
  'GET /api/events': { query: { project?: string }; res: 'event-stream' };
}

// ---------- 作品文件 ----------
// GET /files/:id/<相对路径>
// - 原样提供作品目录里的文件（预览页、脚本、数据、音频、视频）。
// - 一律 Cache-Control: no-store，支持 Range（音视频拖动需要）。
// - 前端拼地址：filesBase + 相对路径按 / 分段、每段 encodeURIComponent 后再用 / 连接
//   （试点音频名含中文、空格和 &）。见 filesUrl()。
// - 后端：分段解码后校验，含 ..、反斜杠、空段、绝对路径，或第一段是 studio 或 .git 的，一律 404。
// - 预览页里的相对地址（例如 ../data/timeline.json）由浏览器按这个前缀解析，无需特殊处理。

/** 前后端共用的地址拼接函数 */
export function filesUrl(filesBase: string, relPath: string): string {
  return filesBase + relPath.split('/').map(encodeURIComponent).join('/');
}

// ---------- P2 预留（P0、P1 不实现） ----------
// POST /api/projects/:id/stills   后端无头渲染一张高清静帧
// POST /api/projects/:id/clips    后端渲染一小段视频
// GET  /api/jobs/:jobId           渲染任务进度
