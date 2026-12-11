# Third-party components

The application source is MIT licensed. Engine binaries are copied at build time from these pinned upstream packages and retain their original licenses:

| Component | Version | Source and license |
| --- | --- | --- |
| `@ffmpeg/ffmpeg` JavaScript wrapper | 0.12.15 | [Exact published package and JavaScript source](https://registry.npmjs.org/@ffmpeg/ffmpeg/-/ffmpeg-0.12.15.tgz), [upstream repository](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/main/packages/ffmpeg) — MIT |
| `@ffmpeg/core` single-thread WASM core | 0.12.10 | https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10 — GPL-2.0-or-later (FFmpeg with libx264 and other upstream libraries) |

The core npm package metadata identifies its license as `GPL-2.0-or-later`. The engine and wrapper are unmodified; the WASM file is only gzip-compressed for transport. `npm ci && npm run build` reproduces the site's asset layout. Upstream Dockerfile, dependency versions, and core build instructions are in the tagged ffmpeg.wasm repository. Full upstream build: https://github.com/ffmpegwasm/ffmpeg.wasm/blob/v0.12.10/apps/website/docs/contribution/core.md.

The GPL text is included in `public/licenses/GPL-2.0.txt`. Installed package license files, when present, are also copied to the site's `/vendor/` directory by the build script. See upstream source for the component-by-component notices bundled with FFmpeg.
