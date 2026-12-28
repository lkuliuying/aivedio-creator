import { build } from 'esbuild';
import { existsSync } from 'node:fs';

await Promise.all(['main', 'preload'].map(name => build({
  entryPoints: ['desktop/' + name + '.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: name === 'main' ? 'esm' : 'cjs',
  external: ['electron'],
  outfile: 'desktop/dist/' + name + (name === 'main' ? '.mjs' : '.cjs'),
})));

for (const icon of ['desktop/icon.png', 'desktop/icon.ico']) {
  if (!existsSync(icon)) {
    throw new Error(`Missing required brand icon: ${icon}`);
  }
}
