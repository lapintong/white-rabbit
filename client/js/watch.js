// Watch2Gether channels: the website w2g.tv in the middle of the desktop app. The app draws it over this page, so this file only
// says where. A web browser isn't allowed to show the site inside another page, so there it opens in a tab of its own.
import { tr } from './i18n.js';
import { desktop, findChannel, go, guild, peopleOver, prefs, set, setPrefs, state, toast } from './store.js';
import { Icon, IconButton, html, useEffect, useRef, useState } from './ui.js';
import { SearchPanel } from './chat.js';
import { SearchBox } from './manual.js';
import { MembersButton, SideMembers } from './members.js';
import { vault } from './crypto.js';

const SITE = 'https://w2g.tv/en/';
const room = { current: null }; // the part of the page that is left free for the site
let last = '';
/** After every redraw: puts the site into its place, or hides it while something of the app has to be seen there. */
export function placeWatch() {
  const el = state.watch && room.current, covered = state.modals.length || state.menu || state.ring || vault.unsaved || peopleOver() || (state.drawer && innerWidth <= 760);
  document.documentElement.toggleAttribute('data-watching', !!el);
  if (!desktop?.watch || !state.watch) { last = ''; return; }
  const r = el && !covered && !state.watch.failed ? el.getBoundingClientRect() : null, frame = r && r.width > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  const key = JSON.stringify([frame, devicePixelRatio]);
  if (key !== last) { last = key; desktop.watch('place', frame); }
}
addEventListener('resize', placeWatch);

export function takeWatch(site) {
  if (!site) last = '';
  set({ watch: site && { ...state.watch, ...site } });
}
function start(c) {
  last = '';
  state.watch = { channelId: c.id, guildId: c.guildId, loading: true };
  desktop.watch('open');
  set({});
}
export const stopWatch = () => desktop.watch('close');

function Warning({ c }) {
  const [always, setAlways] = useState(true), begin = () => { if (always) setPrefs({ watchAgreed: true }); start(c); };
  return html`<div class="scroll watch-start"><div class="watch-card"><${Icon} name="tv" size=${40} /><h2>Watch videos together on w2g.tv</h2>
    <p>Open a room there and post its link in a channel. Everyone who opens the link sees the same video at the same time.</p>
    <div class="warning"><b>This website isn't part of White Rabbit</b><ul class="points">
      <li>w2g.tv sees your internet address, the name you enter there and what you watch. So do the video sites it uses, such as YouTube.</li>
      <li>It shows advertising, and asks about cookies for its partners.</li>
      <li>What you write in its chat isn't end-to-end encrypted.</li>
      ${desktop && html`<li>White Rabbit keeps it apart: it can't reach your messages, keys, microphone or camera.</li>`}</ul></div>
    ${desktop ? html`<label class="toggle"><span>Open it right away next time</span><input type="checkbox" role="switch" checked=${always} onChange=${(e) => setAlways(e.target.checked)} /></label>
      <button type="button" class="btn" onClick=${begin}>Open Watch2Gether</button>`
      : html`<a class="btn" href=${SITE} target="_blank" rel="noopener noreferrer">Open Watch2Gether in a new tab</a><p class="muted">The website doesn't allow browsers to show it inside another page. In the desktop app it opens right here.</p>`}</div></div>`;
}
function Site({ site }) {
  const ref = useRef(), bar = useRef();
  useEffect(() => {
    room.current = ref.current;
    const ro = new ResizeObserver(placeWatch);
    ro.observe(ref.current);
    placeWatch();
    return () => { ro.disconnect(); room.current = null; placeWatch(); };
  }, []);
  useEffect(() => { if (document.activeElement !== bar.current) bar.current.value = site.url ?? ''; }, [site.url]);
  const visit = (e) => {
    e.preventDefault();
    const text = bar.current.value.trim(), url = /^https?:\/\//i.test(text) ? text.replace(/^http:/i, 'https:') : `https://${text}`;
    let host = '';
    try { host = new URL(url).hostname; } catch { /* the message below */ }
    if (host !== 'w2g.tv' && !host.endsWith('.w2g.tv')) return toast(tr('Only pages of w2g.tv open here. Paste the link of a video inside the room.'), true);
    desktop.watch('go', url);
    bar.current.blur();
  };
  const button = (action, icon, label, disabled) => html`<${IconButton} icon=${icon} size=${18} label=${label} disabled=${disabled} onClick=${() => desktop.watch(action)} />`;
  return html`<div class="watch"><form class="watch-bar" onSubmit=${visit}>${button('back', 'arrowleft', tr('Back'), !site.back)}${button('forward', 'arrowright', tr('Forward'), !site.forward)}${button('reload', 'reload', tr('Reload'))}${button('home', 'house', tr('Start page'))}
      <input ref=${bar} type="text" inputmode="url" spellcheck=${false} autocomplete="off" aria-label="Address of the page or room" placeholder="Paste the link of a room" onFocus=${(e) => e.target.select()} />
      <${IconButton} icon="x" size=${18} label="Close Watch2Gether" onClick=${stopWatch} /></form>
    <div class="watch-room" ref=${ref}>${site.failed ? html`<div class="empty"><h2>w2g.tv can't be reached</h2><p>Check your connection, then try again.</p><button type="button" class="btn" onClick=${() => desktop.watch('reload')}>Try again</button></div>` : site.loading && html`<p class="muted" role="status">Loading…</p>`}</div></div>`;
}
export function WatchPane({ c }) {
  const site = desktop && state.watch;
  useEffect(() => { if (desktop && !state.watch && prefs.watchAgreed) start(c); }, []);
  // It is one browser for all Watch2Gether channels, so it carries on in the one that was opened last.
  if (site && site.channelId !== c.id) Object.assign(site, { channelId: c.id, guildId: c.guildId });
  return html`<section class="pane" aria-label=${c.name}><header class="top"><${IconButton} icon="menu" label="Open channel list" onClick=${() => set({ drawer: true })} />
      <div class="title"><${Icon} name="tv" /><h1>${c.name}</h1></div><div class="actions"><${MembersButton} /><${SearchBox} /></div></header>
    <div class="columns">${site ? html`<${Site} site=${site} />` : html`<${Warning} c=${c} />`}${state.search ? html`<${SearchPanel} c=${c} g=${guild()} />` : html`<${SideMembers} />`}</div></section>`;
}
/** Below the channels, while the site carries on behind another page. */
export function WatchBar() {
  const w = desktop && state.watch, c = w && findChannel(w.channelId);
  return w && state.channelId !== w.channelId && html`<div class="in-call"><button type="button" onClick=${() => c && go(c.guildId, c.id)}><b>Watch2Gether is open</b><span>${c?.name ?? 'w2g.tv'}</span></button><${IconButton} icon="x" label="Close Watch2Gether" onClick=${stopWatch} /></div>`;
}
