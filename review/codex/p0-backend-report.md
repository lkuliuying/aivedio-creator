# P0 后端开发汇报

**已完成。`npm run test:server` 验收通过，15 项测试全部通过，0 项失败。**

仅在 `server/` 下新增文件，未修改契约、前端、假作品或真实作品，未安装依赖，未提交 Git。

## 1. 完成内容

| 任务 | 实现情况 |
|---|---|
| ① 服务入口 | 支持两个命令行参数及默认值，仅监听 `127.0.0.1`，启动时打印中文地址和作品总目录 |
| ② HTTP 路由 | 已实现健康检查、作品列表、作品详情、时间轴、作品文件及前端静态托管 |
| ③ 配置校验 | 校验必填字段、类型、数值、预览来源及嵌套字段。坏配置按契约回退，未知格式返回 `UNSUPPORTED_FORMAT` |
| ④ 时间轴转换 | 完成三种格式转换，支持来源分工、时间平移、排序、裁剪、丢弃、中文警告及段落覆盖 |
| ⑤ 时间轴缓存 | 根据配置及数据文件的修改时间、大小和实际路径判断失效。同一数据文件供两种来源使用时只读取一次 |
| ⑥ Git 信息 | 使用 `execFile` 并行执行三个 Git 命令，超时 3 秒，失败时省略 `git` |
| ⑦ 错误处理 | 统一返回中文 `ApiError`，请求处理中的意外异常返回 `INTERNAL` |

作品文件服务已支持指定的全部 MIME 类型、`no-store`、单段 Range、中文及特殊字符编码，并检查路径穿越和目录联接越界。

可以直接启动假作品服务：

```powershell
node server/main.ts --projects-root fixtures
```

默认地址为 `http://127.0.0.1:8790`。

## 2. 新增和修改的文件

共新增 **13 个文件**，没有修改已有文件。

| 文件 | 用途 |
|---|---|
| [server/main.ts](server/main.ts) | 命令行入口 |
| [server/server.ts](server/server.ts) | HTTP 路由及响应处理 |
| [server/projects.ts](server/projects.ts) | 作品扫描、详情、Git 和缓存 |
| [server/config.ts](server/config.ts) | JSON 读取及配置校验 |
| [server/timeline.ts](server/timeline.ts) | 时间轴转换与归一化 |
| [server/files.ts](server/files.ts) | 文件流、Range、静态页面 |
| [server/paths.ts](server/paths.ts) | 路径解码及访问边界 |
| [server/errors.ts](server/errors.ts) | 统一错误处理 |
| [server/server.test.ts](server/server.test.ts) | HTTP 集成测试及配置校验测试 |
| [server/timeline.test.ts](server/timeline.test.ts) | 转换器单元测试 |
| [server/test-data/timeline.json](server/test-data/timeline.json) | 60 Hz 时间数据样本 |
| [server/test-data/lyrics.json](server/test-data/lyrics.json) | 演唱者及歌词样本 |
| [server/test-data/audio_map.json](server/test-data/audio_map.json) | 60 Hz Audio Map 样本 |

## 3. 验收结果

运行环境为 Node.js `v24.14.0`。

执行命令：

```powershell
npm run test:server
```

最终完整输出：

```text
> videocut-studio@0.0.1 test:server
> node --test "server/**/*.test.ts"

▶ 命令行从相对路径启动假作品服务
  ✔ 健康检查、列表与作品详情 (88.4372ms)
  ✔ 成片 12 秒、音频 10 秒、三条歌词及 30 Hz 包络 (2.8742ms)
  ✔ 预览页禁缓存，支持首段、尾段、开放及无效 Range (17.646ms)
  ✔ 拒绝私有目录、路径越界、非法编码和空段 (7.3503ms)
✔ 命令行从相对路径启动假作品服务 (260.8033ms)
✔ 只扫描一层，坏配置回退，未支持格式和缺失数据分别报错 (110.1738ms)
✔ 配置校验覆盖嵌套字段、非正尺寸、重复预览和错误类型 (0.5403ms)
✔ 中文、空格、& 文件名可读，目录联接不能指向作品外或 studio (80.8285ms)
✔ 更新数据、更新配置或删除数据后，缓存不返回旧时间轴 (24.2988ms)
✔ 没有前端时显示中文提示，构建后提供静态文件和单页路由回退 (11.9603ms)
✔ 试点格式提取段落名、原备注和演唱者，平移后按时间排序，包络保留 60 Hz (1.285ms)
✔ audio_map 按原下标取小节线，平移一次，空翻译省略，有翻译保留 (0.189ms)
✔ timing 不提取歌词，cues 不提供音频时长、节拍或包络 (0.1052ms)
✔ 平移后保留边界点，丢弃越界点、无效区间，裁剪部分越界区间并逐处警告 (0.1695ms)
✔ 手工段落使用成片时间，按配置顺序编号，整体覆盖原段落 (0.1381ms)
ℹ tests 15
ℹ suites 0
ℹ pass 15
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 628.1063
```

**额外验证**

- 临时引用本机已有的 `@types/node` 24.19.2，使用项目原有 `tsconfig.json` 执行 strict 类型检查，通过，退出码为 0。
- 使用假作品配置和 Software 仓库只读验证 Git 成功分支，实际取得 `{ head: "0c636aa", dirty: true, branch: "main" }`。
- 首次集成测试发现 Windows 下 Git 子进程尚未退出导致临时目录被占用，已修复并重新验收，残留临时目录已清理。

默认沙箱限制 Node 创建测试子进程，最终验收经审批在沙箱外执行。

## 4. 契约问题

有四处建议 Claude 明确，均不阻塞当前联调。

| 问题 | 当前实现 | 建议 |
|---|---|---|
| HTTP 416 对应的错误码 | `416 BAD_REQUEST`，附带 `Content-Range: bytes */文件大小` | 在 `shared/api.ts` 明确 416 使用哪个错误码 |
| 时间数据文件损坏 | 文件不存在返回 `404 NOT_FOUND`，JSON 损坏或结构错误返回 `422 CONFIG_INVALID` | 明确 `CONFIG_INVALID` 是否包含引用的数据文件 |
| `sectionsOverride` 是否平移 | 按 `studio.json` 的成片时间处理，不额外加 `audio.offset` | 在转换规则里明确这一点 |
| `audio.offset` 的合法范围 | 接受有限数值，严格按契约公式计算 `audioSpan` | 明确是否允许负偏移及超过成片总时长的偏移 |

以上均未修改 `shared/`。

## 5. 未做或未验证的内容

- 按任务范围，未实现批注、截图、事件推送、文件监听、MCP 和渲染。
- 未实现 LRC、SRT 解析及音频解码计算包络。
- 已只读核对《我不曾忘记》的原始数据结构，自动测试使用假作品和缩写样本。尚未对真实作品进行完整 HTTP 联调。
- 尚未验证浏览器实际播放、拖动定位及前端交互。
- 未安装 `@types/node`，因此额外类型检查使用外部已有类型声明，没有将项目原始 `npm run typecheck` 计作本轮验收。
- 未提交 Git，分支仍为 `main`，等待 Claude 验收。

**P0 后端已具备前后端联调条件。**