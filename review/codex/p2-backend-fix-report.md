# P2 后端修正汇报

**五项修正全部完成，验收测试 57 项全部通过。** 仅修改 `server/`，未提交 Git。

## 1. 逐条修正情况

| 核对表 | 修正内容 | 状态 |
|---|---|---|
| 第 1 条 | Chrome 获取调试地址后，立即调用 `child.stderr.resume()`，持续排空日志。 | ✅ |
| 第 6 条 | MCP 兼容 `null` 参数，保留其他非法参数校验。输出断管时正常退出并清理监听器。非 JSON 或结构异常的错误响应返回中文提示，包含 HTTP 状态码和工作台地址。 | ✅ |
| 第 10 条 | 新增 CDP 事件订阅，按页面会话、主框架和导航标识过滤事件。主文档 HTTP ≥ 400 提前报错，未捕获异常给予 3 秒就绪宽限期。保留 `window.__error` 原有处理，导航结束后取消订阅。 | ✅ |
| 第 11 条 | 空闲关闭浏览器失败时捕获异常并记录 `console.warn`，确保后续渲染正常排队。 | ✅ |
| 第 12 条 | `server.close()` 后紧接着调用 `server.closeIdleConnections()`，保留原有 SSE 关闭逻辑。 | ✅ |

## 2. 改动文件

共 8 个文件，新增 188 行，删除 21 行。

| 文件 | 用途 |
|---|---|
| `server/chrome.ts` | 日志排空、CDP 事件订阅 |
| `server/mcp.ts` | null 参数兼容、输出断管处理 |
| `server/mcp-tools.ts` | 异常错误体解析及中文提示 |
| `server/stills.ts` | 静帧提前报错、空闲队列保护 |
| `server/server.ts` | 关闭空闲连接 |
| `server/mcp.test.ts` | MCP 回归测试 |
| `server/stills.test.ts` | 真浏览器及队列回归测试 |
| `server/p2-test-utils.ts` | 补充浏览器替身能力 |

## 3. 验收结果

执行 `npm run test:backend`，后端类型检查通过。

```text
ℹ tests 57
ℹ suites 0
ℹ pass 57
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 7219.212
```

新增 7 项测试，全部通过。

**真实无头浏览器实测结果**

| 场景 | 用例耗时 | 结果 |
|---|---:|---|
| 主文档 404 | 0.54 秒 | 正确返回 HTTP 404 中文错误 |
| 语法错误、永不就绪 | 3.51 秒 | 正确返回 SyntaxError 异常说明 |
| 子框架 404、页面先抛异常后正常就绪 | 0.81 秒 | 成功生成 PNG |

MCP 的 null 参数、EPIPE、HTML 502 错误页、异常 JSON 结构，以及空闲关闭失败后的串行渲染均通过测试。

`git diff --check -- server` 通过。

## 4. 契约问题

无契约冲突。`MCP_TEXT` 没有现成的异常响应提示，因此按要求在 `server/mcp-tools.ts` 内实现，未修改 `shared/`。

## 5. 没做或没验证的

- 未进行 Chrome 长时间日志压力测试。
- 未使用真实 AI 客户端制造 EPIPE，采用输出流错误事件模拟验证。
- 未单独测量 Ctrl+C 退出耗时，已有服务关闭测试通过。
- 未修改前端、文档、契约、测试素材及真作品。新增作品测试均使用系统临时目录中的假作品副本。
- 未安装依赖、未切换分支、未暂存或提交 Git。

## 6. 沙箱外执行情况

**有。** 沙箱内 Node 测试器启动子进程时报 `spawn EPERM`，以下命令经审批后在沙箱外执行：

```powershell
node --test server/mcp.test.ts
node --test server/stills.test.ts
npm run test:backend
```

三条命令均执行成功。