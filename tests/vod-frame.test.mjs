import test from 'node:test';
import assert from 'node:assert/strict';
import { frameSegment, onRequestGet } from '../functions/api/vod-frame.js';

const base = new URL('https://video.cloudfront.net/channel/chunked/index.m3u8');
const media = '#EXTM3U\n#EXT-X-TWITCH-ELAPSED-SECS:100.1\n#EXTINF:9.9,\n0.ts\n#EXTINF:10.5,\n1.ts';
const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,VIDEO="chunked"\n' + base.href;
const get = (query) => onRequestGet({ request: new Request('https://clipfix.example/api/vod-frame?' + query) });

test('frame selection includes the start of each segment and excludes the end', () => {
  for (const [time, index, offset] of [[100100, 0, 0], [109999, 0, 9899], [110000, 1, 0], [120499, 1, 10499]]) {
    const frame = frameSegment(media, base, time);
    assert.equal(frame.url.href, new URL(index + '.ts', base).href);
    assert.equal(frame.offsetMs, offset);
  }
  for (const time of [100099, 120500, 130000]) assert.throws(() => frameSegment(media, base, time), { status: 416 });
});

test('frame selection rejects restricted formats, untrusted hosts and credentials', () => {
  for (const replacement of ['https://bad.example/0.ts', 'https://user@video.cloudfront.net/0.ts', '0.mp4',
    '#EXT-X-KEY:METHOD=AES-128\n0.ts', '#EXT-X-BYTERANGE:42@0\n0.ts', '#EXT-X-MAP:URI="init.mp4"\n0.ts']) {
    assert.throws(() => frameSegment(media.replace('0.ts', replacement), base, 100100), { status: 422 });
  }
});

test('invalid requests never start playback lookup', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch');
  for (const query of ['id=https://twitch.tv/videos/12&ms=0', 'id=12', 'id=12&ms=-1', 'id=12&ms=Infinity', 'ms=0']) {
    assert.equal((await get(query)).status, 400);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('unavailable or private broadcasts return a useful error before segment retrieval', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { videoPlaybackAccessToken: null } }));
  assert.equal((await get('id=123&ms=0')).status, 404);
  fetchMock.mock.mockImplementation(async url => String(url).includes('gql.twitch')
    ? Response.json({ data: { videoPlaybackAccessToken: { value: 'v', signature: 's' } } })
    : new Response(null, { status: 403 }));
  const response = await get('id=123&ms=0');
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /public playback/);
  assert.equal(fetchMock.mock.callCount(), 3);
});

test('relays exactly one trusted segment with a local offset and a byte limit', async (t) => {
  let size = 3;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('gql.twitch')) return Response.json({ data: { videoPlaybackAccessToken: { value: 'v', signature: 's' } } });
    assert.equal(options.redirect, 'manual');
    if (String(url).startsWith('https://usher.ttvnw.net/vod/123.m3u8?')) return new Response(master);
    if (String(url) === base.href) return new Response(media);
    assert.equal(String(url), new URL('1.ts', base).href);
    return new Response('abc', { headers: { 'Content-Length': String(size) } });
  });
  const response = await get('id=123&ms=110100');
  assert.equal(response.headers.get('X-Frame-Offset-Ms'), '100');
  assert.equal(response.headers.get('Content-Type'), 'video/mp2t');
  assert.equal(await response.text(), 'abc');
  assert.equal(fetchMock.mock.callCount(), 4);
  size = 32_000_001;
  assert.equal((await get('id=123&ms=110100')).status, 413);
});
