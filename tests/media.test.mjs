import test from 'node:test';
import assert from 'node:assert/strict';
import { encodingArgs, outputName, planConversion, readRate, TARGET_BYTES } from '../public/media.js';

function probe(width = 1664, height = 936, fps = '60/1', duration = 23.5) {
  return { format: { duration: String(duration) }, streams: [{ codec_type: 'video', width, height, avg_frame_rate: fps }] };
}

test('preserves the supplied game clip resolution and frame rate', () => {
  const plan = planConversion(probe());
  assert.deepEqual([plan.width, plan.height, plan.fps], [1664, 936, '60/1']);
  const args = encodingArgs(plan);
  assert.equal(args[args.indexOf('-pix_fmt') + 1], 'yuv420p');
  assert.equal(args[args.indexOf('-movflags') + 1], '+faststart');
  assert.equal(args[args.indexOf('-map') + 3], '0:a:0?');
});

test('fits a portrait camera clip into 720p without stretching or upscaling', () => {
  const plan = planConversion(probe(2160, 3840, '60/1'), 'smaller');
  assert.deepEqual([plan.width, plan.height, plan.rate], [720, 1280, 30]);
  const small = planConversion(probe(480, 270, '24/1'), 'smaller');
  assert.deepEqual([small.width, small.height, small.rate], [480, 270, 24]);
});

test('applies phone rotation before choosing output dimensions', () => {
  const data = probe(1920, 1080, '30000/1001');
  data.streams[0].side_data_list = [{ rotation: -90 }];
  const plan = planConversion(data);
  assert.deepEqual([plan.width, plan.height, plan.fps], [1080, 1920, '30000/1001']);
});

test('budgets long outputs below the target with room for audio and muxing', () => {
  const plan = planConversion(probe(1920, 1080, '60/1', 180));
  assert.ok((plan.bitrate + 128_000) * plan.duration / 8 < TARGET_BYTES);
  assert.throws(() => planConversion(probe(1920, 1080, '60/1', 181)), /under 3 minutes/);
  assert.throws(() => planConversion({ streams: [] }), /video track/);
  assert.throws(() => planConversion(probe(1920, 1080, '60/1', 0)), /clip length/);
});

test('handles missing frame rates and safe repeat conversion names', () => {
  assert.equal(readRate('0/0'), 30);
  assert.equal(outputName('dont chall me top plat.mp4'), 'dont chall me top plat-discord.mp4');
  assert.equal(outputName('test-discord.mp4'), 'test-discord.mp4');
  assert.equal(outputName('a/b.mov'), 'a-b-discord.mp4');
});
