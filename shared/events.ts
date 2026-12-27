// 契约：后端推送给网页的事件（Server-Sent Events，GET /api/events）。
// 每条消息：
//   event: <type>
//   data: <JSON，即下面对应的 StudioEvent>
// 连接建立后后端先发一条 hello；之后每 25 秒发一条注释行 ": ping" 保持连接。
// 网页断线后自动重连，重连后要重新拉取批注列表（事件不补发）。
//
// 过滤：带 ?project=<id> 时只推送该作品的事件（hello 照发）；id 不存在 → 404 NOT_FOUND。
//       不带时推送所有作品的事件。
//
// 文件监听只对“有人在看”的作品开启（v0.5）：
// - 某作品有至少一条带 ?project=<id> 的订阅时，开始监听这个作品；最后一条断开 5 秒后停止。
// - 不带过滤的订阅只接收事件，不触发监听（否则会锁住所有作品目录）。
//   不带过滤的订阅会收到批注和试演交回，以及正被别人监听的作品的文件、配置、git 事件。

import type { Annotation } from './annotation.ts';

export type StudioEvent =
  | { type: 'rehearsal.delivered'; projectId: string; rev: number }
  | { type: 'hello'; serverVersion: string }
  /** 批注新建或任何修改（内容、状态、截图）后发出，附带最新的完整批注 */
  | { type: 'annotation.changed'; projectId: string; annotation: Annotation }
  /**
   * 作品文件有变化（AI 改了代码或数据）。后端合并 300 毫秒内的变化后发一次。
   * paths：相对作品根目录、正斜杠、去重；系统没给出文件名时（Windows 缓冲区溢出）为空数组，表示“有变化但不知道是哪些”。
   * 网页收到后在后台加载新页面，就绪后替换，保持当前时间码。
   */
  | { type: 'project.files_changed'; projectId: string; paths: string[] }
  /**
   * 作品的 git 状态变了（v0.5）：提交、切换分支、暂存，或改动文件后 dirty 变化。只更新顶栏版本号，不刷新预览。
   * git 为最新值；作品不再是 git 仓库时省略。
   */
  | { type: 'project.git_changed'; projectId: string; git?: { head: string; dirty: boolean; branch?: string } }
  /**
   * 作品的配置或时间轴变了，网页应重新拉取作品详情和时间轴。
   * 后端先清掉时间轴缓存再发。
   */
  | { type: 'project.config_changed'; projectId: string };

export type StudioEventType = StudioEvent['type'];

// 什么变化发什么事件（后端照此实现）：
// | 变化的文件                                   | 发出的事件                                  |
// |----------------------------------------------|---------------------------------------------|
// | studio/studio.json                           | project.config_changed                      |
// | timeline.timing 或 timeline.cues 指向的文件  | project.config_changed 和 project.files_changed（两条都发，预览页自己也会读这些数据） |
// | 其他被监听的作品文件                         | project.files_changed                       |
// | studio/ 下的批注和截图                       | 不发文件事件（批注变化由 API 写入时发 annotation.changed） |
// | .git/HEAD、.git/index、.git/logs/HEAD        | 合并 300 毫秒后重新读 git 信息，和上次不同才发 project.git_changed |
// | 发出 project.files_changed 时                | 顺便重新读 git 信息，和上次不同就再发 project.git_changed |
//
// 监听规则（v0.5，后端照此实现）：
// - fs.watch(作品目录, { recursive: true })；必须处理 watcher 的 error 事件：记日志，2 秒后重建，不能让后端崩溃。
// - 文件名统一把 \ 换成 /，按小写比较前缀。文件名为空（null）时当作“有变化但不知道是哪些”。
// - 排除：studio/（studio/studio.json 除外）、.git/（上表三个文件除外）、node_modules/、out/、build/、versions/。
// - 例外：timeline.timing、timeline.cues 指向的文件即使在被排除的目录里（例如 build/audio_map.json）也照常处理。
//   studio/studio.json 变化后重新计算这个例外集合。
// - 同一批合并的变化里既有配置类又有普通文件时，config_changed 和 files_changed 都发，先发 config_changed。
