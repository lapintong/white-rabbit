// Small shared pieces: avatars, icons, dialogs, menus, form fields.
import { decimal, language, locale, localize, tr } from './i18n.js';
import { html as build, h, useEffect, useLayoutEffect, useMemo, useRef, useState } from '../vendor/preact.js';
import icons from '../vendor/icons.js';
export { icons };
import { attempt, desktop, prefs, server, set, state, toast, update, upload } from './store.js';
import { Rabbit } from './art.js';

export { h, useEffect, useLayoutEffect, useMemo, useRef, useState };

/** Every text written in a template is shown in the person's language. */
export const html = (strings, ...values) => build(...localize(strings, values));

export const Icon = ({ name, size = 20 }) =>
  h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true },
    icons[name].map(([tag, attrs]) => h(tag, attrs)));

export const IconButton = ({ icon, label, onClick, on, danger, size, disabled }) =>
  html`<button type="button" class=${`icon-btn ${on ? 'on' : ''} ${danger ? 'danger' : ''}`} title=${label} aria-label=${label} aria-pressed=${on} disabled=${disabled} onClick=${onClick}><${Icon} name=${icon} size=${size} /></button>`;

/** A phone, or a window as narrow as one. */
const narrow = matchMedia('(max-width: 760px)');
narrow.addEventListener('change', () => update());
export const onPhone = () => narrow.matches;
/** Buttons of a page's top bar: { icon, label, onClick, on }. On a phone they wait behind one button, so that the name of the page has room. */
export function Extras({ items }) {
  const list = items.filter(Boolean);
  if (!narrow.matches || list.length < 2) return list.map((i) => html`<${IconButton} key=${i.icon} ...${i} />`);
  return html`<${IconButton} icon="more" label="More" on=${list.some((i) => i.on)} onClick=${(e) => openMenu(e, list.map(({ icon, label, onClick }) => [label, onClick, { icon }]))} />`;
}

const hue = (id) => (Number(id.slice(-6)) * 47) % 360;
export const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();

/** People whom only a list of the server's staff shows, so that their menu knows who they are. */
export const shownPeople = new Map();
/** `data-user` opens that person's menu on a right click, wherever it stands. See members.js. */
export function Avatar({ user, size = 40, status = false }) {
  const u = state.users.get(user.id) ?? user;
  if (u === user) shownPeople.set(u.id, u);
  return html`<span class="avatar" data-user=${u.id} style=${{ '--size': `${size}px`, '--hue': hue(u.id) }}>
    ${u.avatar ? html`<img src=${`/files/${u.avatar}`} alt="" loading="lazy" />` : prefs.look.faces === 'rabbits' ? html`<${Rabbit} hue=${hue(u.id)} />` : html`<span class="initials">${initials(u.displayName)}</span>`}
    ${status && html`<i class=${`dot ${u.status}`} title=${tr(STATUS_LABEL[u.status])}></i>`}
  </span>`;
}
export const STATUS_LABEL = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible', offline: 'Offline' };

/* ---------- dialogs ---------- */

export const openModal = (Component, props = {}) => set({ modals: [...state.modals, { Component, props, key: Math.random() }], menu: null });
export const closeModal = () => set({ modals: state.modals.slice(0, -1) });

export function Dialog({ title, children, wide, huge, bare, cls = '' }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog ref=${ref} class=${`${wide ? 'wide' : ''} ${huge ? 'huge' : ''} ${bare ? 'bare' : ''} ${cls}`} aria-label=${title}
    onCancel=${(e) => { if (e.target === ref.current) { e.preventDefault(); closeModal(); } }}
    onMouseDown=${(e) => e.target === ref.current && closeModal()}>
    <div class="dialog-body">
      ${!bare && html`<header><h2>${title}</h2><${IconButton} icon="x" label="Close" onClick=${closeModal} /></header>`}
      ${children}
    </div>
  </dialog>`;
}
/** Says at the top of a page what it covers. The two never mix: a community has the highlight color, the server its own. */
export const Scope = ({ g, title, children }) => html`<div class=${`scope ${g ? '' : 'of-server'}`}><span class="scope-mark">${g ? (g.icon ? html`<img src=${`/files/${g.icon}`} alt="" />` : initials(g.name)) : html`<${Icon} name="shield" size=${20} />`}</span><div><b>${title ?? g?.name ?? state.config.name}</b><small>${children}</small></div></div>`;
/** Says whether what follows belongs to the server or to one community. Used wherever roles and permissions of both stand together. */
export const KindHead = ({ server, title, name }) => html`<span class=${`kind ${server ? 'of-server' : ''}`}><${Icon} name=${server ? 'shield' : 'users'} size=${16} /><span>${title}<small>${name}</small></span></span>`;
export const Modals = () => state.modals.map(({ Component, props, key }) => h(Component, { ...props, key }));

function ConfirmDialog({ title, text, action, onYes }) {
  return html`<${Dialog} title=${title}><p>${text}</p>
    <footer><button type="button" class="btn quiet" onClick=${closeModal}>Cancel</button>
    <button type="button" class="btn danger" onClick=${() => { closeModal(); onYes(); }}>${action}</button></footer><//>`;
}
export const confirm = (props) => openModal(ConfirmDialog, props);

/** A form that disables itself while saving and shows a failure next to its button. */
/** With `save`, the form has no button of its own: the Save button of the settings sends it. */
export function Form({ onSubmit, action, children, quiet, danger, save }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), ref = useRef();
  const submit = async (e) => {
    e?.preventDefault();
    if (busy) return false;
    const el = ref.current;
    setBusy(true); setError('');
    try { await onSubmit(new FormData(el), el); delete el.dataset.unsaved; return true; } catch (x) { setError(x.message); return false; } finally { setBusy(false); }
  };
  useEffect(() => { if (save) ref.current.save = submit; });
  return html`<form ref=${ref} onSubmit=${submit} onInput=${save && (() => (ref.current.dataset.unsaved = ''))}>${children}
    ${error && html`<p class="error" role="alert">${error}</p>`}
    ${!save && html`<footer>${quiet}<button class=${`btn ${danger ? 'danger' : ''}`} disabled=${busy}>${busy ? tr('Working…') : action}</button></footer>`}</form>`;
}
export const percent = (v) => (Math.round(v * 100) / 100).toLocaleString(language(), { style: 'percent' });
export const Field = ({ label, hint, children, ...input }) => html`<label class="field"><span>${label}</span>${children ?? html`<input ...${input} />`}${hint && html`<small>${hint}</small>`}</label>`;
export const Toggle = ({ label, hint, checked, onChange, disabled }) => html`<label class="toggle"><span>${label}${hint && html`<small>${hint}</small>`}</span>
  <input type="checkbox" role="switch" checked=${checked} disabled=${disabled} onChange=${(e) => onChange(e.target.checked)} /></label>`;

export function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple });
    input.onchange = () => resolve(multiple ? [...input.files] : input.files[0]);
    input.click();
  });
}
export async function pickImage() {
  const file = await pickFile('image/png,image/jpeg,image/gif,image/webp');
  return file && (await attempt(upload(file)))?.id;
}

/** A notification of the system, if this person allowed them. */
export function notify(heading, body, tag, open) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(heading, { body, tag, icon: '/icon.svg', silent: state.quiet });
    n.onclick = () => { window.focus(); desktop?.open(server); open(); n.close(); };
  } catch { /* phones only allow these from a service worker */ }
}

/* ---------- menus ---------- */

/** An item is null for a divider, or one of these. Other falsy entries are skipped.
 *    [label, onClick, { icon, danger, side, disabled, title, check, radio, keep }]   `check` draws a tick or its empty place, `keep` leaves the menu open
 *    [label, () => items, { sub: true, icon, danger }]                       opens another list beside it
 *    { Piece, ...props }                                                     anything else, such as a slider or a box to write in
 *  A function instead of the list is asked again each time the app redraws, so that ticks follow what they stand for. */
export function openMenu(e, items) {
  e.preventDefault();
  e.stopPropagation();
  const r = (e.currentTarget.getBoundingClientRect ? e.currentTarget : e.target).getBoundingClientRect();
  const pointer = e.type === 'contextmenu' && e.clientX;
  set({ menu: { x: pointer ? e.clientX : r.left, y: pointer ? e.clientY : r.bottom + 4, items, from: document.activeElement } });
}
const closeMenu = (back) => { if (back) state.menu?.from?.focus?.(); set({ menu: null }); };
function MenuLayer({ children }) {
  const ref = useRef();
  useLayoutEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog class="menu-layer" ref=${ref} onCancel=${(e) => { e.preventDefault(); set({ menu: null }); }}>${children}</dialog>`;
}
const fields = 'button:not(:disabled), input';
function MenuList({ items, place, label, back }) {
  const ref = useRef(), [open, setOpen] = useState(null), wait = useRef(), list = (typeof items === 'function' ? items() : items).filter((i) => i === null || i);
  useLayoutEffect(() => {
    const el = ref.current, r = el.getBoundingClientRect(), { x, y } = place(r);
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  });
  useEffect(() => () => clearTimeout(wait.current), []);
  const stops = () => [...ref.current.querySelectorAll(fields)].filter((x) => x.closest('.menu') === ref.current);
  const key = (e) => {
    const all = stops(), at = all.indexOf(document.activeElement), writes = e.target.matches('input');
    if (e.key === 'Escape') { if (back) back(); else closeMenu(true); }
    else if (e.key === 'ArrowDown') all[(at + 1) % all.length]?.focus();
    else if (e.key === 'ArrowUp') all[(at - 1 + all.length) % all.length]?.focus();
    else if (e.key === 'ArrowLeft' && back && !writes) back();
    else if (e.key === 'ArrowRight' && e.target.ariaHasPopup && !writes) e.target.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // A list beside this one stays for a moment, so the pointer can cross other entries on its way to it.
  const over = (i, sub) => { clearTimeout(wait.current); if (open?.i !== i && (sub || open)) wait.current = setTimeout(() => setOpen(sub ? { i } : null), sub && !open ? 120 : 280); };
  return html`<div class="menu" role="menu" aria-label=${label} ref=${ref} onKeyDown=${key}>${list.map((i, n) => {
    if (i === null) return n > 0 && n < list.length - 1 && list[n - 1] !== null && html`<hr />`;
    if (i.Piece) { const { Piece, ...props } = i; return html`<div class="menu-piece" key=${props.key} onPointerEnter=${() => over(n, false)}><${Piece} ...${props} /></div>`; }
    const [text, act, { icon, danger, side, disabled, title, check, radio, keep, sub } = {}] = i, button = () => [...ref.current.children].map((x) => x.firstElementChild).find((x) => x?.dataset.n === String(n));
    return html`<div class="menu-entry" key=${`${n} ${text}`} onPointerEnter=${(e) => e.pointerType !== 'touch' && over(n, sub)}><button type="button" role=${check === undefined ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox'} aria-checked=${check} aria-haspopup=${sub && 'menu'} aria-expanded=${sub && open?.i === n} data-n=${n} title=${title} disabled=${disabled}
        class=${danger ? 'danger' : ''} onClick=${() => { clearTimeout(wait.current); if (sub) setOpen({ i: n, focus: true }); else { if (!keep) set({ menu: null }); act(); } }}>
        ${check !== undefined && html`<span class="tick">${check && html`<${Icon} name="check" size=${15} />`}</span>`}${icon && html`<${Icon} name=${icon} size=${16} />`}<span>${text}</span>${side && html`<small>${side}</small>`}${sub && html`<span class="more"><${Icon} name="down" size=${14} /></span>`}</button>
      ${sub && open?.i === n && html`<${SubMenu} items=${act} label=${text} focus=${open.focus} button=${button} back=${() => { setOpen(null); button()?.focus(); }} />`}</div>`;
  })}</div>`;
}
function SubMenu({ items, label, focus, button, back }) {
  const box = useRef();
  useLayoutEffect(() => { if (focus) box.current.querySelector(fields)?.focus(); }, [focus]);
  // Beside its entry: to the right, or to the left if there is no room.
  const place = (r) => { const b = button().closest('.menu').getBoundingClientRect(), at = button().getBoundingClientRect(); return { x: b.right + r.width + 2 > innerWidth - 8 && b.left - r.width - 2 > 8 ? b.left - r.width + 2 : b.right - 2, y: at.top - 6 }; };
  return html`<div ref=${box}><${MenuList} items=${items} label=${label} place=${place} back=${back} /></div>`;
}
export function Menu() {
  const ref = useRef(), m = state.menu;
  useLayoutEffect(() => {
    if (!m) return;
    ref.current.querySelector('button')?.focus();
    const close = (e) => { if (!ref.current?.contains(e.target)) set({ menu: null }); };
    // The list that had the focus may have closed because the pointer moved to another one.
    const key = (e) => { if (e.key === 'Escape' && !ref.current?.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); closeMenu(true); } };
    addEventListener('pointerdown', close, true);
    addEventListener('keydown', key, true);
    return () => { removeEventListener('pointerdown', close, true); removeEventListener('keydown', key, true); };
  }, [m]);
  if (!m) return null;
  // Over an open dialog only another dialog can be clicked.
  const over = state.modals.length > 0, menu = html`<div class="menus" ref=${ref}><${MenuList} key=${`${m.x} ${m.y}`} items=${m.items} place=${() => m} /></div>`;
  return over ? html`<${MenuLayer}>${menu}<//>` : menu;
}

/** Kept in the top layer, so notices show over dialogs as well. */
export function Toasts() {
  const ref = useRef();
  useLayoutEffect(() => {
    const el = ref.current;
    if (el.matches(':popover-open')) el.hidePopover();
    if (state.toasts.length) el.showPopover();
  }, [state.toasts.length, state.modals.length]);
  return html`<div class="toasts" popover="manual" role="status" ref=${ref}>${state.toasts.map((t) => html`<div key=${t.key} class=${t.bad ? 'bad' : ''}>${t.text}</div>`)}</div>`;
}

export async function copy(text, note = tr('Copied')) {
  try { await navigator.clipboard.writeText(text); toast(note); } catch { toast(tr`Copy this: ${text}`); }
}

const STYLES = { day: { dateStyle: 'long' }, clock: { timeStyle: 'short' }, short: { dateStyle: 'short', timeStyle: 'short' }, full: { dateStyle: 'full', timeStyle: 'short' } }, formats = new Map();
function format(style, t) {
  const key = `${style} ${locale()}`;
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(locale(), STYLES[style]));
  return formats.get(key).format(t);
}
export const dayOf = (t) => format('day', t), timeOf = (t) => format('clock', t), fullTime = (t) => format('full', t);
export const when = (t) => format(new Date(t).toDateString() === new Date().toDateString() ? 'clock' : 'short', t);
/** Some limits have no end: they last until someone lifts them. */
export const untilWhen = (t) => (t > Date.now() + 1e11 ? tr('until someone lifts it') : tr`until ${when(t)}`);
export const fileSize = (n) => (n < 1024 ? tr`${n} B` : n < 1048576 ? tr`${(n / 1024).toFixed(0)} KB` : tr`${decimal(n / 1048576)} MB`);

export { update };
