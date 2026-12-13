import { FFmpeg } from './vendor/ffmpeg/index.js';
import { loadEngineAssets } from './engine-assets.js';
import { formatSize } from './media.js';
import { formatTimestamp, framePTS, parseVodLink, timestampMs } from './vod-time.js';

const $ = id => document.getElementById(id);
const link = $('vod-url');
const time = $('timestamp');
let autoTime = '';
let current;
let output;
let objectURL;

function fillTimeFromLink() {
  if (time.value && time.value !== autoTime) return;
  try {
    const { ms } = parseVodLink(link.value);
    autoTime = ms === null ? '' : formatTimestamp(ms);
  } catch { autoTime = ''; }
  time.value = autoTime;
}

// Shared capture links prefill the form and wait for the user to start the download.
const params = new URLSearchParams(location.search);
if (/^[1-9]\d{0,19}$/.test(params.get('vod') || '')) {
  link.value = 'https://www.twitch.tv/videos/' + params.get('vod');
  try {
    autoTime = formatTimestamp(timestampMs(params.get('t') || '0'));
    time.value = autoTime;
  } catch { /* Leave the field editable. */ }
}
link.addEventListener('input', fillTimeFromLink);

async function getSegment(id, ms, signal) {
  const response = await fetch('/api/vod-frame?' + new URLSearchParams({ id, ms }), { signal });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Twitch could not deliver this part of the broadcast. Try again shortly.');
  }
  const header = response.headers.get('X-Frame-Offset-Ms');
  if (header === null || !/^\d+(?:\.\d+)?$/.test(header)) throw new Error('Could not read the broadcast timing.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error('Twitch returned an empty segment.');
  return { bytes, offset: Number(header) };
}

async function extract(engine, segment) {
  await engine.writeFile('part.ts', segment.bytes);
  await engine.ffprobe(['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts:stream=time_base',
    '-of', 'json', 'part.ts', '-o', 'timing.json']);
  const pts = framePTS(JSON.parse(await engine.readFile('timing.json', 'utf8')), segment.offset);
  // Preserve the packet time base so the selection also works at the last frame
  // of a segment and between frames of variable-rate video.
  const code = await engine.exec(['-v', 'error', '-copyts', '-i', 'part.ts', '-map', '0:v:0', '-an',
    '-vf', 'select=gte(pts\\,' + pts + ')', '-frames:v', '1', '-vsync', '0',
    '-threads', '1', '-c:v', 'png', '-pix_fmt', 'rgb24', 'frame.png'], 120_000);
  if (code !== 0) throw new Error('Could not decode the broadcast frame on this device.');
  const png = await engine.readFile('frame.png');
  if (png.length < 24) throw new Error('Could not read a frame at that timestamp.');
  return png;
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function clearResult() {
  $('result').hidden = true;
  $('preview').removeAttribute('src');
  $('save').removeAttribute('href');
  if (objectURL) URL.revokeObjectURL(objectURL);
  output = objectURL = null;
}

function showResult(png, id, ms) {
  const stamp = formatTimestamp(ms);
  const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  output = new File([png], 'twitch-' + id + '-' + stamp.replaceAll(':', '-') + '.png', { type: 'image/png' });
  objectURL = URL.createObjectURL(output);
  $('preview').src = objectURL;
  $('preview').alt = 'Twitch broadcast frame at ' + stamp;
  $('result-info').textContent = [stamp, width + ' × ' + height, formatSize(output.size)].join(' · ');
  $('save').href = objectURL;
  $('save').download = output.name;
  $('share').hidden = !navigator.canShare?.({ files: [output] });
  $('result').hidden = false;
}

$('frame-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (current) return;
  clearResult();
  showError('');
  $('stage').textContent = '';
  let id, ms;
  try { ({ id } = parseVodLink(link.value)); } catch (error) { showError(error.message); link.focus(); return; }
  try { ms = timestampMs(time.value); } catch (error) { showError(error.message); time.focus(); return; }

  const controller = new AbortController();
  const { signal } = controller;
  current = controller;
  link.disabled = time.disabled = $('capture').disabled = true;
  $('stop').hidden = false;
  let engine;
  try {
    $('stage').textContent = 'Fetching this moment from Twitch…';
    const segment = await getSegment(id, ms, signal);
    $('stage').textContent = 'Loading video tools…';
    const assets = await loadEngineAssets(signal);
    signal.throwIfAborted();
    engine = new FFmpeg();
    signal.addEventListener('abort', () => engine.terminate(), { once: true });
    await engine.load(assets);
    $('stage').textContent = 'Capturing the full-resolution frame…';
    const png = await extract(engine, segment);
    signal.throwIfAborted();
    showResult(png, id, ms);
    $('stage').textContent = 'Your screenshot is ready.';
  } catch (error) {
    $('stage').textContent = signal.aborted ? 'Cancelled.' : '';
    if (!signal.aborted) showError(error.message || 'Could not capture this frame. Try another timestamp.');
  } finally {
    engine?.terminate();
    current = null;
    link.disabled = time.disabled = $('capture').disabled = false;
    $('stop').hidden = true;
  }
});

$('stop').addEventListener('click', () => current?.abort());
$('share').addEventListener('click', async () => {
  try { await navigator.share({ files: [output] }); }
  catch (error) { if (error.name !== 'AbortError') showError('Use Save PNG to download the screenshot.'); }
});
