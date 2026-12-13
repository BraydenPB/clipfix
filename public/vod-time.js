const timestampError = 'Enter a timestamp like 38:46 or 0:38:46.';

export function timestampMs(text) {
  const parts = text.trim().split(':');
  const seconds = /^(\d+)(?:\.(\d{1,3}))?$/.exec(parts.pop());
  if (!seconds || parts.length > 2 || parts.some(part => !/^\d+$/.test(part))) throw new Error(timestampError);
  const minutes = Number(parts.at(-1) || 0);
  if ((parts.length && Number(seconds[1]) >= 60) || (parts.length === 2 && minutes >= 60)) throw new Error(timestampError);
  const hours = parts.length === 2 ? Number(parts[0]) : 0;
  const ms = ((hours * 60 + minutes) * 60 + Number(seconds[1])) * 1000 + Number((seconds[2] || '').padEnd(3, '0'));
  if (!Number.isSafeInteger(ms)) throw new Error(timestampError);
  return ms;
}

export function formatTimestamp(ms) {
  const seconds = Math.floor(ms / 1000);
  const pad = value => String(value).padStart(2, '0');
  const clock = [Math.floor(seconds / 3600), pad(Math.floor(seconds / 60) % 60), pad(seconds % 60)].join(':');
  return ms % 1000 ? clock + '.' + String(ms % 1000).padStart(3, '0') : clock;
}

export function parseVodLink(value) {
  let url;
  try { url = new URL(value.trim()); } catch { /* Checked with the host below. */ }
  const id = /^\/videos\/([1-9]\d{0,19})\/?$/.exec(url?.pathname)?.[1];
  if (!id || !['www.twitch.tv', 'm.twitch.tv', 'twitch.tv'].includes(url.hostname) ||
      url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new Error('Paste a Twitch broadcast link, such as https://www.twitch.tv/videos/123456789.');
  }
  const t = url.searchParams.get('t') || '';
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(t);
  let ms = null;
  if (t) {
    const value = units ? String(Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0)) : t;
    try { ms = timestampMs(value); } catch { /* An unrecognized link timestamp can be entered manually. */ }
  }
  return { id, ms };
}

// Packet decode order can differ from display order. Pick the presentation
// timestamp of the frame already on screen when the requested instant arrives.
export function framePTS(probe, offsetMs) {
  const [num, den] = String(probe.streams?.[0]?.time_base).split('/').map(Number);
  const timestamps = (probe.packets || []).map(packet => packet.pts).filter(Number.isSafeInteger);
  if (!(num > 0 && den > 0) || !timestamps.length || !Number.isFinite(offsetMs) || offsetMs < 0) {
    throw new Error('Could not read the timing of this broadcast segment.');
  }
  const first = Math.min(...timestamps);
  const limit = first + Math.round(offsetMs * 1000) * den / (num * 1_000_000);
  return Math.max(...timestamps.filter(pts => pts <= limit));
}
