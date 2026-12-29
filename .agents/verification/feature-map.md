# Feature Map (FrameCraft 帧匠 · Electron + React 19 + Node TS Server + MCP)

> Single source of truth for AGY / Codex autonomous UI, MCP, and preview verification.

## Baseline Preconditions
- Pre-flight check: `pwsh -File .agents/verification/doctor.ps1`
- Full mechanical gate: `npm test` (runs `typecheck:server`, `typecheck:web`, `typecheck:desktop`, `test:shared`, `test:server`, `test:web`, `test:desktop`)
- Desktop build check: `npm run desktop:build`
- Demo backend (isolated fixtures): `npm run server:demo`
- UI automation: `playwright-core` (installed in `devDependencies`) or AGY `browser` subagent against local Vite/server preview.

## Driving Conventions & Invariants
1. **Never overwrite user MCP registration or copy `auth.json`** during verification.
2. **Real Image Payload Check**: When verifying `studio_render_still` / annotation review, confirm actual `image/webp` or `image/png` payload renders (not text descriptions alone).
3. **Viewport Coverage**: Verify primary layout at both default desktop size and wide/maximized viewport; 0 console errors, 0 uncaught page errors, no dead-loop blocking on same-origin preview pages.
4. **Honest Playback Boundary**: Single-frame stills / built-in browser panel checks do NOT establish continuous 60fps audio/video sync acceptance—state that boundary explicitly.

## Core Features (User POV)
1. **Creation Entrypoints**: 歌曲 MV / 已有旁白 / 文章改编 / 一句灵感 four entry cards -> open project workspace.
2. **Screening Room & Live Preview**: Timeline scrub, still capture, play/pause preview, version comparison.
3. **Annotations & AI Collaboration**: List/create/resolve timestamped annotations; MCP `studio` tool contract (`server/mcp.ts`) read/write integrity.
4. **Desktop Shell**: Electron window chrome, sidebars, task status indicators, clean exit.

## 审片工作台（Electron）

- 从作品库打开《雾海来信》。用独立的 VIDEOCUT_TEST_HOME 和 --user-data-dir 启动，使用 --use-angle=d3d11。默认 1480×930、最小 940×590、最大化宽屏均应无横向溢出。
- 顶部 .dd-top 高 38px，操作在系统三键安全区内。.dd-home 返回作品库，.dd-title 打开作品信息。左栏默认 236px，窄窗自动收折。右栏 .dd-rail 默认 368px，底部状态栏高 24px。
- 记录 .dp-cell.first video 节点和暂停时的 currentTime。切换 .dd-views 内的画面、分镜、沉浸视图，收折左右栏并拖动两个分隔条后，原节点和时码保持不变。小窗 .dd-shots 四镜不裁切。
- 对照当前版本 shots，检查 .dp-time 的镜头条和 .dp-cut 起点偏差不超过 1px。拖选 .dp-image 后，.dp-rect 归一化坐标误差小于 0.012。确认 .dp-wave-track canvas 有音频波形。
- .dd-panels 切换对话、版本、声音、团队和批注。核对批注回跳、截帧、保存、草稿保留。用「交办方式与成员」展开「成员模型设置」，浮层应在 .dd-rail 内。使用隔离 CLI 替身验证拍板、插话、闭环叫停和比稿改派。

## 歌曲 MV 歌词（Electron）

- 运行 `node tools/smoke-create.mjs`，可用 `VIDEOCUT_SMOKE_DIR` 指定截图及 diagnostics.json 的保存目录。原生选择框由测试传入临时文件，IPC、解析和工程保存使用实际代码。
- 从新建作品进入「歌曲 MV」。只选歌可以创建，只选歌词不可创建。核对「导入歌词（可选）」「更换」「移除歌词」及切换其他创作起点、导入已有作品再返回后的歌曲、歌词、创作要求和片名。
- 点工作台 `.dd-title`，核对「作品信息与工程」的 `.dd-lyrics-summary`、取消更换、移除、重新导入与工程原件。检查清朗白和专业暗、1480×930、940×590 与最大化时的图文对齐、按钮可见性和溢出。
