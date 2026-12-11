# Clipfix

A phone-friendly video converter for clips that Discord shows as download attachments. Choose a video, convert it to a conventional H.264/AAC MP4, then save it or use the phone share sheet. Conversion happens on the device; videos are never uploaded to Cloudflare or another conversion service.

**Live app:** https://clipfix-by-brayden.pages.dev

## From a Twitch clip link

Publish the clip on Twitch, copy its share link and open [Save a Twitch clip](https://clipfix-by-brayden.pages.dev/twitch/). Paste the link, tap **Get MP4**, then **Save MP4** or **Share**. You can do this after a stream while its public past broadcast is available.

Clipfix downloads a short section of the public broadcast, matches the clip against its frames on your device and cuts an MP4. Compatible H.264 video and AAC audio are copied without re-encoding. The result identifies whether it came from the broadcast or from the published Twitch clip. Use the original Twitch file link if you prefer the published clip in its native format.

The Pages Function resolves public playback information and relays the requested media from Twitch. File conversions on the home page stay on-device. To test the Twitch importer locally, run `npm run build` followed by `npx wrangler pages dev dist`.

## Use

1. Open the site in an updated Safari or Chrome.
2. Choose one or more clips (up to eight, each under 100 MB and three minutes).
3. Choose **Keep quality** for original dimensions up to 1080p/60 fps, or **Smaller & faster** for up to 720p/30 fps. Neither setting upscales.
4. Convert, keep the tab open, then save or share the resulting MP4s.

The first conversion downloads the engine (about 10 MB compressed). Later clips in the same tab reuse that download. Each clip gets a fresh single-thread worker to release conversion memory between jobs. Cancel terminates the active worker, not just the UI request.

This repairs common encoding/packaging compatibility issues; it cannot guarantee a Discord preview or change Discord client settings. Browser conversion is slower than native FFmpeg, especially on phones. HDR clips currently need an SDR export first. Outputs target a conservative size below 18 MB; this is a budget, not a guaranteed upload limit. Share appears only where the browser supports sharing video files. On iPhone, Save MP4 may open a preview; use Share → Save to Files if needed.

## Development

Node.js 20 or newer:

```sh
npm ci
npm test
npm run build
npm run dev
```

Open `http://127.0.0.1:4173` for the local file converter. The Twitch importer uses a Pages Function for anonymous public playback.

The build copies the ffmpeg.wasm ESM wrapper and core JavaScript from pinned npm packages, then gzips the WASM as a raw `.gz` asset. The browser decompresses it with `DecompressionStream`. This keeps every deployed asset below Cloudflare Pages' 25 MiB limit without a third-party CDN. The `.gz` must be served without a `Content-Encoding: gzip` header because the application performs decompression itself. Single-thread operation needs no cross-origin isolation headers.

## Deploy to Cloudflare Pages

```sh
npx wrangler login
npx wrangler whoami
npx wrangler pages project create clipfix-by-brayden --production-branch=main --force
npm run deploy
```

Change the project name in `package.json` and `wrangler.jsonc` for your own deployment. The `--force` flag selects classic Cloudflare Pages instead of the CLI's automatic Workers delegation. For Cloudflare Git builds, use build command `npm run build` and output directory `dist`. The repository deliberately excludes clips, rendered outputs, node_modules, and generated engine assets.

## Source and licenses

Clipfix application code is MIT licensed. The separately bundled video engine retains its upstream licenses, including GPL components. See [THIRD_PARTY.md](./THIRD_PARTY.md) and the deployed credits page for exact versions, source, and build instructions.
