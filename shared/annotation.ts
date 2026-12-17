// 契约：批注。
// 存储：<作品>/studio/annotations/<id>.json，一条一个文件；截图在 <作品>/studio/shots/。
// 只有本地服务能写这些文件（网页和 AI 都通过 API 读写）。

/**
 * 批注状态：
 * - open      待处理
 * - fixed     AI 已改（等我验收）
 * - returned  打回（我验收不通过，等 AI 再改）
 * - accepted  已通过
 * - dismissed 不采纳（误标或决定不改）
 */
export type AnnotationStatus = 'open' | 'fixed' | 'returned' | 'accepted' | 'dismissed';

/**
 * 允许的状态变化，以及谁能做。后端必须强制执行，违反时返回 FORBIDDEN_TRANSITION。
 * “AI 不能把批注标为已通过”（方案 4.4）就体现在这里：accepted / dismissed 只有 user 能设。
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
export type AnnotationSource =
  | {
      type: 'live';
      previewId: string;
      /** 风格分支，例如 { look: "storybook" } */
      variant?: Record<string, string>;
      /** 当时的画质档位，例如 540 */
      quality: number;
    }
  | {
      type: 'video';
      previewId: string;
      /** 视频文件路径（相对作品根目录） */
      path: string;
    };

export interface ShotRef {
  /** 相对 studio/ 的路径，例如 "shots/a_k3f9x2-before.webp" */
  file: string;
  width: number;
  height: number;
  /** 截的是成片的第几秒 */
  t: number;
  mime: 'image/webp' | 'image/jpeg';
}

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
}

export interface Annotation {
  /** 例如 "a_k3f9x2"；由后端生成 */
  id: string;
  /** 修订号，每次写入加 1。修改时必须带上当前值，不一致返回 CONFLICT（防止网页和 AI 互相覆盖） */
  rev: number;
  createdAt: string;
  updatedAt: string;
  author: Actor;
  /** 时间点；有 end 表示一段区间（动作、节奏类问题） */
  time: { start: number; end?: number };
  /** 画面位置；不填表示针对整个画面 */
  region?: Region;
  text: string;
  status: AnnotationStatus;
  source: AnnotationSource;
  /** 批注创建时作品仓库的 git 版本（短哈希）和是否有未提交改动 */
  git?: { head: string; dirty: boolean };
  shots: { before?: ShotRef; after?: ShotRef };
  history: HistoryEntry[];
}

/** 新建批注时由网页或 AI 提交的内容；其余字段由后端生成 */
export interface AnnotationCreateInput {
  time: { start: number; end?: number };
  region?: Region;
  text: string;
  source: AnnotationSource;
}

/** 修改批注内容（不含状态） */
export interface AnnotationEditInput {
  rev: number;
  time?: { start: number; end?: number };
  region?: Region | null;
  text?: string;
}

/** 修改状态 */
export interface AnnotationStatusInput {
  rev: number;
  to: AnnotationStatus;
  note?: string;
  commits?: string[];
  files?: string[];
}
