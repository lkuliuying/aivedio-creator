# 前后端契约（shared/）

> 状态：**草稿 v0.1**，等待 AGY 评审和我拍板。拍板前前后端都不按它写代码。
> 起草：Claude，2026-12-17

这是前端（Claude）和后端（Codex）之间唯一的约定。有冲突时，以这里的 `.ts` 文件为准。

## 文件

| 文件 | 内容 |
|---|---|
| `studio-config.ts` | 作品说明文件 `studio/studio.json` 的格式；实时预览页约定 |
| `timeline.ts` | 标准时间轴模型：段落、节拍、文字条、包络 |
| `annotation.ts` | 批注、状态、谁能改什么状态 |
| `api.ts` | 路由表、错误格式、作品文件的提供方式 |
| `events.ts` | 后端推给网页的变化事件 |
| `index.ts` | 统一导出 |

## 写法规定

- 只用“可擦除”的 TypeScript 语法：不用 `enum`、`namespace`、构造函数参数属性。这样后端可以用 Node 24 直接运行 `.ts`，不用编译，也不用装额外的包。
- 导入时写完整扩展名：`import type { X } from './timeline.ts'`。
- 所有时间都是秒，指**成片时间**（成片第 0 秒 = 0）。帧号 n 对应 t = n / fps。
- 所有作品内路径都相对作品根目录，用正斜杠。

## 改契约的规矩

1. 任何一方需要改，先写明“改什么、为什么、影响前端哪里、影响后端哪里”。
2. 我确认后，由 Claude 改 `shared/`，同一个提交里更新本文件的“变更记录”。
3. 改完通知另一方。Codex 不直接改 `shared/`。

## 格式转换规则（后端实现，前端只看结果）

### nerverforget-timeline-v1 → TimelineData

| 原字段 | 标准字段 | 说明 |
|---|---|---|
| `beats` | `beats` | 原样 |
| `accents` | `accents` | 原样 |
| `bpm` | `bpm` | 原样 |
| `sections[].id/start/end/note` | `sections[]` | `label` 取 `note` 中第一个“：”之前的部分（例如“引子”），没有“：”就用 `id`；`note` 原样保留 |
| `env.mix` | `envelope` | `rate` = 原 `fps`（60），`values` 原样 |
| `duration` | `audioSpan.end` | 这是音频时长（230.515），**不是**成片时长；成片时长取 studio.json |

### nerverforget-lyrics-v1 → cues、speakers

| 原字段 | 标准字段 |
|---|---|
| `lines[].id` | `cues[].id` = `"c" + id` |
| `lines[].start/end/text` | 原样，`kind` = `lyric` |
| `lines[].singer` | `speaker` |
| `singers.<键>.name/color` | `speakers.<键>` |

`chars`（逐字时间）、`conf`、`fit` 等第一版不用，忽略。

### mvmaker-audiomap-v1 → TimelineData（新作品和测试用假作品走这个格式）

| 原字段 | 标准字段 |
|---|---|
| `beats.t` | `beats` |
| `beats.t` 中 `inBar === 0` 的拍 | `downbeats` |
| `tempo.bpm` | `bpm` |
| `sections[].label/start/end` | `sections[]`，`id` = `"s" + 序号` |
| `lyrics[].start/end/text/sub` | `cues[]`，`kind` = `lyric`，`id` = `"c" + index` |
| `frames.rms` | `envelope`，`rate` = `fps` |
| `duration` | `audioSpan.end`；`edit.padStart` 为正时，`audioSpan.start` 仍为 0（静音已计入音轨） |

### lrc → cues

只有句首时间：每句的 `end` = 下一句的 `start`，最后一句的 `end` = 音频结束。空行跳过。时间戳不递增时，修正并写入 `warnings`。

### 通用

- 转换后保证：所有数组按时间升序；`start <= end`；落在 `[0, duration]` 内。修正过的地方写进 `warnings`。
- `sectionsOverride` 存在时整体替换段落。

## 状态流转

```
          ┌──────── AI 或我 ────────┐
 open ──→ fixed ──→ accepted（只有我）
   ↑        │
   │        └──→ returned（只有我）──→ fixed（AI 或我）
   │
 dismissed（只有我，可从 open / fixed / returned 设置）
 accepted、dismissed 都可以由我重新打开为 open
```

## 变更记录

| 版本 | 日期 | 内容 |
|---|---|---|
| v0.1 | 2026-12-17 | 初稿 |
