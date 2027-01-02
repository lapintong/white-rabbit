// The picture above the channel list. A community has one, the server has one, and each person can have one of their own.
// The community's comes first, then the server's, then the person's, and without any of them the scene of their look.
// A picture is shown through a window of 320 × 112. `at` is only set for moving pictures, which can't be cut without stopping them:
// [x and y in percent, zoom] say what is seen of them. All others are cut and made small on this device.
import { tr } from './i18n.js';
import { attempt, desktop, guild, prefs, state, toast, update, upload } from './store.js';
import { Dialog, Field, Form, closeModal, html, openModal, percent, pickFile, useEffect, useRef, useState } from './ui.js';
import { Scene } from './art.js';

const WIDTH = 960, HEIGHT = 336, MB = 1048576;

/* ---------- a person's own pictures ---------- */

/** The place in the browser for pictures that stay on this device: this one, and the backgrounds of the look. */
export const store = (mode, fn) => new Promise((resolve, reject) => {
  const open = indexedDB.open('look', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('files');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const r = fn(open.result.transaction('files', mode).objectStore('files'));
    r.onsuccess = () => { open.result.close(); resolve(r.result); };
    r.onerror = () => { open.result.close(); reject(r.error); };
  };
});
const kindOf = (b) => (b[0] === 0x47 ? 'image/gif' : b[0] === 0x89 ? 'image/png' : b[0] === 0x52 ? 'image/webp' : 'image/jpeg');
/** In the desktop app every server has a storage of its own, so there the app itself keeps them, for all servers. */
export async function ownPicture(id) {
  if (!desktop?.picture) return (await store('readonly', (s) => s.get(id))) ?? null;
  const bytes = await desktop.picture(id);
  return bytes ? new Blob([bytes], { type: kindOf(bytes) }) : null;
}
/** Keeps a picture on this device. Resolves to what a look remembers of it. */
export async function keepPicture(blob, at) {
  const id = `above-${crypto.randomUUID()}`;
  if (desktop?.picture) await desktop.picture(id, new Uint8Array(await blob.arrayBuffer()));
  else await store('readwrite', (s) => s.put(blob, id));
  return { id, at };
}
/** Pictures that no look uses any more go at the next start, so that Undo can bring them back until then. */
export async function sweepPictures() {
  if (desktop?.picture) return; // the app does it
  const used = new Set([prefs.look, ...prefs.looks].map((l) => l.picture?.id));
  for (const id of await store('readonly', (s) => s.getAllKeys())) if (String(id).startsWith('above-') && !used.has(id)) await store('readwrite', (s) => s.delete(id));
}
const addresses = new Map(); // id → address, or null while it is read or when it isn't on this device
function addressOf(id) {
  if (id && !addresses.has(id)) {
    addresses.set(id, undefined);
    ownPicture(id).catch(() => null).then((blob) => { addresses.set(id, blob ? URL.createObjectURL(blob) : null); update(); });
  }
  return addresses.get(id);
}

/* ---------- showing it ---------- */

const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Moving pictures stand still for people who asked their device for less motion. */
export function Framed({ src, at }) {
  const canvas = useRef(), still = !!at && calm.matches, [x, y, zoom] = at ?? [50, 50, 1];
  useEffect(() => {
    if (!still) return;
    const img = new Image();
    img.onload = () => { const c = canvas.current; if (!c) return; c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); };
    img.src = src;
  }, [src, still]);
  const style = { objectPosition: `${x}% ${y}%`, transformOrigin: `${x}% ${y}%`, transform: `scale(${zoom})` };
  return html`<div class="framed">${still ? html`<canvas ref=${canvas} style=${style}></canvas>` : html`<img src=${src} alt="" draggable=${false} style=${style} />`}</div>`;
}
/** The picture that stands before a person's own one here, if there is one, and whose it is. */
export function picked() {
  const g = guild(), p = g?.banner ?? state.config.banner;
  return p ? { ...p, whose: g?.banner ? 'community' : 'server' } : null;
}
export function Above() {
  const p = picked(), own = prefs.look.picture, mine = !p && own ? addressOf(own.id) : null;
  if (p || mine) return html`<div class="banner"><${Framed} key=${p?.id ?? own.id} src=${p ? `/files/${p.id}` : mine} at=${(p ?? own).at} /></div>`;
  if (own && !p && mine === undefined) return html`<div class="banner"></div>`; // it is being read
  return prefs.look.banner !== 'off' && html`<div class="banner"><${Scene} kind=${prefs.look.banner} /></div>`;
}
/** The person's own one in the look editor. */
export const OwnPicture = ({ picture }) => { const src = addressOf(picture.id); return src && html`<div class="above-now"><${Framed} src=${src} at=${picture.at} /></div>`; };

/* ---------- choosing one ---------- */

/** `use` gets the picture, made small, and `at`. */
export async function choosePicture(use) {
  const file = await pickFile('image/png,image/jpeg,image/gif,image/webp');
  if (!file) return;
  const moving = file.type === 'image/gif';
  if (moving && file.size > 5 * MB) return toast(tr('Choose a moving picture up to 5 MB.'), true);
  if (file.size > 20 * MB) return toast(tr('Choose a picture under 20 MB.'), true);
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return toast(tr("This device can't show that picture."), true);
  openModal(AdjustDialog, { file, picture, moving, use });
}
function AdjustDialog({ file, picture, moving, use }) {
  const { width: w, height: h } = picture, [zoom, setZoom] = useState(1), [at, setAt] = useState({ x: 50, y: 50 }), box = useRef(), held = useRef(null), [src] = useState(() => URL.createObjectURL(file));
  useEffect(() => () => URL.revokeObjectURL(src), []);
  const within = (v) => Math.max(0, Math.min(100, v));
  /** How far a side of the picture reaches beyond the window, in the window's own size. */
  const spare = () => { const cover = Math.max(WIDTH / w, HEIGHT / h) * zoom; return [w * cover - WIDTH, h * cover - HEIGHT]; };
  const move = (dx, dy) => { const [sx, sy] = spare(); setAt((p) => ({ x: sx > 1 ? within(p.x - (dx / sx) * 100) : p.x, y: sy > 1 ? within(p.y - (dy / sy) * 100) : p.y })); };
  const drag = (e) => { if (!held.current) return; const scale = WIDTH / box.current.clientWidth; move((e.clientX - held.current.x) * scale, (e.clientY - held.current.y) * scale); held.current = { x: e.clientX, y: e.clientY }; };
  const key = (e) => { const d = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key]; if (d) { e.preventDefault(); move(...d); } };
  const save = async () => {
    if (moving) await use(file, [at.x, at.y, zoom].map((v) => Math.round(v * 100) / 100));
    else {
      const c = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT }), g = c.getContext('2d'), cover = Math.max(WIDTH / w, HEIGHT / h) * zoom, [sx, sy] = spare();
      g.imageSmoothingQuality = 'high';
      g.drawImage(picture, (-sx * at.x) / 100, (-sy * at.y) / 100, w * cover, h * cover);
      await use(await new Promise((r) => c.toBlob(r, 'image/webp', 0.9)), null);
    }
    closeModal();
  };
  return html`<${Dialog} title="Adjust the picture"><p>Drag the picture to move it. The dark edges are cut off when the channel list is narrow.</p>
    <${Form} action="Use this picture" onSubmit=${save}>
      <div class="above-cut" ref=${box} tabindex="0" role="img" aria-label="The picture. The arrow keys move it." onKeyDown=${key}
        onPointerDown=${(e) => { held.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove=${drag} onPointerUp=${() => (held.current = null)} onPointerCancel=${() => (held.current = null)}>
        <${Framed} src=${src} at=${[at.x, at.y, zoom]} /></div>
      <${Field} label="Size"><input type="range" min="1" max="8" step="0.01" value=${zoom} aria-valuetext=${percent(zoom)} onInput=${(e) => setZoom(Number(e.target.value))} /><//><//><//>`;
}
/** Sends a picture to the server. Resolves to what the server wants to know of it. */
export const sendPicture = async (blob, at) => ({ file: (await upload(new File([blob], 'picture', { type: blob.type }))).id, at });
/** The picture of a community or of the server in its settings. `put` gets the new one, or null. */
export const AboveField = ({ now, put, children }) => html`<h3>Picture above the channels</h3>${now && html`<div class="above-now"><${Framed} key=${now.id} src=${`/files/${now.id}`} at=${now.at} /></div>`}
  <div class="image-row"><button type="button" class="btn quiet" onClick=${() => choosePicture(async (blob, at) => put(await sendPicture(blob, at)))}>${now ? tr('Change picture') : tr('Choose a picture')}</button>${now && html`<button type="button" class="btn quiet" onClick=${() => attempt(put(null))}>Remove</button>`}</div>
  <p class="muted">${children} ${tr('PNG, JPEG or WebP up to 20 MB, moving GIFs up to 5 MB.')}</p>`;
