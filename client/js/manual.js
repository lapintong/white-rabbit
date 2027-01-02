// The manual in the app, the search box at the top, and "Show me", which opens the right page and points at a button.
import { language, tr } from './i18n.js';
import { channel, channelName, desktop, guild, set, state, toast } from './store.js';
import { Dialog, Icon, IconButton, closeModal, h, html, onPhone, openModal, useEffect, useLayoutEffect, useRef, useState } from './ui.js';
import { render } from '../vendor/preact.js';
import { marked, search, sentence } from './find.js';
import { ChannelSettings, GuildSettings, UserSettings, channelTabs, guildTabs, userTabs } from './settings.js';
import { StaffDialog, level, staffTabs } from './staff.js';
import { ACTIONS } from './actions.js';

/* ---------- the texts ---------- */

let book = null, loading = null;
const wantedBook = () => ({ lang: language() === 'fr' ? 'fr' : 'en', staff: level() > 0 });
/** The texts are only loaded when somebody looks for something. The admin manual is for the people who help run the server, and in English with the French names beside the English ones. */
export async function loadBook() {
  const { lang, staff } = wantedBook(), key = `${lang}${staff}`;
  if (book?.key === key) return book;
  if (loading?.key !== key) {
    loading = Promise.all([import(`./manual/${lang}.js`), import('./manual/places.js'), staff && import('./manual/admin.js'), staff && import('./lang/fr.js')])
      .then(([user, places, admin, french]) => {
        const topics = (chapters, isAdmin) => chapters.flatMap((c) => c.topics.map((t) => ({ ...t, chapter: c.name, admin: isAdmin })));
        const all = [...topics(user.CHAPTERS, false), ...(admin ? topics(admin.CHAPTERS, true) : [])];
        book = { key, user: user.CHAPTERS, admin: admin && admin.CHAPTERS, places: places.PLACES, french: french && french.words, topics: all };
        for (const t of all) { const { show = [], ...more } = places.TOPICS[t.id] ?? {}; Object.assign(t, more, { show: show.map(([step, at, on]) => ({ step, at, on })) }); }
        for (const t of all) t.text = [...(t.steps ?? []), ...(t.more ?? [])].map((x) => words(x, t.admin)).join(' ');
        return book;
      });
    loading.key = key;
    loading.catch(() => { loading = null; });
  }
  return loading;
}
/** The texts, once they are there. Another language or a new server role loads them again. */
function useBook(wanted = true) {
  const [, again] = useState(0), { lang, staff } = wantedBook(), key = `${lang}${staff}`, now = book?.key === key ? book : null;
  useEffect(() => { if (wanted && !now) loadBook().then(() => again((n) => n + 1), () => toast(tr("The manual didn't load. Check your connection and try again."), true)); }, [wanted, key]);
  return now;
}
const french = (key) => (book?.french?.[key] ?? '').replace(/::.*$/, '');
/** Names of buttons stand as [[English text]], so that they are always what the button says. Commands stand between backticks. */
const PARTS = /(\[\[.+?\]\]|`.+?`)/;
const named = (key, admin) => { const name = key.replace(/::.*$/, ''); return !admin ? tr(key) : french(key) && french(key) !== name ? `${name} (${french(key)})` : name; };
const words = (text, admin) => text.split(PARTS).map((p) => (p.startsWith('[[') ? named(p.slice(2, -2), admin) : p.startsWith('`') ? p.slice(1, -1) : p)).join('');
const Words = ({ text, admin }) => text.split(PARTS).map((p) => (p.startsWith('[[') ? html`<b>${named(p.slice(2, -2), admin)}</b>` : p.startsWith('`') ? html`<code>${p.slice(1, -1)}</code>` : p));
const Marked = ({ text, q }) => marked(text, q).map(([t, hit]) => (hit ? html`<mark>${t}</mark>` : t));

/* ---------- places in the app ---------- */

/** A place is a page of the settings, such as “settings/Voice”, or “look” or “page” for the app itself. Only those a person may open are offered. */
const TABS = {
  settings: [() => userTabs(), () => tr('Settings'), (open) => openModal(UserSettings, { open })],
  community: [() => (guild() && !guild().suspended ? guildTabs(guild()) : []), () => tr('Community settings'), (open) => openModal(GuildSettings, { id: guild().id, open })],
  channel: [() => (channel()?.guildId ? channelTabs(channel()) : []), () => channelName(channel()), (open) => openModal(ChannelSettings, { id: channel().id, open })],
  server: [() => (level() > 0 ? staffTabs() : []), () => tr('Server administration'), (open) => openModal(StaffDialog, { open })],
};
const part = (place) => place.split('/');
export function canOpen(place) {
  const [area, tab] = part(place);
  if (state.phase !== 'ready') return false;
  return area in TABS ? TABS[area][0]().some((t) => t[0] === tab) : area === 'community-page' ? !!guild() : area === 'call' ? !!document.querySelector('.stage') : true;
}
export function placeName(place) {
  const [area, tab] = part(place);
  return area in TABS ? `${TABS[area][1]()} > ${tr(tab)}` : area === 'look' ? tr('Change the look') : '';
}
function openPlace(place) {
  const [area, tab] = part(place);
  set({ modals: [], menu: null, drawer: false, searching: false, styling: area === 'look' });
  TABS[area]?.[2](tab);
}
const unsaved = () => !!document.querySelector('dialog form[data-unsaved]');

/* ---------- pointing at something ---------- */

const seen = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const own = (el) => (el.getAttribute('aria-label') ?? (el.matches('label') ? el.querySelector('span')?.firstChild?.textContent : el.textContent) ?? '').trim();
/** The control with this name: a button, a field, a switch or a heading. `on` can also be a class, such as “.guild-name”. */
function locate(on, place) {
  const area = part(place)[0], root = area in TABS ? [...document.querySelectorAll('dialog[open]')].at(-1)?.querySelector('.tab-body:not([hidden])') : area === 'look' ? document.querySelector('.look') : document.querySelector('.app');
  if (!root) return null;
  if (!on) return root;
  if (on.startsWith('.')) return root.querySelector(on);
  const name = tr(on).trim(), list = [...root.querySelectorAll('label, button, [role=group], [aria-label], h3, summary')].filter((el) => own(el) === name || el.title === name);
  const el = list.find(seen) ?? list[0];
  // Of a switch, its whole row says more than the switch.
  return el?.closest('label.toggle, label.field, .sound-row, .setting') ?? el ?? null;
}
let end = null;
/** Draws a ring around a control, and keeps it there while the page moves. It stands inside the dialog, because everything outside an open dialog can't be clicked. */
function point(el, place, tip) {
  end?.();
  const layer = document.createElement('div'), from = document.activeElement;
  layer.className = `pointer ${tip ? '' : 'brief'}`;
  (el.closest('dialog') ?? document.body).append(layer);
  let timer = 0, at = '';
  end = () => { clearInterval(timer); render(null, layer); layer.remove(); end = null; removeEventListener('keydown', key, true); };
  const key = (e) => { if (e.key === 'Escape' && tip) { e.preventDefault(); e.stopPropagation(); end(); from?.focus?.(); } };
  const draw = () => {
    if (!el.isConnected || !layer.isConnected) return end?.();
    const r = el.getBoundingClientRect(), now = [r.left, r.top, r.width, r.height, innerWidth, innerHeight].map(Math.round).join();
    if (now === at) return;
    at = now;
    const pad = 7, box = { left: Math.max(2, r.left - pad), top: Math.max(2, r.top - pad), right: Math.min(innerWidth - 2, r.right + pad), bottom: Math.min(innerHeight - 2, r.bottom + pad) };
    render(html`<div class="ring-around" style=${{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.right - box.left}px`, height: `${box.bottom - box.top}px` }}></div>${tip && h(tip, { end })}`, layer);
    const card = layer.querySelector('.tip');
    if (!card) return;
    const size = card.getBoundingClientRect(), below = box.bottom + 12 + size.height < innerHeight, above = box.top - 12 - size.height > 0;
    card.style.left = `${Math.max(8, Math.min(box.left + 20, innerWidth - size.width - 8))}px`;
    card.style.top = `${below ? box.bottom + 12 : above ? box.top - 12 - size.height : innerHeight - size.height - 12}px`;
  };
  el.scrollIntoView({ block: 'center' });
  draw();
  timer = setInterval(draw, 60);
  if (tip) { addEventListener('keydown', key, true); layer.querySelector('button')?.focus({ preventScroll: true }); } else setTimeout(() => layer.isConnected && end?.(), 2600);
}
/** Waits until the page is there, since some of them ask the server first. */
async function find(on, place) {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const el = locate(on, place);
    if (el) {
      if (onPhone() && el.closest('.sidebar, .rail')) { set({ drawer: true }); await new Promise((r) => setTimeout(r, 350)); }
      return el;
    }
  }
  return locate(null, place);
}
export const shows = (topic) => (topic.show ?? []).filter((s) => canOpen(s.at));
export async function showMe(topic, i = 0) {
  if (unsaved()) return toast(tr('Save your other changes first.'), true);
  const list = shows(topic), { step, at, on } = list[i], back = { open: topic.id };
  if (i === 0 || list[i - 1].at !== at || !locate(on, at)) openPlace(at);
  const el = await find(on, at);
  if (!el) return toast(tr("This button isn't on your screen right now."), true);
  point(el, at, ({ end: done }) => html`<div class="tip" role="dialog" aria-label=${topic.title}><b><${Words} text=${topic.steps[step - 1]} admin=${topic.admin} /></b>${tr`Step ${step} of ${topic.steps.length} in “${topic.title}”`}
    <div>${list[i + 1] && html`<button type="button" onClick=${() => { done(); showMe(topic, i + 1); }}>Show the next step</button>`}<button type="button" onClick=${() => { done(); openModal(Manual, back); }}>Back to the manual</button><button type="button" onClick=${done}>Done</button></div></div>`);
}
export async function openSetting({ place, on }) {
  if (unsaved()) return toast(tr('Save your other changes first.'), true);
  openPlace(place);
  const el = await find(on, place);
  if (el && el !== locate(null, place)) point(el, place);
}

/* ---------- searching ---------- */

/** Every setting this person may open with the names of the pages, and apart from them the keyboard shortcuts, which come last. */
function settings() {
  const pages = Object.entries(TABS).filter(([area]) => area !== 'channel').flatMap(([area, [tabs, name]]) => tabs().map(([tab]) => ({ title: tr(tab), place: `${area}/${tab}`, where: name() })));
  const rows = book.places.filter((p) => canOpen(p.at) && (!p.app || desktop) && (!p.only || (p.only === 'owner' ? guild()?.ownerId === state.me.id : level() === 3))).map((p) => ({ title: tr(p.on), on: p.on, place: p.at, words: `${p.en} ${p.fr}`, where: placeName(p.at) }));
  const keys = canOpen('settings/Shortcuts') ? Object.values(ACTIONS).map(([, name]) => ({ title: tr`Shortcut: ${tr(name)}`, on: name, place: 'settings/Shortcuts', where: placeName('settings/Shortcuts') })) : [];
  return [[...rows, ...pages], keys];
}
const about = (t, q) => { const fits = sentence(t.title, q) || sentence(t.about ?? '', q) ? null : sentence(t.text, q); return fits ? `${t.chapter}${tr(': ')}${fits}` : t.chapter; };
/** Words like from:name or in:channel only mean something for messages. */
const forMessages = (q) => /(^|\s)(from|in|has):\S/i.test(q);

export const startSearch = () => {
  const box = () => document.querySelector('.search input')?.focus();
  set({ searching: true });
  box();
  setTimeout(box, 30);
};
/** One box for the manual, the settings and the messages. On a phone it is a button at first, and then lies over the whole top bar. */
export function SearchBox() {
  const small = onPhone(), [q, setQ] = useState(''), [open, setOpen] = useState(false), [at, setAt] = useState(0), ref = useRef(), had = useRef(), b = useBook(open);
  const g = guild(), c = channel(), place = g ? !g.suspended && g.name : c ? channelName(c) : null, text = q.trim(), look = open && text && !forMessages(text);
  const close = () => { setOpen(false); setQ(''); set({ searching: false }); ref.current?.querySelector('input').blur(); };
  const topics = look && b ? search(b.topics, text, 3) : [], found = look && b ? settings().reduce((all, list, i) => [...all, ...search(list, text, i ? 4 - all.length : 3)], []) : [];
  const messages = () => { set({ search: { q: text }, panel: null, searching: false }); setOpen(false); };
  const list = [...topics.map((t) => ({ t, run: () => { close(); openModal(Manual, { open: t.id }); } })), ...found.map((s) => ({ s, run: () => { close(); openSetting(s); } })), ...(place ? [{ run: messages }] : [])];
  const now = Math.min(at, Math.max(0, list.length - 1));
  useEffect(() => { ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [now]);
  // Closing the messages that were found empties the box too.
  useLayoutEffect(() => { if (had.current && !state.search) setQ(''); had.current = state.search; }, [state.search]);
  if (small && !state.searching) return html`<${IconButton} icon="search" label="Search" onClick=${startSearch} />`;
  const submit = (e) => { e.preventDefault(); if (!text) { set({ search: null }); return close(); } if (!b && look) return; list[now]?.run(); };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && e.shiftKey && text && place) { e.preventDefault(); messages(); }
    else if (['ArrowDown', 'ArrowUp'].includes(e.key) && text && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); setAt(list.length ? (now + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length : 0); }
  };
  const row = (i, icon, title, sub, cls = '') => html`<button type="button" role="option" id=${`found-${i}`} tabindex="-1" aria-selected=${i === now} class=${cls} onMouseDown=${(e) => e.preventDefault()} onMouseMove=${() => i !== now && setAt(i)} onClick=${list[i].run}><${Icon} name=${icon} size=${18} /><span>${title}${sub && html`<small>${sub}</small>`}</span>${!small && (cls && i !== now ? html`<kbd>Shift+↵</kbd>` : i === now && html`<kbd>↵</kbd>`)}</button>`;
  return html`<form class=${`search ${open && text ? 'busy' : ''}`} role="search" ref=${ref} onSubmit=${submit} onFocusOut=${(e) => { if (!ref.current?.contains(e.relatedTarget)) setOpen(false); }}>
    <${Icon} name="search" size=${16} /><input name="q" type="search" role="combobox" autocomplete="off" placeholder="Search" aria-label="Search the manual, settings and messages" aria-expanded=${!!(open && text)} aria-controls="found" aria-activedescendant=${open && text && list.length ? `found-${now}` : undefined} value=${q}
      onFocus=${() => setOpen(true)} onInput=${(e) => { setQ(e.target.value); setAt(0); setOpen(true); if (!e.target.value) set({ search: null }); }} onKeyDown=${key} />${small && html`<${IconButton} icon="x" label="Close search" onClick=${close} />`}
    ${open && text && html`<div class="find" id="found" role="listbox" aria-label="Results">
      ${topics.length > 0 && html`<h3>Manual</h3>${topics.map((t, i) => row(i, 'book', html`<${Marked} text=${t.title} q=${text} />`, html`<${Marked} text=${about(t, text)} q=${text} />`))}`}
      ${found.length > 0 && html`<h3>Settings</h3>${found.map((s, i) => row(topics.length + i, 'gear', html`<${Marked} text=${s.title} q=${text} />`, s.where))}`}
      ${look && b && !topics.length && !found.length && html`<p class="muted">Nothing in the manual or the settings. Try another word.</p>`}
      ${place && row(list.length - 1, 'chat', tr`Search the messages of ${place} for “${text}”`, null, 'enter')}</div>`}</form>`;
}

/* ---------- the manual ---------- */

/** The question mark beside a page of the settings. */
export function HelpMark({ place }) {
  const open = async () => { const b = await loadBook().catch(() => null), t = b?.topics.find((x) => x.for?.includes(place)); openModal(Manual, { open: t?.id }); };
  return html`<${IconButton} icon="help" size=${18} label="Open the manual for this page" onClick=${open} />`;
}
export const openManual = (props = {}) => openModal(Manual, props);

/** On a phone the list and the topic take turns. */
export function Manual({ open, admin: startAdmin = false }) {
  const b = useBook(), [id, setId] = useState(open), [q, setQ] = useState(''), [which, setWhich] = useState(null), page = useRef();
  const given = b?.topics.find((t) => t.id === id), admin = which ?? given?.admin ?? startAdmin, chapters = admin && b?.admin ? b.admin : b?.user ?? [];
  const phone = onPhone(), topic = given ?? (phone ? null : b?.topics.find((t) => t.id === chapters[0].topics[0].id)), staff = !!b?.admin;
  const go = (to) => { setId(to); setWhich(null); };
  useEffect(() => { page.current?.scrollTo(0, 0); }, [topic?.id]);
  const button = (t, sub) => html`<button type="button" key=${t.id} aria-current=${t.id === topic?.id} onClick=${() => go(t.id)}>${sub ? html`<${Marked} text=${t.title} q=${q} /><small>${sub}</small>` : t.title}</button>`;
  const hits = b && q.trim() ? search(b.topics, q, 20) : null, offers = topic ? shows(topic) : [];
  return html`<${Dialog} huge wide title=${admin ? tr('Admin manual') : tr('Manual')} cls="manual-dialog"><div class=${`manual ${phone ? (topic ? 'reads' : 'lists') : ''}`}>
    <nav aria-label="Topics"><input type="search" value=${q} placeholder=${staff ? tr('Search the manuals') : tr('Search the manual')} aria-label=${staff ? tr('Search the manuals') : tr('Search the manual')} onInput=${(e) => setQ(e.target.value)} />
      ${staff && !hits && html`<div class="seg">${[[false, tr('For everyone')], [true, tr('For admins')]].map(([k, l]) => html`<button type="button" aria-pressed=${admin === k} onClick=${() => { setId(phone ? null : (k ? b.admin : b.user)[0].topics[0].id); setWhich(k); }}>${l}</button>`)}</div>`}
      <div class="topics scroll">${!b && html`<p class="muted" role="status">Loading…</p>`}${hits ? (hits.length ? hits.map((t) => button(t, html`<${Marked} text=${t.admin ? `${tr('Admin manual')} · ${about(t, q)}` : about(t, q)} q=${q} />`)) : html`<p class="muted">Nothing found. Try another word.</p>`) : chapters.map((c) => html`<h3>${c.name}</h3>${c.topics.map((t) => button(t))}`)}</div></nav>
    ${topic && html`<article class="scroll" ref=${page} lang=${topic.admin ? 'en' : undefined}>${phone && html`<button type="button" class="link" onClick=${() => { setWhich(admin); setId(null); }}>All topics</button>`}
      <h2>${topic.title}</h2>${topic.about && html`<p class="muted"><${Words} text=${topic.about} admin=${topic.admin} /></p>`}
      ${topic.steps && html`<ol>${topic.steps.map((s) => html`<li><span><${Words} text=${s} admin=${topic.admin} /></span></li>`)}</ol>`}
      ${offers.length > 0 && html`<p><button type="button" class="btn" onClick=${() => showMe(topic)}><${Icon} name="eye" size=${17} /> Show me</button></p>`}
      ${topic.more?.map((m) => html`<p><${Words} text=${m} admin=${topic.admin} /></p>`)}
      ${topic.related && html`<h3>Related topics</h3><div class="more">${topic.related.map((r) => b.topics.find((t) => t.id === r)).filter(Boolean).map((t) => html`<button type="button" class="btn quiet" onClick=${() => { setQ(''); go(t.id); }}>${t.title}</button>`)}</div>`}</article>`}</div><//>`;
}
