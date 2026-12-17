# 测试用假作品（demo-project）

供后端自动测试和前端开发使用，不碰真作品。由 Claude 维护（方案 11.3）。

- 成片 12 秒，30fps；音频 10 秒（120 BPM 节拍音），之后 2 秒是片尾静音，用来测试“片长大于音频”。
- 时间数据用 mv-maker 格式（`build/audio_map.json`），和试点作品的定制格式互补，两个转换器都能测到。
- 第 1、3 句歌词的翻译是空字符串（应省略），第 2 句有翻译，第 3 句含 `&`。
- 预览页 `src/index.html` 遵守 mv-maker 页面约定，画面上印着时间和帧号，方便核对。
- 重新生成数据：在 Software 根目录运行 `node fixtures/demo-project/tools/make-fixture.mjs`（需要 ffmpeg）。

注意：这里的 `studio/` 是**纳入 Software 的 git** 的（它是测试数据），和真作品里 `studio/` 不进 git 的规定（D8）不同。
测试运行时产生的批注和截图应写到临时目录的副本里，不要写进这里。
