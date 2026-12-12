import { FFmpeg } from './vendor/ffmpeg/index.js';
import { loadEngineAssets } from './engine-assets.js';
import { MAX_FILE_BYTES, MAX_FILES, encodingArgs, formatSize, outputName, planConversion } from './media.js';

const $ = (id) => document.getElementById(id);
const ui = {
  input: $('file-input'), choose: $('choose-files'), drop: $('drop-zone'),
  panel: $('queue-panel'), list: $('file-list'), summary: $('queue-summary'),
  clear: $('clear-files'), convert: $('convert-button'), cancel: $('cancel-button'),
  status: $('global-status'), engineProgress: $('engine-progress'), error: $('error-banner'),
};
const clips = [];
let running = false;
let cancelled = false;
let activeEngine = null;
let downloadAbort = null;
let assetPromise = null;
let wakeLock = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError(message = '') {
  ui.error.textContent = message;
  ui.error.hidden = !message;
}

function updateControls() {
  const pending = clips.filter((clip) => clip.state === 'queued').length;
  const finished = clips.filter((clip) => clip.state === 'done').length;
  ui.drop.classList.toggle('has-clips', clips.length > 0);
  $('choose-label').textContent = clips.length ? 'Add videos' : 'Choose videos';
  $('source-count').textContent = clips.length ? `${clips.length} of ${MAX_FILES} clips` : `Up to ${MAX_FILES} clips`;
  $('selection-title').textContent = clips.length === 1 ? clips[0].file.name : `${clips.length} clips selected`;
  $('results-link').hidden = running || clips.length === 0;
  $('results-link').firstChild.textContent = finished ? 'View results ' : 'View clip queue ';
  ui.panel.hidden = clips.length === 0;
  ui.summary.textContent = `${clips.length} ${clips.length === 1 ? 'clip' : 'clips'} · ${formatSize(clips.reduce((sum, clip) => sum + clip.file.size, 0))}`;
  ui.choose.disabled = running || clips.length >= MAX_FILES;
  ui.input.disabled = running;
  ui.clear.disabled = running || clips.length === 0;
  ui.convert.disabled = running || pending === 0;
  $('convert-label').textContent = running ? 'Converting…' : pending > 1 ? `Convert ${pending} clips` : 'Convert to MP4';
  ui.cancel.hidden = !running;
  ui.drop.setAttribute('aria-disabled', String(running));
  for (const input of document.querySelectorAll('input[name="quality"]')) input.disabled = running;
  for (const clip of clips) {
    clip.remove.disabled = running;
    clip.retry.disabled = running;
  }
}

function clearOutput(clip) {
  if (clip.outputURL) URL.revokeObjectURL(clip.outputURL);
  clip.outputURL = null;
  clip.output = null;
  clip.preview.removeAttribute('src');
  clip.preview.load();
  clip.preview.hidden = true;
  clip.previewNote.hidden = true;
  clip.disclosure.hidden = true;
  clip.disclosure.open = false;
  clip.save.hidden = true;
  clip.share.hidden = true;
}

function setState(clip, state, message) {
  clip.state = state;
  clip.row.dataset.state = state;
  clip.status.textContent = message;
  clip.progress.hidden = state !== 'working';
  clip.retry.hidden = state !== 'error';
}

function addFiles(files) {
  if (running) return;
  showError();
  const rejected = [];
  for (const file of files) {
    if (clips.length >= MAX_FILES) { rejected.push(`Choose up to ${MAX_FILES} clips at a time.`); break; }
    if (file.size === 0) { rejected.push(`${file.name} is empty.`); continue; }
    if (file.size > MAX_FILE_BYTES) { rejected.push(`${file.name} is too large. Choose a file under 100 MB.`); continue; }
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|mkv|webm|avi|mpeg|mpg|mts|ts)$/i.test(file.name)) {
      rejected.push(`${file.name} is not a video file.`); continue;
    }
    if (clips.some((clip) => clip.file.name === file.name && clip.file.size === file.size && clip.file.lastModified === file.lastModified)) continue;
    const clip = { file, state: 'queued', outputURL: null, output: null };
    clip.row = element('li', 'clip-row');
    const main = element('div', 'clip-main');
    const name = element('h3', 'clip-name', file.name);
    clip.meta = element('p', 'clip-meta', formatSize(file.size));
    clip.status = element('p', 'clip-status', 'Ready to convert');
    main.append(name, clip.meta, clip.status);
    clip.remove = element('button', 'remove-button', 'Remove');
    clip.remove.type = 'button';
    clip.remove.setAttribute('aria-label', `Remove ${file.name}`);
    clip.remove.addEventListener('click', () => {
      if (running) return;
      clearOutput(clip);
      clips.splice(clips.indexOf(clip), 1);
      clip.row.remove();
      if (!clips.length) ui.status.textContent = 'Choose a video to start.';
      updateControls();
      (clips[0]?.remove ?? ui.choose).focus();
    });
    clip.progress = element('progress', 'clip-progress');
    clip.progress.max = 100;
    clip.progress.value = 0;
    clip.progress.setAttribute('aria-label', `Conversion progress for ${file.name}`);
    const actions = element('div', 'clip-actions');
    clip.save = element('a', 'save-button', 'Save MP4');
    clip.save.download = outputName(file.name);
    clip.share = element('button', 'share-button', 'Share');
    clip.share.type = 'button';
    clip.share.addEventListener('click', async () => {
      if (!clip.output) return;
      // Keep this call directly in the tap handler for iOS transient activation.
      try { await navigator.share({ files: [clip.output] }); }
      catch (error) {
        if (error.name !== 'AbortError') {
          showError('Sharing is unavailable here. Use Save MP4, then attach the saved file in Discord.');
        }
      }
    });
    clip.retry = element('button', 'retry-button', 'Try again');
    clip.retry.type = 'button';
    clip.retry.addEventListener('click', () => {
      if (running) return;
      setState(clip, 'queued', 'Ready to try again');
      convertBatch([clip]);
    });
    clip.preview = element('video', 'clip-preview');
    clip.preview.controls = true;
    clip.preview.playsInline = true;
    clip.preview.preload = 'metadata';
    clip.preview.setAttribute('aria-label', `Converted ${file.name}`);
    clip.previewNote = element('p', 'clip-meta', 'This browser could not play the preview. Use Save MP4 to open the video on your device.');
    clip.preview.addEventListener('error', () => {
      if (!clip.outputURL || !clip.preview.error) return;
      clip.preview.hidden = true;
      clip.previewNote.hidden = false;
    });
    clip.disclosure = element('details', 'preview-disclosure');
    clip.disclosure.append(element('summary', '', 'Preview video'), clip.preview, clip.previewNote);
    actions.append(clip.save, clip.share, clip.retry);
    clip.row.append(main, clip.remove, clip.progress, actions, clip.disclosure);
    clearOutput(clip);
    setState(clip, 'queued', 'Ready to convert');
    clips.push(clip);
    ui.list.append(clip.row);
  }
  if (rejected.length) showError([...new Set(rejected)].join(' '));
  if (clips.some((clip) => clip.state === 'queued')) ui.status.textContent = 'Ready to convert.';
  updateControls();
}

async function loadAssets() {
  if (assetPromise) return assetPromise;
  assetPromise = (async () => {
    downloadAbort = new AbortController();
    return loadEngineAssets(downloadAbort.signal, (progress) => {
      ui.engineProgress.value = progress;
    });
  })().catch((error) => { assetPromise = null; throw error; }).finally(() => { downloadAbort = null; });
  return assetPromise;
}

async function screenWakeLock() {
  if (!running || wakeLock || document.visibilityState !== 'visible') return;
  try { wakeLock = await navigator.wakeLock?.request('screen'); }
  catch { /* Available only when the browser/device permits it. */ }
  wakeLock?.addEventListener('release', () => { wakeLock = null; }, { once: true });
}

async function convertClip(clip, quality, assets, position, total) {
  const engine = new FFmpeg();
  activeEngine = engine;
  let stage = 'loading';
  let logs = [];
  let plan;
  let progress = 0;
  const onLog = ({ message }) => {
    logs.push(message);
    if (logs.length > 30) logs.shift();
  };
  const onProgress = ({ progress: ratio }) => {
    if (stage !== 'encoding' || cancelled) return;
    progress = Math.max(progress, Math.min(98, Math.max(0, Math.round(ratio * 100))));
    clip.progress.value = progress;
    clip.status.textContent = `Converting · ${progress}%`;
    ui.engineProgress.value = ((position - 1) + progress / 100) / total * 100;
    $('convert-label').textContent = `Converting · ${Math.floor(ui.engineProgress.value)}%`;
  };
  engine.on('log', onLog);
  engine.on('progress', onProgress);
  setState(clip, 'working', 'Starting converter…');
  try {
    let startupTimer;
    try {
      await Promise.race([
        engine.load(assets),
        new Promise((_, reject) => { startupTimer = setTimeout(() => reject(new Error('The converter could not start. Refresh the page or try an updated browser.')), 45000); }),
      ]);
    } finally { clearTimeout(startupTimer); }
    if (cancelled) return;
    stage = 'reading';
    clip.status.textContent = 'Reading clip…';
    await engine.writeFile('input', new Uint8Array(await clip.file.arrayBuffer()));
    // This core can leave its status at -1 after ffprobe succeeds; validate its actual JSON output.
    await engine.ffprobe(['-v', 'error', '-show_format', '-show_streams', '-of', 'json', 'input', '-o', 'probe.json']);
    let probe;
    try { probe = JSON.parse(await engine.readFile('probe.json', 'utf8')); }
    catch { throw new Error('Could not read this video. Try exporting it again.'); }
    const video = probe.streams?.find((stream) => stream.codec_type === 'video');
    if (['smpte2084', 'arib-std-b67'].includes(video?.color_transfer)) {
      throw new Error('This is an HDR video. Export an SDR copy before converting.');
    }
    plan = planConversion(probe, quality);
    clip.meta.textContent = `${formatSize(clip.file.size)} → ${plan.width}×${plan.height} · ${Number(plan.rate.toFixed(2))} fps`;
    stage = 'encoding';
    ui.status.textContent = `Converting clip ${position} of ${total}. Keep this tab open.`;
    clip.status.textContent = 'Converting · 0%';
    logs = [];
    const code = await engine.exec(encodingArgs(plan), 15 * 60 * 1000);
    if (cancelled) return;
    if (code !== 0) {
      if (code === 124) throw new Error('This conversion took too long. Try Smaller & faster.');
      throw new Error('Could not convert this clip. Try Smaller & faster, or export the video again.');
    }
    stage = 'saving';
    clip.status.textContent = 'Preparing your MP4…';
    const data = await engine.readFile('output.mp4');
    if (!data.byteLength) throw new Error('The converted file is empty. Try again.');
    const output = new File([data], outputName(clip.file.name), { type: 'video/mp4' });
    clearOutput(clip);
    clip.output = output;
    clip.outputURL = URL.createObjectURL(output);
    clip.save.href = clip.outputURL;
    clip.save.hidden = false;
    clip.preview.src = clip.outputURL;
    clip.preview.hidden = false;
    clip.disclosure.hidden = false;
    try { clip.share.hidden = !navigator.canShare?.({ files: [output] }); }
    catch { clip.share.hidden = true; }
    clip.meta.textContent = `${formatSize(clip.file.size)} → ${formatSize(output.size)} · ${plan.width}×${plan.height} · ${Number(plan.rate.toFixed(2))} fps`;
    setState(clip, 'done', 'Ready to save or share');
  } catch (error) {
    if (cancelled) setState(clip, 'queued', 'Stopped. Ready to convert again.');
    else {
      const message = /memory|allocation|out of bounds/i.test(`${error.message}\n${logs.join('\n')}`)
        ? 'This clip needs too much memory. Try Smaller & faster or choose a shorter clip.'
        : error.message || 'Conversion failed. Try a smaller or shorter clip.';
      setState(clip, 'error', message);
    }
  } finally {
    engine.off('log', onLog);
    engine.off('progress', onProgress);
    engine.terminate();
    if (activeEngine === engine) activeEngine = null;
    if (cancelled && clip.state === 'working') setState(clip, 'queued', 'Stopped. Ready to convert again.');
  }
}

async function convertBatch(pending = clips.filter((clip) => clip.state === 'queued')) {
  if (running) return;
  if (!pending.length) return;
  if (!('WebAssembly' in window) || !('DecompressionStream' in window) || !('Worker' in window)) {
    showError('This browser is too old for the converter. Open this page in an updated Safari or Chrome.');
    return;
  }
  running = true;
  cancelled = false;
  ui.cancel.disabled = false;
  showError();
  updateControls();
  screenWakeLock();
  const quality = document.querySelector('input[name="quality"]:checked').value;
  try {
    ui.status.textContent = assetPromise ? 'Starting converter…' : 'Loading converter for the first time…';
    ui.engineProgress.hidden = false;
    ui.engineProgress.removeAttribute('value');
    const assets = await loadAssets();
    ui.engineProgress.value = 0;
    ui.engineProgress.setAttribute('aria-label', 'Overall conversion progress');
    for (let index = 0; index < pending.length; index++) {
      if (cancelled) break;
      await convertClip(pending[index], quality, assets, index + 1, pending.length);
    }
    if (cancelled) ui.status.textContent = 'Stopped. Your finished clips are still available below.';
    else {
      const done = pending.filter((clip) => clip.state === 'done').length;
      ui.status.textContent = done === pending.length ? `${done === 1 ? 'Your MP4 is' : `Your ${done} MP4s are`} ready to save.` : `${done} of ${pending.length} converted. See the clip queue for details.`;
    }
  } catch (error) {
    if (cancelled || error.name === 'AbortError') ui.status.textContent = 'Stopped. Ready when you are.';
    else { showError(error.message || 'Could not start the converter. Check your connection and try again.'); ui.status.textContent = 'Ready to try again.'; }
  } finally {
    running = false;
    ui.engineProgress.hidden = true;
    ui.engineProgress.setAttribute('aria-label', 'Loading converter');
    if (wakeLock) { await wakeLock.release().catch(() => {}); wakeLock = null; }
    updateControls();
  }
}

ui.choose.addEventListener('click', () => ui.input.click());
ui.input.addEventListener('change', () => { addFiles(ui.input.files); ui.input.value = ''; });
ui.convert.addEventListener('click', () => convertBatch());
ui.cancel.addEventListener('click', () => {
  if (!running) return;
  cancelled = true;
  ui.cancel.disabled = true;
  ui.status.textContent = 'Stopping…';
  downloadAbort?.abort();
  activeEngine?.terminate();
});
ui.clear.addEventListener('click', () => {
  if (running) return;
  for (const clip of clips) { clearOutput(clip); clip.row.remove(); }
  clips.length = 0;
  showError();
  ui.status.textContent = 'Choose a clip to get started.';
  updateControls();
  ui.choose.focus();
});
for (const event of ['dragenter', 'dragover']) ui.drop.addEventListener(event, (e) => {
  e.preventDefault();
  if (!running) ui.drop.classList.add('is-dragging');
});
for (const event of ['dragleave', 'drop']) ui.drop.addEventListener(event, (e) => {
  e.preventDefault();
  ui.drop.classList.remove('is-dragging');
});
ui.drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
document.addEventListener('visibilitychange', screenWakeLock);
window.addEventListener('beforeunload', (event) => { if (running) { event.preventDefault(); event.returnValue = ''; } });
updateControls();
