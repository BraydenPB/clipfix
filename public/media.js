export const MAX_FILE_BYTES = 100_000_000;
export const MAX_FILES = 8;
export const TARGET_BYTES = 18_000_000;

export function formatSize(bytes) {
  return bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function outputName(name) {
  const stem = name.replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim() || 'clip';
  return `${stem.replace(/-discord$/i, '')}-discord.mp4`;
}

export function readRate(value) {
  const [numerator, denominator = '1'] = String(value ?? '').split('/').map(Number);
  const rate = numerator / Number(denominator);
  return Number.isFinite(rate) && rate > 0 ? rate : 30;
}

export function planConversion(probe, quality = 'original') {
  const video = probe.streams?.find((stream) => stream.codec_type === 'video');
  if (!video) throw new Error('This file does not contain a readable video track.');
  const duration = Number(probe.format?.duration ?? video.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Could not read the clip length. Try exporting the video again.');
  if (duration > 180) throw new Error('Choose a clip under 3 minutes. Short clips work best on a phone.');
  let width = Number(video.width);
  let height = Number(video.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Could not read the video dimensions.');
  }
  const rotation = Number(video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0);
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  const smaller = quality === 'smaller';
  const longEdge = smaller ? 1280 : 1920;
  const shortEdge = smaller ? 720 : 1080;
  const scale = Math.min(1, longEdge / Math.max(width, height), shortEdge / Math.min(width, height));
  const outputWidth = Math.max(2, Math.floor(width * scale / 2) * 2);
  const outputHeight = Math.max(2, Math.floor(height * scale / 2) * 2);
  const sourceRate = readRate(video.avg_frame_rate === '0/0' ? video.r_frame_rate : video.avg_frame_rate ?? video.r_frame_rate);
  const rate = Math.min(sourceRate, smaller ? 30 : 60);
  const fps = Math.abs(rate - sourceRate) < 0.00001 && /^\d+\/[1-9]\d*$/.test(video.avg_frame_rate ?? '')
    ? video.avg_frame_rate
    : String(Number(rate.toFixed(6)));
  const preferredRate = smaller ? 2_000_000 : 4_500_000;
  const bitrate = Math.max(100_000, Math.floor(Math.min(preferredRate, (TARGET_BYTES * 8 / duration - 128_000) * 0.88)));
  return { duration, width: outputWidth, height: outputHeight, fps, rate, bitrate, smaller };
}

export function encodingArgs(plan, input = 'input', output = 'output.mp4') {
  return [
    '-hide_banner', '-i', input,
    '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
    '-vf', `scale=${plan.width}:${plan.height}:flags=fast_bilinear,setsar=1`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', plan.smaller ? '23' : '20',
    '-profile:v', 'main', '-level:v', plan.rate > 30 ? '4.2' : '4.1',
    '-pix_fmt', 'yuv420p', '-r', plan.fps, '-fps_mode', 'cfr',
    '-maxrate', String(plan.bitrate), '-bufsize', String(plan.bitrate * 2), '-threads', '1',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart', '-y', output,
  ];
}
