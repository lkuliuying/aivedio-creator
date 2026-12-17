// 契约：后端推送给网页的事件（Server-Sent Events，GET /api/events）。
// 每条消息：
//   event: <type>
//   data: <JSON，即下面对应的 StudioEvent>
// 连接建立后后端先发一条 hello；之后每 25 秒发一条注释行 ": ping" 保持连接。
// 网页断线后自动重连，重连后要重新拉取批注列表（事件不补发）。
//
// 过滤：带 ?project=<id> 时只推送该作品的事件（hello 照发）；id 不存在 → 404 NOT_FOUND。
//       不带时推送所有作品的事件。

import type { Annotation } from './annotation.ts';

export type StudioEvent =
  | { type: 'hello'; serverVersion: string }
  /** 批注新建或任何修改（内容、状态、截图）后发出，附带最新的完整批注 */
  | { type: 'annotation.changed'; projectId: string; annotation: Annotation }
  /**
   * 作品文件有变化（AI 改了代码或数据）。后端合并 300 毫秒内的变化后发一次。
   * 不监听：studio/、.git/、node_modules/、out/、build/、versions/。
   * 网页收到后整体替换嵌入的预览页，保持当前时间码。
   */
  | { type: 'project.files_changed'; projectId: string; paths: string[] }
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
