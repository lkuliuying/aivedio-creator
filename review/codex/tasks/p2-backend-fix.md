# Codex 任务书 · P2 后端修正（终审意见）

你是这个项目的后端开发者。请用中文写汇报。P2 后端是你写的，已验收并提交（`f4a1205`）。AGY 做了终审，下面几条经 Claude 核实、用户决定采纳。只做这些，不要顺手改别的。

依据：`review/agy/r06-P2终审.md` 和 `review/agy/r06-核对.md`（第 1、6、10、11、12 条）。

## 要改的

1. **无头 Chrome 的日志输出持续排空**（`server/chrome.ts`，核对表第 1 条）
   - 读到 `DevTools listening on ...` 之后，`child.stderr.off('data', read)` 紧接着 `child.stderr.resume()`，让后续日志一直被读走丢弃。这是保险，行为不变。

2. **MCP 进程的边界情况**（`server/mcp.ts`、`server/mcp-tools.ts`，核对表第 6 条）
   - `params` 为 `null` 时按 `{}` 处理；`tools/call` 的 `params.arguments` 为 `null` 时也按 `{}` 处理（即 `undefined` 和 `null` 一样对待）。其他非对象值仍按现在的规则报错。
   - `runMcp` 给 `output` 注册 `error` 监听（例如 AI 客户端退出导致 `EPIPE`）：出错时走 `stop()` 正常结束，不能变成未捕获异常；`stop()` 里移除这个监听。
   - `mcp-tools.ts` 里请求失败时解析错误体：`response.json()` 失败，或结果不是 `ApiError` 结构（`{ error: { code: string, message: string } }`），给出中文提示，写明 HTTP 状态码和 `baseUrl`，并提示“这个端口可能被别的程序占用，或者工作台没有在运行”。说明文字如果契约 `MCP_TEXT` 里没有现成的，就在 `server/` 里写，不要改 `shared/`。

3. **高清静帧提前报错**（`server/stills.ts`，必要时 `server/chrome.ts`，核对表第 10 条）
   现在页面 404 或脚本语法错误时，要等满 60 秒加载超时才报错。改为：
   - 主文档 HTTP 状态 ≥ 400：立刻报错，`预览页打不开（HTTP 404）` 这样的中文说明。可以用 `Network.enable` + `Network.responseReceived`（`type === 'Document'`，属于本次导航的主框架），具体做法你定。
   - 页面抛出未捕获异常（`Runtime.enable` + `Runtime.exceptionThrown`，包括语法错误）且页面还没就绪：**不要立刻失败**（有的页面会有无关紧要的报错），再等最多 3 秒；3 秒内仍没就绪，就以这条异常为原因报错：`预览页报错 <异常说明>`。就绪之后的异常不管。
   - 需要接收 CDP 事件的话，给 `connect()` 加一个最小的事件订阅能力（只订阅当前页面会话的事件）。导航前订阅、结束后取消，不要让旧导航的事件串到新导航。
   - `window.__error` 的现有处理不变。

4. **空闲关闭浏览器不打断队列**（`server/stills.ts`，核对表第 11 条）
   - `idle` 定时器里 `queue = discard()` 改为吞掉异常（`discard().catch(...)` 记一条 `console.warn`），保证串行队列不会因此变成拒绝状态。

5. **退出时不被空闲长连接拖住**（`server/server.ts`，核对表第 12 条）
   - `shutdown()` 在调用 `server.close(...)` 之后紧接着 `server.closeIdleConnections()`。SSE 连接现在已由 `events.close()` 关闭，保持不变。

## 测试

在已有测试里补充（仍在系统临时目录的假作品副本里跑，不碰真作品）：
- MCP：`"params": null` 的 `tools/list` 正常返回；`tools/call` 带 `"arguments": null` 调无参工具正常；`output` 触发 `error` 后 `runMcp` 正常结束、没有未处理异常。
- MCP：后端返回非 JSON（例如 HTML 错误页，状态 502）时，工具结果是 `isError` 的中文提示，含 `502` 和地址。
- 静帧：预览页路径 404 → 很快报错（远少于 60 秒，例如 5 秒内），错误信息含 404；预览页有语法错误、永不就绪 → 约 3 秒后报错，信息含异常说明；页面先报一个无关错误、随后正常就绪 → 正常出图。真浏览器测试如果本机跑不了，用现有的假浏览器替身覆盖逻辑，并在汇报里说明。
- 静帧：空闲关闭时 `discard` 抛错，之后再渲染仍能正常排队执行。

## 硬性规定（与之前相同）

- **只改 `server/`**。不改 `shared/`、`web/`、`fixtures/`、`docs/`、`package.json`、`tsconfig*.json`、`review/`。
- 不装包、不运行 `npm install`、不提交 git、不切分支。
- 不修改 `F:\Program\videocut` 下任何作品的文件，不对真作品发写请求。
- 只用可擦除的 TypeScript 语法；只导入类型时写 `import type`；导入路径带 `.ts`。
- 前端正在同时修改，`web/` 与你无关。

## 验收命令

```
npm run test:backend
```

## 汇报格式

1. 逐条对应“要改的”说明做了什么；2. 改动的文件；3. 验收命令的最后统计；4. 契约问题（如有）；5. 没做或没验证的；6. 是否有命令在沙箱外执行、执行了什么。
