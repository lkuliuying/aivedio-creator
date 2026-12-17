# Codex 任务书 · P1 后端：批注、截图、事件推送

你是这个项目的后端开发者。请用中文写汇报。P0 的后端是你写的，已经验收并提交（`d837fee`）。

## 先读

- `shared/README.md` 和 `shared/*.ts`：**契约 v0.4，唯一标准**。比 P0 时多了：v0.3（416、数据文件损坏、`sectionsOverride` 不平移、`audio.offset` 范围）、v0.4（`Annotation.git.branch`、history 注释修正、损坏批注文件的处理）。看 README 末尾的变更记录。
- `docs/p1/设计.md` 第 6 节（后端范围），以及第 1、3.3、4.2、4.3 节（了解前端怎么用你的接口）。
- 你在 P0 写的 `server/`。

## 本轮要做

1. **契约 v0.3 遗留**：`studio.json` 校验 `audio.offset` 必须满足 `0 <= offset < duration`。
2. **批注接口**（`shared/api.ts` 路由表）：新建（201）、列表（排序、`?status=` 过滤与校验）、读取、编辑（PATCH）、改状态（POST .../status）。逐条落实 `shared/annotation.ts` 和 `shared/README.md`“批注规则”：
   - 写操作必须带 `X-Studio-Actor`，按 `ACTOR_HEADER_PATTERN` 校验，缺少或不合法返回 400，**绝不默认当成 user**；GET 不要求。
   - id 由后端生成，符合 `ANNOTATION_ID_PATTERN`；`:aid` 也按它校验。
   - 新建：`rev = 1`，`status = 'open'`，写 `created` 历史；**实时读取**作品的 git 状态（head、dirty、branch），不用缓存；校验输入（`text` 去空白后非空、`end > start`、时间在 `[0, duration]` 内、坐标在 0..1、框的宽高为正且不超出画面、`source.previewId` 在 `studio.json` 的 previews 里存在）。
   - 编辑：权限（AI 只能改 `author.kind === 'ai'` 的）、`time` 整体替换、`region: null` 清除、至少改一个字段、`edited` 历史记 `previous`。
   - 改状态：按 `STATUS_TRANSITIONS` 检查来源状态和身份，写 `status` 历史（带 `note`、`commits`、`files`）。
   - `rev` 不一致返回 409，`details: { currentRev }`。
   - **同一条批注的写操作串行执行**（按 `<作品 id>/<批注 id>` 排队）；新建也要防 id 冲突。
   - **原子写盘**：同目录临时文件 → 改名；Windows 下 `EPERM`、`EBUSY` 稍等重试，最多 3 次。
   - **损坏的批注文件**：列表和计数跳过并 `console.warn` 一行；直接读取那一条返回 `INTERNAL`，message 写明文件名。
   - **首次写入**：作品的 `studio/` 或 `studio/annotations/`、`studio/shots/` 不存在就创建；`studio/.gitignore` 不存在就创建，内容为两行：`# 工作台数据不进作品的 git（方案 D8）` 和 `*`。
3. **截图**：上传（PUT .../shots/:slot）和读取（GET .../shots/:file），按 `SHOT_RULES` 检查权限，`Content-Type` 只接受 `image/webp`、`image/jpeg`，上限 2 MB（超出 413），`t`、`w`、`h` 参数校验；文件名固定为 `<批注id>-<slot>.<webp|jpg>`，覆盖时删除该槽位的旧文件（包括扩展名不同的）；读取时校验单层文件名、`Cache-Control: no-store`；上传不需要 `rev`，成功后 `rev + 1`、不写 history，返回 `{ annotation, shot }`。
4. **事件推送** `GET /api/events`（`shared/events.ts`）：
   - `Content-Type: text/event-stream`，`Cache-Control: no-store`；连接后先发 `hello`；每 25 秒发 `: ping`。
   - `?project=<id>` 只推该作品的事件，id 不存在返回 404（普通 JSON 错误，不建立事件流）。
   - 批注新建、编辑、改状态、上传截图之后，发 `annotation.changed`，带最新的完整批注。
   - 客户端断开后清理，不泄漏定时器和监听。
5. **作品列表计数**：`counts` 按实际批注统计（跳过损坏的文件）。

## 不要做

文件监听和 `project.files_changed` / `project.config_changed`（P2）、MCP、渲染、批注删除接口。

## 硬性规定（与 P0 相同）

- **只改 `server/`**。不要改 `shared/`、`web/`、`fixtures/`、`docs/`、`package.json`、`tsconfig*.json`。觉得契约需要改，写进汇报的“契约问题”，由 Claude 处理。
- **零依赖**，只用 Node 24 内置模块，**不要安装任何包**，不要运行 `npm install`。
- 只用可擦除的 TypeScript 语法；只导入类型时写 `import type`；导入路径带 `.ts`。
- **不要修改 `F:\Program\videocut` 下任何作品的文件**（包括 `nerverforget/studio/`），也不要对真作品发起写请求。
- 不要提交 git，不要切换分支。
- 前端正在由 Claude 同时开发，`web/` 下的文件可能随时变化，与你无关，不要理会也不要修改。

## 测试

- 新测试放在 `server/` 下，`*.test.ts`，`node:test` + `node:assert`。
- **所有会写文件的测试，都在系统临时目录里复制一份 `fixtures/demo-project` 来跑**，测试结束删除。不要写 `fixtures/`。
- 至少覆盖：
  - 身份请求头：缺少、写错、`user`、`ai:codex`；GET 不需要。
  - 新建：rev=1、状态 open、created 历史、输入校验的各种 400、previewId 不存在；`studio/.gitignore` 自动创建且内容正确。
  - git：在临时目录里 `git init` 并提交一次，新建批注的 `git.head`、`git.branch`、`git.dirty` 正确；然后改一个文件，再新建一条，`dirty` 为 true（证明没缓存）；不是 git 仓库时省略 `git`。
  - 编辑：AI 改 user 的批注被拒（403）；AI 改自己的可以；`time` 整体替换；`region: null`；`previous` 记录旧值；rev 冲突 409 且 `details.currentRev` 正确。
  - 状态：`STATUS_TRANSITIONS` 中每一条允许的变化各测一次；AI 设 `accepted` / `dismissed` 被拒；不存在的变化被拒。
  - 并发：同一条批注同时发 10 个带相同 rev 的编辑，恰好 1 个成功、9 个 409，最终文件是合法 JSON。
  - 截图：webp 和 jpeg 上传；不支持的类型 415 或 400（按契约选择，没有写明就用 400 并在汇报里说明）；超过 2 MB 返回 413；AI 覆盖已有 before 被拒、AI 传 after 被拒；先传 webp 再传 jpeg 后旧文件被删除；读取带 `no-store`；非法文件名 404；上传后 rev+1 且 history 长度不变。
  - 损坏文件：手动写一个坏的 JSON，列表跳过、计数不含它、直接读取返回 500 `INTERNAL`。
  - 事件推送：建立连接收到 hello；新建批注后收到 `annotation.changed`；`?project=` 过滤（另一个作品的事件收不到）；不存在的 project 返回 404；断开后服务端没有残留（可以检查内部连接数，或用合理的替代方法验证）。
  - `audio.offset`：负数、等于 duration 时 `CONFIG_INVALID`。

## 验收命令（必须跑通才能汇报完成）

```
npm run test:backend
```

（= 契约和后端的 strict 类型检查 + 全部后端测试。`@types/node` 已安装，不需要再借用其他项目的类型。不要运行 `npm test`，它包含正在开发中的前端。）

## 汇报格式

1. 完成了什么（按“本轮要做”逐条对应）；
2. 新增和修改的文件列表；
3. 验收命令的完整输出（最后的统计）；
4. 契约问题（与契约不一致、契约没写清、你做了选择的地方）；
5. 没做或没验证的内容；
6. 是否有命令在沙箱外执行，执行了什么、为什么。
