import { broadcastPlaylist, relayMedia } from './twitch.js';

function unsupported() {
  return Object.assign(new Error('This broadcast format does not support screenshots.'), { status: 422 });
}

export function frameSegment(text, base, milliseconds) {
  if (/^#EXT-X-(?:KEY|MAP|BYTERANGE|GAP)(?::|\s|$)/m.test(text)) throw unsupported();
  const elapsed = /^#EXT-X-TWITCH-ELAPSED-SECS:([^\r\n]+)/m.exec(text)?.[1] ?? '0';
  if (!/^\d+(?:\.\d+)?$/.test(elapsed)) throw unsupported();
  // Accumulate in integer microseconds so a boundary selects the new segment.
  let start = Math.round(Number(elapsed) * 1e6);
  const target = milliseconds * 1000;
  let duration;
  for (const line of text.trim().split(/\r?\n/)) {
    if (line.startsWith('#EXTINF:')) {
      duration = Math.round(Number(line.slice(8).split(',')[0]) * 1e6);
    } else if (line && !line.startsWith('#')) {
      if (!Number.isSafeInteger(duration) || duration <= 0 || duration > 30e6) throw unsupported();
      if (start <= target && target < start + duration) {
        const url = new URL(line, base);
        if (url.origin !== base.origin || url.username || url.password || !url.pathname.endsWith('.ts')) throw unsupported();
        return { url, offsetMs: (target - start) / 1000 };
      }
      start += duration;
      duration = undefined;
    }
  }
  throw Object.assign(new Error('That timestamp is outside the available broadcast. Choose an earlier or later moment.'), { status: 416 });
}

export async function onRequestGet({ request }) {
  const query = new URL(request.url).searchParams;
  try {
    const id = query.get('id') ?? '';
    const ms = query.get('ms') ?? '';
    if (!/^[1-9]\d{0,19}$/.test(id) || !/^\d{1,12}$/.test(ms)) {
      throw Object.assign(new Error('Enter a Twitch broadcast link and a valid timestamp.'), { status: 400 });
    }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
    const variant = await broadcastPlaylist(id, signal);
    if (!variant?.source) throw unsupported();
    const segment = frameSegment(variant.text, variant.url, Number(ms));
    return await relayMedia(segment.url, request, false, { 'X-Frame-Offset-Ms': String(segment.offsetMs) });
  } catch (error) {
    return Response.json({ error: error.status ? error.message : 'Could not reach Twitch playback. Try again shortly.' }, {
      status: error.status || 502, headers: { 'Cache-Control': 'no-store' },
    });
  }
}
