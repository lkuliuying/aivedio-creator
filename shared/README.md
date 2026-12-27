# 前后端契约（shared/）

第三轮 A 在 P2 基础上增加了[单镜试演](../docs/round-a/README.md)、视频来源取帧和原曲分段映射。试演项目使用 `studio_get_rehearsal` 与 `studio_deliver_take`，普通批注继续用原流程。下方 v0.5 的五工具说明保留为 P2 记录。

> 状态：**v0.5**（2026-12-17）。v0.2 按第二轮评审修订，v0.3 补充 Codex 在 P0 提出的 4 处说明，v0.4 按第三轮讨论补批注分支名，v0.5 为 P2（MCP、静帧、文件监听、本机访问检查）。
> 起草：Claude，2026-12-17

这是前端（Claude）和后端（Codex）之间唯一的约定。有冲突时，以这里的 `.ts` 文件为准。

## 文件

| 文件 | 内容 |
|---|---|
| `rehearsal.ts` | 各版媒体、定位帧、返修请求、有效决定和跨作品参考 |
| `studio-config.ts` | 作品说明文件 `studio/studio.json` 的格式；实时预览页约定 |
| `timeline.ts` | 标准时间轴模型：段落、节拍、文字条、包络 |
| `annotation.ts` | 批注、状态、谁能改什么、截图权限 |
| `api.ts` | 路由表、身份请求头、错误格式、作品文件的提供方式 |
| `events.ts` | 后端推给网页的变化事件，什么变化发什么事件，文件监听规则 |
| `mcp.ts` | MCP 工具：协议铁律、工具定义、给 AI 的说明文字、返回格式（P2） |
| `time.ts` | 时间格式和帧号换算（纯函数，前后端共用，P2 从 `web/` 移来） |
| `taskCard.ts` | 任务书生成（纯函数，前端「复制为任务书」和 MCP 共用，P2 从 `web/` 移来） |
| `index.ts` | 统一导出类型和常量（`time.ts`、`taskCard.ts` 直接按文件导入） |

## 写法规定

- 只用“可擦除”的 TypeScript 语法：不用 `enum`、`namespace`、构造函数参数属性。这样后端可以用 Node 24 直接运行 `.ts`，不用编译，也不用装额外的包。
- 导入时写完整扩展名：`import ... from './timeline.ts'`。
- **只导入类型时必须写 `import type`**。Node 直接运行 `.ts` 时，`import { TimelineData }` 会在运行时报错（已实测）。
- 所有时间都是秒，指**成片时间**（成片第 0 秒 = 0）。帧号 n 对应 t = n / fps。
- 所有作品内路径都相对作品根目录，用正斜杠。

## 改契约的规矩

1. 任何一方需要改，先写明“改什么、为什么、影响前端哪里、影响后端哪里”。
2. 我确认后，由 Claude 改 `shared/`，同一个提交里更新本文件的“变更记录”。
3. 改完通知另一方。Codex 不直接改 `shared/`。

## 格式转换规则（后端实现，前端只看结果）

### 来源分工

- `timeline.timing` 只提供：节拍、小节线、重音、段落、包络、音频时长。
- `timeline.cues` 只提供：文字条、演唱者。**没有配置 `cues` 就没有文字条**，即使 `timing` 文件里带着歌词。
- 两者可以指向同一个文件（例如都指向 `build/audio_map.json`），各取各的部分。
- `sectionsOverride` 存在时整体替换段落，`id` 按顺序生成 `s0`、`s1`…；它按成片时间书写，**不**随 `audio.offset` 平移。

### nerverforget-timeline-v1 → TimelineData

| 原字段 | 标准字段 | 说明 |
|---|---|---|
| `beats` | `beats` | 原样 |
| `accents` | `accents` | 原样 |
| `bpm` | `bpm` | 原样 |
| `sections[].id/start/end/note` | `sections[]` | `label`：`note` 中第一个全角“：”或半角“:”之前的部分（去首尾空白）；`note` 没有冒号就直接用整个 `note`（例如“间奏2”）；`note` 缺失或为空才用 `id`。`note` 原样保留 |
| `env.mix` | `envelope.values` | `envelope.rate` = **该文件自己的 `fps`**（试点为 60） |
| `duration` | 音频时长 | 用于计算 `audioSpan.end`。这是音频时长（230.515），**不是**成片时长 |

### nerverforget-lyrics-v1 → cues、speakers

| 原字段 | 标准字段 |
|---|---|
| `lines[].id` | `cues[].id` = `"c" + id` |
| `lines[].start/end/text` | 原样，`kind` = `lyric` |
| `lines[].singer` | `speaker` |
| `singers.<键>.name/color` | `speakers.<键>` |

`chars`（逐字时间）、`conf`、`fit`、`credits`、`status` 第一版不用，忽略。

### mvmaker-audiomap-v1

作为 timing：

| 原字段 | 标准字段 |
|---|---|
| `beats.t` | `beats` |
| `beats.t[i]`，其中 `beats.inBar[i] === 0` | `downbeats`（按同一下标筛选） |
| `tempo.bpm` | `bpm` |
| `sections[].label/start/end` | `sections[]`，`id` = `"s" + 序号`，`label` 原样 |
| `frames.rms` | `envelope.values`，`envelope.rate` = **该文件自己的 `fps`**（`analyze_audio.py` 默认 30，不一定等于成片帧率） |
| `duration` | 音频时长 |

作为 cues：

| 原字段 | 标准字段 |
|---|---|
| `lyrics[].index` | `cues[].id` = `"c" + index` |
| `lyrics[].start/end/text` | 原样，`kind` = `lyric` |
| `lyrics[].sub` | `sub`，**为空字符串时省略** |

### 时间平移（`audio.offset`）

- `audio.offset` 合法范围是 `0 <= offset < duration`，不允许负数，超出范围 `studio.json` 校验不通过。
- `audioSpan.start = audio.offset ?? 0`；`audioSpan.end = min(duration, audioSpan.start + 音频时长)`；没有 timing 时 `audioSpan.end = duration`。
- `nerverforget-*` 的时间是**音频时间**：加载时所有时间（拍点、段落、文字条）加上 `audio.offset`。
- `mvmaker-audiomap-v1` 的时间已经是成片时间（歌前静音 `padStart` 已计入），`audio.offset` 通常为 0；如果不为 0，同样平移。
- 包络不平移数值，由 `audioSpan.start` 定位（见 `timeline.ts` 的 `Envelope`）。

### 归一化（所有格式通用，平移之后执行）

- **点**（`beats`、`downbeats`、`accents`）：超出 `[0, duration]` 的**丢弃**，不要挤到边上。
- **区间**（`sections`、`cues`）：完全在 `[0, duration]` 之外的丢弃；部分越界的裁剪到边界；裁剪后或原本 `start >= end` 的丢弃。
- 结果按时间升序排列。
- 每一处丢弃或修正都写一条中文 `warnings`，例如“文字条 c12 的结束早于开始，已丢弃”。

### 推迟到 P5 的（P0、P1 不实现）

- LRC、SRT 文字条格式（现在声明会得到 `UNSUPPORTED_FORMAT`）。
- 没有包络数据时从音频计算波形（现在直接省略 `envelope`）。

## 批注规则

### 状态流转

主线：`open`（待处理）→ `fixed`（AI 已改）→ `accepted`（已通过）

| 从 | 到 | 谁能做 | 场景 |
|---|---|---|---|
| open | fixed | AI 或我 | 改完了 |
| returned | fixed | AI 或我 | 打回后又改完了 |
| fixed | accepted | 只有我 | 验收通过 |
| fixed | returned | 只有我 | 验收不通过，打回 |
| fixed | open | 只有我 | 撤回误标的“已改” |
| open / returned / fixed | dismissed | 只有我 | 不采纳 |
| accepted / dismissed | open | 只有我 | 重新打开 |

完整规则以 `annotation.ts` 的 `STATUS_TRANSITIONS` 为准。

### 谁能做什么

| 操作 | 我（user） | AI |
|---|---|---|
| 新建批注 | ✅ | ✅ |
| 编辑批注内容 | ✅ 任何批注 | 只能改自己创建的 |
| 标为“已改” | ✅ | ✅ |
| 其他状态变化 | ✅ | ❌ |
| 上传“改前”截图 | ✅ 可覆盖 | 只在还没有时 |
| 上传“改后”截图 | ✅ | ❌ |

身份由请求头 `X-Studio-Actor` 声明（见 `api.ts`）。写操作缺少或写错这个头一律拒绝，不会默认当成我。

### 并发与写盘（后端实现）

- 新建批注 `rev = 1`。每次写入（编辑、改状态、上传截图）`rev` 加 1。编辑和改状态必须带当前 `rev`，不一致返回 `CONFLICT`，`details` 为 `{ currentRev }`。上传截图不需要带 `rev`。
- 后端对同一条批注（`<作品 id>/<批注 id>`）的写操作排队串行执行，防止两个请求同时通过 `rev` 检查。
- 写文件：先写同目录的临时文件，再改名替换。Windows 下改名遇到 `EPERM`、`EBUSY` 时稍等重试，最多 3 次。
- 批注 id 只允许字母、数字、`-`、`_`（`ANNOTATION_ID_PATTERN`）。
- 某个批注文件损坏（不是合法 JSON 或缺字段）：列表和计数跳过它，在后端日志里记一行；直接读取这一条时返回 `INTERNAL`，message 写明文件名。

## 静帧渲染（v0.5，后端实现）

接口见 `api.ts` 的 `POST /api/projects/:id/stills`。做法与试点 `nerverforget/render/cdp.mjs` 一致：

- Node 自带的 WebSocket 走 Chrome 调试协议，**不装 puppeteer**。无头模式，GPU 参数与试点相同（`--headless=new --ignore-gpu-blocklist --enable-gpu --use-angle=d3d11 --enable-unsafe-webgpu --hide-scrollbars --mute-audio` 以及三个防后台节流参数）。
- 浏览器查找顺序：环境变量 `STUDIO_CHROME` → Chrome（`Program Files`、`Program Files (x86)`、`%LOCALAPPDATA%\Google\Chrome\Application`）→ Edge。都没有 → `RENDER_FAILED`。
- `--remote-debugging-port=0`，从浏览器的标准错误读 `DevTools listening on ws://...` 得到地址。配置目录用系统临时目录下新建的文件夹。
- 视口设为成片尺寸（`Emulation.setDeviceMetricsOverride`，`deviceScaleFactor: 1`），页面地址用 `liveUrl()`（`api.ts`）加 `http://127.0.0.1:<实际端口>` 前缀。
- 等 `window.__ready`（60 秒），期间 `window.__error` 有值 → `RENDER_FAILED`，message 带上它。然后 `await window.renderFrame(t)`（30 秒），再 `Page.captureScreenshot({ format: 'png' })`。原图超过 1 MB 时再截一张 `format: 'jpeg', quality: 85` 作为 `preview`。
- **全局最多 1 个后台浏览器**，空闲 5 分钟关闭。渲染请求排队串行执行。
- **代码变化必须重新加载页面。** 后台页面记下打开时的（作品、预览页、风格、尺寸）和该作品的“文件版本号”。文件版本号：该作品每发一次 `project.files_changed` 或 `project.config_changed` 加 1。作品当前没有被监听（没人打开）时，每次渲染都重新加载。任一不同 → 重新 `Page.navigate` 并等 `__ready`。打开页面前 `Network.setCacheDisabled({ cacheDisabled: true })`。
- 调试连接意外断开：关掉浏览器，本次请求重试一次。
- **关闭**：先发 `Browser.close`，2 秒内没退出就 `taskkill /PID <pid> /T /F`（结束整棵进程树）；再删临时配置目录，遇到占用重试几次，删不掉只记警告。后端正常退出、`SIGINT`、`SIGTERM` 时都要关。
- 静帧存 `studio/cache/stills/`，文件名 `s_<毫秒时间戳>_<t 保留 3 位小数>.png`（压缩版同名 `.jpg`）。最多保留最近 50 张原图（连同压缩版一起删）。
- **可测试**：浏览器启动做成可替换的接口（例如 `createStillRenderer({ launchBrowser })`），`npm run test:backend` 用模拟浏览器测路由、排队、重新加载判断、超时、清理和错误码。真 Chrome 的冒烟脚本 `server/smoke-still.ts` 单独运行，不进 `test:backend`。

## 小约定

- 新建批注返回 201，其余成功返回 200。
- 批注列表按 `time.start` 升序，相同时按 `createdAt` 升序。
- 作品不是 git 仓库时，`git` 字段省略，不报错。
- 风格分支默认选第一个选项。
- 请求的文件片段（Range）超出范围：返回 416，错误码 `BAD_REQUEST`，并带 `Content-Range: bytes */<文件大小>`。
- 时间数据文件不存在 → `NOT_FOUND`；存在但内容坏了或结构不对 → `CONFIG_INVALID`。

## 变更记录

| 版本 | 日期 | 内容 |
|---|---|---|
| v0.1 | 2026-12-17 | 初稿 |
| v0.2 | 2026-12-17 | 按 `review/agy/r02-核对.md` 修订：写操作必须带身份请求头；AI 只能改自己的批注、不能覆盖已有“改前”截图、不能传“改后”截图；编辑时记下旧值；截图上传不需要 rev、禁缓存；新增 `fixed → open`；冲突时返回当前 rev；串行写入和原子写盘；`ProjectDetail.rootDir`；`audio` 改为可选，视频模式用视频自带的声音；timing 和 cues 各管各的；包络采样率取数据文件自己的 fps；段落名和空翻译规则；时间平移和越界处理；事件过滤和“什么变化发什么事件”；`studio.json` 校验范围；地址拼接函数 `filesUrl`；LRC 和音频算波形推迟到 P5 |
| v0.3 | 2026-12-17 | 补充 Codex 在 P0 提出的 4 处说明：Range 超出范围返回 416 + `BAD_REQUEST`；数据文件不存在为 `NOT_FOUND`、内容损坏为 `CONFIG_INVALID`；`sectionsOverride` 按成片时间、不平移；`audio.offset` 范围 `0 <= offset < duration`。**后端待改**：`audio.offset` 的范围校验（目前接受任意有限数值），并入 P1 后端任务 |
| v0.4 | 2026-12-17 | 按 `review/agy/r03-核对.md`：`Annotation.git` 增加 `branch?`，创建时实时读取；修正 `annotation.ts` 中“编辑不写 history”的笔误（新建、编辑、改状态都写，只有上传截图不写）；单个批注文件损坏时，列表和计数跳过它并在后端日志记录，不让整个接口失败 |
| v0.5 | 2026-12-17 | P2，按 `docs/p2/设计.md` v0.2 和 `review/agy/r05-核对.md`：新增 `mcp.ts`（MCP 进程、协议铁律、5 个工具、给 AI 的说明文字、返回格式）；`time.ts`、`taskCard.ts` 从 `web/` 移到这里，任务书分 `clipboard` / `mcp` 两种结尾；`api.ts` 新增静帧接口（`StillRequest`、`StillResult`，读取路由）、错误码 `FORBIDDEN`、`RENDER_FAILED`、Host 和 Origin 检查、共用的 `liveUrl()`；`events.ts` 新增 `project.git_changed`，写明文件监听规则（只监听有人打开的作品、排除和例外、文件名为空、出错重建）；README 新增“静帧渲染”。`clips`、`jobs` 推迟 |
