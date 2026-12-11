// Each input is a sequence of equally sized, row-major grayscale frames.
export function matchFrames(clipFrames, archiveFrames, frameBytes, clipFps, archiveFps) {
  if (!Number.isSafeInteger(frameBytes) || frameBytes <= 0 ||
      !Number.isFinite(clipFps) || clipFps <= 0 || !Number.isFinite(archiveFps) || archiveFps <= 0 ||
      !(clipFrames instanceof Uint8Array) || !(archiveFrames instanceof Uint8Array) ||
      clipFrames.length % frameBytes || archiveFrames.length % frameBytes) return null;

  const clipCount = clipFrames.length / frameBytes;
  const archiveCount = archiveFrames.length / frameBytes;
  if (clipCount < 3) return null;
  const lastFrameOffset = Math.round((clipCount - 1) * archiveFps / clipFps);
  const candidates = archiveCount - lastFrameOffset;
  if (candidates < 1) return null;

  // Sampling throughout the clip prevents a static opening screen from determining the cut.
  const anchorCount = Math.min(16, clipCount);
  const pixelCount = Math.min(128, frameBytes);
  const pixels = Array.from({ length: pixelCount }, (_, i) => Math.floor((i + 0.5) * frameBytes / pixelCount));
  const anchors = Array.from({ length: anchorCount }, (_, i) => {
    const frame = Math.round(i * (clipCount - 1) / (anchorCount - 1));
    return {
      archiveOffset: Math.round(frame * archiveFps / clipFps) * frameBytes,
      values: Uint8Array.from(pixels, pixel => clipFrames[frame * frameBytes + pixel]),
    };
  });

  const scores = new Float64Array(candidates);
  let best = 0;
  for (let start = 0; start < candidates; start++) {
    let error = 0;
    for (const { archiveOffset, values } of anchors) {
      const base = start * frameBytes + archiveOffset;
      for (let i = 0; i < pixelCount; i++) error += Math.abs(values[i] - archiveFrames[base + pixels[i]]);
    }
    scores[start] = error / (anchorCount * pixelCount);
    if (scores[start] < scores[best]) best = start;
  }

  // H.264 and HEVC versions differ slightly. Require a close match and reject
  // repeated scenes when another visibly distinct timestamp fits just as well.
  if (scores[best] > 12) return null;
  const sameMoment = Math.max(1, Math.round(archiveFps * 0.1));
  const ambiguityLimit = scores[best] + Math.max(1.25, scores[best] * 0.30);
  for (let start = 0; start < candidates; start++) {
    if (Math.abs(start - best) > sameMoment && scores[start] <= ambiguityLimit) return null;
  }
  return best / archiveFps;
}
