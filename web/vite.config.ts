// 前端开发服务器配置。开发时把 /api 和 /files 代理到后端（8790），
// 保证工作台页面和作品预览页同源，才能调用 iframe 里的 renderFrame（方案第 7 节）。
import { defineConfig } from 'vite';
import { themeCss } from '../shared/themes.ts';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const backend = `http://127.0.0.1:${process.env.STUDIO_PORT ?? 8790}`;

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), {
    name: 'framecraft-theme-tokens',
    enforce: 'pre',
    transform(source, id) {
      if (id.endsWith('/styles/tokens.css')) return source.replace('/* theme-palettes */', themeCss());
    },
  }],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: backend, changeOrigin: false },
      '/files': { target: backend, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
