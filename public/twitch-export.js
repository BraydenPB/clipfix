import { FFmpeg } from './vendor/ffmpeg/index.js';
import { matchFrames } from './align.js';
import { loadEngineAssets } from './engine-assets.js';
import { formatSize, readRate } from './media.js';
import { resolveClip } from './twitch.js';

const $ = (id) => document.getElementById(id);
const MEDIA_LIMIT = 100_000_000;
const MAP_TRACKS = ['-map', '0:v:0', '-map', '0:a:0?'];
let controller;
let worker;
let resultFile;
let resultURL;

function stage(message) { $('stage').textContent = message; }
function errorMessage(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

async function fetchMedia(url, signal, limit) {
  const response = await fetch(url, { signal, credentials: 'omit' });
  if (!response.ok || !response.body) throw new Error('Twitch could not deliver the video. Try the link again.');
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      throw new Error('This video exceeds the phone processing limit.');
    }
    chunks.push(value);
  }
  if (!bytes) throw new Error('Twitch returned an empty video.');
  return new Blob(chunks);
}

async function run(engine, args) {
  const code = await engine.exec(['-hide_banner', '-loglevel', 'error', '-y', ...args], 5 * 60 * 1000);
  if (code !== 0) throw new Error('The browser could not process this video.');
}

async function probe(engine, path) {
  await engine.deleteFile('info.json').catch(() => {});
  await engine.ffprobe(['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path, '-o', 'info.json']);
  const data = JSON.parse(await engine.readFile('info.json', 'utf8'));
  const video = data.streams.find((s) => s.codec_type === 'video');
  const audio = data.streams.find((s) => s.codec_type === 'audio');
  const duration = Number(video?.duration || data.format.duration);
  if (!video || !Number.isFinite(duration) || duration <= 0) throw new Error('Could not read the video track.');
  return { video, audio, duration };
}

async function fingerprints(engine, file, fps) {
  await run(engine, ['-i', file, '-map', '0:v:0', '-an', '-vf', `fps=${fps},scale=48:27:flags=area,format=gray`,
    '-threads', '1', '-c:v', 'rawvideo', '-f', 'rawvideo', 'frames.gray']);
  const data = await engine.readFile('frames.gray');
  await engine.deleteFile('frames.gray');
  return data;
}

function compatibleVideo(video) {
  return video.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(video.pix_fmt);
}

async function makeMP4(engine, file, info, start, duration) {
  const copyVideo = compatibleVideo(info.video);
  if (!copyVideo && ['smpte2084', 'arib-std-b67'].includes(info.video.color_transfer)) {
    throw new Error('Use the original Twitch file below to preserve its HDR colors.');
  }
  const seek = start === null ? [] : ['-ss', String(start)];
  const trim = start === null ? [] : ['-t', String(duration)];
  const video = copyVideo ? ['-c:v', 'copy'] :
    ['-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-threads', '1'];
  const audio = !info.audio || info.audio.codec_name === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k'];
  await run(engine, [...seek, '-i', file, ...trim, ...MAP_TRACKS, ...video, ...audio, '-movflags', '+faststart', 'result.mp4']);
  const result = await probe(engine, 'result.mp4');
  if (Math.abs(result.duration - duration) > 0.3 || Number(result.video.start_time || 0) > 0.2) {
    throw new Error('The saved broadcast cut did not match the clip length.');
  }
  return { bytes: await engine.readFile('result.mp4'), info: result, copyVideo };
}

async function fromArchive(engine, archive, ref, clipBytes, signal) {
  stage('Fetching the matching part of the saved broadcast…');
  const parts = [];
  let remaining = MEDIA_LIMIT - clipBytes;
  for (const url of archive.segments) {
    const part = await fetchMedia(url, signal, remaining);
    remaining -= part.size;
    parts.push(part);
  }
  const joined = new Blob(parts);
  await engine.writeFile('broadcast.ts', new Uint8Array(await joined.arrayBuffer()));
  // Seek on an indexed MP4. Seeking directly on TS can drop the first part of a GOP.
  await run(engine, ['-i', 'broadcast.ts', ...MAP_TRACKS, '-c', 'copy', 'broadcast.mp4']);
  await engine.deleteFile('broadcast.ts');
  const source = await probe(engine, 'broadcast.mp4');
  stage('Matching the play to the original broadcast frames…');
  const fps = Math.min(60, readRate(source.video.avg_frame_rate));
  const reference = await fingerprints(engine, 'clip.mp4', fps);
  const search = await fingerprints(engine, 'broadcast.mp4', fps);
  const start = matchFrames(reference, search, 48 * 27, fps, fps);
  if (start === null) throw new Error('Could not confirm a matching play.');
  stage('Saving the matched broadcast segment…');
  // TS timestamps are quantized to milliseconds. Seek just before the matched
  // frame so MP4 edit-list rounding doesn't discard its first decoded picture.
  return makeMP4(engine, 'broadcast.mp4', source, Math.max(0, start - 0.002), ref.duration);
}

function clearResult() {
  $('result').hidden = true;
  $('save').removeAttribute('href');
  $('preview').removeAttribute('src');
  $('preview').load();
  if (resultURL) URL.revokeObjectURL(resultURL);
  resultURL = null;
  resultFile = null;
  $('direct').hidden = true;
  $('direct').removeAttribute('href');
  errorMessage('');
}

function showResult(title, output, label) {
  const stem = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim().slice(0, 110) || 'twitch-clip';
  resultFile = new File([output.bytes], `${stem}.mp4`, { type: 'video/mp4' });
  resultURL = URL.createObjectURL(resultFile);
  $('result-title').textContent = title;
  const v = output.info.video;
  $('result-info').textContent = `${label} · ${v.width}×${v.height} · ${Number(readRate(v.avg_frame_rate).toFixed(2))} fps · ${formatSize(resultFile.size)}`;
  $('save').href = resultURL;
  $('save').download = resultFile.name;
  $('preview').src = resultURL;
  $('share').hidden = !navigator.canShare?.({ files: [resultFile] });
  $('result').hidden = false;
}

$('twitch-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (controller) return;
  clearResult();
  controller = new AbortController();
  const { signal } = controller;
  $('stop').hidden = false;
  $('fetch-clip').disabled = $('clip-url').disabled = true;
  let engine;
  try {
    stage('Looking up the clip on Twitch…');
    const clip = await resolveClip($('clip-url').value.trim(), { signal });
    $('direct').href = clip.clipURL;
    $('direct').hidden = false;
    stage('Loading the clip and video tools…');
    const [file, assets] = await Promise.all([fetchMedia(clip.clipURL, signal, MEDIA_LIMIT), loadEngineAssets(signal)]);
    signal.throwIfAborted();
    engine = new FFmpeg();
    worker = engine;
    await engine.load(assets);
    await engine.writeFile('clip.mp4', new Uint8Array(await file.arrayBuffer()));
    const reference = await probe(engine, 'clip.mp4');
    if (reference.duration > 65) throw new Error('Choose a Twitch clip up to 60 seconds long.');
    let output;
    let reason = 'The original broadcast is unavailable.';
    if (clip.archive) {
      try { output = await fromArchive(engine, clip.archive, reference, file.size, signal); }
      catch (error) {
        if (signal.aborted) throw error;
        reason = 'Clipfix could not verify a matching broadcast cut.';
      }
    }
    if (output) {
      showResult(clip.title, output, output.copyVideo ? 'Original broadcast video' : 'Matched broadcast · H.264 export');
      stage('Your broadcast clip is ready.');
    } else {
      stage('Preparing the highest-quality Twitch clip for sharing…');
      const fallback = await makeMP4(engine, 'clip.mp4', reference, null, reference.duration);
      showResult(clip.title, fallback, 'Twitch clip copy');
      stage(`${reason} This copy uses the Twitch clip.`);
    }
  } catch (error) {
    if (signal.aborted) stage('Cancelled.');
    else { stage(''); errorMessage(error.message || 'Could not prepare the clip. Try again.'); }
  } finally {
    controller.abort();
    engine?.terminate();
    worker = controller = null;
    $('stop').hidden = true;
    $('fetch-clip').disabled = $('clip-url').disabled = false;
  }
});

$('stop').addEventListener('click', () => { controller?.abort(); worker?.terminate(); });
$('share').addEventListener('click', async () => {
  try { await navigator.share({ files: [resultFile] }); }
  catch (error) { if (error.name !== 'AbortError') errorMessage('Use Save MP4 to save the file, then attach it in Discord.'); }
});
