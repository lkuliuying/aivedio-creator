# FrameCraft 帧匠前端产品转型：标杆深度调研报告与借鉴改造详细实施方案

> **文档状态**：待用户审阅确认（当前仅调研与规划文档，尚未修改任何源码、配置或安装依赖）  
> **调研基线**：`feat/frontend-overhaul`（`f4d23c1`）· 2026-12-29  
> **适用项目**：FrameCraft 帧匠（Electron 45 + React 19.3 + Vite 8 + `motion` 15 + `@phosphor-icons/react` + TypeScript 7）  
> **双引擎联合调研**：
> - **AGY（Gemini）**：标杆产品实景多模态剖析、当前 FrameCraft Playwright 实拍截图对照、视觉语言/色彩/材质/布局/Composer/动效体验诊断与方案设计。
> - **Codex（GPT）**：全仓 CSS PostCSS AST 静态审计、WCAG 对比度核算、React 19 候选组件原语内存级 `esbuild 0.28.2` 打包实测、工作流缺陷定位、性能与 Electron 打包安全边界分析。
> - **证据纪律**：本文件所有数据、色值、行号、包体与问题现象均来自**源码直读、实机渲染截图或工具实测**。历史规划见 [docs/plans/implement.md](docs/plans/implement.md) 与 [docs/plans/implement-v2.md](docs/plans/implement-v2.md)。

---

## 目录

1. [待用户拍板的核心决策（置顶审阅区）](#一待用户拍板的核心决策置顶审阅区)
2. [标杆项目深度调研报告（5 大标杆源码与实景实证）](#二标杆项目深度调研报告5-大标杆源码与实景实证)
3. [FrameCraft 现状诊断（视觉实拍 + Codex 量化工程审计）](#三framecraft-现状诊断视觉实拍--codex-量化工程审计)
4. [目标设计系统与交互规范（样式、布局、配色、排版、动效）](#四目标设计系统与交互规范样式布局配色排版动效)
5. [技术选型与包体实测依据](#五技术选型与包体实测依据)
6. [分阶段实施路线（P0–P4）与工程雷区](#六分阶段实施路线p0p4与工程雷区)
7. [验证门禁与回归清单](#七验证门禁与回归清单)

---

## 一、待用户拍板的核心决策（置顶审阅区）

正式动工前，请审阅并确认以下 **3 项核心产品决策**（每项均给出推荐默认选项，其余工程细节已按实测结果给出唯一明确推荐）：

| 编号 | 决策项 | 推荐方案 A（默认推荐） | 备选方案 B | 影响范围 |
| --- | --- | --- | --- | --- |
| **D1** | **视觉主调与强调色策略** | **中性抗光晕石墨 + 克制靛蓝微锚点**：主界面表面转为纯中性石墨（对标 Alma `SoftDark`），品牌靛蓝**严格收敛至 4 处**（Logo 画帧、播放头、框选框、唯一主 CTA 按钮），其余选中态/Tab/导航改用中性明度抬升 | **Alma 纯黑白单色极简风**：连主按钮与激活态都彻底去彩色（浅色 `#1c1c21` 黑钮 / 深色 `#ededf1` 白钮），仅播放头与状态圆点保留色相 | `shared/themes.ts`、三套主题 CSS、全部控件选中态 |
| **D2** | **进入工程后的左侧栏策略** | **状态驱动导航 + 统一 `+ 新建` 下拉浮层**：进入工程后左侧栏改为「搜索 + `+ 新建` 弹出菜单（内含 4 起点 + 打开已有工程）+ 按状态分组的作品列表（待验收 / 制作中 / 最近工程）」；仅空作品库与作品库页平铺 4 个起点卡片 | **顶部单行紧凑快捷条**：左侧栏顶部仍常驻一行 36px 高的 4 个纯图标新建按钮，下方放状态分组作品列表 | `ApplicationShell`、`ProjectSidebar`、`Library.tsx` |
| **D3** | **兼容审片端（`Workbench` / `Rehearsal`）适配范围** | **聚焦 Electron 桌面端全量重塑**：本次全面重构 `Director` 桌面端（`940px–2560px` 默认/最大化/窄窗）；`Workbench` / `Rehearsal` 仅做动态懒加载拆包 + 共享新主题 Token 与基础原语，不做 390px 手机端重排 | **同步三端响应式改造**：将浏览器兼容审片端 `Workbench` 同步升级为完整电脑（`1440×900`）/ 平板（`768×1024`）/ 手机（`390×844`）三端适配页面 | `App.tsx`、`Workbench.tsx`、`styles.css`、多端测试范围 |

> 如无特别意见，直接回复「按推荐方案 A 开工，先做 P0+P1」或指出需调整项（如 D1/D2/D3 选择、推进批次偏好）即可启动双引擎实施。

---

## 二、标杆项目深度调研报告（5 大标杆源码与实景实证）

### 2.1 `yetone/alma`（核心主标杆：AI 桌面产品质感与 CJK 阅读体验）

> **证据来源**：实看 `yetone/alma` 官方桌面端实景图（`website/assets/site/desk-chat-dark.webp`、`desk-chat-light.webp`、`desk-herdr-dark.webp`、`website/assets/features/tool-use-dark.png`），直读 `desktop-native/internal/theme/theme.go`、`a2_modelpick.go`、`a2_settings.go`、`website/index.html`、`design-assets/bite-loader/bite-loader.css`。

从 Alma 源码与实景中提炼出 **6 大商业产品质感密码**：

| 维度 | Alma 的真实写法（源码 / 实景证据） | 为什么显得“高级且耐看” |
| --- | --- | --- |
| **1. 中性无偏色阶 & CJK 抗光晕** | `theme.go:126–164` 源码明确注释：近黑背景 `#1a1a1e` 配 `#ededf1` 文字（14.9:1）会让**中文细笔画在暗底上产生光晕（halo）**；因此专门设计 `SoftDark` 将所有层级上移一阶：`Background #222226` → `Card #2a2a2f` → `Popover #2d2d33` → `Border #3a3a41` → `Foreground #e2e2e7`（精确 **12.3:1** 舒适对比度）；浅色态用 `#f4f4f6` 柔和灰侧栏衬托 `#ffffff` 激活白卡 + `#e3e3e8` 极轻发丝边 | 彻底去除冷蓝钢灰塑料感，长时间审片阅读中文与参数零刺眼 |
| **2. 去彩色噪音的极度克制** | `theme.go:63–164` 主操作与选中态全部基于中性石墨/纯白反差（浅色 `Primary: #45474e` / 深色 `#c6c8ce`），**彩色仅留给真正的状态信号**（等待输入琥珀点 `#d98a1c` / `#f0b45a`、成功绿 `#2f9e5b` / `#5ec486`、破坏/报错红 `#d64545` / `#f28b82`） | 视线 100% 聚焦在内容与关键状态上，不再满屏蓝色按钮争抢注意力 |
| **3. 16px 单容器一体化 Composer** | `desk-chat-dark/light`、`desk-herdr-dark` 底部输入台：单一 `16px` 大圆角容器，文本区在上，附件 / 目录 / 滑块 / 思考强度（`Med`）/ 模型下拉（`Claude Sonnet 4.5 ▾`）/ 圆形发送键全部**单行无边框内嵌在容器底部工具带** | 将 3 层控件噪音压缩为 1 个沉静的视觉锚点，释放右侧对话阅读空间 |
| **4. Herdr 状态驱动左侧导航** | `desk-herdr-dark` 左侧栏将工作项按**行动优先级**分组：`Needs you`（琥珀点）→ `Working`（微动旋转环）→ `Settled`（按工程归组 + 时间戳），顶部仅留简洁搜索与新建图标按钮 | 用户打开软件一眼知道“哪个工程等我验收、哪个还在制作”，无需逐条扫屏 |
| **5. 编辑排版式对话流 + 折叠工具步骤** | 用户消息用简洁右对齐柔底块（无冗余表头）；AI 回复全宽排版（Markdown 标题/加粗/列表/表格/代码块），后台执行折叠为安静单行文字（`Read 1 file, searched once >`、`Worked for 4m 00s >`） | 从“表单工单日志”跃升为“现代 AI 协作导演台” |
| **6. 微观工程工艺与容错态** | `theme.go:346` 滚动条轨道 `8px` + `2px` 透明边框 `background-clip: padding-box`，实现 **4px 纤细视觉 + 8px 易抓热区**；`a2_modelpick.go:66–193` 并发拉取模型 + 失败回退存量 + 能力过滤 + 无可用源引导；`a2_settings.go:99–159` 明确区分加载中与可恢复错误态 + 重试入口 | 细节零粗糙感，异常边界不崩溃、不误导 |

> 注：Alma `design-assets/bite-loader/bite-loader.css` 采用 `currentColor` + CSS Mask 透明逐帧精灵（`3.68s steps(1,end)`）并提供 `--static` 与 `--respect-reduced-motion` 选项；FrameCraft 如需品牌加载动效可借鉴其“单色可换肤 + 尊重减弱动效”思路，无需照搬精灵图。

---

### 2.2 另外 4 大顶级产品标杆的关键工程萃取

| 标杆项目 | 实读源码证据 | 核心设计 / 工程模式 | 对 FrameCraft 的直接价值 |
| --- | --- | --- | --- |
| **Cherry Studio**（54.9k★ Electron AI 桌面端） | `DESIGN.md`、`packages/ui/docs/design-token-system.md` | **4 层单向语义 Token 管道**（私有基础色板 → 受控运行时输入 → 公共语义 Token → 组件消费）；**双通道 `:focus-visible`**（外层 3px 半透光环 + 实色边缘 + 滚动容器 `-3px/3px` 防裁切）；**4 级迁移分类法**（`exact` 精确替换 / `contextual` 上下文判断 / `review` 人工审查 / `preserve` 业务色保留）；禁止组件私造毛玻璃与局部十六进制色 | 直接治理 FrameCraft 5,144 行 CSS 与三套主题同步源，杜绝迁移回潮 |
| **OpenCode**（237k★ 桌面/Web Agent UI） | `packages/ui/src/styles/theme.css`、`animations.css`、`motion/spring.ts`、`motion/motion-README.md`、`motion-tuning.ts` | **`:lang(zh)` 强制字重 `400/500`**（防止 Windows/macOS 中文系统字体把 `440/530` 非标字重映射为意外变粗）；**`0 0 0 0.5px` 发丝边阴影**替代生硬 1px 实线；**动效三层分工**（CSS 静态过渡 / WAAPI 短入场 / 解析阻尼弹簧 `ω = 2π/d, ζ = 1 - b` 可中断位移）+ 共享 `rAF` 读写分离 | 解决 Windows 中文界面字重发虚、边框过重与播放期动画掉帧 |
| **OpenCut**（101k★ 开源 CapCut） | `apps/web/src/styles.css`、`apps/desktop/src/theme.rs` & `panels/` | **零色相 OKLCH 视频工作台色阶**（背景 `0.145` → 面板/侧栏 `0.205` → 抬升态 `0.269` + `10%` 白色发丝边）；标准 `0.625rem` 圆角倍率体系；标准 4 面板视频布局（Browser / Preview / Inspector / Timeline） | 提供不偏色、不干扰色彩判断的专业视频暗房基底 |
| **Cap & Emil/Apple 动效哲学** | `CapSoftware/Cap` `apps/desktop-gpui/src/theme.rs`、`motion.rs` + `emil-design-eng` / `apple-design` 规范 | **按操作频率门禁动效**：日用 100+ 次操控（播放/暂停、逐帧、拖轨、卷帘、`Ctrl+K`）严格 **0ms 瞬时响应**；普通浮层 `120–180ms cubic-bezier(0.23, 1, 0.32, 1)`、`scale(0.96) + opacity` 起步；禁用 `ease-in` 与 `scale(0)`；平台原生字体 + 分语言 CJK Fallback | 让工作台像物理工具延伸，彻底杜绝拖沓与卡顿 |

---

### 2.3 明确“舍弃”的 4 类照搬陷阱

| 不采纳项 | 来源 | 舍弃理由（基于 FrameCraft 约束） |
| --- | --- | --- |
| **营销落地页大衬线 Hero 与 300ms 滚动入场** | Alma `website/index.html` | FrameCraft 是高频桌面创作生产力工具，非官网营销页；禁止为炫技拖慢操作 |
| **全站大面积 `backdrop-filter` 毛玻璃** | Apple / 部分概念稿 | 在 Electron 视频播放舞台上方叠加透明模糊会干扰色准判断并造成 GPU 合成掉帧；仅极少量不覆盖画面的临时浮层可评估 |
| **引入 Tailwind CSS v4 整站推倒重写 / 额外引入 Sonner** | OpenCut / 社区常见方案 | 现有 5,144 行含大量播放器/时间轴/混音专用样式，Tailwind Preflight 重置风险大于收益；现有单条 Toast 仅需轻重构，无需多背 `9.5 KiB` gzip 依赖 |
| **暴力删除 `Workbench` / `Rehearsal`** | — | `desktop/main.ts:150–168` 仍依赖 `Workbench` 为旧工程打开独立兼容审片窗；应改为动态 `lazy()` 拆包 + 共享基础设计系统，而非删除 |

---

## 三、FrameCraft 现状诊断（视觉实拍 + Codex 量化工程审计）

### 3.1 三个比外观更紧迫的工作流可信度缺陷（P0 必优先修复）

Codex 通过源码直读与仓库历史截图（`tmp/audit-f4d23c1-1228/`）交叉确认了以下 3 个高危信任问题：

1. **查看 B 版时截帧，附件实际抓的是 A 版画面**：
   - 位置：`web/src/director/Player.tsx:134, 263–284`、`web/src/director/Workspace.tsx:221–235`。
   - 根因：`snapshot()` 固定读取 `primary.current`，忽略当前观看模式（`other` / `wipe` / `split`）；且先 `ctx.drawImage(...)` 异步编码 Blob，完成后才读取 `engine.time`，播放期会发生画面与时码偏差；附件元数据亦未记录来源版本。
   - 修复原则：建立统一 `captureFrame()` 契约，按观看模式选源，在 `drawImage` **同步前**锁存呈现时间码、`versionId` 与观看模式。
2. **切换工程或返回作品库，直接丢失未发送的创作内容**：
   - 位置：`web/src/director/Director.tsx:187–194`、`web/src/director/Workspace.tsx:69–85, 98–115`、`web/src/director/Library.tsx:184–210`。
   - 根因：`Director` 使用 `key={project.id}` 挂载 `Workspace`，草稿（文字、附件、批注 Pin）、观看/对比版本 ID 与当前视图均为局部组件状态，切换工程卸载后立即丢失（仅播放位置延迟保存）。
   - 修复原则：保留 `key={project.id}` 防止播放器串工程，但在 `Director` 上层建立按 `projectId` 隔离的 `ProjectSessionStore` 持久化与恢复会话态。
3. **设置保存失败时仍清空草稿，页脚恒定显示“设置项已自动保存”**：
   - 位置：`web/src/director/SettingsDialog.tsx:130–143, 438`、`web/src/director/Director.tsx:66–72, 139–146`。
   - 根因：`updateSettings` 失败时捕获异常并返回 `undefined`，调用方未判断返回值就清空本地模型草稿；页脚文本写死。
   - 修复原则：统一显式状态机 `未修改 → 保存中 → 已保存 / 保存失败`，失败保留用户输入并在字段旁内联显示原因与重试入口，避免普通校验失败强弹第二层模态框。

---

### 3.2 CSS 架构与样式债务量化表（Codex PostCSS AST 实测）

| 文件 | 物理行数 | 选择器实例 | `!important` | 硬编码颜色 | 有效边框简写 | 核心债务特征 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `web/src/styles.css` | 1,172 | 211 | 1 | 23 | 40 | 全局裸 `button/select/textarea` 规则与 `.dd` 反复竞争；`--bg/--panel` 等旧别名大多失效 |
| `web/src/director/director.css` | 977 | 266 | 4 | 20 | 31 | 13 个 `--dd-*` 兼容别名零消费；`.dd button.dd-icon` `(0,2,1)` 压死 `.dd-pin .dd-icon` `(0,2,0)`；`.dd-settings` 已无 JSX 消费者 |
| `web/src/director/workspace.css` | 1,435 | 349 | 3 | 19 | 51 | 单文件占全仓 CSS **27.9%**；固定三栏挤压监看区；三层 Composer 堆叠；版本按钮与镜头按钮样式先共享后覆写 |
| `web/src/director/player.css` | 614 | 165 | 0 | 21 | 12 | 第 586 行选择器权重飙升至 **`(0,7,0)`**；监看底色硬编码 `#0a0b0d`；`≤472px` 隐藏当前时间码 |
| `web/src/director/settings.css` | 353 | 63 | 0 | 0 | 14 | 预览色与 `SettingsDialog.tsx:37–55` 重复硬编码 18 个色值 |
| `web/src/director/audio.css` | 304 | 83 | 2 | 2 | 9 | 5 种音轨颜色独立硬编码；存在 10.5px 偏小字号 |
| `web/src/rehearsal/Player.css` | 199 | 154 | 0 | 69 | 5 | 与主入口打包耦合，静态携带旧审片样式 |
| `web/src/rehearsal/rehearsal.css` | 90 | 105 | 0 | 31 | 9 | 局部变量 `--line` 遮蔽全局别名 |
| **合计** | **5,144** | **1,396** | **10** | **185** | **171** | **`director/` 占 71.6%，94 个选择器权重 ≥ 4（约 10.2%）** |

> 补充发现：三套主题色在 `styles.css:5–175`、`SettingsDialog.tsx:37–55`（18 个预览色）与 `desktop/main.ts:19–22`（窗口背景/标题栏/控制符号色）**三处重复维护**；`Workspace.tsx:310` 缺失素材警告硬编码 `#ef6b6b`；`DESIGN.md:1–256` 仍混杂 Linear 营销官网模板规范，易误导后续改造。

---

### 3.3 视觉实拍、WCAG 对比度与窄窗挤压诊断

1. **视觉噪音实拍对照**（AGY Playwright `1440×900` 实拍 `studio-slate` / `daylight` 下 Library、Workspace、Settings 6 张画面）：
   - 单屏工作区内同时出现 **10+ 处高饱和靛蓝高亮**与 **5 层嵌套矩形边框**；
   - 作品库无海报工程呈现大面积死黑占位块 + 下半屏空洞；
   - 进入工程后左侧栏上半部仍被 4 个方形「创作入口」占去 ~180px，且收折左栏时反而隐藏工程列表；
   - 右侧 Composer 三层堆叠，AI 回复纯 `<p>` 文本无 Markdown 排版。
2. **WCAG 2.2 AA 对比度实测不达标项**（普通文本要求 `≥ 4.5:1`，Codex sRGB 相对亮度计算）：
   - 石墨主题主按钮 Hover：白字 / `#5472d9` = **`4.39:1`**（建议深化至 `#425fd1` / `#506ed3` ≥ `4.65:1`）。
   - 清朗浅色主题“已定稿”绿字：`#1f8a5b` / 顶部信息条 = **`3.25:1`**（建议深化至 `#146a46` → **`4.95:1`**）。
3. **固定分栏窄窗挤压推算**（基于 `workspace.css:103–123, 1388–1395` 与 `director.css:26–27, 922–924`）：

   | CSS 视口宽度 | 左侧栏 | 右侧栏 | 中央净宽约 | 问题 |
   | ---: | ---: | ---: | ---: | --- |
   | **940px（最小窗）** | 184px | 312px | **420px** | 直接触发 `player.css:560–570` `≤472px` 断点，**A/B 对照时隐藏时间码** |
   | 1024px | 184px | 312px | 504px | 接近临界，操作拥挤 |
   | 1366px | 224px | 376px | 732px | 无法把空间让给监看区 |
   | 1480px | 224px | 407px | 812px | 常规尚可 |
   | 1920px | 224px | 424px | 1,232px | 左右栏信息密度未随阶段优化 |

4. **动效一致性缺陷**：
   - `web/src/lib/motion.ts:114–115` 定义 Dialog 退场 `160ms / 80ms`，`web/src/styles.css:63` 定义 `--dur-exit: 150ms`，`director.css:461–480` 遮罩退场与本体 JS 卸载定时存在 **10ms–70ms 不一致**。
   - `director.css:938` 引用了 `dd-start-fade` 动画，但其 `@keyframes` 仅定义在 `944–957` 行的 `@media (prefers-reduced-motion: reduce)` 内部。
   - 应用手动切换 `data-motion="standard"` 与系统 `prefers-reduced-motion: reduce` 同时存在时，CSS 与 `MotionConfig` 行为可能分叉。

---

## 四、目标设计系统与交互规范（样式、布局、配色、排版、动效）

### 4.1 三套主题精准色阶表（单真值源 `shared/themes.ts`）

> 以下色值严格遵循 **Alma `SoftDark` CJK 抗光晕校准** + **OpenCut 零偏色中性基底** + **Cherry Studio 单向语义层**，由 `shared/themes.ts` 同步供给前端 CSS 变量、`SettingsDialog.tsx` 主题缩略卡与 `desktop/main.ts` 的 `titleBarOverlay` / `nativeTheme`。  
> *注：本表按推荐方案 **D1-A**（中性石墨 + 克制靛蓝微锚点）编写；若用户拍板 **D1-B**，仅需将 `--vc-accent-fill` 切为中性高对比石墨/纯白。*

| 语义角色 | 新「石墨工作室」（默认） | 新「清朗浅色」 | 新「深邃暗房」 | 相比现状的改善 |
| --- | --- | --- | --- | --- |
| `--vc-matte`（监看幕布，恒定暗） | `#0e0e11` | `#111114` | `#09090b` | 去蓝偏，精准还原影片色彩 |
| `--vc-bg-canvas`（底层画布） | `#1b1b1f` | `#f4f4f6` | `#121215` | 彻底消除 `#1e222a` 冷蓝钢灰泥浊感 |
| `--vc-bg-sidebar`（导航/顶栏） | `#17171a` | `#efeff2` | `#0f0f12` | 比主画布微沉半阶，自然界定空间 |
| `--vc-bg-surface`（卡片/面板） | `#232328` | `#ffffff` | `#19191d` | 浅色激活卡与输入台纯白浮出 |
| `--vc-bg-elevated`（悬停/控件底） | `#2b2b31` | `#f7f7f9` | `#212126` | 4 级明度阶梯，无需厚边框区分 |
| `--vc-bg-popover`（菜单/浮层） | `#28282e` | `#ffffff` | `#202025` | 独立浮层角色 + 柔和阴影 + 发丝边 |
| `--vc-border-hairline`（结构分隔） | `rgba(255,255,255,0.07)` | `rgba(24,24,28,0.08)` | `rgba(255,255,255,0.06)` | 边框降噪，画面瞬间静谧 |
| `--vc-border-control`（可交互控件） | `rgba(255,255,255,0.12)` | `rgba(24,24,28,0.13)` | `rgba(255,255,255,0.11)` | 仅输入框/按钮/选定态显温和轮廓 |
| `--vc-text-primary`（主正文） | `#e6e6eb`（**12.6:1**） | `#1a1a1f`（15.4:1） | `#e2e2e7`（14.0:1） | 中文细笔画抗光晕，长读护眼 |
| `--vc-text-secondary`（次正文） | `#a6a6b0` | `#52525c` | `#9c9ca6` | 层次清晰不发灰 |
| `--vc-text-muted`（辅助/时间） | `#787882` | `#767682` | `#70707a` | 满足可读底线，弱化克制 |
| `--vc-accent`（克制强调锚点） | `#5c7cfa`（填充 `#4c6ae0` / Hover `#425fd1` **4.9:1**） | `#4460d6`（Hover `#3852c2`） | `#5887f5` | 修复原 `4.39:1`；使用点收敛至 ≤4 处 |
| `--vc-success`（已定稿/就绪） | `#46b884` | `#146a46`（**4.95:1**） | `#3ea87c` | 修复原浅色绿 `3.25:1` 缺陷 |
| `--vc-warn`（待审/需关注） | `#e5a445` | `#a6650c` | `#d6983e` | 对标 Alma `Needs input` 琥珀信号点 |
| `--vc-danger`（错误/取消） | `#e86c6c` | `#c43636` | `#df5f5f` | 仅在报错或破坏性确认时出现 |

---

### 4.2 圆角、深度、CJK 排版与微观精雕（严格对齐 UI 25 条规范）

1. **同心圆角梯度**（遵循 `inner = max(0, outer - padding)`，同类组件统一）：
   - 微标 / 时间码：`4px`（`--vc-r-xs`）
   - 常规按钮 / 输入框 / 菜单项：`8px`（`--vc-r-sm`）
   - 分镜卡 / Popover / 侧栏条目：`10px`（`--vc-r-md`）
   - 作品封面卡 / Modal 对话框：`14px`（`--vc-r-lg`）
   - 一体化 Composer 输入台：**`16px`**（`--vc-r-xl`，对标 Alma）
   - 胶囊圆角 `9999px` 仅用于真正的圆形主发送键与极少数筛选徽标，不滥用至常规按钮。
2. **四级视觉深度（消灭边框套娃）**：
   - **Level 0（画布）** → **Level 1（侧栏 / 检查器）**：纯底色微差 + 单条 `1px` 发丝分隔，无四周包裹框；
   - **Level 2（卡片 / 输入框）**：微抬底色 + 温和发丝边；
   - **Level 3（Popover / `Ctrl+K` / Dialog）**：独立浮层底色 + 多层低透柔阴影 + `0.5px/1px` 顶边微光。
3. **间距刻度**：严格使用 `4 / 8 / 12 / 16 / 24 / 32 / 48` px，确保组内间距 < 组间间距、文字绝不贴边。
4. **CJK 排版与等宽数字**：
   - 字体栈：`"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif`；等宽 `"Cascadia Mono", Consolas, ui-monospace, monospace`。
   - 字号层级：页面标题 `18–22px / 600`、分组标题 `13–14px / 500–600`、对话/正文/创作要求 **`13.5–14px / 1.6`**、工作台常规控件 `13px`、辅助说明/时间码**最低 `12px`**（消除现有 `10.5px` 过小中文）。
   - 借鉴 OpenCode 增加 `:lang(zh)` 覆盖规则，强制常规 `400` / 中等 `500`，防止系统字体非标字重意外发粗；所有时间码、帧号、计数启用 `font-variant-numeric: tabular-nums`。
5. **Alma & Cherry Studio 微观细节**：
   - **滚动条**：`8px` 轨道热区，`thumb` 加 `2px solid transparent` + `background-clip: padding-box`，静止低透明、悬停显影（视觉 4px 纤细、拖拽顺手）。
   - **双通道键盘焦点**：`:focus-visible` 绘制外层 `3px` 半透焦点光环 + 实色控件边；滚动容器内部预留 `3px` padding 防止光环裁切。
   - **生成式无封面片场信息卡**：无渲染海报的作品不再显示死黑方框 + 小图标，而是按创作类型展示微妙肌理/波形条 + 居中排印标题 + 帧率/时长角标。
   - **状态多通道表达**：不只靠颜色区分状态，同步配图标、文字标签或样式差异（例如琥珀圆点 + `待审`、绿色勾选 + `已定稿`、警告图标 + `缺素材`）。

---

### 4.3 信息架构与核心界面重构蓝图

#### 统一应用外壳（`ApplicationShell`）

```mermaid
flowchart TB
  Shell["ApplicationShell (共享 40px 标题栏 + ProjectSessionStore + Ctrl+K 命令面板 + 全局任务中心)"]
  Shell --> TopBar["Unified 40px Frameless Titlebar (drag / no-drag 精确分区)"]
  Shell --> Body["Main Area"]
  Body --> Nav["可折叠/可拖拽左侧栏 (192–260px / 56px 图标轨)"]
  Body --> Content["主内容切换区"]
  Content --> Lib["作品库 View (快捷新建条 + 搜索/阶段筛选 + 片场网格)"]
  Content --> Desk["工作区 View (react-resizable-panels · 严保单 Player 实例)"]
  Desk --> StageCol["中央监看舞台 + 升级播放控制条 + 可调分镜/时间轨"]
  Desk --> RightCol["右侧检查器 (320–480px 可拖拽): 对话 / 版本 / 声音 / 团队"]
```

#### 工作区线框示意（默认桌面向 Alma / OpenCut 收敛）

```text
┌────────────────────────────────────────────────────────────────────────┐
│ 帧匠  雾海来信 · 全片      画面与对话  分镜总览  沉浸放映     任务  导出 │
├──────────────┬─────────────────────────────────────┬───────────────────┤
│ ＋ 新建 ▾ 🔍 │ 破晓光影优化 v2 · 已采用     A/B对照 │ 对话 版本 声音 团队│
│              ├─────────────────────────────────────┤ ▸ 此版批注 (1)     │
│ 待你验收 (1) │                                     │                   │
│ ● 雾海来信   │                                     │       [右对齐柔底 │
│              │                                     │       导演要求]   │
│ 制作中 (1)   │            视频监看幕布             │                   │
│ ◌ 深夜小铺   │         （恒定深中性暗色）           │ ▸ 已完成·128帧·42s│
│              │                                     │ 全宽 Markdown AI  │
│ 最近工程     │                                     │ 分镜与节奏建议…   │
│   城市雨夜   ├─────────────────────────────────────┤                   │
│              │ 00:04.20 / 00:12.00   ◁ ▶ ▷   1× 🔊 │ ┌───────────────┐ │
│              ├─────────────────────────────────────┤ │ 📌04.20 框选 × │ │
│ 任务 · 设置  │ [01 薄雾] [02 灯塔初亮] [03 归帆]    │ │ 写下导演要求… │ │
│              │                                     │ │ 📎 📷 🤖▾ 讨 ↑│ │
└──────────────┴─────────────────────────────────────┴───────────────────┘
```

#### 一体化 16px Composer 线框（对标 Alma）

```text
┌───────────────────────────────────────────────────────┐
│ 📌 00:03.88 · 框选批注                              ×  │  ← 仅存在 Pin 时显隐
│ [🖼 帧预览 00:03.88 ×]  [📄 分镜脚本.md ×]            │  ← 仅存在附件时显隐
│                                                       │
│ 保留海面上的微光，灯塔光束晚半秒亮起…                   │  ← 自适应高度无边框 textarea
│                                                       │
│ 📎  📷   Codex · gpt-5.4 · 高 ▾        保存批注 讨论 ↑ │  ← 单行无边框工具带
└───────────────────────────────────────────────────────┘
```

- **模型/Agent/思考强度合并浮层**：点击 `Codex · gpt-5.4 · 高 ▾` 打开 Base UI `Popover`，内含多成员并行勾选 + Base UI `Autocomplete` 模型搜索/手动输入 + 可用思考强度联动 + 检测失败重试入口。
- **严保既有提交语义**：`model === undefined` 表示继承默认设置，`model === ""` 表示显式回到 CLI 默认；多成员并行按各成员默认模型执行，部分失败保留失败目标。
- **对话流**：AI 回复接入轻量安全 **Markdown 渲染**（零 `dangerouslySetInnerHTML`，支持标题/加粗/列表/表格/行内代码/代码块一键复制）；运行中与已完成任务进度收纳为安静单行折叠步进；`此版批注` 移至对话顶部可折叠胶囊栏。
- **左侧状态导航**：通过共享纯函数 `getProjectStatus()` 统一计算作品库卡片与侧栏分组状态；折叠至 `56px` 图标轨时仍保留快速搜索、新建与最近工程入口。
- **命令面板 `Ctrl+K`**：建立单一命令数据源 `web/src/lib/commands.ts`，驱动 `Ctrl+K` 搜索执行、右键菜单、Tooltip 快捷键角标与设置页速查表；作用域优先级：`原生 Dialog > 打开的 Popover/Menu > 文本框/IME > 播放器/工作区 > 应用全局`（保留 Director 逐帧与 Workbench 跳秒/跳拍各自语义）。
- **统一状态规范（Empty / Loading / Skeleton / Error / Saving / Offline / Success / Dangerous）**：普通校验/探测错误原地呈现与重试，绝不强弹第二层模态框。

---

### 4.4 动效分级与一致性矩阵（Emil × OpenCode × Codex 审定）

| 交互层 | 技术工具 | 精确参数 | 强制约束 |
| --- | --- | --- | --- |
| 播放/暂停、逐帧、时间轴/卷帘/分栏拖动、框选、音量推子、`Ctrl+K` 开关 | 直接状态 / Pointer Events | **0ms** | 高频操控严禁人为动画等待 |
| Hover、文字/边线变色、按钮按压 | CSS `transition` | Hover `100–140ms ease`；按压 `80–120ms var(--ease-out)` `scale(0.97)` | 必须包裹 `@media (hover: hover) and (pointer: fine)` |
| Tooltip / Popover / Dropdown | CSS `@starting-style` + `transform-origin` | `120–170ms cubic-bezier(0.23, 1, 0.32, 1)`，`scale(0.96) + opacity` | 禁用 `scale(0)` 与 `ease-in` |
| 原生 `<dialog>` 开闭 | CSS `@starting-style` + 对称退出 | 入场 `220ms` / 退场 `160ms`（减弱模式 `80ms`） | 与 JS 卸载定时器统一读同一常量 |
| 分段滑轨 / Tab 下划线 | `motion/react` `layoutId` | `{ type: 'spring', visualDuration: 0.22, bounce: 0.05 }` | 仅合成层 `transform/opacity` |
| 批注 Pin / 局部状态提示 | `AnimatePresence` | `120–160ms` | 不抢占内容与焦点 |
| **统一动效解析** | `effectiveMotion` 单一函数 | 综合 `system / standard / reduced` 与 OS `prefers-reduced-motion` | 同步驱动 `data-effective-motion`、`MotionConfig` 与 Dialog 定时，修复 `dd-start-fade` 仅定义在媒体查询内的缺陷 |

---

## 五、技术选型与包体实测依据

### 5.1 样式架构：**原生 CSS `@layer` + CSS Modules + 单向语义 Token**（明确不引入 Tailwind CSS v4）

| 评估维度 | Tailwind CSS v4 | 原生 CSS `@layer` + CSS Modules（推荐） |
| --- | --- | --- |
| 现有 5,144 行 CSS 迁移成本 | 较高（需重写/共存调和） | **较低**（先整体包裹进 `@layer legacy`，逐组件迁出） |
| 与旧审片室共存 & Preflight 风险 | Preflight 会重置边框/间距，易破旧 UI | **极低**，文件级作用域隔离 |
| 复杂播放器/时间轴/混音样式 | 仍需大量自定义 CSS | 直接复用并降权重构 |
| Electron 严格 CSP 兼容 | 兼容（构建态静态 CSS） | **100% 兼容**（Vite 8 原生零配置） |
| 新增构建依赖 | 需要 | **零新增构建依赖** |
| 渐进回滚难度 | 中等 | **容易** |

**固定 Cascade Layers 顺序**（规避未分层 CSS 压过分层 CSS 及 `!important` 优先级反转陷阱）：

```css
/* web/src/styles/layers.css */
@layer reset, tokens, base, legacy, components, features, utilities;
```

目录结构规划：
```text
web/src/styles/
├── layers.css
├── foundations.css
├── themes/
│   ├── studio-slate.css
│   ├── daylight.css
│   └── darkroom.css
├── semantics.css
├── typography.css
├── motion.css
├── base.css
└── legacy.css
```

### 5.2 组件原语选型与 `esbuild 0.28.2` 内存实测包体对照

> Codex 在不修改仓库、不安装依赖的前提下，使用本仓 `esbuild 0.28.2` 对公开 npm 最新版本进行了生产模式 + ESM + Tree Shaking + gzip 独立内存测量（React/ReactDOM 外置）。

| 候选组合 | Minified | gzip | 最终决策 |
| --- | ---: | ---: | --- |
| `@base-ui/react@1.10.0` `Tooltip` | 93.1 KiB | 33.0 KiB | **采纳**（键盘可访问、统一延时） |
| `@base-ui/react@1.10.0` `Popover` | 115.8 KiB | 40.9 KiB | **采纳**（定位、避碰、交互管理） |
| `@base-ui/react@1.10.0` `Autocomplete` | 143.2 KiB | 51.3 KiB | **采纳**（模型自由手输 ID + 搜索） |
| `@base-ui/react@1.10.0` `Combobox` | 148.7 KiB | 52.9 KiB | **采纳**（素材限定候选搜索） |
| `@base-ui/react@1.10.0` `ContextMenu` | 178.4 KiB | 61.1 KiB | **采纳**（工程/版本/镜头右键菜单，按需懒加载） |
| Base UI `Autocomplete + Popover + Tooltip`（共享底座合并） | 187.3 KiB | **64.5 KiB** | 首轮核心增量可控 |
| `react-resizable-panels@4.28.2` | 54.4 KiB | **18.1 KiB** | **采纳**（拖动 + 键盘 + `onLayoutChanged`） |
| `sonner@2.0.8` | 33.5 KiB | 9.5 KiB | **暂不引入**（轻重构现有 Toast 即可） |
| `@radix-ui` Popover 1.5.1 + Tooltip 1.5.3 + ContextMenu 2.5.3 | 129.6 KiB | 44.1 KiB | 不采纳（缺少与浮层同底座的自由手输 `Autocomplete`） |
| 上述 Radix + `cmdk@1.1.1` | 147.8 KiB | 50.2 KiB | 不采纳 |
| Base UI 5 组原语 + 分栏全量 | 305.5 KiB | 101.3 KiB | 必须按需拆包懒加载，避免全塞进首屏 |

**对照本仓现有构建**（`web/dist/assets`）：`index` JS `154.7 KiB` gzip、`Director` JS `61.5 KiB` gzip、全部 JS 合计 `234.3 KiB` gzip、两份 CSS 合计 `23.4 KiB` gzip。

**关键安全与 Top-Layer 适配**：
- **保留原生 `<dialog>` 封装**，在 `ui.tsx` 内提供 `OverlayHostContext`，使对话框内的 Base UI `Popover`/`Autocomplete`/`Combobox` Portal 挂载在原生 Top-Layer 对话框内部，防止被外部 `inert` 吞掉点击或遮挡。
- **严守 Electron CSP**（`desktop/main.ts:338`：`default-src 'self'; style-src 'self' 'unsafe-inline'; ...`）：不放宽脚本 CSP；保持 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`。Base UI 相关组件须在打包态实测确认无内联脚本违规（必要时使用 Base UI `CSPProvider`）。
- **Markdown 安全渲染**：选用轻量 AST 渲染方案（如 `marked` + React 元素树，**零 `dangerouslySetInnerHTML`**）。

---

## 六、分阶段实施路线（P0–P4）与工程雷区

### P0：工作流可信度修复与基线锁定（最高优先级，可独立回滚）

- **主责分工**：Codex 主导实现，AGY 视觉与边界复核。
- **涉及文件**：
  - `[MODIFY]` `web/src/director/Player.tsx`
  - `[MODIFY]` `web/src/director/Workspace.tsx`
  - `[MODIFY]` `web/src/director/Director.tsx`
  - `[MODIFY]` `web/src/director/Library.tsx`
  - `[MODIFY]` `web/src/director/SettingsDialog.tsx`
  - `[MODIFY]` `tools/smoke-desktop.mjs`、`.agents/verification/feature-map.md`
- **关键改动与契约**：
  1. 统一画面捕获契约：按 `single / other / wipe / split` 选择实际可见视频源，在 `drawImage` 同步前锁存呈现时间码与 `versionId`。
  2. 在 `Director` 上层维护按 `projectId` 隔离的会话存储（保留 `key={project.id}`）：
     ```ts
     interface ProjectSession {
       draft: Draft;
       view: View;
       activePanel: Panel;
       watchingVersionId?: string;
       comparingVersionId?: string;
       panelSizes: number[];
     }
     ```
  3. `updateSettings` 显式返回结果状态，`SettingsDialog` 真实展示 `未修改 / 保存中 / 已保存 / 保存失败` 并保留失败输入与内联重试。
- **验收门禁**：A/B 截帧来源与画面像素一致；切工程往返草稿/附件/批注完好；设置失败不清空输入；现有 71 项前端测试全绿。

### P1：设计系统基础设施与三主题重构

- **主责分工**：AGY 主导色阶/组件视觉与截图验收，Codex 主导 CSS Layer 迁移与主进程同步。
- **涉及文件**：
  - `[NEW]` `shared/themes.ts`
  - `[NEW]` `web/src/styles/{layers,foundations,semantics,typography,motion,base,legacy}.css` + `web/src/styles/themes/{studio-slate,daylight,darkroom}.css`
  - `[NEW]` `web/src/ui/{Button,IconButton,Badge,Field,StateView}/`（CSS Modules）
  - `[MODIFY]` `desktop/main.ts`、`web/src/styles.css`、`web/src/director/*.css`、`web/src/director/SettingsDialog.tsx`、`web/src/lib/motion.ts`、`DESIGN.md`
- **关键改动**：
  1. 建立 `shared/themes.ts` 单真值源，联动 `desktop/main.ts` `titleBarOverlay`、`SettingsDialog` 预览卡与渲染 CSS。
  2. 固定 `@layer` 顺序，现有样式整体包入 `@layer legacy`，清理 13 个零消费 `--dd-*` 别名与失效 `.dd-settings` 规则。
  3. 落地新三套中性抗光晕色阶、修复两组 WCAG 对比度、加入 `:lang(zh)` `400/500` 字重、8px/4px 滚动条、双通道 `:focus-visible`。
  4. 建立 `effectiveMotion` 统一解析并修复 Dialog 退场不同步与 `dd-start-fade` 定义位置错误。
  5. `DESIGN.md` 剥离 Linear 营销官网模板正文，收敛为 FrameCraft 纯产品视觉规范真值源。
- **验收门禁**：新增组件零 `!important`、零硬编码颜色；三套主题普通文本对比度 `≥ 4.5:1`；桌面/浅色/暗房/窄窗截图核验无退化。

### P2：无障碍原语、模型选择器与命令面板

- **主责分工**：Codex 主导原语/状态/快捷键与单测，AGY 主导交互质感与视觉审查。
- **涉及文件**：
  - `[MODIFY]` `package.json`（引入 `@base-ui/react`、`react-resizable-panels` 与安全 Markdown 解析库）
  - `[NEW]` `web/src/ui/{Popover,Tooltip,Menu,Autocomplete,Combobox,OverlayHost,CommandPalette}/`
  - `[NEW]` `web/src/features/agents/{ModelPicker.tsx,modelCapability.ts}`
  - `[NEW]` `web/src/lib/commands.ts`
  - `[MODIFY]` `web/src/director/{ui,Conversation,SettingsDialog,Workspace,Production,AudioPanel}.tsx`
- **关键改动**：
  1. 在原生 `<dialog>` 中注入 `OverlayHostContext`，确保弹层内 Portal 正常交互。
  2. 抽取 `Conversation` / `SettingsDialog` / `Workspace` 三处重复模型能力推导至 `modelCapability.ts`，落地类 Alma `ModelPicker`（`Autocomplete` 自由输入 + 搜索 + 思考强度联动 + 检测失败重试 + IME 保护）。
  3. 落地 `Ctrl+K` 命令注册表与作用域优先级栈，统一驱动快捷键、命令面板、Tooltip 快捷键角标与右键菜单。
- **验收门禁**：中文输入法不误提交；自定义模型 ID 正常保存且 `undefined` / `""` 语义严格区分；Dialog 内候选菜单可点击与键盘选择；首轮新增 JS 控制在约 `70 KiB` gzip 内（超出须检查拆包）。

### P3：统一应用外壳、作品库、可调分栏与 Alma 式 Composer 焕新

- **主责分工**：AGY 主导视觉与界面重构，Codex 负责分栏稳定性、数据契约与只读审查。
- **涉及文件**：
  - `[NEW]` `web/src/features/shell/{ApplicationShell,ProjectSidebar}.tsx`
  - `[NEW]` `web/src/features/projects/projectStatus.ts`（统一共享 `getProjectStatus()`）
  - `[MODIFY]` `web/src/director/{Library,Workspace,Conversation,Player,Shots,Production,AudioPanel}.tsx`
  - `[MODIFY]` `web/src/director/{workspace,player,audio}.css`
- **关键改动**：
  1. 落地统一 `ApplicationShell` 与 Alma Herdr 式状态分组左侧栏，收敛 `+ 新建` 下拉入口。
  2. 作品库升级生成式无封面片场信息卡、悬停快捷操作与右键菜单。
  3. 引入 `react-resizable-panels` 实现可拖拽分栏、双击复位、键盘调整与按视图记忆；**严保跨 `desk / board / cinema` 切换及拖栏时单个 `Player` 实例不卸载**。
  4. 落地 16px 一体化 Composer + 安全 Markdown AI 对话流 + 折叠单行任务步进 + 顶部可折叠批注胶囊栏。
  5. 精修播放控制条与容器查询（最小窗 `940px` / `472px` 边界永不隐藏时间码）；清除版本卡、音轨条多余嵌套框线。
- **验收门禁**：默认 `1480×930` / 最大化 `1920×1080` / 最小 `940×590`（含 `471 / 472 / 473px` 播放器边界）三主题全状态实拍验收通过，9 维 UI 规范零明显缺陷。

### P4：兼容收敛、性能调优与 Electron 发行验收

- **主责分工**：Codex 主导性能/打包/自动化测试，AGY 终审交付截图。
- **涉及文件**：
  - `[MODIFY]` `web/src/main.tsx`、`web/src/App.tsx`、`web/src/Workbench.tsx`、`web/src/rehearsal/*`
  - `[MODIFY]` `web/src/engine/PlaybackEngine.ts`、`web/src/director/{Player,Workspace,Library}.tsx`
  - `[MODIFY]` `tools/smoke-desktop.mjs`、`tools/build-desktop.mjs`、`tools/package-desktop.mjs`
- **关键改动**：
  1. 将 `App`（`Workbench` / `Rehearsal`）改为动态 `lazy()` 入口并拆离旧业务 CSS，降低桌面端首屏解析体积。
  2. 播放头/时间码改为局部订阅，仅在当前镜头变化时刷新摘要（消除 10Hz 播放期间无关项目列表重算）；作品库无海报视频缩略图改为可见区驱动加载队列（沿用 `Shots.tsx` 单解码器 + `IntersectionObserver` 思路）。
  3. 扩充 `tools/smoke-desktop.mjs` 并执行 `npm run desktop:package -- --dir` 验证真实打包态静态资源与 CSP。
- **性能目标**：播放操控附加动画等待 `0ms`；播放期间无关项目列表更新 `0` 次；重点排查 `>50ms` 长任务；Electron 控制台 `0` 未处理异常与 `0` CSP 错误。

---

### 6.2 12 项高危工程雷区与防护原则

| # | 工程雷区 | 风险等级 | 防护原则 |
| --- | --- | --- | --- |
| 1 | 截图与观看版本不一致 | 极高 | 统一 `captureFrame()` 契约，同步锁存版本与时码 |
| 2 | 切工程丢失草稿/附件/批注 | 极高 | 保留 `key={project.id}`，上提 `ProjectSessionStore` |
| 3 | 设置失败仍提示已自动保存 | 极高 | 显式保存状态机驱动 UI，内联报错保留输入 |
| 4 | 分栏重构卸载 `Player` 实例 | 极高 | 稳定组件树，严禁按视图切换卸载 `<video>` 或引擎 |
| 5 | 默认模型与单轮覆盖语义混淆 | 极高 | 共享 `modelCapability.ts`，严守 `undefined` vs `""` |
| 6 | Portal 落在原生 `<dialog>` 之外 | 高 | `OverlayHostContext` 注入对话框内部 Top-Layer 容器 |
| 7 | CSS Layer 顺序错误导致样式失效 | 高 | 先将旧样式整体收入 `@layer legacy`，再逐组件迁出 |
| 8 | 误删 `Workbench` 破坏旧工程兼容审片 | 高 | 分离展示原语与数据适配，保留独立兼容审片窗口 |
| 9 | Electron 40px 标题栏 `drag` 吞掉点击 | 高 | `desktop/main.ts:356–360` 与顶栏交互区显式标注 `no-drag` |
| 10 | `package-desktop.mjs:18–20` 排除 `node_modules` | 高 | 新增渲染端依赖必须静态打包进 `web/dist`，打包态必验 |
| 11 | Motion 与 CSS 同时控制同一 `transform` | 中 | 每个动画属性只归单一机制管理 |
| 12 | 视频区上方毛玻璃引发 GPU 掉帧或偏色 | 中 | 监看区保持零模糊，浮层谨慎限制范围并实测合成 |

---

## 七、验证门禁与回归清单

### 7.1 机械验证命令（每阶段末尾必跑）

```powershell
# 1. 环境与构建新鲜度前置检查
pwsh -File .agents/verification/doctor.ps1

# 2. 全仓类型检查与前后端/桌面端测试（保留默认按文件进程隔离，避免 PlaybackEngine / LivePreview 假时钟冲突）
npm run typecheck
npm test

# 3. 桌面端渲染包与 Electron 主进程构建
npm run desktop:build

# 4. 隔离数据目录桌面端冒烟回归（P2 起强制；严禁触碰正式用户数据目录）
# 同步传递独立 --user-data-dir 与 VIDEOCUT_TEST_HOME，写入前断言 app.getPath('userData') 为隔离路径
node tools/smoke-desktop.mjs

# 5. P4 候选打包与静态资源 / CSP 完整性验证（仅生成 unpacked 目录，不擅自发布）
npm run desktop:package -- --dir
```

### 7.2 `tools/smoke-desktop.mjs` 需补充的回归用例

在保留原有空库/示例、视图切换、真实指针框选缩放、批注持久化、Range 媒体流、导出、兼容审片与本机声音测试基础上，补齐：
- A/B 对照下截帧图片像素与来源版本一致；
- 拖动分栏期间播放连续不重置；
- 模型选择器搜索、手输自定义 ID、键盘导航与中文 IME 组合输入不误提交；
- `Ctrl+K` 命令面板与作用域冲突（弹层打开时快捷键不穿透至播放器）；
- 原生 `<dialog>` 内打开 Popover/Autocomplete 可正常点击与按 `Esc` 逐层关闭；
- 3 套主题 × 2 种系统减弱动效偏好 × 3 种应用动效设置全组合验证；
- 打包态静态资源完整性与零 CSP 报错检查。

### 7.3 多模态视觉 9 维验收门禁（遵循 UI 25 条规范）

使用 Playwright（`--use-angle=d3d11`）或真实隔离桌面实例，在以下组合逐张截图人工/AGY 审阅：
- **3 套主题**：新「石墨工作室」/ 新「清朗浅色」/ 新「深邃暗房」。
- **3 个视口**：默认桌面 `1480×930`、最大化宽屏 `1920×1080`、最小窗口 `940×590`（含 `471 / 472 / 473px` 播放器容器边界）。
- **关键状态**：空作品库、多作品库（含无封面生成式信息卡）、工作区（含 Markdown AI 回复 + 折叠步骤 + 批注 Pin + 附件 + 模型浮层打开态）、分镜总览、A/B 卷帘对照、设置中心（含内联保存失败态）、`Ctrl+K` 命令面板。
- **9 维逐项检查**：圆角、间距、对齐、视觉重点、装饰、信息密度、色彩（对比度 + 多通道状态）、多屏/窄窗适配、产品辨识度。

### 7.4 本轮调研已实测证据与未验证边界

- **已实测**：`git rev-parse --short HEAD` (`f4d23c1`)、`doctor.ps1` 通过、`tsc --noEmit -p tsconfig.json` 通过、`node --test "web/src/**/*.test.ts"` **71/71 通过**、PostCSS AST 8 文件统计、WCAG 对比度核算、`esbuild 0.28.2` 候选依赖内存打包实测、Playwright `1440×900` 现状 6 图实拍与 Alma 4 图实景比对。
- **未验证边界**：本轮纯只读规划，未修改源码、未安装依赖、未运行真实 Vite 集成包体增量测量、未执行 Electron 新打包与 60fps 持续音画同步压测。
