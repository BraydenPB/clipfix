import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTimestamp, framePTS, parseVodLink, timestampMs } from '../public/vod-time.js';

test('timestamps support long broadcasts and millisecond precision', () => {
  for (const [text, ms] of [['0:38:46', 2326000], ['38:46', 2326000], ['60:00', 3600000],
    ['00:00.001', 1], ['1:02:03.25', 3723250], ['0', 0]]) {
    assert.equal(timestampMs(text), ms);
    assert.equal(timestampMs(formatTimestamp(ms)), ms);
  }
  for (const invalid of ['', 'guess', '1::30', '1:60:00', '1:99', '2:-1', '0:00.1234']) {
    assert.throws(() => timestampMs(invalid));
  }
});

test('public broadcast links preserve the time from Twitch sharing', () => {
  const vod = 'https://m.twitch.tv/videos/123';
  assert.deepEqual(parseVodLink(vod + '/?t=00h38m46s'), { id: '123', ms: 2326000 });
  assert.deepEqual(parseVodLink(vod), { id: '123', ms: null });
  assert.deepEqual(parseVodLink(vod + '?t=0s'), { id: '123', ms: 0 });
  for (const invalid of ['https://twitch.tv.example/videos/123', 'https://user@www.twitch.tv/videos/123',
    'https://www.twitch.tv/name/clip/123', 'https://twitch.tv/videos/0']) {
    assert.throws(() => parseVodLink(invalid));
  }
});

test('selects the frame on screen from reordered and unevenly spaced timestamps', () => {
  const probe = { streams: [{ time_base: '1/90000' }],
    packets: [230000, 233000, 231500, 236000].map(pts => ({ pts })) };
  for (const [ms, pts] of [[0, 230000], [16.665, 230000], [16.667, 231500],
    [33, 231500], [34, 233000], [66.667, 236000], [90, 236000]]) {
    assert.equal(framePTS(probe, ms), pts);
  }
  assert.throws(() => framePTS({ packets: [], streams: [] }, 0));
});
