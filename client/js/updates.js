// Updates of the app, for everyone, and of the server, for the SuperAdmin.
import { heard, tr } from './i18n.js';
import { VERSION } from './version.js';
import { api, attempt, desktop, getToken, set, state, toast } from './store.js';
import { Dialog, Field, Form, closeModal, copy, html, openModal, percent, useEffect, useState, when } from './ui.js';
import { call } from './voice.js';
import { level } from './staff.js';

const number = (v) => String(v).split('.').reduce((n, x) => n * 10_000 + Number(x), 0);
const newer = (a, b) => number(a) > number(b);

/* ---------- the app ---------- */

/** A browser gets the app from its server each time, so there a reload is enough. */
const startApp = () => (desktop ? desktop.updateApp(getToken()) : location.reload());
const STEPS = { fetch: 'Your server is getting the update', download: 'Downloading the update', install: 'Installing. White Rabbit opens again by itself' };
const running = () => state.updating && !state.updating.error;
/** Seen in all servers of the desktop app while it updates. */
export function UpdateBar() {
  const u = state.updating;
  if (!u) return null;
  return u.error ? html`<div class="offline" role="alert">The update didn't work. ${heard(u.error)} <button type="button" class="link" onClick=${() => set({ updating: null })}>Close</button></div>`
    : html`<div class="offline" role="status">${tr(STEPS[u.step])}${u.step === 'install' ? '.' : ` (${percent(u.part)}).`}</div>`;
}
/** The button in the settings. It looks for a new version and installs it. */
export function AppUpdate() {
  const [busy, setBusy] = useState(false), [text, setText] = useState('');
  const go = async () => {
    if (state.phase === 'ready' && !state.update) return setText(tr('This server is from before automatic updates. Ask the person who runs it to update it.'));
    setBusy(true); setText('');
    try {
      const { app, ready } = await api('GET', '/update');
      if (!newer(app, VERSION)) setText(tr('You have the newest version that belongs to this server.'));
      else if (desktop && !desktop.canUpdate) setText(tr`Version ${app} is available. This copy of the app can't replace itself.`);
      else if (desktop && !ready) setText(tr`Version ${app} is available, but this server isn't set up to hand it out. Ask the person who runs it.`);
      else await startApp();
    } catch (e) { setText(e.message); } finally { setBusy(false); }
    return undefined;
  };
  return html`<div class="sound-row"><span>App version ${VERSION}<small role="status">${running() ? `${tr(STEPS[state.updating.step])}.` : heard(state.updating?.error) ?? (text || (desktop ? tr('Your own server is asked, nobody else. If there is a newer version, the app installs it and opens again.') : tr('Your browser gets the app from this server.')))}</small></span>
    <button type="button" class="btn quiet" disabled=${busy || running()} onClick=${go}>${busy ? tr('Checking…') : tr('Check and update')}</button></div>`;
}

/* ---------- the question when the app starts ---------- */

function Offer({ title, text, action, go }) {
  return html`<${Dialog} title=${title}><p>${text}</p>${call.channelId && html`<p class="warning">You leave your call for that.</p>`}
    <footer><button type="button" class="btn quiet" onClick=${closeModal}>Later</button><button type="button" class="btn" onClick=${() => { closeModal(); go(); }}>${action}</button></footer><//>`;
}
const asked = new Set(); // once for each version until the app is started again
const offer = (key, props) => { if (!asked.has(key)) { asked.add(key); openModal(Offer, props); } };
export async function offerUpdate() {
  if (level() === 3) {
    const r = await api('GET', '/staff/update').catch(() => null); // servers before 0.7.0 don't know this
    if (r?.last && !r.last.ok && !asked.has(`failed ${r.last.at}`) && Date.now() - r.last.at < 600_000) { asked.add(`failed ${r.last.at}`); toast(tr`The update to ${r.last.version} didn't work. ${heard(r.last.error)}`, true); }
    else if (r?.latest && r.how === 'self' && !r.installing) {
      return offer(`server ${r.latest.server}`, { title: tr`Update this server to version ${r.latest.server}?`, text: tr`It has version ${r.version} now. Everyone is disconnected for a moment and calls end. Accounts, messages and settings stay.`, action: tr('Update the server'), go: () => installServer().catch((e) => toast(e.message, true)) });
    }
  }
  const { app, ready } = state.update ?? {};
  if (!app || !newer(app, VERSION) || running()) return undefined;
  if (!desktop) return offer(`app ${app}`, { title: tr('A new version of White Rabbit is ready'), text: tr`Reload the page to get version ${app}.`, action: tr('Reload'), go: startApp });
  if (ready && desktop.canUpdate) offer(`app ${app}`, { title: tr`Update White Rabbit to version ${app}?`, text: tr`You have version ${VERSION}. The app installs the update and opens again by itself.`, action: tr('Update'), go: startApp });
  return undefined;
}

/* ---------- the server ---------- */

const installServer = async () => { const r = await api('POST', '/staff/update/install'); openModal(Installing, { first: r }); };
/** Follows the update until the server is back. */
function Installing({ first }) {
  const [r, setR] = useState(first), [away, setAway] = useState(false), i = r.installing, target = first.installing.version, done = r.version === target, failed = i?.error ?? (!done && !i && r.last && !r.last.ok ? r.last.error : null);
  useEffect(() => {
    if (done || failed) return undefined;
    const t = setInterval(() => api('GET', '/staff/update/progress').then((x) => { setR(x); setAway(false); }, () => setAway(true)), 1000);
    return () => clearInterval(t);
  }, [done, failed]);
  return html`<${Dialog} title=${tr`Update to version ${target}`}>${failed ? html`<p class="error" role="alert">${heard(failed)}</p>` : html`<p role="status">${done ? tr`The server is running version ${target}.` : away || i?.step === 'install' ? tr('Installing. The server starts again in a moment.') : tr`Downloading (${percent(i?.part ?? 0)})`}</p>
      ${!done && html`<div class="setup"><progress max="1" value=${away || i?.step === 'install' ? undefined : i?.part ?? 0} aria-label="Progress of the update"></progress></div>`}`}
    <footer><button type="button" class=${done ? 'btn' : 'btn quiet'} onClick=${closeModal}>Close</button></footer><//>`;
}
const HOW = {
  docker: ['In your copy of the repository, with the same variables as the first time:', 'git pull\ndocker compose up -d --build'],
  source: ['Stop the server, and then run this in its folder:', 'git pull\nnpm ci\nnpm start'],
};
export function ServerUpdate() {
  const [r, setR] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => { attempt(api('GET', '/staff/update')).then((x) => x && setR(x)); }, []);
  if (!r) return html`<p>Loading…</p>`;
  const allow = async () => setR(await api('POST', '/staff/update/check', { agreed: true }));
  if (!r.agreed) {
    return html`<p>This server has version <b>${r.version}</b>. White Rabbit can look for new versions, install them, and give your users the app that belongs to them.</p>
      <ul class="points"><li>New versions come from <b>github.com</b>, which sees this server's internet address each time it looks.</li><li>It looks when you open the app, at most once an hour. GitHub learns nothing about you, your users or messages.</li><li>Your users' apps only ask this server.</li><li>Only files that carry White Rabbit's signature are installed.</li></ul><${Form} action="Allow and check" onSubmit=${allow} />`;
  }
  const check = async () => {
    setBusy(true);
    try {
      const x = await api('POST', '/staff/update/check');
      setR(x);
      if (x.latest && x.how === 'self') await installServer();
    } catch (e) { toast(e.message, true); } finally { setBusy(false); }
  };
  const [text, commands] = HOW[r.how] ?? [];
  return html`<p class="big">Version <b>${r.version}</b></p>
    ${r.problem ? html`<p class="error" role="alert">${heard(r.problem)}</p>` : r.latest ? html`<p role="status">Version <b>${r.latest.server}</b> is available.</p>` : html`<p role="status">This is the newest version.${r.checked ? tr` Checked ${when(r.checked)}.` : ''}</p>`}
    ${r.last && !r.last.ok && html`<p class="warning">The update to ${r.last.version} didn't work ${when(r.last.at)}. ${heard(r.last.error)}</p>`}
    <footer><button type="button" class="btn" disabled=${busy} onClick=${check}>${busy ? tr('Checking…') : r.how === 'self' ? tr('Check and update') : tr('Check for updates')}</button></footer>
    ${r.how === 'self' ? html`<p class="muted">If there is a newer version, it is installed right away. Everyone is disconnected for a moment, on all servers in this folder. If the new version doesn't start, the old one is put back.</p>`
      : r.latest && html`<p>${tr(text)}</p><div class="setup"><pre>${commands}</pre><button type="button" class="btn quiet" onClick=${() => copy(commands, tr('Commands copied'))}>Copy</button></div>`}
    <hr /><p><button type="button" class="link" onClick=${async () => { const x = await attempt(api('DELETE', '/staff/update')); if (x) setR(x); }}>Stop looking for updates</button></p>`;
}
