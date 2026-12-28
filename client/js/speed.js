// The speed test in the streaming options, and what it means for the settings.
import { heard, tr } from './i18n.js';
import { screenBitrate } from './steady.js';

const MAX = 16 << 20;
/** Several transfers at once, in Mbit/s. Only finished ones count, because data waiting in a buffer hasn't gone anywhere. */
async function measure(transfer, ms) {
  const start = performance.now();
  let bytes = 0, end = start, problem = null;
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let size = 65_536; performance.now() - start < ms;) {
      const t = performance.now();
      try { await transfer(size); } catch (e) { problem = e; break; }
      end = performance.now();
      bytes += size;
      if (end - t < 300) size = Math.min(size * 2, MAX);
    }
  }));
  if (!bytes) throw problem ?? new Error(tr('Too little got through to tell.'));
  return (bytes * 8) / (end - start) / 1000;
}
/** How fast this device sends to the server, and how fast the server sends back. Contacts nobody else. */
export async function speedTest(token, ms = 3000) {
  const signal = AbortSignal.timeout(ms * 8), headers = { authorization: `Bearer ${token}` };
  const ok = async (job) => {
    let r;
    try { r = await job; } catch (e) { throw new Error(e.name === 'TimeoutError' ? tr('The connection is too slow to test.') : tr("Can't reach the server. Check your connection.")); }
    if (r.status === 404) throw new Error(tr('This server needs an update before it can test the speed.'));
    if (!r.ok) throw new Error(heard((await r.json().catch(() => null))?.error) ?? tr('The speed test failed.'));
    return r;
  };
  const noise = new Uint8Array(MAX);
  for (let i = 0; i < MAX; i += 65_536) crypto.getRandomValues(noise.subarray(i, i + 65_536));
  const up = await measure(async (size) => { await (await ok(fetch('/api/speed', { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: noise.subarray(0, size), signal }))).json(); }, ms);
  const down = await measure(async (size) => { await (await ok(fetch(`/api/speed?bytes=${size}`, { headers, signal, cache: 'no-store' }))).arrayBuffer(); }, ms);
  return { up, down };
}

const CHOICES = { motion: [[2160, 60], [1440, 60], [1080, 60], [720, 60], [1080, 30], [720, 30], [720, 15]], detail: [[2160, 30], [1440, 30], [1080, 30], [1080, 15], [720, 15]] };
/** Mbit/s that can go to each viewer, with room left for voices, games and everything else. */
export const perViewer = ({ up, down }, viewers, direct) => (direct ? up : Math.min(up, down)) * 0.7 / Math.max(1, viewers);
/**
 * The best quality that fits. Fluid movement comes before sharpness for games, and the other way round for text.
 * `screen` is the height of the sharpest screen here, `top` and `topRate` are the server's limits, and `chips` lists
 * what the video chip can encode, such as "1440/60". Without a chip the processor manages less.
 */
export function recommend(speed, { viewers, direct = false, style = 'motion', screen = 2160, top = 2160, topRate = 0, chips = [] }) {
  const room = perViewer(speed, viewers, direct) * 1e6, list = CHOICES[style].filter(([h, f]) => (h <= Math.max(720, screen)) && h <= top && (!topRate || f <= topRate));
  const able = ([h, f]) => chips.includes(`${h}/${f}`) || h * h * f <= 1080 * 1080 * 30 || (style === 'detail' && h <= 1080);
  const [height, fps] = list.find((q) => able(q) && screenBitrate({ height: q[0], fps: q[1], style }) <= room) ?? list.at(-1) ?? [720, topRate || 15];
  return { height, fps, tight: screenBitrate({ height, fps, style }) > room };
}
