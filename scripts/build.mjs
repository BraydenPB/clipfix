import { cp, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });
await cp(path.join(root, 'public'), dist, { recursive: true });
// Keep previously shared Twitch URLs working from the same page source.
await mkdir(path.join(dist, 'twitch'), { recursive: true });
await cp(path.join(dist, 'index.html'), path.join(dist, 'twitch/index.html'));
await mkdir(path.join(dist, 'vendor/core'), { recursive: true });
await cp(path.join(root, 'node_modules/@ffmpeg/ffmpeg/dist/esm'), path.join(dist, 'vendor/ffmpeg'), { recursive: true });
await cp(path.join(root, 'node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js'), path.join(dist, 'vendor/core/ffmpeg-core.js'));
const wasm = await readFile(path.join(root, 'node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm'));
const compressed = gzipSync(wasm, { level: 9 });
await writeFile(path.join(dist, 'vendor/core/ffmpeg-core.wasm.gz'), compressed);
for (const name of ['ffmpeg', 'core']) {
  const base = path.join(root, 'node_modules/@ffmpeg', name);
  for (const filename of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
    try {
      await cp(path.join(base, filename), path.join(dist, `vendor/${name}-LICENSE.txt`));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}
if ((await stat(path.join(dist, 'vendor/core/ffmpeg-core.wasm.gz'))).size >= 25 * 1024 * 1024) {
  throw new Error('Compressed engine exceeds the Cloudflare Pages asset limit.');
}
console.log(`Built Clipfix. Engine download: ${(compressed.length / 1_000_000).toFixed(1)} MB (${(wasm.length / 1_000_000).toFixed(1)} MB unpacked).`);
