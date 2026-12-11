import test from 'node:test';
import assert from 'node:assert/strict';
import { clipSlug } from '../public/twitch.js';
import { onRequestGet, segmentWindow } from '../functions/api/twitch.js';

test('parses Twitch share links and rejects other origins and VOD links', () => {
  for (const url of [
    'https://clips.twitch.tv/My-Clip?tt_content=url',
    'https://m.twitch.tv/player/clip/My-Clip/',
    'https://clips.twitch.tv/embed?clip=My-Clip&parent=test.example',
  ]) assert.equal(clipSlug(url), 'My-Clip');
  for (const url of ['hello', 'https://twitch.tv/videos/12345', 'https://twitch.tv.evil.example/player/clip/foo', 'https://user@clips.twitch.tv/foo']) {
    assert.throws(() => clipSlug(url), /Twitch clip link/);
  }
});

const base = new URL('https://video.cloudfront.net/channel/chunked/index.m3u8');
const media = ['#EXTM3U', '#EXT-X-TWITCH-ELAPSED-SECS:100.0',
  ...Array.from({ length: 12 }, (_, i) => '#EXTINF:10.0,\n' + i + '.ts')].join('\n');

test('returns only original segments near the clip and reports a local offset', () => {
  const a = segmentWindow(media, base, 142, 7, 6_000_000);
  assert.deepEqual(a.segments.map(url => url.split('/').pop()), ['3.ts', '4.ts', '5.ts', '6.ts']);
  assert.equal(a.offset, 12);
});

test('skips discontinuities in the clip window, unsupported formats, and oversized excerpts', () => {
  assert.equal(segmentWindow(media.replace('4.ts', '4.ts\n#EXT-X-DISCONTINUITY'), base, 142, 7, 6_000_000), null);
  assert.equal(segmentWindow(media.replace('4.ts', 'https://other.cloudfront.net/4.ts'), base, 142, 7, 6_000_000), null);
  assert.equal(segmentWindow('#EXT-X-MAP:URI="init.mp4"\n' + media, base, 142, 7, 6_000_000), null);
  assert.equal(segmentWindow(media, base, 142, 7, 100_000_000), null);
  assert.equal(segmentWindow(media, base, 15, 7, 0), null);
});

test('media relay rejects URL input in place of a segment ordinal or slug', async () => {
  for (const query of ['slug=valid&part=https://example.com', 'slug=https://example.com']) {
    const result = await onRequestGet({ request: new Request('https://clipfix.example/api/twitch?' + query) });
    assert.equal(result.status, 400);
  }
});
