// Twitch's public web player uses this client ID for anonymous playback.
const playerHeaders = { 'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' };
const player = '{platform:"web",playerBackend:"mediaplayer",playerType:"site"}';
const clipQuery = 'query($slug:ID!){clip(slug:$slug){title durationSeconds videoOffsetSeconds video{id} videoQualities{quality frameRate sourceURL} playbackAccessToken(params:' + player + '){value signature}}}';
const vodQuery = 'query($id:ID!){videoPlaybackAccessToken(id:$id,params:' + player + '){value signature}}';
const maxSegmentBytes = 32_000_000;
const maxClipBytes = 100_000_000;
const maxDuration = 60;
const clipCache = new Map();

function publicMediaURL(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/\.(cloudfront\.net|ttvnw\.net|twitch\.tv|twitchcdn\.net)$/.test(url.hostname)) {
    throw new Error('Unsupported Twitch media host.');
  }
  return url;
}

async function gql(query, variables, signal) {
  const result = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST', headers: playerHeaders, body: JSON.stringify({ query, variables }), signal,
  });
  if (!result.ok) throw new Error('Twitch is unavailable. Try again shortly.');
  const payload = await result.json();
  if (!payload.data || payload.errors?.length) throw new Error('Could not read public Twitch playback information.');
  return payload.data;
}

async function playlist(url, signal) {
  const result = await fetch(url, { signal, redirect: 'manual' });
  if ([401, 403, 404, 410].includes(result.status)) {
    throw Object.assign(new Error('Twitch could not provide this broadcast for public playback.'), { status: result.status });
  }
  if (!result.ok) throw new Error('Broadcast playlist unavailable.');
  const text = await new Response(limitBytes(result.body, 4_000_000)).text();
  if (!text.startsWith('#EXTM3U')) throw new Error('Unsupported broadcast playlist.');
  return text;
}

function limitBytes(stream, maximum) {
  let total = 0;
  return stream.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > maximum) throw new Error('This file is too large to import.');
      controller.enqueue(chunk);
    },
  }));
}

function sourcePlaylist(text, base) {
  const lines = text.trim().split(/\r?\n/);
  const variants = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:') || lines[i + 1].startsWith('#')) continue;
    const dimensions = /RESOLUTION=(\d+)x(\d+)/.exec(lines[i]);
    if (!dimensions) continue;
    variants.push({
      url: publicMediaURL(lines[i + 1], base),
      source: /\bVIDEO="chunked"/.test(lines[i]),
      pixels: Number(dimensions[1]) * Number(dimensions[2]),
      bandwidth: Number(/\bBANDWIDTH=(\d+)/.exec(lines[i])?.[1] || 0),
    });
  }
  return variants.sort((a, b) => Number(b.source) - Number(a.source) || b.pixels - a.pixels || b.bandwidth - a.bandwidth)[0];
}

// Return only a short contiguous window of complete transport-stream segments.
// Reported clip offsets can be several seconds away from the actual first frame.
export function segmentWindow(text, base, offset, duration, bandwidth) {
  if (/^#EXT-X-(?:KEY|MAP|BYTERANGE):/m.test(text) || !Number.isFinite(offset) || offset < 0) return null;
  const elapsed = Number(/^#EXT-X-TWITCH-ELAPSED-SECS:([\d.]+)/m.exec(text)?.[1] || 0);
  let cursor = elapsed;
  const start = Math.max(0, offset - 12);
  const end = offset + duration + 12;
  const segments = [];
  let firstStart;
  let seconds;
  for (const line of text.trim().split(/\r?\n/)) {
    if (line.startsWith('#EXTINF:')) {
      seconds = Number(line.slice(8).split(',')[0]);
    } else if (line === '#EXT-X-DISCONTINUITY' && segments.length && cursor < end) {
      return null;
    } else if (line && !line.startsWith('#')) {
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 30) return null;
      const next = cursor + seconds;
      if (next > start && cursor < end) {
        const segment = publicMediaURL(line, base);
        if (segment.origin !== base.origin || !segment.pathname.endsWith('.ts')) return null;
        firstStart ??= cursor;
        segments.push(segment.href);
      }
      seconds = undefined;
      cursor = next;
      if (cursor >= end) break;
    }
  }
  const length = cursor - firstStart;
  if (!segments.length || segments.length > 40 || firstStart > offset ||
      cursor < offset || length > maxDuration + 84 || length * bandwidth / 8 > maxClipBytes) return null;
  return { offset: offset - firstStart, segments };
}

export async function broadcastPlaylist(id, signal) {
  const { videoPlaybackAccessToken: access } = await gql(vodQuery, { id }, signal);
  if (!access?.value || !access.signature) {
    throw Object.assign(new Error('Twitch could not find a public broadcast at this link.'), { status: 404 });
  }
  const master = new URL('https://usher.ttvnw.net/vod/' + id + '.m3u8');
  master.search = new URLSearchParams({
    nauth: access.value, nauthsig: access.signature, allow_source: 'true', player: 'twitchweb',
    playlist_include_framerate: 'true',
  });
  const variant = sourcePlaylist(await playlist(master, signal), master);
  if (!variant) return null;
  return { ...variant, text: await playlist(variant.url, signal) };
}

async function getArchive(clip, signal) {
  if (!clip.video || !/^\d+$/.test(clip.video.id) || !Number.isFinite(clip.videoOffsetSeconds)) return null;
  const variant = await broadcastPlaylist(clip.video.id, signal);
  return variant && segmentWindow(variant.text, variant.url, clip.videoOffsetSeconds, clip.durationSeconds, variant.bandwidth);
}

export async function relayMedia(url, request, isClip, extraHeaders = {}) {
  const media = await fetch(url, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(75_000)]), redirect: 'manual' });
  if (!media.ok || !media.body) throw Object.assign(new Error('Twitch could not serve this video. Try again shortly.'), { status: 502 });
  const max = isClip ? maxClipBytes : maxSegmentBytes;
  const headers = { 'Content-Type': isClip ? 'video/mp4' : 'video/mp2t', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders };
  const size = Number(media.headers.get('content-length'));
  if (size > max) {
    await media.body.cancel();
    throw Object.assign(new Error('This video is too large to import on a phone.'), { status: 413 });
  }
  if (size > 0) headers['Content-Length'] = String(size);
  return new Response(limitBytes(media.body, max), { headers });
}

async function lookup(slug, signal) {
  const cached = clipCache.get(slug);
  if (cached?.until > Date.now()) return cached.data;
  const { clip } = await gql(clipQuery, { slug }, signal);
  if (!clip) throw Object.assign(new Error('Twitch could not find this public clip. Check the link.'), { status: 404 });
  if (!Number.isFinite(clip.durationSeconds) || clip.durationSeconds <= 0 || clip.durationSeconds > maxDuration) {
    throw Object.assign(new Error('Choose a Twitch clip up to 60 seconds long.'), { status: 422 });
  }
  const best = (clip.videoQualities || []).filter(v => Number(v.quality) > 0 && v.sourceURL)
    .sort((a, b) => Number(b.quality) - Number(a.quality) || b.frameRate - a.frameRate)[0];
  if (!best) throw Object.assign(new Error('Twitch has no playable landscape version of this clip.'), { status: 404 });
  const mp4 = publicMediaURL(best.sourceURL);
  if (clip.playbackAccessToken) {
    mp4.searchParams.set('sig', clip.playbackAccessToken.signature);
    mp4.searchParams.set('token', clip.playbackAccessToken.value);
  }
  let archive = null;
  try { archive = await getArchive(clip, signal); } catch (error) { if (signal.aborted) throw error; }
  const data = { title: clip.title || slug, clipURL: mp4.href, duration: clip.durationSeconds, archive };
  if (clipCache.size >= 64) clipCache.delete(clipCache.keys().next().value);
  clipCache.set(slug, { until: Date.now() + 60_000, data });
  return data;
}

export async function onRequestGet({ request }) {
  const query = new URL(request.url).searchParams;
  const slug = query.get('slug') || '';
  const part = query.get('part');
  const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(slug) || (part !== null && !/^(clip|\d{1,2})$/.test(part))) {
    return json({ error: 'Enter a valid Twitch clip link.' }, 400);
  }
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
    const info = await lookup(slug, signal);
    const endpoint = '/api/twitch?slug=' + encodeURIComponent(slug) + '&part=';
    if (part === null) {
      const archive = info.archive ? {
        offset: info.archive.offset, segments: info.archive.segments.map((_, i) => endpoint + i),
      } : null;
      return json({ title: info.title, duration: info.duration, clipURL: endpoint + 'clip', archive });
    }
    const url = part === 'clip' ? info.clipURL : info.archive?.segments[Number(part)];
    if (!url) return json({ error: 'This broadcast segment is unavailable.' }, 404);
    // The caller supplies only an ordinal for URLs selected from Twitch's own playlist.
    return await relayMedia(url, request, part === 'clip');
  } catch (error) {
    return json({ error: error.status ? error.message : 'Could not reach Twitch playback. Try again shortly.' }, error.status || 502);
  }
}
