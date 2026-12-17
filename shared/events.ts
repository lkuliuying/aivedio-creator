// 契约：后端推送给网页的事件（Server-Sent Events，GET /api/events）。
// 每条消息：
//   event: <type>
//   data: <JSON，即下面对应的 StudioEvent>
// 连接建立后后端先发一条 hello；之后每 25 秒发一条注释行 ": ping" 保持连接。
// 网页断线后自动重连，重连后要重新拉取批注列表（事件不补发）。

import type { Annotation } from './annotation.ts';

export type StudioEvent =
  | { type: 'hello'; serverVersion: string }
  /** 批注新建或任何修改（内容、状态、截图）后发出，附带最新的完整批注 */
  | { type: 'annotation.changed'; projectId: string; annotation: Annotation }
  /**
   * 作品文件有变化（AI 改了代码或数据）。后端合并 300 毫秒内的变化后发一次。
   * 不监听 studio/、.git/、node_modules/、out/、build/、versions/。
   * 网页收到后整体替换嵌入的预览页，保持当前时间码。
   */
  | { type: 'project.files_changed'; projectId: string; paths: string[] }
  /** studio.json 或时间轴数据文件变化，网页应重新拉取作品详情和时间轴 */
  | { type: 'project.config_changed'; projectId: string };

export type StudioEventType = StudioEvent['type'];
