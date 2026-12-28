// Cutting a sound before it goes on the soundboard. All of it happens on this device, and only the chosen part is uploaded.
import { decimal, tr } from './i18n.js';
import { html, useMemo, useRef, useState } from './ui.js';

/** The longest part, in seconds, unless someone asks for more. */
export const SHORT = 10;
const STEP = 0.1, KBIT = 1000, RATE = 48_000; // Opus always runs at 48 kHz
const tidy = (x) => Math.round(x * 10) / 10;
const endOf = (buffer) => Math.ceil(buffer.duration * 10) / 10;
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
export const seconds = decimal;

/** What is chosen at first: everything, or the first ten seconds. */
export const wholeOrShort = (buffer) => ({ from: 0, to: Math.min(SHORT, endOf(buffer)), free: false });
export const isWhole = (buffer, { from, to }) => from === 0 && to >= endOf(buffer);

/* ---------- making the file ---------- */

/** The chosen part with these properties. The first and last few milliseconds fade, because a hard cut clicks. */
async function render(buffer, { from, to }, channels, rate) {
  const length = Math.min(to, buffer.duration) - from, c = new OfflineAudioContext(channels, Math.max(1, Math.round(length * rate)), rate);
  const source = Object.assign(c.createBufferSource(), { buffer }), gain = c.createGain(), fade = Math.min(0.005, length / 4);
  if (from > 0) { gain.gain.setValueAtTime(0, 0); gain.gain.linearRampToValueAtTime(1, fade); }
  if (to < buffer.duration) { gain.gain.setValueAtTime(1, length - fade); gain.gain.linearRampToValueAtTime(0, length); }
  source.connect(gain).connect(c.destination);
  source.start(0, from, length);
  return c.startRendering();
}
const tracks = (audio) => Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));

const HEAD = 44;
function wav(audio) {
  const list = tracks(audio), n = list.length, size = audio.length * n * 2, v = new DataView(new ArrayBuffer(HEAD + size));
  const word = (at, text) => [...text].forEach((x, i) => v.setUint8(at + i, x.charCodeAt(0)));
  word(0, 'RIFF'); v.setUint32(4, HEAD - 8 + size, true); word(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, n, true);
  v.setUint32(24, audio.sampleRate, true); v.setUint32(28, audio.sampleRate * n * 2, true); v.setUint16(32, n * 2, true); v.setUint16(34, 16, true);
  word(36, 'data'); v.setUint32(40, size, true);
  for (let i = 0, at = HEAD; i < audio.length; i++) for (const t of list) { v.setInt16(at, clamp(t[i], -1, 1) * 32767, true); at += 2; }
  return new Blob([v.buffer], { type: 'audio/wav' });
}

const CRC = Array.from({ length: 256 }, (_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = (r << 1) ^ (r < 0 ? 0x04c11db7 : 0); return r; });
/** Puts Opus packets into an Ogg file, as described in RFC 3533 and RFC 7845. */
function ogg(packets, channels, skip, length) {
  const pages = [];
  const page = (list, position, flags) => {
    const lacing = list.flatMap((p) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]);
    const b = new Uint8Array(27 + lacing.length + list.reduce((n, p) => n + p.length, 0)), v = new DataView(b.buffer);
    b.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
    v.setBigUint64(6, BigInt(position), true);
    v.setUint32(14, 1, true);
    v.setUint32(18, pages.length, true);
    b[26] = lacing.length;
    b.set(lacing, 27);
    let at = 27 + lacing.length, sum = 0;
    for (const p of list) { b.set(p, at); at += p.length; }
    for (const x of b) sum = (sum << 8) ^ CRC[(sum >>> 24) ^ x];
    v.setUint32(22, sum >>> 0, true);
    pages.push(b);
  };
  const letters = (text) => [...text].map((x) => x.charCodeAt(0));
  page([Uint8Array.from([...letters('OpusHead'), 1, channels, skip & 255, skip >> 8, RATE & 255, (RATE >> 8) & 255, 0, 0, 0, 0, 0])], 0, 2);
  page([Uint8Array.from([...letters('OpusTags'), 4, 0, 0, 0, ...letters('opus'), 0, 0, 0, 0])], 0, 0);
  const EACH = 40; // a packet takes at most 6 of the 255 places in a page
  for (let at = 0, position = 0; at < packets.length; at += EACH) {
    const some = packets.slice(at, at + EACH), last = at + EACH >= packets.length;
    position += some.reduce((n, p) => n + p.samples, 0);
    page(some.map((p) => p.data), last ? Math.min(position, skip + length) : position, last ? 4 : 0);
  }
  return new Blob(pages, { type: 'audio/ogg' });
}
const opusConfig = (channels, bitrate) => ({ codec: 'opus', sampleRate: RATE, numberOfChannels: channels, bitrate, bitrateMode: 'constant' });
async function opus(audio, bitrate) {
  const packets = [], channels = audio.numberOfChannels;
  let skip = 312, problem = null;
  const encoder = new AudioEncoder({
    error: (e) => { problem = e; },
    output: (chunk, about) => {
      const head = about?.decoderConfig?.description;
      if (head) { const b = ArrayBuffer.isView(head) ? new Uint8Array(head.buffer, head.byteOffset, head.byteLength) : new Uint8Array(head); if (b.length >= 12) skip = b[10] | (b[11] << 8); }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples: Math.round((chunk.duration ?? 20_000) * RATE / 1e6) });
    },
  });
  encoder.configure(opusConfig(channels, bitrate));
  // The encoder runs a little late, so some silence follows to push the end out.
  const list = tracks(audio), all = audio.length + RATE / 50;
  for (let at = 0; at < all; at += RATE) {
    const n = Math.min(RATE, all - at), data = new Float32Array(n * channels);
    list.forEach((t, i) => data.set(t.subarray(at, at + n), i * n));
    const part = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: channels, timestamp: Math.round(at / RATE * 1e6), data });
    encoder.encode(part);
    part.close();
  }
  await encoder.flush().catch((e) => { problem ??= e; });
  if (encoder.state !== 'closed') encoder.close();
  if (problem) throw problem;
  return ogg(packets, channels, skip, audio.length);
}

/**
 * Makes a file of at most `max` bytes from the chosen part. Up to ten seconds always fit without any loss, as WAV, which every
 * device plays. Longer parts are compressed, or get a lower quality on browsers that can't do that.
 */
export async function cut(buffer, part, max) {
  const length = Math.min(part.to, buffer.duration) - part.from, channels = Math.min(2, buffer.numberOfChannels);
  if (HEAD + Math.ceil(length * RATE) * channels * 2 <= max) return wav(await render(buffer, part, channels, RATE));
  const bitrate = Math.min(128 * KBIT, Math.floor(max * 8 * 0.95 / length)), few = bitrate < 48 * KBIT ? 1 : channels;
  const works = bitrate >= 12 * KBIT && globalThis.AudioEncoder && (await AudioEncoder.isConfigSupported(opusConfig(few, bitrate)).catch(() => null))?.supported;
  const file = works && await render(buffer, part, few, RATE).then((audio) => opus(audio, bitrate)).catch((e) => console.warn('Opus failed', e));
  if (file && file.size <= max) return file;
  const rate = Math.floor((max - HEAD) / 2 / length) - 1;
  if (rate < 8000) throw new Error(tr('That part is too long to fit into 2 MB. Choose a shorter one.'));
  return wav(await render(buffer, part, 1, Math.min(RATE, rate)));
}

/* ---------- choosing the part ---------- */

const BARS = 160;
function outline(buffer) {
  const data = buffer.getChannelData(0), each = data.length / BARS, skip = Math.max(1, Math.floor(each / 400));
  const tops = Array.from({ length: BARS }, (_, i) => { let top = 0; for (let at = Math.floor(i * each); at < (i + 1) * each && at < data.length; at += skip) top = Math.max(top, Math.abs(data[at])); return top; });
  const most = Math.max(...tops) || 1;
  return tops.map((top, i) => { const h = Math.max(0.02, top / most * 0.92); return `M${i + 0.5} ${-h}V${h}`; }).join('');
}
/** Keeps what someone types until they are done, because the app is drawn again whenever something happens in the call. */
function Time({ label, max, value, onDone }) {
  const [typed, setTyped] = useState(null);
  return html`<label class="field"><span>${label}</span><input type="number" min="0" max=${max} step=${STEP} value=${typed ?? value} onInput=${(e) => setTyped(e.target.value)}
    onChange=${(e) => { const x = e.target.valueAsNumber; setTyped(null); if (!Number.isNaN(x)) onDone(x); }} onBlur=${() => setTyped(null)} /></label>`;
}
/** `playing` is when the part started to play, or null. `onChange` gets a function that turns the current part into the new one. */
export function Trim({ buffer, part, onChange, playing }) {
  const shape = useMemo(() => outline(buffer), [buffer]), drag = useRef(null), end = endOf(buffer), { from, to, free } = part;
  // Moving one end past the limit pulls the other one along.
  const moveFrom = (x) => onChange((old) => {
    const at = tidy(clamp(x, 0, end - STEP)), least = Math.max(old.to, tidy(at + STEP));
    return { ...old, from: at, to: old.free ? least : Math.min(least, tidy(at + SHORT)) };
  });
  const moveTo = (x) => onChange((old) => {
    const at = tidy(clamp(x, STEP, end)), most = Math.min(old.from, tidy(at - STEP));
    return { ...old, to: at, from: old.free ? most : Math.max(most, tidy(at - SHORT)) };
  });
  const slide = (x) => onChange((old) => { const length = old.to - old.from, at = tidy(clamp(x, 0, end - length)); return { ...old, from: at, to: tidy(at + length) }; });
  const timeAt = (e) => { const box = e.currentTarget.getBoundingClientRect(); return (e.clientX - box.left) / box.width * end; };
  const press = (e) => {
    if (e.target.tagName === 'INPUT' || e.button) return;
    const at = timeAt(e), inside = at >= from && at <= to;
    drag.current = inside ? at - from : (to - from) / 2;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!inside) slide(at - drag.current);
  };
  const left = `${from / end * 100}%`, right = `${(1 - to / end) * 100}%`, words = (x) => tr`${seconds(x)} s`;
  const handle = (label, value, move, front) => html`<input type="range" min="0" max=${end} step=${STEP} value=${value} aria-label=${label} aria-valuetext=${words(value)} style=${{ zIndex: front ? 2 : 1 }}
    onInput=${(e) => { move(Number(e.target.value)); }} />`;
  return html`<div class="trim">
    <div class="wave" onPointerDown=${press} onPointerMove=${(e) => { if (drag.current !== null) slide(timeAt(e) - drag.current); }} onPointerUp=${() => { drag.current = null; }} onPointerCancel=${() => { drag.current = null; }}>
      <svg viewBox=${`0 -1 ${BARS} 2`} preserveAspectRatio="none" aria-hidden="true"><path d=${shape} /></svg>
      <i class="cut" style=${{ left: 0, width: left }} /><i class="cut" style=${{ right: 0, width: right }} />
      ${playing && html`<i class="playhead" key=${playing} style=${{ '--from': left, '--to': `${to / end * 100}%`, animationDuration: `${to - from}s` }} />`}
      ${handle(tr('Start of the part'), from, moveFrom, from > end / 2)}${handle(tr('End of the part'), to, moveTo, from <= end / 2)}
    </div>
    <div class="trim-times">
      <${Time} label="Start (seconds)" max=${end} value=${from} onDone=${moveFrom} /><${Time} label="End (seconds)" max=${end} value=${to} onDone=${moveTo} />
      <p aria-live="polite"><b>${seconds(to - from)} s</b> <span class="muted">of ${seconds(end)} s</span></p>
    </div>
    ${end > SHORT && html`<label class="trim-free"><input type="checkbox" checked=${free} onChange=${(e) => { const on = e.target.checked; onChange((old) => ({ ...old, free: on, to: on ? old.to : Math.min(old.to, tidy(old.from + SHORT)) })); }} /><span>Allow more than 10 seconds</span></label>`}
  </div>`;
}
