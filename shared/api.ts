// 契约：HTTP 接口。
// 后端默认监听 http://127.0.0.1:8790，只监听本机。
// 开发时前端由 Vite（5173）提供，并把 /api 和 /files 代理到 8790，保证和作品页面同源。
// 正式运行时后端同时提供前端页面（web/dist），同样同源。

import type { LivePreviewSource, StudioConfig } from './studio-config.ts';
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

// ---------- 只接受本机网页（v0.5，P2 设计稿第 7 节） ----------
// 后端只监听 127.0.0.1，但浏览器里的任何网页都可能借 DNS 重绑定或跨站请求访问本机端口，所以对所有请求（含 GET、SSE、/files）：
// - Host 检查：Host 头（不区分大小写）必须是下列之一，否则 403 FORBIDDEN：
//     127.0.0.1:<实际端口>、localhost:<实际端口>（实际端口取 server.address().port，测试时是随机端口）
//     127.0.0.1:5173、localhost:5173（开发时 Vite 代理过来，changeOrigin: false，Host 保持原样）
// - Origin 检查：请求带 Origin 头时，必须是 "http://" 加上面任一地址，否则 403 FORBIDDEN。
//   不带 Origin 的请求（MCP 进程、脚本、同源 GET）不受影响。
// - 后端自己的无头浏览器加载 http://127.0.0.1:<实际端口>/files/...，天然通过检查。
export const DEV_FRONTEND_PORT = 5173;

// ---------- 错误格式 ----------
// 所有非 2xx 响应的正文都是 ApiError。message 用中文，能直接显示给我看。

export type ErrorCode =
  | 'BAD_REQUEST' //          400 参数不合法、缺少身份请求头；也用于 416（Range 超出文件范围，附 Content-Range: bytes */<大小>）
  | 'NOT_FOUND' //            404 作品、批注、文件不存在；也用于禁止访问的路径（不区分“没有”和“不许看”）
  | 'CONFLICT' //             409 rev 不一致，details 为 { currentRev: number }，需要先重新读取
  | 'FORBIDDEN_TRANSITION' // 403 无权执行：不允许的状态变化、AI 改别人的批注、AI 覆盖已有截图
  | 'FORBIDDEN' //            403 请求来源不是本机工作台（Host 或 Origin 检查不通过，见下方“只接受本机网页”）
  | 'PAYLOAD_TOO_LARGE' //    413 截图超过 2 MB
  | 'UNSUPPORTED_FORMAT' //   422 studio.json 声明了不认识的数据格式
  | 'CONFIG_INVALID' //       422 studio.json 内容不合法（见下方“校验范围”）
  | 'RENDER_FAILED' //        500 静帧渲染失败：找不到浏览器、页面报错（附 __error）、加载或绘制超时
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

  /**
   * 渲染一张高清静帧（v0.5，P2 设计稿第 6 节）。同步返回，内部排队串行。要求身份请求头。
   * 实时页按磁盘最新代码渲染，视频按已登记的路径和偏移取帧。
   * 错误：作品或预览页不存在 → NOT_FOUND；t 越界、来源不符、variant 或 height 不合法 → BAD_REQUEST；
   *       浏览器或视频解码失败、超时 → RENDER_FAILED。
   */
  'POST /api/projects/:id/stills': { body: StillRequest; res: StillResult };
  /**
   * 读取静帧。:file 为 StillResult.file 或 preview.file，只能是单层文件名（不含 / \ ..）。
   * 响应头 Cache-Control: no-store。
   */
  'GET /api/projects/:id/stills/:file': { res: 'image' };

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

/**
 * 实时预览页的地址（v0.5，前端预览和后端静帧共用，保证两边打开的是同一个页面）。
 * 参数顺序：src.query → 宽高（宽 = round(height × frame.width / frame.height)）→ 风格 → extra。
 * variantValue 省略时用 variants.options[0]；预览页没有 variants 时忽略。
 * extra 用于附加不影响画面的参数，例如前端刷新用的 _studio_reload。
 */
export function liveUrl(
  filesBase: string,
  src: LivePreviewSource,
  frame: { width: number; height: number },
  height: number,
  variantValue?: string,
  extra?: Record<string, string>,
): string {
  const q = new URLSearchParams(src.query ?? {});
  q.set(src.sizeParams.width, String(Math.round((height * frame.width) / frame.height)));
  q.set(src.sizeParams.height, String(height));
  if (src.variants) q.set(src.variants.param, variantValue ?? src.variants.options[0]?.value ?? '');
  for (const [k, v] of Object.entries(extra ?? {})) q.set(k, v);
  return `${filesUrl(filesBase, src.page)}?${q.toString()}`;
}

// ---------- 静帧（v0.5） ----------

export interface StillRequest {
  /** 成片时间（秒），0 <= t <= duration */
  t: number;
  /** 预览来源 id。省略时优先第一个实时页，只有视频时取第一个视频。 */
  previewId?: string;
  /** 视频批注的来源校验信息。只核对配置，不能指定任意文件。 */
  video?: { path: string; offset: number };
  /**
   * 风格分支。键必须是该预览页 variants.param，值必须在 options 里；省略时用第一个选项。
   * 预览页没有 variants 时只接受省略或空对象。
   */
  variant?: Record<string, string>;
  /** 画面高度，整数 360..2160，默认 1080；宽度 = round(height × frame.width / frame.height) */
  height?: number;
}

export interface StillResult {
  /** 文件名，例如 "s_1734400000000_83.500.png"；存在 studio/cache/stills/ */
  file: string;
  /** 给网页用：/api/projects/<id>/stills/<file> */
  url: string;
  /** 磁盘绝对路径，正斜杠；给 MCP 用 */
  path: string;
  width: number;
  height: number;
  t: number;
  /** 视频模式。mediaTime 为所请求的片内秒数，frameTime 为该帧实际呈现起点（片内秒数）。 */
  video?: { path: string; offset: number; mediaTime: number; frameTime: number };
  /** 本次渲染耗时（毫秒，含排队后的加载和绘制，不含排队等待） */
  ms: number;
  /**
   * 原图超过 1 MB 时，同一次渲染再截一张 JPEG（质量 85）作为压缩版，供 MCP 内联。
   * 原图不超过 1 MB 时省略。
   */
  preview?: { file: string; url: string; path: string; mime: 'image/jpeg' };
}

// ---------- 以后再做（P2 不实现） ----------
// POST /api/projects/:id/clips    后端渲染一小段视频（P2 推迟，用户 2026-12-17 拍板）
// GET  /api/jobs/:jobId           渲染任务进度
