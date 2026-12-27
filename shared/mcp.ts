// 契约：MCP 工具（P2 设计稿第 2 节）。
// AI（Claude Code、Codex）通过 MCP 读批注、渲染静帧、把批注标为已改。
//
// 进程：server/mcp.ts，由 AI 的命令行按需启动（stdio），把工具调用转成对本地服务的 HTTP 请求。
//   node F:/Program/videocut/Software/server/mcp.ts --actor ai:claude [--url http://127.0.0.1:8790]
// - --actor 必填，必须是 ai:<名字>（符合 api.ts 的 ACTOR_HEADER_PATTERN）；不合法时向标准错误写原因并以退出码 2 退出。
// - 后端地址：--url，否则环境变量 STUDIO_URL，否则 http://127.0.0.1:8790。不依赖当前目录。
// - 每个 HTTP 请求都带 X-Studio-Actor: <actor>。
// - 零依赖手写，不用官方 SDK（用户 2026-12-17 拍板）。
//
// ---------- 协议铁律（手写最容易出错的地方，后端必须逐条做到） ----------
// 1. 分帧：一行一条 JSON-RPC 2.0 消息，以 \n 结尾（NDJSON）；不是 Content-Length。
//    标准输入按 UTF-8 缓冲后按 \n 切分；容忍 \r\n、跨块截断；空行忽略。
// 2. 标准输出只写协议消息。所有日志写标准错误；启动时把 console.log / console.info 改到标准错误。
// 3. 没有 id 字段的消息是通知（notifications/initialized、notifications/cancelled 等），一律不回复。
//    有 id 的（id 可以是 0 或字符串，判断用 'id' in msg）：
//    - 未知方法 → error { code: -32601 }
//    - 参数不对（缺字段、类型错、工具名不存在）→ error { code: -32602 }，message 用中文
//    JSON 解析失败 → error { code: -32700 }，id 为 null。
// 4. initialize：客户端请求的 protocolVersion 在 MCP_PROTOCOL_VERSIONS 里就原样回，否则回列表第一个（最新）。
//    结果：{ protocolVersion, capabilities: { tools: {} }, serverInfo: MCP_SERVER_INFO, instructions: MCP_INSTRUCTIONS }。
//    只声明 tools，不声明 listChanged、resources、prompts、logging。
//    向标准错误写一行：客户端名称、版本、请求的协议版本（联调时据此核实两个客户端的实际行为）。
// 5. 支持的方法：initialize、ping（回 {}）、tools/list（回 { tools: MCP_TOOLS }）、tools/call。
// 6. tools/call 的结果：{ content: McpContent[], isError?: true }。
//    工具执行出错（工作台没启动、作品或批注不存在、CONFLICT、无权、渲染失败、参数值不合法）
//    一律用 isError: true + 一条中文 text 说明原因和下一步怎么做，不用 JSON-RPC 错误（让 AI 看得懂、能自己处理）。
//    参数缺失或类型不对也按 isError 处理（AI 能看到并改正）；只有工具名不存在才用 -32602。
// 7. 可能并发调用多个工具；向标准输出写消息必须排队串行，等 drain，不能让两条消息的字节交错。
// 8. 标准输入 end / close 后立即退出（退出码 0），正在进行的 HTTP 请求直接放弃。
// 9. 后端连不上（ECONNREFUSED 等）→ isError，文字用 MCP_TEXT.serverDown。
// 10. 工具超时：普通工具 15 秒；studio_render_still 120 秒（冷启动浏览器 + 加载页面）。

import type { ActorKind, AnnotationStatus } from './annotation.ts';
import type { StillRequest, StillResult } from './api.ts';

export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export const MCP_SERVER_INFO = { name: 'studio', title: '视频工作台', version: '0.5.0' } as const;

/** 内联给 AI 的图片上限（解码后字节数）。超过就不内联，只给磁盘路径。 */
export const MCP_INLINE_IMAGE_MAX_BYTES = 1_000_000;

/** list_annotations 不传 status 时的默认值：需要 AI 处理的 */
export const MCP_DEFAULT_STATUSES: ReadonlyArray<AnnotationStatus> = ['open', 'returned'];

/** initialize 返回的工作守则（客户端会放进 AI 的上下文） */
export const MCP_INSTRUCTIONS = [
  '试片室项目优先用 studio_get_rehearsal 接手当前任务。查看连续画面、听辨或注明仅依据分析。仅在收到请求后用 studio_deliver_take 交回新片，不能代替创作者验收。以下为普通批注流程。',
  '这是用户本机的视频工作台。用户在工作台里看作品的画面、标出问题（批注），你负责按批注改作品代码。',
  '工作流程：',
  '1. 用 studio_list_projects，按作品目录（rootDir）对照你当前所在的目录，确定是哪个作品。',
  '2. 用 studio_list_annotations 列出待处理和被打回的批注，再用 studio_get_annotation 逐条读取任务书和改前截图。被打回过的先看打回理由。',
  '3. 动手前先用 studio_render_still 核对批注来源和画面。原视频与最新代码要分开复查。确认问题已消失可用 studio_mark_fixed 说明并给出证据。',
  '4. 只改与这条批注相关的代码。改后用实时页或新渲染的样片验证，不能把旧视频抽帧当作改后证据。',
  '5. 用 studio_mark_fixed 把批注标为“AI 已改”，note 用中文写清改了什么、为什么、怎么验证的。',
  '规矩：你不能把批注标为已通过，验收只由用户在工作台里做。遇到 rev 冲突先重新读取批注，不要直接重试覆盖。不要安装依赖、不要全片渲染、不要覆盖成片。',
].join('\n');

/** 固定的提示文字 */
export const MCP_TEXT = {
  serverDown: (url: string) =>
    `工作台没有启动（连不上 ${url}）。请告诉用户在 F:/Program/videocut/Software 运行 npm run server（或双击启动文件），启动后再重试。`,
  conflict: (currentRev: unknown) =>
    `批注已被修改（当前 rev 为 ${String(currentRev)}）。请先用 studio_get_annotation 重新读取，看清最新状态和历史再决定，不要直接用新 rev 重试。`,
  inlineSkipped: (path: string) => `图片太大，没有内联。原图在：${path}（可以用读文件的工具查看）`,
} as const;

// ---------- 工具 ----------

export type McpToolName =
  | 'studio_get_rehearsal'
  | 'studio_deliver_take'
  | 'studio_list_projects'
  | 'studio_list_annotations'
  | 'studio_get_annotation'
  | 'studio_render_still'
  | 'studio_mark_fixed';

export interface McpTool {
  name: McpToolName;
  title: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

const project = { type: 'string', description: '作品 id，来自 studio_list_projects' };

export const MCP_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: 'studio_get_rehearsal', title: '接手试演',
    description: '读取试片室正在看的版本、原曲映射、有效决定、未解决的请求、前后动作与真实媒体路径。返回选定帧附近的连续抽帧。不要把抽帧当成听过原声或看过每一帧。',
    inputSchema: {type:'object', properties:{project}, required:['project'], additionalProperties:false},
  },
  {
    name: 'studio_deliver_take', title: '交回试演',
    description: '将新渲染的同规格无声 MP4 放在本作品 incoming/ 下再调用。request 为请求编号，parent 为被修改版本的 sha256。晚到的回片只进历史。通过由创作者决定。',
    inputSchema: {type:'object', properties:{project, request:{type:'integer'},parent:{type:'string'},
      file:{type:'string',description:'文件名，含 .mp4，不含目录'}, label:{type:'string'},note:{type:'string',description:'改动与核查说明'}},
      required:['project','request','parent','file','label','note'],additionalProperties:false},
  },
  {
    name: 'studio_list_projects',
    title: '列出作品',
    description:
      '列出工作台里的所有作品：id、标题、作品目录（rootDir）、各状态的批注数、实时预览页和风格选项。' +
      '先用它对照你当前所在的目录，确定要处理哪个作品。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio_list_annotations',
    title: '列出批注',
    description:
      '列出一个作品的批注，按时间排序。默认只列需要你处理的：open（待处理）和 returned（被打回）。' +
      '每条给出 id、时间、状态、rev、作者和文字开头；完整内容用 studio_get_annotation 读取。',
    inputSchema: {
      type: 'object',
      properties: {
        project,
        status: {
          type: 'array',
          items: { type: 'string', enum: ['open', 'fixed', 'returned', 'accepted', 'dismissed'] },
          description: '要列出的状态，默认 ["open", "returned"]',
        },
      },
      required: ['project'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio_get_annotation',
    title: '读取批注',
    description:
      '读取一条批注：返回任务书全文（时间、段落、歌词、画面位置、问题、要求，被打回过的还有上次修改和打回理由）、' +
      '结构化信息（状态、rev、previewId、variant 或 video，渲染静帧和标为已改时照抄）、以及用户标注时的改前截图。' +
      '动手前必须读。',
    inputSchema: {
      type: 'object',
      properties: { project, id: { type: 'string', description: '批注 id' } },
      required: ['project', 'id'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio_render_still',
    title: '渲染静帧',
    description:
      '实时页按最新代码绘制，视频按登记的偏移从原片解码。返回图片、原图路径，视频另有片内时间和实际帧时间。' +
      '照抄 studio_get_annotation 的 previewId 和 variant 或 video。t 总是成片时间，不要自行减偏移。视频不能验证未重新渲染的修改。',
    inputSchema: {
      type: 'object',
      properties: {
        project,
        t: { type: 'number', minimum: 0, description: '成片时间（秒）' },
        previewId: { type: 'string', description: '预览来源 id。处理批注必须照抄，省略时优先实时页' },
        video: {
          type: 'object', description: '视频批注照抄 video，用于核对路径与时间偏移',
          properties: { path: { type: 'string' }, offset: { type: 'number' } },
          required: ['path', 'offset'], additionalProperties: false,
        },
        variant: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: '风格分支，例如 {"look":"storybook"}；默认第一个风格',
        },
        height: { type: 'integer', minimum: 360, maximum: 2160, description: '画面高度，默认 1080' },
      },
      required: ['project', 't'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio_mark_fixed',
    title: '标为已改',
    description:
      '把批注标为“AI 已改”（fixed），交给用户验收。只能从 open 或 returned 标。' +
      'rev 用 studio_get_annotation 读到的当前值。note 必填，用中文写清改了哪些文件、为什么这样改、如何验证、还有什么没验证。' +
      'files 填改动的文件（相对作品目录）；commits 只在你已经提交时填，不要为了填它擅自提交。' +
      '你不能把批注标为已通过。',
    inputSchema: {
      type: 'object',
      properties: {
        project,
        id: { type: 'string', description: '批注 id' },
        rev: { type: 'integer', minimum: 1, description: '批注当前的 rev' },
        note: { type: 'string', minLength: 1, description: '改动说明（中文，必填）' },
        files: { type: 'array', items: { type: 'string' }, description: '改动的文件，相对作品目录' },
        commits: { type: 'array', items: { type: 'string' }, description: '相关的 git 提交（已经提交时才填）' },
      },
      required: ['project', 'id', 'rev', 'note'],
      additionalProperties: false,
    },
  },
];

// ---------- 返回内容 ----------
// 每个工具成功时的 content：
// - studio_get_rehearsal：交接信息 JSON、目标连续帧 JPEG、按 related 顺序排列的对照 JPEG
// - studio_deliver_take：更新后的 rev 和新试片 take，尚未验收
// - studio_list_projects：一条 text，内容为 JSON.stringify(McpProjectItem[], null, 2)
// - studio_list_annotations：一条 text，JSON.stringify(McpAnnotationItem[], null, 2)；没有时为 "[]"
// - studio_get_annotation：
//     ① text：buildTaskCard({ mode: 'mcp' }) 的任务书全文（shared/taskCard.ts，需要作品详情和时间轴）
//     ② text：JSON.stringify(McpAnnotationInfo, null, 2)
//     ③ 有改前截图时：image（base64，mimeType 用截图自己的 mime）；超过 MCP_INLINE_IMAGE_MAX_BYTES 时改为 text MCP_TEXT.inlineSkipped
// - studio_render_still：
//     ① text：JSON.stringify(McpStillInfo, null, 2)
//     ② image：StillResult 有 preview 时内联 preview（JPEG），否则内联原图（PNG）；超过上限时改为 text MCP_TEXT.inlineSkipped
// - studio_mark_fixed：一条 text，JSON.stringify(McpMarkFixedResult, null, 2)
//
// 参数校验（不通过 → isError）：
// - studio_mark_fixed：note 去掉首尾空白后为空 → “note 不能为空……”（HTTP 接口对 user 允许空 note，这里对 AI 更严格）。
// - 后端返回 CONFLICT → MCP_TEXT.conflict(details.currentRev)。
// - 其他后端错误 → `${message}（错误码 ${code}）`。

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface McpProjectItem {
  id: string;
  rehearsal?: boolean;
  title: string;
  /** 作品绝对路径，正斜杠；studio.json 有问题时省略 */
  rootDir?: string;
  counts: Record<AnnotationStatus, number>;
  /** 实时预览页；studio.json 有问题时省略 */
  livePreviews?: { id: string; label: string; variants?: { param: string; options: string[] } }[];
  configError?: string;
}

export interface McpAnnotationItem {
  id: string;
  /** 例如 "01:23.50" 或 "01:23.50 – 01:27.00"（shared/time.ts 的 fmtTime2） */
  time: string;
  status: AnnotationStatus;
  rev: number;
  author: ActorKind | `ai:${string}`;
  /** 文字前 60 个字符，超出加 “…” */
  text: string;
}

export interface McpAnnotationInfo {
  id: string;
  status: AnnotationStatus;
  rev: number;
  time: { start: number; end?: number };
  /** 实时和视频批注都保留实际来源，照抄给 studio_render_still。 */
  previewId: string;
  variant?: Record<string, string>;
  video?: StillRequest['video'];
  sourceType: 'live' | 'video';
  markTime?: number;
  beforeShotTime?: number;
  /** 改前截图的磁盘绝对路径（正斜杠）；没有时省略 */
  beforeShotPath?: string;
}

export interface McpStillInfo {
  video?: StillResult['video'];
  /** 原图磁盘绝对路径（PNG，正斜杠） */
  path: string;
  width: number;
  height: number;
  t: number;
  /** 渲染耗时（毫秒） */
  ms: number;
  /** 内联的是压缩版时为 true */
  inlineIsPreview: boolean;
}

export interface McpMarkFixedResult {
  id: string;
  status: AnnotationStatus;
  rev: number;
}
