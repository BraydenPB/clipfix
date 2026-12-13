# Clipfix

Paste a Twitch clip link to save an MP4 for Discord. If your video is already on your phone, the file converter can prepare it for sharing on the device.

**Live app:** https://clipfix.pages.dev

## From a Twitch clip link

Open [Clipfix](https://clipfix.pages.dev/), paste a Twitch clip share link, then tap **Get MP4**. When the clip is ready, tap **Save MP4** or **Share**. Existing bookmarks to `/twitch/` also open this tool.

Clipfix downloads a short section of the public broadcast, matches the clip against its frames on your device and cuts an MP4. Compatible H.264 video and AAC audio are copied without re-encoding. The result identifies whether it came from the broadcast or from the published Twitch clip. Use the original Twitch file link if you prefer the published clip in its native format.

The Pages Function resolves public playback information and relays the requested media from Twitch. Video processing happens on your device.

## Screenshot a Twitch broadcast

Open [Screenshots](https://clipfix.pages.dev/screenshot/), paste the public Twitch broadcast link, and enter the timestamp (for example, `0:38:46`). Tap **Capture screenshot**, then **Save PNG** or **Share**. Clipfix fetches the segment containing your timestamp and extracts a PNG at the broadcast's available resolution on your device.

## From a video file

1. Open the [file converter](https://clipfix.pages.dev/convert/) in an updated Safari or Chrome.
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

Open `http://127.0.0.1:4173/convert/` to test local file conversion. To test the Twitch link flow, run `npx wrangler pages dev dist` after building and open the root URL Wrangler prints. This serves both the homepage and its playback API.

The build copies the ffmpeg.wasm ESM wrapper and core JavaScript from pinned npm packages, then gzips the WASM as a raw `.gz` asset. The browser decompresses it with `DecompressionStream`. This keeps every deployed asset below Cloudflare Pages' 25 MiB limit without a third-party CDN. The `.gz` must be served without a `Content-Encoding: gzip` header because the application performs decompression itself. Single-thread operation needs no cross-origin isolation headers.

## Deploy to Cloudflare Pages

```sh
npx wrangler login
npx wrangler whoami
npx wrangler pages project create clipfix --production-branch=main --force
npm run deploy
```

Change the project name in `package.json` and `wrangler.jsonc` for your own deployment. The `--force` flag selects classic Cloudflare Pages instead of the CLI's automatic Workers delegation. For Cloudflare Git builds, use build command `npm run build` and output directory `dist`. The repository deliberately excludes clips, rendered outputs, node_modules, and generated engine assets.

## Source and licenses

Clipfix application code is MIT licensed. The separately bundled video engine retains its upstream licenses, including GPL components. See [THIRD_PARTY.md](./THIRD_PARTY.md) and the deployed credits page for exact versions, source, and build instructions.
