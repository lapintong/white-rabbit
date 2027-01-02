// Finds the person in a camera picture. Runs beside the page, on this device: no picture ever leaves it.
// It also keeps the beat, because timers of a page that isn't in view are slowed down.
import { ImageSegmenter } from '../vendor/mediapipe/vision_bundle.mjs';
import { tidy } from './outline.js';

const at = (name) => new URL(`../vendor/mediapipe/${name}`, import.meta.url).href;
// The library reports its progress as warnings and errors, which would hide real ones.
console.warn = console.error = console.log = console.debug;
/** One model is made for wide pictures, the other for square ones. Each does best on the shape it knows. */
const modelFor = (image) => at(image.width > image.height ? 'selfie_segmenter_landscape.tflite' : 'selfie_segmenter.tflite');
let finder = null, model = '', before = null, last = 0;

async function prepare(image) {
  const next = modelFor(image);
  if (model === next) return;
  if (finder) await finder.setOptions({ baseOptions: { modelAssetPath: next, delegate: 'CPU' } });
  else {
    finder = await ImageSegmenter.createFromOptions({ wasmLoaderPath: at('vision_wasm_module_internal.js'), wasmBinaryPath: at('vision_wasm_module_internal.wasm') },
      { baseOptions: { modelAssetPath: next, delegate: 'CPU' }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
  }
  model = next;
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
  return tidy(out, image.width, image.height);
}
onmessage = async ({ data }) => {
  try {
    if (data.image) {
      await prepare(data.image);
      const mask = find(data.image);
      return postMessage({ mask, width: data.image.width, height: data.image.height }, [mask.buffer]);
    }
    setInterval(() => postMessage({ beat: true }), 1000 / data.fps);
  } catch (e) { postMessage({ error: e.message }); }
};
