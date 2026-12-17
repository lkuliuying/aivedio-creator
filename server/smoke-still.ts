// 用法：node server/smoke-still.ts <作品总目录> <作品 id> <成片秒数>
// 示例：node server/smoke-still.ts C:/Temp/studio-test demo-project 2.5
// 会在指定作品的 studio/cache/stills/ 写入静帧，请使用示例作品的临时副本。
import { listenForTest } from './test-port.ts';
import { readFile } from 'node:fs/promises';
import { ACTOR_HEADER } from '../shared/index.ts';
import type { StillResult } from '../shared/index.ts';
import { createStudioServer } from './server.ts';

const [root, id, time] = process.argv.slice(2);
if (!root || !id || !time || !Number.isFinite(Number(time))) {
  throw new Error('用法：node server/smoke-still.ts <作品总目录> <作品 id> <成片秒数>');
}
const server = await createStudioServer(root);
try {
  const port = await listenForTest(server);
  const url = `http://127.0.0.1:${port}/api/projects/${encodeURIComponent(id)}/stills`;
  const response = await fetch(url, {
    method: 'POST', headers: { [ACTOR_HEADER]: 'ai:smoke', 'Content-Type': 'application/json' },
    body: JSON.stringify({ t: Number(time) }),
  });
  if (!response.ok) throw new Error(await response.text());
  const { path, width, height, ms } = await response.json() as StillResult;
  const png = await readFile(path);
  if (png.toString('ascii', 1, 4) !== 'PNG' || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
    throw new Error('静帧格式或尺寸与响应不符');
  }
  console.log(`${path}  ${width}×${height}  ${ms} ms`);
} finally {
  await server.shutdown();
}
