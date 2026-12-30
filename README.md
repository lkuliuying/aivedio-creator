<div align="center">
  <img src="desktop/icon.png" width="84" height="84" alt="FrameCraft 帧匠图标" />
  <h1>FrameCraft 帧匠</h1>
  <p><b>面向代码动画、歌曲 MV 与旁白短片的本地 AI 导演与审片工作台</b></p>
  <p>
    <a href="https://github.com/lkuliuying/aivedio-creator/releases/tag/v2.4"><img src="https://img.shields.io/badge/release-v2.4-18181b?style=flat-square" alt="Release v2.4" /></a>
    <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Browser-27272e?style=flat-square" alt="Platform Windows x64 and Browser" />
    <img src="https://img.shields.io/badge/stack-Electron%20%2B%20React%2019%20%2B%20Node%2024-0f766e?style=flat-square" alt="Electron + React 19 + Node 24" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-15803d?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <a href="https://github.com/lkuliuying/aivedio-creator/releases/tag/v2.4"><b>下载 Windows 桌面版 v2.4</b></a> ·
    <a href="#界面一览">界面一览</a> ·
    <a href="#30-秒体验">30 秒体验</a> ·
    <a href="docs/Windows桌面版.md">桌面版指南</a> ·
    <a href="DESIGN.md">设计规范</a>
  </p>
</div>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-workspace-dark.webp" />
    <img src="docs/screenshots/hero-workspace-light.webp" alt="FrameCraft 帧匠审片工作台 · 《雾海来信》实拍" width="100%" />
  </picture>
</p>

<p align="center">
  <sub>内置示例《雾海来信》审片工作台（随 GitHub 浅色 / 深色模式自动切换清朗白与专业暗主题）。画面直接框选批注、V1 分镜条与 A1 音频波形对齐、右侧导演手记与多 Agent 剧组同屏协同。</sub>
</p>

---

用 Claude Code 或 Codex 写代码画视频、做歌曲 MV 时，最消耗精力的往往不是生成画面，而是审片和返修：在播放器、终端和文件夹之间反复切窗；用文字费力解释“第 7 秒右上角那座灯塔晚半秒亮”；改完几轮后自己都分不清哪一版更好。

**FrameCraft 帧匠** 把这件事收回一张本机桌面工作台里。停在任意一帧直接拖框批注，切到分镜板看全片节奏，拖卷帘做 A/B 同声对照，在多轨混音台配音加环境声，最后把带时间码、坐标与参考帧的要求交给本机 Codex、Claude Code 或 Antigravity 协作返修，采用后再导出 MP4。所有工程和素材留在本地，采用版本与写回原工程始终分开操作。

## v2.4 新增亮点

- **时间轴局部缩放、总览平移与键盘可达性**：支持 `Ctrl + 滚轮` 指针锚定缩放、`=` / `-` / `Shift+Z` 快捷键（兼容既有自定义键位）、`Shift + 滚轮` 或中键拖拽平移、双击镜头聚焦以及底部总览滚动条；平移缩放后动态补齐 V1 帧条缩略图，左边缘被裁区间批注提供一键回跳，A/B 卷帘分割线支持键盘微调，`940×590` 窄窗缩放态零溢出。
- **混音台实时试听与候选音轨彻底隔离**：将 WebAudio `GainNode` 生命周期与音量更新解耦，拖动推子 60fps 实时试听且保存失败自动回退至已确认值；候选版本与已采用主版混音严格按版本隔离并展示清晰独立编辑横幅，采用前自动等待混音保存队列落盘（任意批次失败即中止采用）；全面替换为统一自定义 `Select` 并将预设增益更名为「按用途平衡」。
- **显式审片状态、定稿快照与失败任务还原**：区分 `已定稿` / `已采用` / `待审` / `已阅` / `已退回`（退回候选采用高对比虚线样式，主版受保护防误退回）；定稿时自动保存 `approvedSnapshot`，后续改主版或混音自动回退「全片」并支持校验物理文件后一键「恢复定稿」；失败/中断/取消任务支持恢复提示词、时间范围/框选标记并预检历史附件有效性。
- **诚实导出提示、团队瘦身与空库打磨**：导出 4K 放大或 9:16 异比例时按 FFmpeg 实际缩放/补黑边规则明确提示；团队面板移除无后端支撑的 `grants` 空壳并补齐本机 CLI 隐私说明；空库首页去除顶栏重复导入入口并新增四镜《雾海来信》预览条。

---

## v2.3 既有特性

- **作品全生命周期管理（编辑、分类、安全删除）**：作品库与审片工作台统一共用「作品信息与工程」编辑弹窗，支持随时编辑片名、简介与所属分类；新增自定义单选分类体系（新建、重命名、删除分类均保留作品原 `updated` 时间戳不乱序），提供可折叠侧栏分类树、顶部快速分类切换条与右键 / `⋯` 级联「移动到分类」子菜单；删除默认移入系统回收站并自动中止运行中任务与关闭兼容审片，严密保护关联原工程目录，自定义外部目录额外支持「仅从作品库移除（保留本地文件）」。
- **多维排序与一键图钉置顶**：作品库与审片工作台侧栏新增统一排序菜单，支持按 **最近更新 / 创建时间 / 作品名称** × **降序 / 升序** 排序并持久化偏好；支持通过右键、`⋯` 菜单、`Ctrl+K` 命令面板，或直接点按作品行与卡片上的图钉图标一键置顶 / 取消置顶（平铺与分类分组内均置顶优先，切换置顶不改动 `updated` 时间戳）。
- **主题化下拉控件与弹窗交互加固**：基于 `@base-ui/react/select` 封装通用 `Select` 组件替换分类与排序处的系统原生 `<select>`，并统一「删除作品」柔和红框按钮；修复原生 `<dialog>` 遮罩按压起点判定与弹窗内下拉 `modal` 冲突，杜绝点击下拉或框选文字拖出窗外误关弹窗。

---

## v2.2 既有特性

- **全仓统一设计系统**：桌面端、浏览器审片工作台与单镜试片室全部收敛到一套 `--vc-*` 语义 Token；30 个 CSS 文件严格落入 `4/8/12/16/24/32/48px` 间距网格与 `4/6/8/12/16px` 同心圆角梯度，清除全部硬编码色值与半像素字号，由常驻单测 `web/src/lib/designSystem.test.ts` 自动守门。
- **更克制、好扫读的桌面层级**：顶栏重排为「片名身份 | 分段视图 | 版本状态 | 采用与导出」四组；Toast 移至顶栏下方居中，不再遮挡右栏页签或时间轴；`Ctrl+K` 命令面板补齐分类图标并收纳「兼容审片」入口；新建/设置弹窗对齐基线并修复中文折行；多轨混音台换装统一自定义下拉与内嵌 `s` 单位时间框。
- **全主题高对比与三端响应式**：清朗白（默认）、专业暗、深邃暗房三套主题的全部文字与表面组合均保持 WCAG ≥ 4.5:1，监看幕布恒定中性光学暗幕；浏览器工作台与单镜试片室补齐 `1440×900` / `768×1024` / `390×844` 零溢出响应式布局。

---

## 界面一览

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/library-desk.webp" alt="作品库与一体化创作起稿台" width="100%" />
      <br />
      <b>一体化作品库与创作起稿台</b><br />
      <sub>支持一句灵感、歌曲 MV（含多格式歌词自动解码）、已有旁白、文章改编与导入已有工程；首次打开可直接加载《雾海来信》内置示例。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/storyboard-board.webp" alt="分镜总览四镜网格视图" width="100%" />
      <br />
      <b>分镜总览与镜头说明</b><br />
      <sub>按阅读顺序总览全片镜头、批注角标与景别/运镜/声音说明；三视图与沉浸放映共用同一个播放器实例，切换不掉帧、不断音。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/ab-compare.webp" alt="A/B 同声卷帘对照" width="100%" />
      <br />
      <b>A/B 同声对照（并排 / 卷帘 / 暂看）</b><br />
      <sub>两版画面共用 A 的播放时钟与原声，拖动卷帘分界线或按住 <code>Q</code> 键即可逐帧检查构图与动作差异，四段签核进度一目了然。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/audio-mixer.webp" alt="多轨混音台与本地拟音" width="100%" />
      <br />
      <b>多轨混音台与本机配音 / 拟音</b><br />
      <sub>独立调节原声、配音、配乐、环境音与音效推子和起点，拖动实时试听，支持本机离线语音合成、风声/雨声/脚步/敲击拟音与按用途平衡。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/settings-themes.webp" alt="三套高对比主题与设置中心" width="100%" />
      <br />
      <b>三套高对比主题与可视化设置中心</b><br />
      <sub>内置清朗白、专业暗与深邃暗房三套主题，支持动效强度、工作区目录、各 Agent 默认模型/思考强度、Codex 额度策略与快捷键自定义。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/rehearsal-room.webp" alt="浏览器单镜试片室" width="100%" />
      <br />
      <b>单镜试片室（浏览器 / MCP 协同）</b><br />
      <sub>围绕单镜原版与 A/B 候选方案做同声对照、波形选区、局部保留与多轮返修，同步支持电脑、平板与手机浏览器查片。</sub>
    </td>
  </tr>
</table>

---

## 下载与快速开始

### Windows 桌面版 · v2.4（推荐）

前往 **[GitHub Releases · v2.4](https://github.com/lkuliuying/aivedio-creator/releases/tag/v2.4)** 获取 Windows x64 预构建包（无需安装 Node.js 或 FFmpeg）：

- **安装版**：`FrameCraft-Setup-2.4.0-x64.exe` — 当前用户安装，无需管理员权限，可自选目录，卸载不删除作品数据。
- **免安装版**：`FrameCraft-2.4.0-win-x64.zip` — 完整解压后运行 `FrameCraft.exe`（配置与默认作品库保存在 `%APPDATA%`）。

> 打包体当前未做代码签名，Windows SmartScreen 首次运行可能提示未知发布者，选择「仍要运行」即可。

### 源码运行

需要 Node.js 24 或更高版本、Git，以及 `PATH` 中的 `ffmpeg` 和 `ffprobe`：

```sh
git clone https://github.com/lkuliuying/aivedio-creator.git
cd aivedio-creator
npm ci
npm run desktop
```

已构建的本地工作区也可直接双击 `打开桌面版.cmd` 或运行 `release/win-unpacked/FrameCraft.exe`。

### 30 秒体验

无需登录任何 AI 客户端，打开桌面版后按下面三步就能走完一轮审片与混音：

1. 在作品库点击 **「打开示例工程」**，等待内置示例 **《雾海来信》**（9 秒四镜有声样片）绘制就绪。
2. 停在灯塔帧按 `D` 或直接在画面上拖框写下批注，切换顶部 **分镜总览 / 沉浸放映** 感受单实例连续播控。
3. 在右侧 **「声音」** 中点击 **「本机制作」** 叠加一段雨声或中文旁白，生成混音预览后开启 **A/B 对照** 拖动卷帘检查效果，满意后点击 **「导出成片」** 输出 MP4。

---

## 核心能力一览

| 模块 | 能力说明 |
| :--- | :--- |
| **四大创作起点与 MV 歌词** | 支持一句灵感、歌曲 MV、已有旁白、文章改编与已有工程/视频导入；歌曲 MV 支持 `.lrc` / `.srt` / `.vtt` / `.ass`（含 `.ssa`）/ `.txt` 歌词上传，自动识别 UTF-8 / UTF-16 / GBK / GB18030 防乱码，结构化时间轴透传给所有 Agent。 |
| **三视图监看与 V1/A1 时间轴** | 画面与对话、分镜总览、沉浸放映共用单播放实例；支持逐帧步进、`0.25x–2x` 倍速、时间轴局部缩放与总览平移、`Shift` 拖选循环区、画面截帧与归一化框选批注；A/B 同声支持单看、并排、卷帘与按住 `Q` 暂看。 |
| **多 Agent 剧组协作** | 接入本机已登录的 Codex、Claude Code 与 Antigravity，支持「剧组协作」「单独交办」「并行比稿」与「讨论 / 制作」分离流程；支持逐作品模型与思考强度、主创简报插话/拍板/叫停、多模态附件与 Markdown 导出。 |
| **安全隔离与额度保护** | 关联工程在隔离副本内制作，采用版本与导出成片均不自动改动原目录，写回原工程须核对文件清单并自动备份；Codex 调用前预检订阅用量，提供三档额度保护策略，绝不自动购买额度或切换 API Key。 |
| **多轨混音与本地渲染** | 内置多轨实时试听推子、起点微调、单轨试听、按用途平衡、Windows 离线配音与风声/雨声/脚步/敲击拟音，主版与候选混音彻底隔离；本地沙盒渲染 + FFmpeg 编码 H.264 / AAC MP4，支持 720p / 1080p / 4K / 9:16 竖屏与 24–60 fps 预设并诚实提示放大或补边。 |
| **浏览器试片室与 MCP 服务** | 同一套前端可独立启动本地 HTTP + SSE 浏览器审片工作台，支持 HTML/Canvas `window.renderFrame(t)` 实时画面预览、高清静帧渲染与标准 MCP 工具注册（`npm run mcp:connect`）。 |

---

## 深入使用指南

<details>
<summary><b>导演手记、多 Agent 剧组协作、Codex 额度策略与快捷键</b></summary>

<br />

打开作品后，在右侧「团队」或输入区弹层添加本机成员、填写职责并点星标指定主创。只有一名成员时默认单独交办，加入多名成员后即可在「剧组协作」「单独交办」「并行比稿」之间切换；内置示例《雾海来信》会自动装配本机已就绪的 Agent 班底。

剧组协作保留交办时的版本、镜头范围与音轨。主创可先讨论，再分派画面、声音和审片；展开「查看剧组讨论」能查看分工和中间稿。出现重大分歧或审片连续两轮要求返修后，可从任务中心进入「去拍板」，也可直接填写自己的方案。交回的候选需手动采用，写回原工程另行确认。

#### 讨论与制作分离

在输入区切换「讨论」或「制作」。新作品默认从讨论开始，每部作品记住上次主动选择的模式，切换时保留草稿与附件：

- **讨论**：只出方案。点击「继续讨论」修改某一版，点击「同意并制作」或回复「可以，就按这个方案做」授权制作；附带修改时由主创评估，细节直接落实，创意方向变化时先交修订方案再确认。
- **制作**：按当前交办方式直接开工。在制任务不会因另行讨论而中断；需要干预时可在主创简报点击「向主创插话」或直接叫停。
- **并行比稿**：讨论时每人独立提案，选定一份后再确认（可在「制作人」中改派成员或交回剧组）；制作模式下每人独立交回一版。

#### 成员模型与 Codex 额度策略

- 在输入区「成员模型」可为当前作品的每位成员单独覆盖模型和思考强度，默认继承设置中心的本机配置，也可切回「CLI 默认」或点「恢复全局」。AGY 按本机清单列出模型并独立选择思考强度（如 Neon + 高对应 `gemini-4-neon-high`）。
- 在 **设置 → Agent 与模型 → Codex 额度使用策略** 可全局配置三档策略（每次调用 Codex 前查询订阅用量，仅适用于 ChatGPT 登录的 Codex CLI，不自动购买额度也不切换 API Key）：
  - **允许使用额外余额**（默认）：订阅额度不足或无法确认时仍可发送，可能扣减账户现有余额。
  - **额度不足时询问**：弹窗显示作品、步骤与模型，选「仅允许本次」只授权当次调用。
  - **仅使用订阅额度**：仅当查询确认订阅额度可用时发送。

#### 常用快捷键

可在 `Ctrl+,` →「快捷键」中搜索、录入、清除或恢复绑定，冲突时支持交换或替换：

| 按键 | 动作 |
| :--- | :--- |
| `Enter` / `Ctrl+Enter` | 导演要求框内换行 / 按当前模式发送（有待存框选时仅保存批注并保留附件） |
| `Space`、`←` / `→`、`Shift+←` / `→` | 播放或暂停、逐帧步进、跳转一秒 |
| `D`、`Shift+拖动时间轴`、`L`、`R` | 框选批注、设循环区、循环当前镜头、从选区或开头播放 |
| `=` / `-` / `Shift+Z`、`Ctrl+滚轮`、`Shift+滚轮` | 时间轴局部放大 / 缩小 / 适配全片、指针锚定缩放、水平平移（双击镜头可快速聚焦） |
| `1`、`2`、按住 `Q` | A/B 对照下切 A、切 B、按住暂看 B |
| `M`、`P`、`F` | 静音、收折右侧栏、沉浸放映 |
| `Ctrl+K`、`Ctrl+,` | 打开全局命令面板、打开设置中心 |

</details>

<details>
<summary><b>原有浏览器审片工作台、接入自有作品、MCP 与单镜试演</b></summary>

<br />

浏览器审片工作台适合独立审看代码绘制的实时画面（`window.renderFrame(t)`）或已导出的 MP4，并在任意帧做改前/改后对比与 MCP 返修闭环：

![在第 240 帧对比白天和夜晚两种配色，右侧显示框选批注和改前截图，下方是带节拍与歌词的时间轴](docs/workbench-compare.png)

*内置演示作品第 8 秒：左侧为保存批注时的「白天」改前截图，右侧为「夜晚」实时预览，拖动分界线可检查元素位置变化。*

#### 启动浏览器演示

```sh
npm run web:build
npm run server:demo
```

访问 [http://127.0.0.1:8790](http://127.0.0.1:8790)（端口被占用可用 `npm run server:demo -- --port 8791`）。若希望把批注练习保存在副本而非仓库 fixtures，可在 PowerShell 中运行：

```powershell
if (-not (Test-Path tmp/works/demo-project)) {
    New-Item -ItemType Directory -Force tmp/works | Out-Null
    Copy-Item -Recurse fixtures/demo-project tmp/works/
}
npm run server -- --projects-root tmp/works
```

#### 接入自有 MP4 或代码绘制作品

在作品目录内放置 `studio/studio.json`（完整字段定义见 [shared/studio-config.ts](shared/studio-config.ts)，代码绘制范例见 [fixtures/demo-project](fixtures/demo-project/README.md)）：

```json
{
  "schemaVersion": 1,
  "title": "我的短片",
  "kind": "mv",
  "duration": 12,
  "fps": 30,
  "frame": { "width": 1920, "height": 1080 },
  "timeline": {},
  "previews": [
    { "type": "video", "id": "film", "label": "成片", "path": "out/film.mp4" }
  ]
}
```

然后传入作品的**上一级目录**启动服务：

```powershell
npm run server -- --projects-root "D:\Videos"
```

代码实时绘制页面需实现 `window.renderFrame(t)` 并在资源加载完成后设置 `window.__ready = true`；点击顶栏「高清静帧」时若后端未自动检测到 Chrome / Edge，可提前设置环境变量 `STUDIO_CHROME`。

#### 通过 MCP 让编程助手自动读取批注并返修

要求 Node.js 24.2+ 与已安装的 Claude Code 或 Codex CLI。在仓库根目录运行一次：

```sh
npm run mcp:connect
# 仅检查注册状态：npm run mcp:connect -- --check
```

重启客户端并保持工作台后端运行，在作品目录中直接对助手说：

> 处理当前作品中待处理和被打回的批注。先核对改前截图和预览来源，修改后复查同一帧，说明改了什么、怎么验证的，再标为已改。

若后端使用自定义端口，给 MCP 进程设置 `STUDIO_URL`（如 `http://127.0.0.1:8791`）。更多说明见 [docs/p2/接入.md](docs/p2/接入.md)；单镜多方案试演流程见 [docs/round-a/README.md](docs/round-a/README.md)。

</details>

<details>
<summary><b>源码开发、构建打包与全量测试命令</b></summary>

<br />

| 命令 | 用途 |
| :--- | :--- |
| `npm run desktop` | 构建渲染层与 Electron 主进程并启动桌面版 |
| `npm run desktop:build` | 仅执行桌面端前后端生产构建 |
| `npm run desktop:package` | 打包 Windows x64 安装程序（`release/FrameCraft-Setup-*.exe`）与免安装目录 |
| `npm run icons:generate` | 从 `tools/icon-design.mjs` 重新生成全套品牌图标（PNG / 多尺寸 ICO / SVG） |
| `npm run server:demo` | 在端口 8790 启动浏览器审片后端并载入内置演示 |
| `npm run web` | 启动 Vite 开发服务器（[127.0.0.1:5173](http://127.0.0.1:5173)，自定义后端端口可设 `STUDIO_PORT`） |
| `npm run web:build` | 构建前端静态产物至 `web/dist/` |
| `npm run typecheck` | 运行 `server`、`web`、`desktop` 三套 TypeScript 类型检查 |
| `npm test` | 运行全部类型检查与 381 项前后端/共享/设计系统单测 |

</details>

---

## 文档导航与开源协议

- [Windows 桌面版使用与构建指南](docs/Windows桌面版.md) · [桌面设计系统规范](DESIGN.md) · [本地制作稿示例](fixtures/director/) · [MCP 接入说明](docs/p2/接入.md)
- 本项目采用 [MIT 许可证](LICENSE)；Windows 预构建包内置 FFmpeg full build，对应许可文件位于程序目录 `resources/bin/`。
