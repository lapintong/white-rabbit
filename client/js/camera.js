// Camera options: which camera, its quality, a preview, and the background. Used in the settings and before turning the camera on.
import { tr } from './i18n.js';
import { on, prefs, server, setPrefs, state, toast } from './store.js';
import { Dialog, Field, Form, Icon, IconButton, Toggle, closeModal, confirm, html, openModal, pickFile, useEffect, useRef, useState } from './ui.js';
import { openCam } from './webcam.js';
import { EDGE } from './outline.js';
import { call, changeCam, toggleCam } from './voice.js';

const THEMES = [
  ['Video games', [['arcade', 'Arcade'], ['pixel-world', 'Pixel world'], ['game-room', 'Game room'], ['castle', 'Dragon castle'], ['dungeon', 'Dungeon'], ['race-night', 'Race night']]],
  ['Inspired by games you know', [['hell-gate', 'Burning gate', 'Diablo IV'], ['docking-bay', 'Docking bay', 'Elite Dangerous'], ['above-clouds', 'Above the clouds', 'DCS World'], ['neon-coast', 'Neon coast', 'Grand Theft Auto VI']]],
  ['Space and nature', [['nebula', 'Nebula'], ['mountain-lake', 'Mountain lake'], ['forest', 'Forest'], ['reef', 'Reef']]],
  ['Rooms', [['burrow', 'Rabbit burrow'], ['library', 'Library'], ['city-loft', 'City loft'], ['sunny-room', 'Sunny room']]],
];
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'], MOST = 20, LARGEST = 25;

/* ---------- a person's own backgrounds ---------- */

// Kept in the browser's own storage on this device. They aren't uploaded: the others only see the finished picture.
const store = (mode, fn) => new Promise((resolve, reject) => {
  const open = indexedDB.open('camera', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('files');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const t = open.result.transaction('files', mode), r = fn(t.objectStore('files'));
    t.oncomplete = () => { open.result.close(); resolve(r.result); };
    t.onabort = () => { open.result.close(); reject(t.error); };
  };
});
const urls = new Map(); // id -> { file, url }
async function ownFile(id) {
  if (!urls.has(id)) {
    const file = await store('readonly', (s) => s.get(id));
    if (!file) throw new Error(tr('This background is no longer on this device. Choose another one.'));
    urls.set(id, { file, url: URL.createObjectURL(file) });
  }
  return urls.get(id);
}
async function addOwn() {
  const file = await pickFile(TYPES.join(','));
  if (!file) return;
  if (!TYPES.includes(file.type)) throw new Error(tr('Choose a PNG, JPEG, WebP or GIF picture, or an MP4 or WebM video.'));
  if (file.size > LARGEST * 1048576) throw new Error(tr`Choose a file under ${LARGEST} MB.`);
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith('video/')) {
      const video = Object.assign(document.createElement('video'), { muted: true, src: url });
      await new Promise((ok, bad) => { video.onloadeddata = ok; video.onerror = bad; });
    } else (await createImageBitmap(file)).close();
  } catch { URL.revokeObjectURL(url); throw new Error(tr("This device can't show that file.")); }
  const own = { id: `own-${crypto.randomUUID()}`, name: file.name.replace(/\.\w+$/, '').slice(0, 40) || tr('My background'), type: file.type, zoom: 1, x: 0, y: 0 };
  await store('readwrite', (s) => s.put(file, own.id));
  urls.set(own.id, { file, url });
  setPrefs({ camOwn: [...prefs.camOwn, own] });
  return own;
}
async function dropOwn(id) {
  setPrefs({ camOwn: prefs.camOwn.filter((o) => o.id !== id) });
  await store('readwrite', (s) => s.delete(id));
  if (urls.has(id)) URL.revokeObjectURL(urls.get(id).url);
  urls.delete(id);
}

/* ---------- what the camera gets ---------- */

const current = () => ({ ...prefs.cam, camera: prefs.camera, own: prefs.camOwn });
/** The chosen quality, cut down to what the SuperAdmin allows for video. */
const allowed = ({ height, fps }) => ({ height: Math.min(height, state.config.streamHeight), fps: Math.min(fps, state.config.streamFps || fps) });
/** Turns the saved choice into what webcam.js needs. Fails when the background is gone, so that the room isn't shown instead. */
async function wanted(choice = current()) {
  const { background: id, camera } = choice, own = choice.own.find((o) => o.id === id);
  if (id.startsWith('own-') && !own) throw new Error(tr('This background is no longer on this device. Choose another one.'));
  const background = own ? { ...own, ...(await ownFile(id)) } : { id, ...(!['none', 'blur', 'strong'].includes(id) && { url: `/backgrounds/${id}.svg` }) };
  return { camera, ...allowed(choice), edge: choice.edge, background };
}
export const startCam = async () => openCam(await wanted());

/** The camera button. The preview comes first, unless the person turned it off. */
export const camButton = () => (call.cam || !prefs.cam.preview ? toggleCam(startCam) : openModal(CameraDialog));
on('call.video', camButton);

/* ---------- preview ---------- */

export function CamVideo({ stream, mirror }) {
  const ref = useRef();
  useEffect(() => { ref.current.srcObject = stream; }, [stream]);
  return html`<video ref=${ref} class=${mirror ? 'mirror' : ''} autoplay playsinline muted></video>`;
}
/** Runs a camera of its own that follows the choices on screen. The call sees nothing of it. */
function usePreview(choice, running) {
  const [now, setNow] = useState({ cam: null, busy: false, problem: '' }), kept = useRef({ cam: null, turn: 0, busy: false, problem: '' }).current;
  const show = (next) => { Object.assign(kept, { busy: next.busy, problem: next.problem }); setNow(next); };
  const stop = () => { kept.turn++; kept.cam?.stop(); kept.cam = null; };
  useEffect(() => stop, []);
  const key = JSON.stringify([running, choice.camera, choice.height, choice.fps, choice.edge, choice.background, choice.own.find((o) => o.id === choice.background)]);
  useEffect(() => {
    if (!running) { stop(); return show({ cam: null, busy: false, problem: '' }); }
    const turn = ++kept.turn, late = () => turn !== kept.turn;
    show({ cam: kept.cam, busy: true, problem: '' });
    const wait = setTimeout(async () => { // dragging a slider shouldn't restart anything on the way
      try {
        const want = await wanted(choice);
        if (late()) return;
        if (kept.cam) await kept.cam.change(want);
        else {
          const cam = await openCam(want);
          if (late()) return cam.stop();
          kept.cam = cam;
          cam.onEnd = () => { stop(); show({ cam: null, busy: false, problem: tr('The camera was disconnected.') }); };
          cam.onProblem = (e) => { stop(); show({ cam: null, busy: false, problem: e.message }); };
        }
        if (!late()) show({ cam: kept.cam, busy: false, problem: '' });
      } catch (e) {
        if (late()) return;
        stop();
        show({ cam: null, busy: false, problem: e.name === 'NotAllowedError' ? tr('The camera is blocked. Allow it in the site settings.') : e.name === 'NotFoundError' ? tr('No camera was found.') : e.name === 'NotReadableError' ? tr('Another program is using the camera.') : e.message });
      }
    }, 60);
    return () => clearTimeout(wait);
  }, [key]);
  /** Hands the camera over once it shows what was chosen. */
  const take = async () => {
    while (kept.busy) await new Promise((r) => setTimeout(r, 50));
    const { cam } = kept;
    if (!cam) throw new Error(kept.problem || tr('The camera is off.'));
    kept.cam = null;
    kept.turn++;
    return cam;
  };
  return { ...now, take };
}

/* ---------- the choices ---------- */

const SIZES = { 480: '480p, saves data', 720: '720p', 1080: '1080p' }, RATES = { 15: '15 per second', 30: '30 per second', 60: '60 per second' };
function Tile({ id, name, hint, chosen, onPick, children, remove }) {
  return html`<li><label class="back"><input type="radio" name="background" checked=${chosen} onChange=${onPick} /><span class="back-face">${children}</span><b>${name}</b>${hint && html`<small>${hint}</small>`}</label>${remove && html`<${IconButton} icon="trash" size=${15} label=${tr`Delete ${name}`} onClick=${remove} />`}</li>`;
}
function OwnFace({ own }) {
  const [url, setUrl] = useState();
  useEffect(() => { ownFile(own.id).then((f) => setUrl(f.url), () => {}); }, []);
  if (!url) return html`<${Icon} name="image" />`;
  return own.type.startsWith('video/') ? html`<video src=${url} muted preload="metadata"></video>` : html`<img src=${url} alt="" />`;
}
function Backgrounds({ choice, put }) {
  const pick = (id) => put({ background: id }), own = choice.own.find((o) => o.id === choice.background), [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try { const o = await addOwn(); if (o) put({ own: [...choice.own, o], background: o.id }); } catch (e) { toast(e.message, true); } finally { setBusy(false); }
  };
  const remove = (o) => confirm({ title: tr`Delete ${o.name}?`, text: tr('It is removed from this device.'), action: tr('Delete'), onYes: () => { dropOwn(o.id).catch((e) => toast(e.message, true)); put({ own: choice.own.filter((x) => x.id !== o.id) }); } });
  const adjust = (key, label, min, max) => html`<label class="setting"><span>${label}</span><input type="range" min=${min} max=${max} step="0.02" value=${own[key]} onInput=${(e) => put({ own: choice.own.map((o) => (o === own ? { ...o, [key]: Number(e.target.value) } : o)) })} /></label>`;
  const tile = (id, name, face, hint) => html`<${Tile} key=${id} name=${name} hint=${hint} chosen=${choice.background === id} onPick=${() => pick(id)}>${face}<//>`;
  const edge = choice.edge ?? EDGE, outline = html`<div class="outline"><label class="setting"><span>Edge around you</span><input type="range" min="0" max="1" step="0.05" value=${edge} aria-describedby="edge-ends" onInput=${(e) => put({ edge: Number(e.target.value) })} /></label>
    <p id="edge-ends" class="ends"><small>Hide more of the room</small><small>Keep more of me</small></p>
    <p class="callout">Further right, parts of your room can show.</p>
    <p><small>Chairs are hidden as well as your device can tell them from you. A dark chair behind dark clothes may still show.</small></p></div>`;
  return html`<h3>Background</h3>
    <ul class="backs">${tile('none', tr('None'), html`<${Icon} name="x" size=${26} />`)}${tile('blur', tr('Blur'), html`<i class="blurry"></i>`)}${tile('strong', tr('Strong blur'), html`<i class="blurry strong"></i>`)}
      ${choice.own.map((o) => html`<${Tile} key=${o.id} name=${o.name} chosen=${choice.background === o.id} onPick=${() => pick(o.id)} remove=${choice.background !== o.id && prefs.cam.background !== o.id && (() => remove(o))}><${OwnFace} own=${o} /><//>`)}
      ${choice.own.length < MOST && html`<li key="add"><button type="button" class="back add" disabled=${busy} onClick=${add}><span class="back-face"><${Icon} name="plus" size=${26} /></span><b>${busy ? tr('Adding…') : tr('Add your own')}</b></button></li>`}</ul>
    ${own && html`<div class="adjust" role="group" aria-label="Position of your background">${adjust('zoom', tr('Zoom'), 1, 4)}${adjust('x', tr('Left or right'), -1, 1)}${adjust('y', tr('Up or down'), -1, 1)}</div>`}
    ${choice.background !== 'none' && outline}
    <p><small>Your own can be a picture, a GIF or a video of up to ${LARGEST} MB. It stays on this device${server !== location.origin ? tr(', for this server') : ''}. The background is replaced on your device too, so your room never leaves it.</small></p>
    ${THEMES.map(([theme, scenes]) => html`<h4>${tr(theme)}</h4><ul class="backs">${scenes.map(([id, name, game]) => tile(id, tr(name), html`<img src=${`/backgrounds/${id}.svg`} alt="" loading="lazy" />`, game && tr`Inspired by ${game}`))}</ul>`)}
    <p><small>Drawn by White Rabbit. Not made or approved by the makers of these games, who own their names.</small></p>`;
}
function useCameras(again) {
  const [list, setList] = useState([]);
  useEffect(() => {
    const read = () => navigator.mediaDevices?.enumerateDevices().then((l) => setList(l.filter((d) => d.kind === 'videoinput' && d.deviceId)));
    read();
    navigator.mediaDevices?.addEventListener('devicechange', read);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', read);
  }, [again]);
  return list;
}
const Preview = ({ choice, view }) => html`<div class="cam-view" aria-busy=${view.busy}>${view.cam ? html`<${CamVideo} stream=${view.cam.stream} mirror=${choice.mirror} />` : html`<p role="status">${view.problem || (view.busy ? tr('Starting the camera…') : tr('Your camera is off.'))}</p>`}${view.cam && view.busy && html`<span class="busy" role="status">Preparing…</span>`}</div>`;
function Choices({ choice, put, view }) {
  const cameras = useCameras(!!view.cam), { streamHeight: top, streamFps: rate } = state.config, now = allowed(choice);
  return html`<${Field} label="Camera"><select value=${choice.camera} onChange=${(e) => put({ camera: e.target.value })}><option value="">System default</option>${cameras.map((d, i) => html`<option value=${d.deviceId}>${d.label || tr`Camera ${i + 1}`}</option>`)}</select><//>
    <div class="two"><${Field} label="Quality"><select value=${now.height} onChange=${(e) => put({ height: Number(e.target.value) })}>${Object.entries(SIZES).filter(([v]) => v <= top).map(([v, l]) => html`<option value=${v}>${tr(l)}</option>`)}</select><//>
      <${Field} label="Frames" hint=${choice.fps > 30 && choice.background !== 'none' && tr('With a background, up to 30.')}><select value=${now.fps} onChange=${(e) => put({ fps: Number(e.target.value) })}>${Object.entries(RATES).filter(([v]) => !rate || v <= rate).map(([v, l]) => html`<option value=${v}>${tr(l)}</option>`)}</select><//></div>
    <${Toggle} label="Mirror my own picture" hint="Only for you. The others always see you the right way round." checked=${choice.mirror} onChange=${(mirror) => put({ mirror })} />
    <${Toggle} label="Always show a preview first" hint="Before your camera turns on in a call." checked=${choice.preview} onChange=${(preview) => put({ preview })} />`;
}
const keep = ({ own, camera, ...cam }) => setPrefs({ cam, camera, camOwn: prefs.camOwn.map((o) => own.find((x) => x.id === o.id) ?? o) });

/** Opens before the camera turns on, and from the arrow beside the camera button. */
export function CameraDialog() {
  const [choice, setChoice] = useState(current), put = (patch) => setChoice((c) => ({ ...c, ...patch })), view = usePreview(choice, true), live = !!call.cam, here = useRef(call.channelId).current;
  const gone = call.channelId !== here || !state.config.camera;
  useEffect(() => { if (gone) closeModal(); }, [gone]);
  const submit = async () => {
    const cam = await view.take();
    keep(choice);
    if (!call.cam) { if (!(await toggleCam(async () => cam))) cam.stop(); } else { cam.stop(); await changeCam(await wanted()); }
    closeModal();
  };
  return html`<${Dialog} title=${live ? tr('Camera and background') : tr('Turn on your camera')} wide><${Form} action=${live ? tr('Apply') : tr('Turn on camera')} onSubmit=${submit}>
    <div class="cam"><div class="cam-side"><${Preview} choice=${choice} view=${view} />${live && html`<p><small>The others see the change when you press Apply.</small></p>`}<${Choices} choice=${choice} put=${put} view=${view} /></div>
    <div class="cam-backs"><${Backgrounds} choice=${choice} put=${put} /></div></div><//><//>`;
}
/** The section in the settings. The camera only runs while its test is on and the section is in view. */
export function VideoTab() {
  const [choice, setChoice] = useState(current), [testing, setTesting] = useState(false), ref = useRef(), view = usePreview(choice, testing);
  const put = (patch) => { ref.current.closest('form').dataset.unsaved = ''; setChoice((c) => ({ ...c, ...patch })); };
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => { if (!e.isIntersecting) setTesting(false); });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  const save = async () => { keep(choice); if (call.cam) await changeCam(await wanted()); };
  return html`<${Form} save onSubmit=${save}><div ref=${ref} class="cam-tab">
    ${!window.isSecureContext && html`<p class="error">Browsers only allow microphones and cameras on https:// addresses or localhost. The README explains how to turn on HTTPS.</p>`}
    <${Preview} choice=${choice} view=${view} /><button type="button" class="btn quiet" onClick=${() => setTesting(!testing)}><${Icon} name=${testing ? 'camoff' : 'cam'} size=${18} /> ${testing ? tr('Stop the test') : tr('Test my camera')}</button>
    <${Choices} choice=${choice} put=${put} view=${view} /><${Backgrounds} choice=${choice} put=${put} /></div><//>`;
}
