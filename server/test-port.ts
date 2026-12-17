import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';

// Windows 的动态端口范围可能包含 fetch 和 Chrome 禁用的端口。
// 测试直接绑定随机高端口，避免先探测再监听的抢占窗口。
export async function listenForTest(server: Server) {
  for (let i = 0; ; i++) {
    server.listen(randomInt(20_000, 60_000), '127.0.0.1');
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('无法获取测试端口');
      return address.port;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (i >= 9 || (code !== 'EADDRINUSE' && code !== 'EACCES')) throw error;
    }
  }
}
