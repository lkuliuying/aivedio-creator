# P1 后端终审修正汇报

**五项修正全部完成，后端验收 31/31 通过。**

## 1. 修正内容

| 项目 | 修正结果 |
|---|---|
| 事件推送安全写入 | 首包、心跳、广播统一使用 `safeWrite`。失效连接自动移除并清理心跳，写入异常时销毁连接。已添加 `error` 监听和定时器 `unref()`。单个连接故障不影响其他订阅者及批注写接口。 |
| 框选浮点容差 | 坐标之和允许 `1e-9` 误差，单个坐标及宽高范围保持严格。`1 + 1e-12` 保存成功，`1.0001` 返回 400。 |
| 清理失败保留原始错误 | `atomicWrite` 清理和 `saveShot` 回滚均使用内部 `try/catch`，失败仅记录警告，始终重新抛出原始错误。回滚删除复用忙重试机制。 |
| 截图 Content-Type | 取分号前的 MIME 类型，去空白并转小写。已验证 `image/webp; charset=binary` 上传成功。 |
| 权限优先于 rev | 根据磁盘当前批注判断编辑权限和状态转换合法性。无权限或非法转换返回 403，有权限但 rev 过期返回 409。 |

## 2. 改动文件

仅修改 `server/` 下六个文件。

- `server/events.ts`
- `server/validation.ts`
- `server/storage.ts`
- `server/annotations.ts`
- `server/requests.ts`
- `server/annotations.test.ts`

合计新增 145 行，删除 27 行。

## 3. 验收结果

执行 `npm run test:backend`，TypeScript 类型检查通过，最终统计如下。

```text
ℹ tests 31
ℹ suites 0
ℹ pass 31
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 5403.5955
```

五项问题均在旧实现上成功复现，修复后全部通过。额外验证了 SSE 心跳异常、异步 `error` 事件和回滚删除重试次数。

`git diff --check -- server` 通过。

## 4. 契约问题

无。沿用现有共享类型、状态转换规则及错误码，无需修改 `shared/`。

## 5. 没做或没验证的

- 未操作真实作品，新增写入测试均使用系统临时目录中的假作品副本。
- SSE 异常及文件系统故障通过模拟验证，未进行真实网络故障或物理磁盘故障测试。
- 未修改前端及其他限定目录，未安装依赖，未提交 Git，未切换项目分支。

## 6. 沙箱外执行情况

**有。** 沙箱内启动 Node 测试子进程遇到 `spawn EPERM`，经审批后在沙箱外执行了以下两条命令。

```powershell
node --test --test-name-pattern="框选右边|rev 过期|截图权限|均失败|SSE 单个" server/annotations.test.ts
npm run test:backend
```

第一条用于修复前复现问题，第二条用于修复后完整验收。