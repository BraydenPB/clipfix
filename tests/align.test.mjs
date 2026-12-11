import test from 'node:test';
import assert from 'node:assert/strict';
import { matchFrames } from '../public/align.js';

const frameBytes = 72;
function footage(count, seed = 11) {
  return Uint8Array.from({ length: frameBytes * count }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  });
}

test('finds the same scene despite small encoding differences', () => {
  const archive = footage(90);
  const clip = archive.slice(23 * frameBytes, 48 * frameBytes).map(value => Math.min(255, value + 2));
  assert.equal(matchFrames(clip, archive, frameBytes, 30, 30), 23 / 30);
});

test('compares timestamps when clip and archive frame rates differ', () => {
  const archive = footage(100);
  const clip = new Uint8Array(12 * frameBytes);
  for (let frame = 0; frame < 12; frame++) {
    const source = (21 + 2 * frame) * frameBytes;
    clip.set(archive.subarray(source, source + frameBytes), frame * frameBytes);
  }
  assert.equal(matchFrames(clip, archive, frameBytes, 15, 30), 21 / 30);
});

test('rejects unrelated footage and partial frame data', () => {
  const archive = footage(95);
  assert.equal(matchFrames(footage(25, 28), archive, frameBytes, 30, 30), null);
  assert.equal(matchFrames(archive.subarray(0, 500), archive, frameBytes, 30, 30), null);
});

test('rejects a sequence appearing twice and an unchanging scene', () => {
  const archive = footage(95);
  const clip = archive.slice(12 * frameBytes, 30 * frameBytes);
  archive.set(clip, 55 * frameBytes);
  assert.equal(matchFrames(clip, archive, frameBytes, 30, 30), null);
  assert.equal(matchFrames(clip.fill(42), archive.fill(42), frameBytes, 30, 30), null);
});
