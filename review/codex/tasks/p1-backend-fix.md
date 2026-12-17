# Codex 任务书 · P1 后端修正（终审意见）

你是这个项目的后端开发者。请用中文写汇报。P1 后端是你写的，已验收并提交（`12bc401`）。AGY 做了终审，下面几条经 Claude 核实成立、用户决定采纳。只做这些，不要顺手改别的。

依据：`review/agy/r04-P1终审.md`（第一节第 4 部分“后端”）和 `review/agy/r04-核对.md`（第 6、5、21、22、23 条）。

## 要改的

1. **事件推送的安全写入**（`server/events.ts`，必须改）
   - 抽一个安全写入函数：连接已销毁或已结束（`res.destroyed || res.writableEnded`）就直接移除该连接并清理心跳；写入包在 `try/catch` 里，出错就清理并 `res.destroy()`。
   - 心跳和 `changed()` 广播都走它。一个连接出错不能中断对其他连接的广播，**也不能让异常冒泡到批注写接口**（磁盘已写成功时接口必须返回成功）。
   - 心跳定时器 `unref()`；给 `res` 注册 `error` 监听做同样的清理，避免未处理的 `error` 事件让进程退出。
2. **框选坐标的浮点容差**（`server/validation.ts`）：`x + w <= 1`、`y + h <= 1` 允许 `1e-9` 的浮点误差（前端也会修舍入，这里是兜底）。单个坐标的 0..1 范围检查保持不变。
3. **清理失败不盖住原始错误**（`server/storage.ts` 的 `atomicWrite`、`server/annotations.ts` 的 `saveShot` 回滚）：清理或回滚语句包在内部 `try/catch`，失败只 `console.warn`，然后始终抛出原始错误。回滚删除文件也走已有的忙重试。
4. **截图 `Content-Type` 带参数**（`server/requests.ts`）：只取分号前的部分，去空白、转小写后再判断，例如 `image/webp; charset=binary` 可以通过。
5. **先查权限再查 rev**（`server/annotations.ts` 的编辑和改状态）：身份没有权限（AI 编辑 user 的批注、AI 做只有 user 能做的状态变化、不存在的状态变化）时返回 403 `FORBIDDEN_TRANSITION`，即使 rev 也过期。权限通过后再检查 rev，不一致返回 409。注意：状态变化的合法性取决于批注**当前**状态，按磁盘上的当前状态判断。

## 测试

在已有测试里补充（仍在系统临时目录的假作品副本里跑）：
- 事件推送：一个客户端在服务端不知情的情况下失效（例如直接销毁 socket，或用替身让 `write` 抛错），另一个客户端照样收到 `annotation.changed`，写接口返回成功，服务进程不退出。
- 框选 `x + w = 1 + 1e-12` 可以保存；`x + w = 1.0001` 仍然 400。
- 截图 `Content-Type: image/webp; charset=binary` 上传成功。
- AI 对 user 的批注发起编辑且 rev 过期 → 403；AI 把 `fixed` 改成 `accepted` 且 rev 过期 → 403；有权限但 rev 过期 → 409。
- 写盘失败且清理也失败时，抛出的是原始错误（可用模拟错误验证）。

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
