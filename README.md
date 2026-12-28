# FrameCraft 帧匠（VideoCut 试片室）

## Windows 桌面版 · v1.0

在作品库选择歌曲 MV、已有旁白、文章改编或一句灵感，也可以打开旧作。三个视图共享播放位置和批注。向本机 Agent 交办后，在工作区逐版审片、混音、采用并导出。采用和写回原工程分开操作。

**下载预构建包**：前往 [GitHub Releases · v1.0](https://github.com/lkuliuying/aivedio-creator/releases/tag/v1.0) 获取（Windows x64）：
- **安装版**：`FrameCraft-Setup-1.0.0-x64.exe`（当前用户安装，无需管理员权限，可自选目录，卸载不删除作品数据）
- **免安装版**：`FrameCraft-1.0.0-win-x64.zip`（完整解压后运行 `FrameCraft.exe`，无需安装；设置与默认作品库保存在 `%APPDATA%`）
- **校验文件**：`SHA256SUMS.txt`（未签名构建，Windows 可能提示未知发布者，下载后可核对 SHA-256）

**核心能力**：内置石墨工作室 / 清朗浅色 / 深邃暗房三套主题与设置中心、自定义作品库存储目录、实时 Agent 模型与推理强度发现、多模态附件与 Markdown 对话导出。

已构建的本地工作区可双击 `打开桌面版.cmd` 或 `release/win-unpacked/FrameCraft.exe`。源码开发用 `npm ci` 后执行 `npm run desktop`。第一次试用建议点「打开示例」，无需登录 Agent。

[桌面版使用、构建与验证记录](docs/Windows桌面版.md) · [本地制作稿示例](fixtures/director/)

## 原有浏览器审片工作台

VideoCut 是一个在本机运行的视频审片工作台，适合用代码制作 MV 和旁白短片。你可以在浏览器里预览代码绘制的画面或已导出的 MP4，停在某一帧，框出要改的地方。

工作台会把批注、时间码、画面位置和预览版本整理成任务书，方便交给 Claude Code 或 Codex 返修。改完后，回到同一帧对比，由你决定通过还是打回。

![在第 240 帧对比白天和夜晚两种配色，右侧显示框选批注和改前截图，下方是带节拍与歌词的时间轴](docs/workbench-compare.png)

*演示作品的第 8 秒。左侧是保存批注时的「白天」截图，右侧是「夜晚」实时预览。拖动分界线就能检查白球的位置和大小有没有变化。*

## 快速开始

准备好 Git、Node.js 24 或更高版本和 npm。建议使用 Chrome 或 Edge。运行内置演示无需配置 AI 客户端。

```sh
git clone https://github.com/lkuliuying/aivedio-creator.git
cd aivedio-creator
npm ci
npm run web:build
npm run server:demo
```

打开 [http://127.0.0.1:8790](http://127.0.0.1:8790)，会看到一个随节拍跳动的白球。演示共 12 秒，最后 2 秒静音。按空格播放或暂停，按 `,` 和 `.` 逐帧后退和前进。

如果 8790 已被占用，改用 `npm run server:demo -- --port 8791`，打开终端打印的地址。按 `Ctrl+C` 停止服务。

### 试一次画面对比

`server:demo` 直接读取仓库里的[测试作品](fixtures/demo-project/README.md)。为了把练习批注和截图保存在副本里，先停掉演示服务，再在仓库根目录用 PowerShell 运行以下命令。

```powershell
if (-not (Test-Path tmp/works/demo-project)) {
    New-Item -ItemType Directory -Force tmp/works | Out-Null
    Copy-Item -Recurse fixtures/demo-project tmp/works/
}
npm run server -- --projects-root tmp/works
```

1. 刷新页面，保持「白天」风格。从第 0 秒按一次 `Shift+→`，再按三次 `→`，到达第 8 秒（第 240 帧）。
2. 在白球周围拖出一个框，写下「背景换成夜晚，白球的大小和位置不变。」按 `Ctrl+Enter` 保存。右侧会出现改前截图。
3. 把顶栏的「风格」切到「夜晚」，点「对比改前」。拖动分界线，或按住 `C` 查看完整的改前截图。
4. 退出对比，点「标为已改」，再选「通过」或「打回」。这次练习用两种现成的风格模拟改动，无需修改源码。

要检查一段动作，可以按住 `Shift` 在时间轴刻度上拖出循环区间，新建批注时勾选「关联循环区间」。之后选中这条批注，按 `L` 设置循环，按空格播放。顶栏「快捷键」里有完整操作列表。

## 接入自己的作品

### 已有 MP4

假设作品放在 `D:\Videos\MyFilm`，按下面的结构放置视频和配置文件。

```text
D:/Videos/
└── MyFilm/
    ├── out/film.mp4
    └── studio/studio.json
```

将下面的配置保存为 `MyFilm/studio/studio.json`。按实际视频填写总时长（秒）、帧率和分辨率。所有文件路径都相对于作品目录 `MyFilm/`，用正斜杠分隔。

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

停掉之前的服务，在**工作台仓库根目录**运行以下命令，然后打开终端打印的地址。

```powershell
npm run server -- --projects-root "D:\Videos"
```

**传入的是作品的上一级目录。** 工作台只扫描它的直接子目录，查找各自的 `studio/studio.json`。省略 `--projects-root` 时，默认扫描工作台仓库的上一级目录。

视频预览使用 MP4 自带的声音。浏览器逐帧定位可能有偏差，修改作品代码后也需要重新渲染 MP4 才能看到变化。后端从视频取帧需要在 `PATH` 中提供 `ffmpeg` 和 `ffprobe`。

### 用代码实时绘制画面

参考演示的 [studio.json](fixtures/demo-project/studio/studio.json) 和 [Canvas 页面](fixtures/demo-project/src/index.html)。可以把 `live` 和 `video` 两种来源同时写进 `previews`，在顶栏切换实时画面和已导出的成片。

- **绘制画面**时，页面通过 `window.renderFrame(t)` 按成片时间（秒）画出指定帧。资源加载完后设 `window.__ready = true`。工作台会监听作品文件的变化并刷新预览。
- **配置声音和时间轴**时，可用 `audio.path` 指定实时预览的音轨。用 `timeline.timing` 载入节拍、段落和波形，用 `timeline.cues` 载入文字。两者可以指向同一个 `audio_map.json`。旁白项目将 `kind` 设为 `narration`。
- **检查画面细节**时，点击顶栏「高清静帧」。若后端找不到 Chrome 或 Edge，在启动服务前把环境变量 `STUDIO_CHROME` 设为浏览器可执行文件的完整路径。

完整字段见[作品配置定义](shared/studio-config.ts)。普通批注保存在作品的 `studio/annotations/`，截图保存在 `studio/shots/`。首次保存批注时，若没有 `studio/.gitignore`，工作台会创建它并写入 `*`。需要跨机器保留批注时，请一并备份作品的 `studio/` 目录。

## 让 AI 按批注返修

**手动交接**时，选中批注，点击「复制为任务书」，把内容粘贴给能访问作品源码的编程助手。你也可以通过 MCP 让助手直接读取批注和改前截图。

**接入 MCP** 需要 Node.js 24.2 或更高版本，以及已安装的 Claude Code 或 Codex CLI。在工作台仓库根目录运行一次 `npm run mcp:connect`。它会在已安装客户端的用户级配置中注册名为 `studio` 的服务。只想检查配置时，运行 `npm run mcp:connect -- --check`。

重启客户端并保持工作台后端运行。在**作品目录**里打开编程助手，可以直接发给它下面这段话。

> 处理当前作品中待处理和被打回的批注。先核对改前截图和预览来源，修改后复查同一帧，说明改了什么、怎么验证的，再标为已改。

助手通过 MCP 标记「AI 已改」后，你可以在工作台里对比画面、回看动作并验收。若后端换了端口，让 MCP 进程读取对应的 `STUDIO_URL`，例如 `http://127.0.0.1:8791`。更多操作见 [MCP 接入说明](docs/p2/接入.md)。

## 单镜试演

对于已准备好原版和 A、B 两个方案的镜头，试片室支持在同一条原声下并排播放、拖动分界线对照、标记想保留的动作，以及接收新版本。助手通过 `studio_get_rehearsal` 读取当前请求，通过 `studio_deliver_take` 交回新片，最终由创作者验收。

本机森林试演依赖 `local/works/forest/` 和构建后的前端，可通过 `node tools/round-a/open.ts` 启动。公开仓库未附带该作品和试演记录。首次体验请用上面的内置演示。试演流程见[林间避雨案例](docs/round-a/README.md)。

## 开发与测试

| 命令 | 用途 |
| --- | --- |
| `npm run server:demo` | 在默认端口 8790 启动后端，加载内置演示 |
| `npm run web` | 在另一个终端启动 Vite，访问 [127.0.0.1:5173](http://127.0.0.1:5173) |
| `npm run web:build` | 将前端构建到 `web/dist/`，由后端直接提供页面 |
| `npm run typecheck` | 检查前后端 TypeScript 类型 |
| `npm test` | 运行类型检查及前后端测试，完整测试需要浏览器、Git 和 FFmpeg 工具 |

如果后端使用其他端口，可在启动 Vite 前设置 `STUDIO_PORT`，让开发服务器将请求代理到对应端口。

## 开源协议

本项目采用 [MIT 许可证](LICENSE)。
