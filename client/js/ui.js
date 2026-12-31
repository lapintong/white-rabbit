// Small shared pieces: avatars, icons, dialogs, menus, form fields.
import { decimal, language, locale, localize, tr } from './i18n.js';
import { html as build, h, useEffect, useLayoutEffect, useMemo, useRef, useState } from '../vendor/preact.js';
import icons from '../vendor/icons.js';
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

const hue = (id) => (Number(id.slice(-6)) * 47) % 360;
export const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();

export function Avatar({ user, size = 40, status = false }) {
  const u = state.users.get(user.id) ?? user;
  return html`<span class="avatar" style=${{ '--size': `${size}px`, '--hue': hue(u.id) }}>
    ${u.avatar ? html`<img src=${`/files/${u.avatar}`} alt="" loading="lazy" />` : prefs.look.faces === 'rabbits' ? html`<${Rabbit} hue=${hue(u.id)} />` : html`<span class="initials">${initials(u.displayName)}</span>`}
    ${status && html`<i class=${`dot ${u.status}`} title=${tr(STATUS_LABEL[u.status])}></i>`}
  </span>`;
}
export const STATUS_LABEL = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible', offline: 'Offline' };

/* ---------- dialogs ---------- */

export const openModal = (Component, props = {}) => set({ modals: [...state.modals, { Component, props, key: Math.random() }], menu: null });
export const closeModal = () => set({ modals: state.modals.slice(0, -1) });

export function Dialog({ title, children, wide, huge, bare }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog ref=${ref} class=${`${wide ? 'wide' : ''} ${huge ? 'huge' : ''} ${bare ? 'bare' : ''}`} aria-label=${title}
    onCancel=${(e) => { if (e.target === ref.current) { e.preventDefault(); closeModal(); } }}
    onMouseDown=${(e) => e.target === ref.current && closeModal()}>
    <div class="dialog-body">
      ${!bare && html`<header><h2>${title}</h2><${IconButton} icon="x" label="Close" onClick=${closeModal} /></header>`}
      ${children}
    </div>
  </dialog>`;
}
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
    const n = new Notification(heading, { body, tag, icon: '/icon.svg' });
    n.onclick = () => { window.focus(); desktop?.open(server); open(); n.close(); };
  } catch { /* phones only allow these from a service worker */ }
}

/* ---------- menus ---------- */

/** items: [label, onClick, { icon, danger }] or null for a divider; falsy entries other than null are skipped. */
export function openMenu(e, items) {
  e.preventDefault();
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect?.();
  const pointer = e.type === 'contextmenu' && e.clientX;
  set({ menu: { x: pointer ? e.clientX : r.left, y: pointer ? e.clientY : r.bottom + 4, items: items.filter((i) => i === null || i), from: document.activeElement } });
}
function MenuLayer({ children }) {
  const ref = useRef();
  useLayoutEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog class="menu-layer" ref=${ref} onCancel=${(e) => { e.preventDefault(); set({ menu: null }); }}>${children}</dialog>`;
}
export function Menu() {
  const ref = useRef(), m = state.menu;
  useLayoutEffect(() => {
    if (!m) return;
    const el = ref.current, r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(m.x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(m.y, innerHeight - r.height - 8))}px`;
    el.querySelector('button')?.focus();
    const close = (e) => { if (!el.contains(e.target)) set({ menu: null }); };
    addEventListener('pointerdown', close, true);
    return () => removeEventListener('pointerdown', close, true);
  }, [m]);
  if (!m) return null;
  const key = (e) => {
    const all = [...ref.current.querySelectorAll('button')], at = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.stopPropagation(); m.from?.focus(); set({ menu: null }); }
    else if (e.key === 'ArrowDown') all[(at + 1) % all.length].focus();
    else if (e.key === 'ArrowUp') all[(at - 1 + all.length) % all.length].focus();
    else return;
    e.preventDefault();
  };
  // Over an open dialog only another dialog can be clicked.
  const over = state.modals.length > 0;
  const menu = html`<div class="menu" role="menu" ref=${ref} onKeyDown=${key}>${m.items.map((i) => (i === null ? html`<hr />`
    : html`<button type="button" role="menuitem" class=${i[2]?.danger ? 'danger' : ''} onClick=${() => { set({ menu: null }); i[1](); }}>
      ${i[2]?.icon && html`<${Icon} name=${i[2].icon} size=${16} />`}${i[0]}</button>`))}</div>`;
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
