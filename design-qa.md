# 帧匠第三轮「新建作品」弹窗视觉核对

本轮以确认的「图 1＋图 2」组合稿为准。下列实机图来自 Windows 上的 Electron，均使用独立测试目录。图片和检查输出仅保存在本机。

[改造前](tmp/create-review-1798539372271/now-filled.png) · [组合定稿](tmp/create-dialog-1798540719685/target.png) · [实机原图](tmp/create-dialog-1798540719685/b-compare.png) · [当前预览窗口，含 Windows 标题栏](tmp/create-dialog-1798540719685/launched.png)

![左侧为组合定稿，右侧为实机。上方为全窗口，下方为原尺寸弹窗](tmp/create-dialog-1798540719685/b-pair.png)

## 复现和视觉尺寸

用 `VIDEOCUT_TEST_HOME` 和 `--user-data-dir` 隔离作品库与浏览器数据，使用 `--use-angle=d3d11`。暖炭主题，Windows 缩放 125%，DPR 1.25。实机加载 `videocut://studio/` 下的 `index-4R2clRfW.js` 和 `Director-CZn72nYj.css`。预览库内含修改过简报的示例《雾海来信》和四部文字草稿。点击「新建作品」，在自动聚焦的正文输入「末班车开走以后，站台上只剩一只等人的小狗。」即可对照定稿。

| 场景 | 窗口大小，CSS 像素 | 核对结果 |
| --- | --- | --- |
| [默认](tmp/create-dialog-1798540719685/b-default.png) | 1482 × 932 | 弹窗约 829 × 458，正文一行显示，片名、保存位置和主按钮同屏 |
| [定稿对照](tmp/create-dialog-1798540719685/b-compare.png) | 1582 × 996 | 定稿 1581 × 995，窗口取整多出 1 像素。弹窗左上角 (348, 281)，宽 886，高 489，左栏宽 244。定稿约 886 × 488 |
| [最大化](tmp/create-dialog-1798540719685/b-max.png) | 2048 × 1104 | 原生最大化状态为真。弹窗宽 980，折角、关闭按钮和底部操作完整 |
| [最小窗口](tmp/create-dialog-1798540719685/b-small.png) | 942 × 592 | 弹窗 740 × 408。[长文章](tmp/create-dialog-1798540719685/b-long-small.png)仅在正文内滚动，保存位置和按钮保持可见 |

[首版实机](tmp/create-dialog-1798540719685/a-compare.png)的正文略小，按钮比定稿低约 3 像素。调整弹窗垂直位置、正文和标题字重、导航图标尺寸及遮罩后，标题约 39 像素，正文约 25 像素，手填片名约 22 像素。标题、正文、虚线与片名标签左端均在 x=630 附近，主按钮为 238 × 48，左上角 (956, 691)。选中项用橙色竖线、底色和字重区分。纸面沿用导演手记的折角，外层、导航和按钮的圆角分级。实机的字形、纸面纹理、分隔线粗细、背景海报与草稿断行同概念稿略有差别。自动截图隐藏输入光标。

## 交互和验证范围

- 实测[空白弹窗](tmp/create-dialog-1798540719685/b-empty.png)、[首页带入文字](tmp/create-dialog-1798540719685/b-prefill.png)、[歌曲](tmp/create-dialog-1798540719685/b-music-small.png)、[旁白](tmp/create-dialog-1798540719685/b-voice-small.png)和[文章](tmp/create-dialog-1798540719685/b-article-small.png)。自动片名取首句短语，可直接改写，改名后继续输入正文不会覆盖手填片名。四种方式各自保留本次输入和文件。取消或按 Esc 关闭不创建作品。
- [目录导入和展开路径](tmp/create-dialog-1798540719685/b-import-path-small.png)、[复制为新作](tmp/create-dialog-1798540719685/b-copy.png)、[视频导入](tmp/create-dialog-1798540719685/b-video-small.png)与[长音频文件名](tmp/create-dialog-1798540719685/b-file-small.png)均在最小窗口检查。展开位置显示选定的父目录，实际作品子目录由创建时分配。选择工程目录时保留关联和复制两种方式，切回创作后恢复原有模式。
- `npm run desktop:build`、`doctor.ps1`、`git diff --check`、[verify_gate.py](tmp/create-dialog-1798540719685/gate.json) 的 Git 检查、类型检查与 `npm test` 通过。Vite 仍提示 Director 分包约 630 kB。
- `node tools/smoke-create.mjs`、`node tools/smoke-return.mjs`、`node tools/smoke-desktop.mjs` 通过。创建测试检查 5 个新作的类型、片名、正文、目录及音轨等数据。另用独立样片副本和刚导出的 9 秒视频实际完成目录关联、复制与视频导入。测试替换了系统选取框，文件处理、IPC 和保存使用实际实现。协作流程使用本地 CLI 替身，未验证线上生成和安装包。
- 可见预览窗口通过 Windows 辅助功能接口打开弹窗并填写例句，核对了实际值「末班车开走以后」、提交按钮可用、样本数仍为 5。未提交演示输入。
- AGY 参与定稿分析和比例建议。自动审批拒绝向外部服务提供本轮源码差异、测试文件和截图，独立终审在本机完成，未发现阻塞项。AGY 另外仅根据匿名尺寸和交互描述复核，建议重点检查小窗口的大字号。实机缩至 740 × 408 弹窗时，标题和正文分别缩为约 33 和 21 像素，主按钮高约 40 像素。长文章截图中可见四行文字，片名和底部操作未被挤出。

final result: passed

# 帧匠首页第二轮视觉核对

本轮覆盖 Windows 桌面端已有作品的回访首页。以确认的「图 1＋图 2」组合稿为准。所有截图、局部对照和测试输出均在本机临时目录内。

[改造前](tmp/home-review-1798532808236/22-many.png) · [组合定稿](tmp/return-home-1798538277334/target.png) · [同宽实机](tmp/return-home-1798538277334/c-compare.png) · [实际启动窗口，含 Windows 标题栏](tmp/return-home-1798538277334/launched.png)

![左侧为定稿，右侧为实机。下方按原尺寸核对片名、按钮、导演手记和草稿摘录](tmp/return-home-1798538277334/c-pair.png)

## 复现与尺寸

通过独立的 `VIDEOCUT_TEST_HOME` 和 `--user-data-dir` 启动 Electron，使用 `--use-angle=d3d11`，暖炭主题，Windows 显示缩放 125%，DPR 1.25。Playwright 在 `videocut://studio/` 读取到 `index-DvgOs-bW.js` 与 `Director-CIkShSe1.css`。以下为 CSS 像素，应用截图不含系统绘制的窗口控制键。另用窗口截图复核了当前运行实例的标题栏。

通过应用创建《雾海来信》和四份灵感草稿。内置样片未编辑时，主位显示最新个人草稿。为了查看组合定稿，给隔离样片的简报补写一句创作要求，使它作为有改动的待审作品回到主位。正式作品库未参与演示。

| 场景 | 实测尺寸 | 核对结果 |
| --- | --- | --- |
| [单部样片，默认窗口](tmp/return-home-1798538277334/c-solo.png) | 1482 × 932 | 四个分镜、选中标记、手记和四个新作入口同屏 |
| [五部作品，恢复窗口](tmp/return-home-1798538277334/c-default.png) | 1480 × 931 | 顶栏、海报、手记及四张摘录卡完整，底部片名与类型可见 |
| [定稿对照](tmp/return-home-1798538277334/c-compare.png) | 1558 × 1011 | 定稿高 1010 px。受窗口取整影响多出 1 px。海报与手记均从 y=167 开始，高度均为 437 px，与定稿相同。海报左边缘比定稿靠左约 6 px，首张卡顶边比定稿低约 1 px |
| [最大化](tmp/return-home-1798538277334/c-max.png) | 2048 × 1104 | 原生最大化状态为真，内容居中，作品区高度与可视高度均为 1033 px |
| [笔记本窗口](tmp/return-home-1798538277334/c-laptop.png) | 1366 × 770 | 四栏间距均匀，筛选与排序可见 |
| [最小窗口](tmp/return-home-1798538277334/c-small.png) | 942 × 592 | 品牌缩为中文，主要操作与作品信息完整，作品区无横向或纵向溢出 |

## 视觉与交互复核

- 片名和摘录使用衬线体，状态、作品名与操作使用界面字体。海报上的浅色主按钮和米色手记是视觉重点。版本、镜号、时码、示例标识和待审数均来自作品数据。保留了搜索框右端的命令面板按钮。
- [首版](tmp/return-home-1798538277334/a-compare.png)的菜单容器使卡片序号样式失效。修正层级后，四张摘录卡按蓝灰、棕、橄榄、炭灰区分。[草稿主位](tmp/return-home-1798538277334/c-draft.png)的简报标题已改用纸面深色，折角、主按钮与分隔线清晰。[小窗草稿](tmp/return-home-1798538277334/c-draft-small.png)没有虚构的镜数。
- 根据 [AGY 首次复核](tmp/return-home-1798538277334/b-review.json) 增加三行摘录与引号的间距，为片名省略号、示例标识和更多操作按钮留出空间。检查了[两部作品](tmp/return-home-1798538277334/c-two.png)、[长片名](tmp/return-home-1798538277334/c-story-max.png)和[只有分镜的草稿](tmp/return-home-1798538277334/c-story-small.png)，已实际打开分镜总览。
- [选第二镜](tmp/return-home-1798538277334/c-shot.png)进入审片，读得播放器位置 2.000 秒。[返回作品库](tmp/return-home-1798538277334/c-resumed.png)后手记与高亮均为「02 来信」。[六镜小窗](tmp/return-home-1798538277334/c-six-end.png)可横向滚动，第六镜没有静帧时显示时间，进入审片位置为 8.000 秒。[搜索](tmp/return-home-1798538277334/c-search.png)时收起主位，结果中同一部作品只出现一次。
- 实机复用项目中的海报和速写，人物位置、纸张纹理和速写深浅与概念图略有差异。草稿直接显示原文，Windows 字形和自动断行与定稿有细微差别。

## 验证范围

`npm run desktop:build`、`doctor.ps1`、`git diff --check` 和 [verify_gate.py](tmp/return-home-1798538277334/gate.json) 的 Git 检查、类型检查、`npm test` 均通过。一次 [Windows EPERM](tmp/return-home-1798538277334/c-gate-rename.json) 出现在兼容审片临时目录重命名步骤，未改动代码或判定条件，完整重跑通过。Vite 仍提示 Director 分包约 627 kB。

`node tools/smoke-return.mjs` 和 `node tools/smoke-desktop.mjs` 均通过，覆盖搜索与筛选、示例优先级、草稿、选镜跳转第 2 秒与首帧、播放、导出和重启。协作部分使用本地 CLI 替身，未验证在线生成、安装包和其他系统缩放。

AGY 通过 `dual_agent_loop.py` 只读复核了局部差异和实机截图。[最终意见](tmp/return-home-1798538277334/c-review.json) 为 APPROVE，无阻塞项。无缩略图时「返回海报」会清除选镜，主图保持海报。若旧示例首版缺少音轨快照，仅改音轨可能不会改变首页排序。以上属于本轮保留的边界。

final result: passed

# 帧匠首页第一轮视觉核对

本次核对覆盖 Windows 桌面端暖炭主题、空作品库首次打开的画面。已有作品时仍显示回访布局。证据保存在本机的 `tmp/home-implementation-1798533923955`，其中截图和检查输出不随源码提交。

[首页定稿](tmp/home-implementation-1798533923955/target.png) · [实机原图](tmp/home-implementation-1798533923955/e-compare.png) · [默认窗口](tmp/home-implementation-1798533923955/e-default.png) · [最大化](tmp/home-implementation-1798533923955/e-max.png) · [最小窗口](tmp/home-implementation-1798533923955/e-small.png)

![两栏上方为定稿和 Electron 实机，下方为相同位置的局部](tmp/home-implementation-1798533923955/e-pair.png)

## 复现与测量

使用新的 `VIDEOCUT_TEST_HOME` 和 `--user-data-dir` 启动 Electron，通过 Playwright 操作真实窗口，渲染参数为 `--use-angle=d3d11`。在 `videocut://studio/` 核对已加载的入口 `index-NJuURmRL.js` 与样式 `Director-B7Mn1u37.css`。显示缩放 125%，设备像素比 1.25。实机截图按 CSS 像素采集，不包含系统绘制的窗口控制键。

| 场景 | 实测尺寸 | 检查结果 |
| --- | --- | --- |
| 默认 | 1482 × 932 | 海报标题、四镜、手记和三种素材入口完整 |
| 与定稿对照 | 1580 × 995 | 定稿为 1581 × 995，原生窗口取整差 1 px |
| 最大化 | 2048 × 1104 | 原生最大化状态为真，居中内容区随高度限宽 |
| [笔记本窗口](tmp/home-implementation-1798533923955/e-medium.png) | 1366 × 770 | 灵感框和三个入口都在首屏 |
| 最小窗口 | 942 × 592 | 主区可见高度与内容高度均为 540 px，全部入口可用 |

以下定稿坐标来自图中可见边界的估读，实机坐标为 DOM 矩形四舍五入后的值。坐标按左、上、宽、高排列。

| 区域 | 定稿约值 | 实机 |
| --- | --- | --- |
| 海报 | 74 / 154 / 996 / 390 | 73 / 153 / 995 / 389 |
| 导演手记 | 1088 / 154 / 420 / 524 | 1087 / 153 / 420 / 524 |
| 四镜条 | 74 / 555 / 996 / 122 | 73 / 554 / 995 / 123 |
| 灵感输入区 | 74 / 787 / 1434 / 85 | 73 / 786 / 1433 / 85 |

## 还原与交互

- 作品库与提问标题约 35 px，片名约 66 px，手记正文约 26 px。使用项目现有无衬线字体、宋体与等宽时间码。保留暖炭底色、米白纸张、折角和橙色选中框，附加对勾辨识选中状态。海报、手记与缩略图外圆角 8 px，内嵌新建按钮 4 px。
- 海报和四镜使用《雾海来信》的原画。灯塔速写沿用项目素材，前三镜另配海雾、信封和侧影速写。核对镜号、标题、手记文案、时间与默认第四镜对应关系，四镜手记均无正文溢出。在对照尺寸下，文字与速写矩形最小间距为 13 px，最小窗口默认手记为 5 px。
- [键盘聚焦](tmp/home-implementation-1798533923955/e-focus.png)和悬停只预览，点击或回车确认，返回海报恢复默认镜头。焦点经过其他镜头时不改变已确认选择。
- [输入与聚焦](tmp/home-implementation-1798533923955/e-creation.png)和[新建表单](tmp/home-implementation-1798533923955/e-dialog.png)使用同一段灵感。回车带入，取消保留。保存路径可省略显示，弹窗内容宽与可见宽均为 538 px。「选一首歌」「导入旁白」「改编文章」「导入工程或视频」进入对应标签页，取消均不创建工程。
- 实际新建「站台等车的小狗」并[返回作品库](tmp/home-implementation-1798533923955/e-return.png)，保留原文与标题，任务数为零。
- [打开内置示例](tmp/home-implementation-1798533923955/e-sample.png)进入第四镜，选择「等她转身以后」只[填入讨论草稿](tmp/home-implementation-1798533923955/e-draft.png)，任务列表中仅有本地预览。

![四镜导演手记](tmp/home-implementation-1798533923955/e-notes.png)

## 修改复核

| 初检 | 处理和复验 |
| --- | --- |
| [早期还原](tmp/home-implementation-1798533923955/a-compare.png)中图标过小，输入描边偏弱 | 将图标与文字尺寸联动，调亮描边，再按上图核对整页与局部 |
| [窄窗](tmp/home-implementation-1798533923955/b-small.png)多余滚动条 | 压缩小窗留白，[复测](tmp/home-implementation-1798533923955/e-small.png)无滚动条 |
| [首轮独立评审](tmp/home-implementation-1798533923955/b-review.json)指出焦点和鼠标交错时可能取消预览，插图定位存在叠字风险 | 离开时校验预览镜号，补充焦点描边，手记在正常文档流中布局。核对四张手记，并加入键鼠混用回归测试 |
| [聚焦旧图](tmp/home-implementation-1798533923955/d-creation.png)中出现双框，[手记旧图](tmp/home-implementation-1798533923955/d-notes.png)中末行过短 | 采用输入区单一焦点框，短句均衡换行，复核上方最终截图 |

## 验证范围

`npm run desktop:build`、`doctor.ps1`、[verify_gate.py](tmp/home-implementation-1798533923955/gate.json) 的 Git 检查、类型检查和 `npm test` 均通过。中间一次工程目录重命名测试返回 Windows `EPERM`，最后两次完整验证均通过，未改该测试或放宽判定。构建仍提示 Director 分包约 626 kB。

`node tools/smoke-desktop.mjs` 通过，测试包含真实打开示例、播放、导出、重启、选镜和灯塔草稿检查。协作部分使用本地 CLI 替身。未验证在线生成、新安装环境、其他系统缩放或删空全部作品后返回的情况。

AGY 使用 `dual_agent_loop.py` 的只读评审入口检查了定稿、截图和本轮局部差异。[最终意见](tmp/home-implementation-1798533923955/e-review.json) 为 APPROVE，未报告阻塞问题。保留两处轻微视觉差异，Windows 字重与速写深浅和定稿略有差别，第 03 镜中「头发」在对照尺寸下跨行。文字完整可读。

[已启动的独立窗口截图](tmp/home-implementation-1798533923955/launched.png) 包含 Windows 原生标题栏，确认系统按钮与搜索、任务、设置间距正常。视觉核对结论限于本轮首页，产品风格最终由创作者验收。

final result: passed
