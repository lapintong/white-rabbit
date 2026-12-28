// Finds the person in a camera picture. Runs beside the page, on this device: no picture ever leaves it.
// It also keeps the beat, because timers of a page that isn't in view are slowed down.
import { ImageSegmenter } from '../vendor/mediapipe/vision_bundle.mjs';

const at = (name) => new URL(`../vendor/mediapipe/${name}`, import.meta.url).href;
// The library reports its progress as warnings and errors, which would hide real ones.
console.warn = console.error = console.log = console.debug;
let finder = null, before = null, last = 0;

async function prepare() {
  finder = await ImageSegmenter.createFromOptions({ wasmLoaderPath: at('vision_wasm_module_internal.js'), wasmBinaryPath: at('vision_wasm_module_internal.wasm') },
    { baseOptions: { modelAssetPath: at('selfie_segmenter.tflite'), delegate: 'CPU' }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
}
/** How sure the model is for each dot, from 0 to 255. Small changes are smoothed over time, so that edges don't flicker. */
function find(image) {
  last = Math.max(last + 1, Math.round(performance.now()));
  const out = new Uint8Array(image.width * image.height);
  finder.segmentForVideo(image, last, ({ confidenceMasks: [mask] }) => {
    const now = mask.getAsFloat32Array();
    if (before?.length !== now.length) before = now.slice();
    for (let i = 0; i < now.length; i++) {
      const change = now[i] - before[i];
      before[i] += change * Math.min(1, 0.35 + Math.abs(change) * 1.3);
      out[i] = before[i] * 255;
    }
  });
  return out;
}
onmessage = async ({ data }) => {
  try {
    if (data.image) {
      const mask = find(data.image);
      return postMessage({ mask }, [mask.buffer]);
    }
    await prepare();
    postMessage({ ready: true });
    setInterval(() => postMessage({ beat: true }), 1000 / data.fps);
  } catch (e) { postMessage({ error: e.message }); }
};
