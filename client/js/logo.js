// Choosing the logo of a server or a community: a square cut from a picture, made small on this device.
import { tr } from './i18n.js';
import { attempt, toast, upload } from './store.js';
import { Dialog, Field, Form, closeModal, html, openModal, percent, pickFile, useEffect, useRef, useState } from './ui.js';

const SIZE = 256;
/** `use` gets the uploaded picture. Moving pictures stay as they are, because a canvas would stop them. */
export async function pickLogo(use) {
  const file = await pickFile('image/png,image/jpeg,image/gif,image/webp');
  if (!file) return;
  if (file.type === 'image/gif') return attempt(upload(file).then((r) => use(r.id)));
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return toast(tr("This device can't show that picture."), true);
  openModal(LogoDialog, { picture, use });
}
function LogoDialog({ picture, use }) {
  const { width: w, height: h } = picture, fit = SIZE / Math.max(w, h), fill = Math.max(w, h) / Math.min(w, h), most = Math.max(4, fill * 2);
  const [zoom, setZoom] = useState(fill), [at, setAt] = useState({ x: 0, y: 0 }), canvas = useRef(), held = useRef(null);
  const room = (side) => Math.max(0, (side * fit * zoom - SIZE) / 2), within = (v, side) => Math.max(-room(side), Math.min(room(side), v));
  const x = within(at.x, w), y = within(at.y, h), move = (dx, dy) => setAt({ x: within(x + dx, w), y: within(y + dy, h) });
  useEffect(() => {
    const c = canvas.current.getContext('2d'), dw = w * fit * zoom, dh = h * fit * zoom;
    c.imageSmoothingQuality = 'high';
    c.clearRect(0, 0, SIZE, SIZE);
    c.drawImage(picture, (SIZE - dw) / 2 + x, (SIZE - dh) / 2 + y, dw, dh);
  }, [zoom, x, y]);
  const drag = (e) => { if (!held.current) return; const scale = SIZE / canvas.current.clientWidth; move((e.clientX - held.current.x) * scale, (e.clientY - held.current.y) * scale); held.current = { x: e.clientX, y: e.clientY }; };
  const key = (e) => { const d = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key]; if (d) { e.preventDefault(); move(...d); } };
  return html`<${Dialog} title="Adjust the logo"><p>Drag the picture to move it.</p>
    <${Form} action="Use this logo" onSubmit=${async () => { const blob = await new Promise((r) => canvas.current.toBlob(r, 'image/png')); await use((await upload(new File([blob], 'logo.png', { type: 'image/png' }))).id); closeModal(); }}>
      <canvas class="logo-cut" ref=${canvas} width=${SIZE} height=${SIZE} tabindex="0" role="img" aria-label="The logo. The arrow keys move the picture." onKeyDown=${key}
        onPointerDown=${(e) => { held.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove=${drag} onPointerUp=${() => (held.current = null)} onPointerCancel=${() => (held.current = null)}></canvas>
      <${Field} label="Size"><input type="range" min="1" max=${most} step="0.01" value=${zoom} aria-valuetext=${percent(zoom)} onInput=${(e) => setZoom(Number(e.target.value))} /><//><//><//>`;
}
