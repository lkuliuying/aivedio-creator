import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_SERVER_PORT } from '../shared/index.ts';
import { createStudioServer } from './server.ts';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: String(DEFAULT_SERVER_PORT) },
    'projects-root': { type: 'string', default: resolve(import.meta.dirname, '../..') },
  },
});

const port = Number(values.port);
if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('端口必须是 0 到 65535 之间的整数');
const projectsRoot = resolve(values['projects-root']);
const server = await createStudioServer(projectsRoot);
process.once('SIGINT', server.shutdown);
process.once('SIGTERM', server.shutdown);
server.listen(port, '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address !== 'string') {
    console.log(`工作台已启动 http://127.0.0.1:${address.port}，作品总目录 ${projectsRoot.replaceAll('\\', '/')}`);
  }
});
