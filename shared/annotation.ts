// 契约：批注。
// 存储：<作品>/studio/annotations/<id>.json，一条一个文件；截图在 <作品>/studio/shots/。
// 只有本地服务能写这些文件（网页和 AI 都通过 API 读写）。写入规则见 README“并发与写盘”。

/**
 * 批注状态：
 * - open      待处理
 * - fixed     AI 已改（等我验收）
 * - returned  打回（我验收不通过，等 AI 再改）
 * - accepted  已通过
 * - dismissed 不采纳（误标或决定不改）
 */
export type AnnotationStatus = 'open' | 'fixed' | 'returned' | 'accepted' | 'dismissed';

export const ANNOTATION_STATUSES: ReadonlyArray<AnnotationStatus> = [
  'open',
  'fixed',
  'returned',
  'accepted',
  'dismissed',
];

/**
 * 允许的状态变化，以及谁能做。后端必须强制执行，违反时返回 FORBIDDEN_TRANSITION。
 * “AI 不能把批注标为已通过”（方案 4.4）就体现在这里：除了“标为已改”，其他变化都只有 user 能做。
 */
export const STATUS_TRANSITIONS: ReadonlyArray<{
  from: AnnotationStatus;
  to: AnnotationStatus;
  by: ReadonlyArray<ActorKind>;
}> = [
  { from: 'open', to: 'fixed', by: ['user', 'ai'] },
  { from: 'returned', to: 'fixed', by: ['user', 'ai'] },
  { from: 'fixed', to: 'accepted', by: ['user'] },
  { from: 'fixed', to: 'returned', by: ['user'] },
  { from: 'fixed', to: 'open', by: ['user'] }, // 撤回误标的“已改”
  { from: 'open', to: 'dismissed', by: ['user'] },
  { from: 'returned', to: 'dismissed', by: ['user'] },
  { from: 'fixed', to: 'dismissed', by: ['user'] },
  { from: 'accepted', to: 'open', by: ['user'] },
  { from: 'dismissed', to: 'open', by: ['user'] },
];

export type ActorKind = 'user' | 'ai';

export interface Actor {
  kind: ActorKind;
  /** AI 的名字，例如 "claude"、"codex"、"agy"；user 时省略 */
  name?: string;
}

/** 画面上的位置，坐标是相对画面的 0..1（左上角为 0,0），和分辨率无关 */
export type Region =
  | { kind: 'point'; x: number; y: number }
  | { kind: 'box'; x: number; y: number; w: number; h: number };

/** 批注时用的是哪个画面 */
export type AnnotationSource = {
  /** 指针按下时的成片时间。区间起点可能不同，截图失败时也要找得回标记帧。 */
  markTime?: number;
} & (
  | {
      type: 'live';
      previewId: string;
      /** 风格分支，例如 { look: "storybook" } */
      variant?: Record<string, string>;
      /** 当时的画质档位（画面高度），例如 540 */
      quality: number;
    }
  | {
      type: 'video';
      previewId: string;
      /** 视频文件路径（相对作品根目录） */
      path: string;
      /** 起草时视频第 0 秒对应的成片时间，早期记录没有此字段。 */
      offset?: number;
    }
);

export type ShotSlot = 'before' | 'after';

export interface ShotRef {
  /** 相对 studio/ 的路径，固定为 "shots/<批注id>-<slot>.<webp|jpg>"，例如 "shots/a_k3f9x2-before.webp" */
  file: string;
  width: number;
  height: number;
  /** 截的是成片的第几秒 */
  t: number;
  mime: 'image/webp' | 'image/jpeg';
}

/** 新建、编辑、改状态都写 history；只有上传截图不写 history（只更新 rev 和 updatedAt） */
export type HistoryAction = 'created' | 'edited' | 'status';

export interface HistoryEntry {
  at: string; // ISO 8601 时间
  actor: Actor;
  action: HistoryAction;
  /** action 为 status 时：从哪个状态到哪个状态 */
  from?: AnnotationStatus;
  to?: AnnotationStatus;
  /** 说明，例如 AI 写“雾的浓度从 0.8 降到 0.5”，或我打回时写的理由 */
  note?: string;
  /** 相关的 git 提交（作品仓库里的） */
  commits?: string[];
  /** 改动的文件（相对作品根目录） */
  files?: string[];
  /** action 为 edited 时：修改前的值（只记被改的字段），改坏了可以找回 */
  previous?: { time?: { start: number; end?: number }; region?: Region | null; text?: string };
}

/** 批注 id 只允许这些字符，后端对网址里的 :aid 也按它校验 */
export const ANNOTATION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export interface Annotation {
  /** 例如 "a_k3f9x2"；由后端生成，符合 ANNOTATION_ID_PATTERN */
  id: string;
  /** 修订号：新建时为 1，每次写入（编辑、改状态、上传截图）加 1 */
  rev: number;
  createdAt: string;
  updatedAt: string;
  author: Actor;
  /** 时间点；有 end 表示一段区间（动作、节奏类问题），此时 end > start */
  time: { start: number; end?: number };
  /** 画面位置；不填表示针对整个画面 */
  region?: Region;
  /** 不能为空（去掉首尾空白后） */
  text: string;
  status: AnnotationStatus;
  source: AnnotationSource;
  /**
   * 批注创建时作品仓库的 git 版本（短哈希）、分支名（分离头指针时省略）和是否有未提交改动。
   * 创建时实时读取，不用缓存。作品不是 git 仓库时省略。
   */
  git?: { head: string; dirty: boolean; branch?: string };
  shots: { before?: ShotRef; after?: ShotRef };
  history: HistoryEntry[];
}

/** 新建批注时由网页或 AI 提交的内容；其余字段由后端生成。新建后状态为 open。 */
export interface AnnotationCreateInput {
  time: { start: number; end?: number };
  region?: Region;
  text: string;
  source: AnnotationSource;
}

/**
 * 修改批注内容（不含状态）。
 * - 权限：user 可以改任何批注；ai 只能改 author.kind === 'ai' 的批注，否则 FORBIDDEN_TRANSITION。
 * - time：传了就整体替换（传 { start } 即清除原来的 end）。
 * - region：传 null 表示清除。
 * - 至少要改一个字段；text 去空白后为空、end <= start、坐标超出 0..1 → BAD_REQUEST。
 * - 写一条 action 为 edited 的 history，并在 previous 里记下旧值。
 */
export interface AnnotationEditInput {
  rev: number;
  time?: { start: number; end?: number };
  region?: Region | null;
  text?: string;
}

/** 修改状态。权限按 STATUS_TRANSITIONS。 */
export interface AnnotationStatusInput {
  rev: number;
  to: AnnotationStatus;
  note?: string;
  commits?: string[];
  files?: string[];
}

/**
 * 截图上传权限（后端强制执行，违反返回 FORBIDDEN_TRANSITION）：
 * - before：还没有时，user 和 ai 都能上传；已经有了，只有 user 能覆盖（保护“改前证据”）。
 * - after：只有 user 能上传（它是验收时留档的）。
 */
export const SHOT_RULES = {
  before: { create: ['user', 'ai'], overwrite: ['user'] },
  after: { create: ['user'], overwrite: ['user'] },
} as const;
