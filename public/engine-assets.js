// The engine is shipped as a raw gzip file to fit the Pages asset size limit.
let loaded;

export function loadEngineAssets(signal, onProgress) {
  if (loaded) return loaded;
  loaded = (async () => {
    const response = await fetch('/vendor/core/ffmpeg-core.wasm.gz', { signal });
    if (!response.ok || !response.body) throw new Error('Could not load the video tools. Check your connection and try again.');
    const size = Number(response.headers.get('content-length'));
    let received = 0;
    const meter = new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (size && onProgress) onProgress(Math.min(100, Math.round(received / size * 100)));
        controller.enqueue(chunk);
      },
    });
    const stream = response.body.pipeThrough(meter).pipeThrough(new DecompressionStream('gzip'));
    const wasm = await new Response(stream, { headers: { 'Content-Type': 'application/wasm' } }).blob();
    return { coreURL: new URL('/vendor/core/ffmpeg-core.js', location.href).href, wasmURL: URL.createObjectURL(wasm) };
  })().catch((error) => { loaded = null; throw error; });
  return loaded;
}
