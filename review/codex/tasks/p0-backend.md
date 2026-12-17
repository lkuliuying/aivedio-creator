# Codex 任务书 · P0 后端：读取作品与时间轴

你是这个项目的后端开发者。请用中文写汇报。

## 项目与角色

- 项目：代码绘制视频的本地工作台，目录 `F:\Program\videocut\Software`（git 仓库，分支 main）。
- 分工：Claude 负责前端和协调，你负责后端（`server/`），AGY 只做评审，用户做决策。
- 先读这些文件：
  - `docs/方案.md`（重点：第 4、5、7、11 节）
  - `shared/README.md` 和 `shared/*.ts`：**前后端契约，是唯一标准**
  - `fixtures/demo-project/`（测试用假作品，含 `README.md`）

## 本轮目标（P0）

实现后端的“只读”部分：扫描作品、读取并校验 `studio.json`、把时间数据转换成标准时间轴、提供作品文件。

### 要做

1. **入口** `server/main.ts`：
   - 参数 `--port`（默认 `DEFAULT_SERVER_PORT` = 8790）、`--projects-root`（默认为 Software 的上一级目录，即 `F:\Program\videocut`；相对路径按当前工作目录解析）。
   - 只监听 `127.0.0.1`。启动后打印一行中文：地址和作品总目录。
   - 运行方式：`node server/main.ts`（Node 24 直接运行 .ts，不编译）。
2. **路由**（以 `shared/api.ts` 的注释为准）：
   - `GET /api/health`
   - `GET /api/projects`：扫描作品总目录下**一层**子文件夹，有 `studio/studio.json` 的算作品，按 id 排序。`counts` 本轮全部为 0（批注是下一轮的事）。`studio.json` 有问题时按契约回退并填 `configError`。
   - `GET /api/projects/:id`：含 `rootDir`（正斜杠绝对路径）、`filesBase`（`/files/<id>/`）、`git`（见下）。
   - `GET /api/projects/:id/timeline`：按 `shared/README.md` 的“格式转换规则”实现。
   - `GET /files/:id/<路径>`：按 `shared/api.ts` 的“作品文件”一节实现：`no-store`、支持 Range（单段即可，返回 206 和 `Content-Range`；Range 不合法返回 416）、常见文件的 Content-Type（html、js、mjs、css、json、png、jpg、webp、svg、woff2、ttf、otf、mp3、wav、ogg、mp4、webm）、路径校验。
   - 其他 `/api/*` 返回 404 的 `ApiError`。
   - 如果 `web/dist/` 存在，`/` 和其他非 `/api`、非 `/files` 路径从它提供静态文件（找不到的回退到 `web/dist/index.html`）；不存在就返回一段中文提示。
3. **studio.json 校验**：按 `shared/api.ts` 的“校验范围”。不认识的格式名 → `UNSUPPORTED_FORMAT`（包括 `lrc`、`srt`）。
4. **三个转换器**：`nerverforget-timeline-v1`、`nerverforget-lyrics-v1`、`mvmaker-audiomap-v1`（作 timing 和作 cues 两种用法），加上“来源分工”“时间平移”“归一化”和 `warnings`。
   - 原始格式参考（只读，不要修改）：`F:\Program\videocut\nerverforget\data\timeline.json`、`F:\Program\videocut\nerverforget\data\lyrics.json`；`F:\Program\videocut\_skills\mv-maker\scripts\analyze_audio.py` 第 18–45 行和第 820–845 行。
5. **时间轴缓存**：按 `studio.json` 和数据文件的修改时间判断是否失效即可（本轮不做文件监听）。
6. **git 信息**：在作品目录运行 `git rev-parse --short HEAD`、`git status --porcelain`、`git rev-parse --abbrev-ref HEAD`（用 `execFile`，超时 3 秒）。不是 git 仓库或 git 失败就省略 `git` 字段，不报错。
7. **错误**：所有错误按 `ApiError` 返回，`message` 用中文。未捕获异常返回 `INTERNAL`，不让进程退出。

### 不要做（下一轮）

批注、截图、事件推送、文件监听、MCP、渲染。

## 硬性规定

- **只改 `server/`**。不要改 `shared/`、`web/`、`fixtures/`、`docs/`、`package.json`、`tsconfig.json`。觉得契约或配置需要改，写进汇报的“契约问题”一节，由 Claude 处理。
- **零依赖**：只用 Node 24 内置模块（`node:http`、`node:fs`、`node:path`、`node:child_process`、`node:test` 等）。**不要安装任何包**，不要运行 `npm install`。
- **只用可擦除的 TypeScript 语法**（见 `shared/README.md`“写法规定”），只导入类型时写 `import type`，导入路径带 `.ts` 扩展名。
- 不要修改 `F:\Program\videocut` 下任何作品的文件。
- 不要提交 git，不要切换分支。Claude 验收后提交。
- Windows 路径：内部统一用 `node:path`，对外（`rootDir`、warnings）用正斜杠。文件名含中文、空格、`&`，务必正确处理编码。

## 测试

- 测试文件放在 `server/` 下，命名 `*.test.ts`，用 `node:test` 和 `node:assert`。
- 转换器单元测试：自己在 `server/test-data/` 准备小样本（照原始格式的结构缩写，不要复制整份 478 KB 的 timeline.json），覆盖：
  - 段落名三种情况：“引子：xxx” → “引子”；“间奏2”（无冒号）→ “间奏2”；note 为空 → id；
  - 空翻译省略、有翻译保留；
  - `audio.offset` 平移；越界的点被丢弃、越界的区间被裁剪或丢弃，并写入 warnings；
  - 包络采样率取数据文件自己的 fps（假作品是 30，成片也是 30；另造一个 60 的样本）；
  - `downbeats` 按 `inBar === 0` 筛选；没有配置 cues 时文字条为空。
- 集成测试：在随机端口启动服务，`--projects-root` 指向 `fixtures`，验证：作品列表含 `demo-project`；详情的 `rootDir`、`filesBase`；时间轴的 `duration` 为 12、`audioSpan.end` 为 10、3 条文字条且第 1、3 条没有 `sub`；`/files/demo-project/src/index.html` 返回 200；`/files/demo-project/song.mp3` 带 `Range: bytes=0-99` 返回 206 和 100 字节；`/files/demo-project/studio/studio.json` 和 `/files/demo-project/../package.json` 返回 404；坏的 `studio.json`（在系统临时目录里造一个作品总目录）在列表里带 `configError`。
- 测试不能写入 `fixtures/` 或任何作品目录；需要写文件就用系统临时目录。

## 验收命令（必须跑通才能汇报完成）

```
npm run test:server
```

说明：`@types/node` 还没安装，所以本轮 `npm run typecheck` 会因为缺少 Node 类型而报错，**不作为本轮验收条件**。但代码要按 strict 模式写好类型，装上后应能通过。

## 汇报格式

1. 完成了什么（按上面“要做”逐条对应）；
2. 新增和修改的文件列表；
3. 验收命令的完整输出（最后的通过/失败统计）；
4. 与契约不一致或你不确定的地方（“契约问题”）；
5. 没做或没验证的内容。
