# FrameCraft 帧匠 · 导演审片台

FrameCraft 是面向 Windows 桌面的创作与审片工作台。作品、镜头和创作意图贯穿作品库、审片与分镜总览。保留浏览器兼容审片室。

## 1. 视觉与交互

- 作品库把作品海报和导演手记放在同一行。空库可悬停、聚焦、选镜。只有「打开示例工程」会复制工程并在本机生成预览。选镜、等待图和打开帧源于同一份分镜。回访时优先呈现待审稿，封面、镜数和打开的版本均由 `resolveLibraryTarget` 解析。查看与采用是两个操作。
- 导演手记以暖纸、折角、镜号、衬线标题和正文区分于协作消息。示例作品的铅笔稿仅用于示例。批注与回片都要对应真实版本，可从轨道或手记返回批注帧。
- 画面与对话、分镜总览、沉浸放映共用一个播放器。镜带、刻度、循环、批注与波形共用时间坐标。分镜总览采用按阅读顺序排列的镜头图，保留底部精简播控。分镜不足或尚未规划时，临时采样点只供定位。
- 播放头和当前时码随帧更新。轨道静态绘图仅在内容、尺寸或主题变化时更新。整数帧率用从零开始的帧码，短时码可省略高位。无帧率或分数帧率保留秒数。A/B 对照使用 A 的声音。
- 交办条按批注、循环区、截图附件、分镜规划或当前位置的顺序取目标。显示范围与提交数据共用 `resolveDirectionTarget` 和 `directionRange`，零秒有效。
- 默认收起左侧项目列表，保留作品库、审片、版本、声音、团队与设置入口。窄窗口先给画面让位，手动展开的栏位保留用户选择。操作面板、表单与浮层内的按键由当前控件处理。

## 2. 主题体系

`shared/themes.ts` 是颜色与主题名称的唯一来源。Vite 在构建时将 `themeCss()` 展开到 `tokens.css` 的 tokens 层。Electron 原生窗口和设置页缩略图直接读取同一组主题定义。保持既有主题 ID 兼容。

| 主题 | 界面 | 主操作 | 定位 |
| --- | --- | --- | --- |
| 暖炭审片台 `studio-slate` | 暖炭画布，底色与可操作面逐级提亮 | 银白底、深炭字 | 朱砂橙 |
| 日光纸白 `daylight` | 纸白画布，暖灰侧栏 | 深炭底、银白字 | 深朱砂 |
| 深邃暗房 `darkroom` | 中性低亮度画布 | 银白底、深炭字 | 朱砂橙 |

- 监看幕布保持中性暗色。画面上的文字使用 `--vc-on-matte` 系列和实底标签。待审提示同时使用琥珀色、圆点与文字。播放头、选镜、框选、交办目标和斜切标志使用 `--vc-locator`。其余选中态主要靠明度变化与形状区分。
- 按键使用轻微顶部高光与按压内影，滑轨采用凹槽。画面区避免模糊、噪点、发光和闪烁。常规文字与必要辅助文字的目标对比度至少为 4.5∶1。
- 4、6、8、14、16 px 圆角分别适合微标、按键、镜头图、对话框与输入台。间距优先 4、8、12、16、24、32、48 px，组内小于组间。
- 中文界面使用系统无衬线字体，常规和中等字重保持 400 与 500。纸面标题使用 `--vc-display-serif`。辅助文字至少 12 px，当前时码 17–18 px，时间与计数使用等宽或等宽数字。保留键盘焦点和减弱动态效果支持。

## 3. 动效频率门禁与工程规范

| 层级 | 实现工具 | 时长 / 参数 | 原则 |
| --- | --- | --- | --- |
| 高频操控（播放/逐帧/拖轨/卷帘/分栏拖动/`Ctrl+K`） | 直接状态 / Pointer Events | `0ms` | 严禁人为动画等待 |
| Hover / 按压 / 边线变化 | CSS `transition` | `100–140ms` / 按压 `scale(0.97)` | 包裹 `@media (hover: hover) and (pointer: fine)` |
| Popover / Tooltip / Dropdown | CSS `@starting-style` | `120–170ms cubic-bezier(0.23, 1, 0.32, 1)` | `scale(0.96) + opacity` 起步，禁用 `scale(0)` 和 `ease-in` |
| 原生 `<dialog>` | CSS + 统一 `DIALOG_EXIT_MS` | 入场 `220ms` / 退场 `160ms`（减弱 `80ms`） | 与 JS 卸载定时统一来源 |
| 分段滑轨 / Tab 下划线 | `motion/react` `layoutId` | `{ type: 'spring', visualDuration: 0.22, bounce: 0.05 }` | 仅合成层 `transform/opacity` |

- 所有动画必须服从 `resolveEffectiveMotion(mode, systemReduced)` 统一解析结果，同时驱动 `document.documentElement.dataset.effectiveMotion`、`MotionConfig` 与退场定时。

---

## 4. CSS 架构与组件约束

- 固定层序：`@layer reset, tokens, base, legacy, components, features, utilities;`
- 现有存量样式统一隔离在 `@layer legacy`，新增通用原语（`web/src/ui/`）与业务组件（`web/src/features/`）一律采用 **CSS Modules** 并写入 `@layer components` / `@layer features`。
- **新增组件硬规范**：零 `!important`、零裸十六进制色值、零 `dangerouslySetInnerHTML`。
- 原生 `<dialog>` 内的 Base UI 浮层通过 `OverlayHostContext` 挂载至对话框 Top-Layer 内部，避免外部 `inert` 吞噬点击。
