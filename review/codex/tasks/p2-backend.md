# Codex 任务书 · P2 后端：MCP、文件监听、静帧渲染、本机访问检查

你是这个项目的后端开发者。请用中文写汇报。P0、P1 的后端是你写的，已经验收并提交（最近一次后端修订见 `19d69a1`）。

## 先读

- `shared/README.md` 和 `shared/*.ts`：**契约 v0.5，唯一标准**。本轮新增和改动的部分：
  - `shared/mcp.ts`（新文件）：MCP 进程、**协议铁律 10 条**、5 个工具的定义和说明文字、每个工具的返回格式。工具定义（`MCP_TOOLS`）、说明文字（`MCP_INSTRUCTIONS`、`MCP_TEXT`）**直接导入使用，不要复制改写**。
  - `shared/api.ts`：静帧接口（`StillRequest`、`StillResult`、两条路由）、错误码 `FORBIDDEN`、`RENDER_FAILED`、“只接受本机网页”（Host 和 Origin 检查）、`liveUrl()`。
  - `shared/events.ts`：新事件 `project.git_changed`；文件监听规则（只监听有人打开的作品、排除和例外、文件名为空、出错重建）；“什么变化发什么事件”表格新增的行。
  - `shared/README.md` 新增“静帧渲染”一节。
  - `shared/time.ts`、`shared/taskCard.ts`：从 `web/` 移来的纯函数。MCP 的 `studio_get_annotation` 用 `buildTaskCard({ ..., mode: 'mcp' })` 生成任务书。
- `docs/p2/设计.md` v0.2：第 2、3.1、6、7 节是后端范围；第 1 节了解完整流程。
- 试点的无头渲染脚本（只读参考，**不要修改**）：`F:\Program\videocut\nerverforget\render\cdp.mjs`、`still.mjs`。
- 你在 P0、P1 写的 `server/`。

## 本轮要做

### 1. 本机访问检查（`shared/api.ts`“只接受本机网页”）

- 对**所有**请求（含 GET、SSE、`/files`、`/shots`、静帧）做 Host 检查和 Origin 检查，不通过返回 403 `FORBIDDEN`。
- 白名单按实际监听端口生成（`server.address().port`），加上 `127.0.0.1:5173`、`localhost:5173`；不区分大小写。
- 现有测试如果用了别的 Host 写法，要一起调整。

### 2. 文件监听与事件（`shared/events.ts`）

- 按订阅开关：作品有带 `?project=<id>` 的 SSE 订阅时开始监听，最后一条断开 5 秒后停止；不带过滤的订阅不触发监听。
- `fs.watch(作品目录, { recursive: true })`；**必须处理 `error` 事件**（记日志、2 秒后重建，不能让后端崩溃）。
- 文件名归一化（`\` → `/`，按小写比较前缀）；文件名为 `null` 时当作有变化，`paths: []`。
- 排除与例外按契约；`studio/studio.json` 变化后重新计算例外集合，并且**先清时间轴缓存再发** `project.config_changed`。
- 合并 300 毫秒；同一批里既有配置类又有普通文件时，`config_changed` 先于 `files_changed`。
- git：`.git/HEAD`、`.git/index`、`.git/logs/HEAD` 变化时，合并后重新读 git 信息，和上次不同才发 `project.git_changed`；发 `files_changed` 时也顺便比较一次。
- 每个作品维护一个“文件版本号”：每发一次 `files_changed` 或 `config_changed` 加 1。静帧渲染用它判断要不要重新加载页面。
- 后端退出时关闭所有 watcher。

### 3. 静帧渲染（`shared/api.ts` 静帧接口 + `shared/README.md`“静帧渲染”）

- `POST /api/projects/:id/stills` 和 `GET /api/projects/:id/stills/:file`，逐条按契约实现：参数校验、默认值、文件命名、最多 50 张、`preview` 压缩版、错误码。
- 浏览器管理按 README：查找顺序、`--remote-debugging-port=0` 读标准错误拿地址、临时配置目录、全局最多 1 个、空闲 5 分钟关闭、排队串行、按（作品、预览页、风格、尺寸、文件版本号）判断是否重新加载、禁用缓存、连接断开重试一次、`Browser.close` → `taskkill /T /F` → 删目录。
- 后端正常退出、`SIGINT`、`SIGTERM` 时关闭浏览器（看一下现在的 `server/main.ts` 怎么退出的，接进去）。
- **浏览器启动做成可替换的接口**，测试用模拟浏览器（不启动真 Chrome）。
- 另写 `server/smoke-still.ts`：用真 Chrome 对一个作品渲染一张静帧并打印路径、尺寸、耗时，用法写在文件开头注释里（参数：作品总目录、作品 id、t）。**它不进 `test:backend`**，由 Claude 在联调时运行；你在沙箱里能跑就跑一下，跑不了在汇报里说明。

### 4. MCP 进程（`shared/mcp.ts`）

- 新文件 `server/mcp.ts`：`node server/mcp.ts --actor ai:<名字> [--url ...]`。
- 核心逻辑写成可测试的函数（例如 `runMcp({ input, output, error, baseUrl, actor, fetch? })`，输入输出是流），`mcp.ts` 只在作为入口运行时接上 `process.stdin` / `process.stdout`。这样测试不必启动子进程（沙箱里启动子进程可能报 `spawn EPERM`）。
- 10 条协议铁律逐条做到；5 个工具按“返回内容”一节实现。
- 读截图和静帧时走 HTTP（`GET .../shots/:file`、`GET .../stills/:file`），转 base64；超过 `MCP_INLINE_IMAGE_MAX_BYTES` 时按契约改为文字。
- `studio_get_annotation` 需要作品详情和时间轴才能生成任务书：分别请求 `GET /api/projects/:id` 和 `.../timeline`。时间轴读取失败时任务书照样生成（用空时间轴：没有段落和歌词），不要让整个工具失败。
- `studio_list_projects` 对每个配置正常的作品请求详情，拼出 `McpProjectItem`。
- 视频模式的批注：`McpAnnotationInfo.previewId` 填第一个实时预览页的 id（没有实时预览页就填批注自己的 `previewId`），`sourceType: 'video'`。

## 不要做

渲染视频片段（`clips`、`jobs`）、批注删除、AI 新建批注的 MCP 工具、任何前端代码。

## 硬性规定（与 P0、P1 相同）

- **只改 `server/`**。不要改 `shared/`、`web/`、`fixtures/`、`docs/`、`package.json`、`tsconfig*.json`。觉得契约需要改，写进汇报的“契约问题”，由 Claude 处理。
- **零依赖**，只用 Node 24 内置模块，**不要安装任何包**，不要运行 `npm install`。
- 只用可擦除的 TypeScript 语法；只导入类型时写 `import type`；导入路径带 `.ts`。
- **不要修改 `F:\Program\videocut` 下任何作品的文件**（包括各作品的 `studio/`、`render/`），也不要对真作品发起写请求或渲染请求。
- 不要提交 git，不要切换分支。
- 前端正在由 Claude 同时开发，`web/` 下的文件可能随时变化，与你无关。

## 测试

- 新测试放在 `server/` 下，`*.test.ts`，`node:test` + `node:assert`。写文件的测试都在系统临时目录复制 `fixtures/demo-project` 来跑，结束删除。
- 完成标准：`npm run test:backend` 全部通过（含类型检查）。
- 至少覆盖：
  - **Host / Origin**：正确的 Host 通过；`evil.com`、`127.0.0.1:1234`（错端口）、`localhost:5173` 和 `127.0.0.1:5173` 的通过/拒绝符合契约；带错误 Origin 的 GET 和 POST 被拒（403 `FORBIDDEN`）；不带 Origin 的通过。
  - **文件监听**：没订阅时不监听；订阅后改普通文件收到 `files_changed`（`paths` 正确、正斜杠）；连续快速改多个文件只收到一次（合并）；改 `studio/studio.json` 收到 `config_changed` 且时间轴缓存已失效；改 `timeline.timing` 指向的文件两条都发、顺序正确；改 `out/`、`node_modules/`、`studio/annotations/` 下的文件不发；在临时目录 `git init` 后提交一次，收到 `git_changed` 且 `head` 是新的；最后一条订阅断开 5 秒后 watcher 关闭（可以用更短的可配置时间测）；watcher 出 `error` 时不崩溃并重建（可以用可注入的 watch 函数模拟）。
  - **静帧（模拟浏览器）**：参数校验的各种 400；默认预览页和风格；返回字段齐全、`url` 可以读到图片、`no-store`；第二次同参数渲染不重新加载页面，发生文件变化后会重新加载；作品没被监听时每次都重新加载；两个并发请求串行执行；页面 `__error` → `RENDER_FAILED`；超时 → `RENDER_FAILED`；超过 50 张时删最旧的；原图超过 1 MB 时有 `preview`；静帧接口不带身份请求头 → 400；读取非法文件名 → 404；空闲超时后浏览器被关闭。
  - **MCP（流测试，不启动子进程）**：`initialize` 的版本协商（支持的版本原样回、不支持的回最新）；通知不回复；`id: 0` 正常回复；未知方法 `-32601`；坏 JSON `-32700`；一条消息跨两个数据块、`\r\n` 结尾都能解析；`tools/list` 返回 `MCP_TOOLS`；5 个工具各自成功一次（对接一个用临时目录启动的真实后端）；`studio_mark_fixed` 空白 note、rev 冲突、AI 不能做的事都返回 `isError` 和中文说明；后端没启动时返回 `MCP_TEXT.serverDown`；两个并发工具调用的输出是两条完整的 JSON 行；输入结束后退出；标准输出里没有任何非协议内容。

## 汇报

写到 `review/codex/p2-backend-report.md`：
1. 改了哪些文件、各自做什么。
2. 测试结果（`npm run test:backend` 的最后几行，测试总数）。哪些测试在沙箱外运行或需要审批，说明原因。
3. `smoke-still.ts` 是否实跑过，结果如何。
4. 与契约不一致或你认为契约有问题的地方（“契约问题”）。
5. 还没做或没验证的。
