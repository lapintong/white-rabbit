// Updates of the app, for everyone, and of the server, for the SuperAdmin and the admins they allow.
import { heard, tr } from './i18n.js';
import { VERSION } from './version.js';
import { api, attempt, desktop, getToken, on, set, state, toast, update } from './store.js';
import { Dialog, Form, Icon, Toggle, closeModal, confirm, copy, html, notify, openModal, percent, useEffect, useState, when } from './ui.js';
import { sound } from './sounds.js';
import { call } from './voice.js';
import { level } from './staff.js';

const number = (v) => String(v).split('.').reduce((n, x) => n * 10_000 + Number(x), 0);
const newer = (a, b) => number(a) > number(b);

/** A small label beside a version that came out early. */
export const PreLabel = ({ on }) => on && html`<span class="pre-label">pre-release</span>`;
/** Whether the app and the server here, which belong together, are a pre-release. */
export const appIsPre = () => !!state.update?.pre && state.update.app === VERSION;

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
  return html`<div class="sound-row"><span>App version ${VERSION} <${PreLabel} on=${appIsPre()} /><small role="status">${running() ? `${tr(STEPS[state.updating.step])}.` : heard(state.updating?.error) ?? (text || (desktop ? tr('Your own server is asked, nobody else. If there is a newer version, the app installs it and opens again.') : tr('Your browser gets the app from this server.')))}</small></span>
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
  if (mayUpdate()) {
    const r = await api('GET', '/staff/update').catch(() => null); // servers before 0.7.0 don't know this
    if (r?.last && !r.last.ok && !asked.has(`failed ${r.last.at}`) && Date.now() - r.last.at < 600_000) { asked.add(`failed ${r.last.at}`); toast(tr`The update to ${r.last.version} didn't work. ${heard(r.last.error)}`, true); }
    else if (r?.latest && r.how === 'self' && !r.installing) {
      return offer(`server ${r.latest.server}`, { title: tr`Update this server to version ${r.latest.server}?`, text: tr`It has version ${r.version} now. The server makes a backup, updates itself and starts again, without anything for you to do. Accounts, messages and settings stay.`, action: tr('Server Update'), go: () => openModal(Start, { version: r.latest.server }) });
    }
  }
  const { app, ready } = state.update ?? {};
  if (!app || !newer(app, VERSION) || running()) return undefined;
  if (!desktop) return offer(`app ${app}`, { title: tr('A new version of White Rabbit is ready'), text: tr`Reload the page to get version ${app}.`, action: tr('Reload'), go: startApp });
  if (ready && desktop.canUpdate) offer(`app ${app}`, { title: tr`Update White Rabbit to version ${app}?`, text: tr`You have version ${VERSION}. The app installs the update and opens again by itself.`, action: tr('Update'), go: startApp });
  return undefined;
}

/* ---------- the server is about to restart ---------- */

/** Everyone sees how long there is left, also people who come in meanwhile. */
const left = () => (state.restart ? Math.ceil((state.restart.at - Date.now()) / 1000) : 0);
const clock = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : String(s));
setInterval(() => { if (state.restart) update(); }, 1000);
on('restart', (d) => {
  if (!d) return toast(tr('The server update was called off.'));
  const s = Math.round(d.in / 1000), text = s >= 60 ? tr`The server is updated in ${Math.round(s / 60)} min. The connection is lost for a few minutes, and calls end.` : tr`The server is updated in ${s} seconds. The connection is lost for a few minutes, and calls end.`;
  sound('message');
  toast(text); // shows over a stream in full screen as well
  return notify(tr('Server Update'), text, 'restart', () => {});
});
export function RestartNotice() {
  const s = left(), r = state.restart;
  if (!r) return null;
  if (s <= 0 || !state.connected) return html`<div class="restarting" role="status"><${Icon} name="server" size=${18} /> The server is being updated to version ${r.version}. White Rabbit connects again by itself.</div>`;
  return html`<div class=${`restarting ${s <= 60 ? 'near' : ''}`} role="alert"><${Icon} name="server" size=${18} /><span>${tr`Server Update in ${clock(s)}. The connection is lost for a few minutes, and calls end.`}</span>${mayUpdate() && html`<button type="button" class="link" onClick=${() => openModal(Installing)}>Details</button>`}</div>
    ${s <= 10 && html`<div class="countdown" aria-hidden="true"><b key=${s}>${s}</b><span>Server Update</span></div>`}`;
}

/* ---------- the server ---------- */

/** The SuperAdmin, and admins if the SuperAdmin allows it. */
export const mayUpdate = () => level() === 3 || !!state.staff?.canUpdate;
const install = async (now) => { const r = await api('POST', '/staff/update/install', { now }); closeModal(); openModal(Installing, { first: r }); };
function Start({ version }) {
  const [now, setNow] = useState(false);
  return html`<${Dialog} title=${tr`Update the server to version ${version}?`}><${Form} action="Server Update" onSubmit=${() => install(now)} quiet=${html`<button type="button" class="btn quiet" onClick=${closeModal}>Later</button>`}>
    <p>The server fetches the new version, makes a backup, replaces its files and starts again. There is nothing else to do. If the new version doesn't start, the old one is put back.</p>
    <div class="kinds-of"><label class="choice"><input type="radio" name="when" checked=${!now} onChange=${() => setNow(false)} /><span>In 5 minutes<small>Everyone is told 5 minutes before, 1 minute before, and in the last 10 seconds.</small></span></label>
    <label class="choice"><input type="radio" name="when" checked=${now} onChange=${() => setNow(true)} /><span>Now<small>Everyone has 10 seconds.</small></span></label></div><//><//>`;
}
/** Follows the update until the server is back. */
function Installing({ first = null }) {
  const [r, setR] = useState(first), [away, setAway] = useState(false), [target, setTarget] = useState(first?.installing?.version), [seen, setSeen] = useState(!!first), [off, setOff] = useState(false);
  const i = r?.installing, done = !!r && r.version === target, failed = i?.error ?? (!done && !off && !i && seen && r?.last && !r.last.ok && r.last.version === target ? r.last.error : null), waiting = i?.step === 'wait', over = seen && !i && !done && !failed && !away && !!r;
  useEffect(() => {
    if (done || failed || off) return undefined;
    const t = setInterval(() => api('GET', '/staff/update/progress').then((x) => { setR(x); setAway(false); if (x.installing) { setTarget(x.installing.version); setSeen(true); } }, () => setAway(true)), 1000);
    return () => clearInterval(t);
  }, [done, failed, off]);
  const act = async (method) => { const x = await attempt(api(method, '/staff/update/install', method === 'POST' ? { now: true } : undefined)); if (x) { setR(x); if (method === 'DELETE') setOff(true); } };
  const text = done ? tr`The server is running version ${target}.` : off ? tr('The update was called off.') : away || i?.step === 'install' ? tr('Making a backup and installing. The server starts again in a moment.') : waiting ? tr`The new version is ready. The server restarts in ${clock(Math.max(0, left()))}, and everyone is warned.` : i ? tr`Downloading (${percent(i.part ?? 0)})` : over ? tr('Waiting for the server…') : tr('Loading…');
  return html`<${Dialog} title=${target ? tr`Server Update to version ${target}` : tr('Server Update')}>${failed ? html`<p class="error" role="alert">${heard(failed)}</p>` : html`<p role="status">${text}</p>
      ${!done && !off && !waiting && html`<div class="setup"><progress max="1" value=${away || i?.step !== 'fetch' ? undefined : i?.part ?? 0} aria-label="Progress of the update"></progress></div>`}`}
    <footer>${waiting && !off && html`<button type="button" class="btn quiet" onClick=${() => act('DELETE')}>Call it off</button>${left() > 10 && html`<button type="button" class="btn quiet" onClick=${() => act('POST')}>Update now</button>`}`}<button type="button" class=${done ? 'btn' : 'btn quiet'} onClick=${closeModal}>Close</button></footer><//>`;
}
/** Releases only, or pre-releases too. One choice for the server and everyone's apps. */
function Versions({ r, put }) {
  const pick = (preReleases) => { if (preReleases === r.preReleases) return; if (!preReleases) return put({ preReleases }); confirm({ title: tr('Get pre-releases too?'), text: tr('They come out before they are fully tested. This server and the apps of everyone here follow them, and there is no way back to an older version. All servers in this folder share them.'), action: tr('Get pre-releases'), onYes: () => put({ preReleases }) }); };
  const row = (on, name, hint) => html`<label class="choice"><input type="radio" name="versions" checked=${r.preReleases === on} onClick=${(e) => { if (r.preReleases !== on) e.preventDefault(); pick(on); }} /><span>${name}<small>${hint}</small></span></label>`;
  return html`<h3 id="which-versions">Which versions?</h3><div class="kinds-of" role="radiogroup" aria-labelledby="which-versions">${row(false, tr('Releases'), tr('Finished versions only.'))}${row(true, tr('Pre-releases too'), tr('New versions early. They may still have faults. Automatic updates never install them: someone has to press the button.'))}</div>
    ${r.pre && html`<p class="muted after">If you go back to releases, this server keeps ${r.version} until a newer release is out.</p>`}`;
}
const HOW = {
  docker: ['This container was not started with the launcher that belongs to White Rabbit, so it has to be updated once by hand. In your copy of the repository, with the same variables as the first time:', (v) => `git fetch --tags\ngit checkout v${v}\ndocker compose up -d --build`],
  source: ['This server runs from its source code, so it is updated by hand. Stop the server, and then run this in its folder:', (v) => `git fetch --tags\ngit checkout v${v}\nnpm ci\nnpm start`],
};
export function ServerUpdate() {
  const [r, setR] = useState(null), [busy, setBusy] = useState(false), owner = level() === 3;
  useEffect(() => { attempt(api('GET', '/staff/update')).then((x) => x && setR(x)); }, []);
  if (!r) return html`<p>Loading…</p>`;
  const allow = async () => setR(await api('POST', '/staff/update/check', { agreed: true }));
  const put = async (patch) => { if (await attempt(api('PATCH', '/staff/settings', patch))) setR(await api('GET', '/staff/update')); };
  const admins = owner && html`<${Toggle} label="Server managers can update the server" hint="They see this page and the Server Update button. Only you can change the settings here." checked=${r.admins} onChange=${(adminUpdates) => put({ adminUpdates })} />`;
  if (!r.agreed) {
    if (!owner) return html`<p class="big">Version <b>${r.version}</b></p><p>The SuperAdmin hasn't allowed this server to look for updates yet.</p>`;
    return html`<p>This server has version <b>${r.version}</b>. White Rabbit can look for new versions, install them, and give your users the app that belongs to them.</p>
      <ul class="points"><li>New versions come from <b>github.com</b>, which sees this server's internet address each time it looks.</li><li>It looks when you open the app, at most once an hour, and every 10 minutes if you turn on automatic updates. GitHub learns nothing about you, your users or messages.</li><li>Your users' apps only ask this server.</li><li>Only files that carry White Rabbit's signature are installed.</li></ul><${Form} action="Allow and check" onSubmit=${allow} />`;
  }
  const press = async () => {
    setBusy(true);
    try {
      if (r.installing && !r.installing.error) return openModal(Installing);
      const x = await api('POST', '/staff/update/check');
      setR(x);
      if (x.latest && x.how === 'self') openModal(Start, { version: x.latest.server });
    } catch (e) { toast(e.message, true); } finally { setBusy(false); }
    return undefined;
  };
  const [text, run] = HOW[r.how] ?? [], commands = run?.(r.latest?.server ?? r.version), self = r.how === 'self';
  return html`<div class="server-update"><span class="server-icon"><${Icon} name="server" size=${26} /></span><div><p class="big">Server version <b>${r.version}</b> <${PreLabel} on=${r.pre} /></p>
      ${r.problem ? html`<p class="error" role="alert">${heard(r.problem)}</p>` : r.installing && !r.installing.error ? html`<p role="status">Version <b>${r.installing.version}</b> is being installed.</p>` : r.latest ? html`<p role="status">Version <b>${r.latest.server}</b> is available. <${PreLabel} on=${r.latest.pre} /></p>` : html`<p role="status">This is the newest version.${r.checked ? tr` Checked ${when(r.checked)}.` : ''}</p>`}</div>
      <button type="button" class="btn server-btn" disabled=${busy} onClick=${press}><${Icon} name=${self ? 'server' : 'reload'} size=${18} /> ${busy ? tr('Checking…') : self ? tr('Server Update') : tr('Check for updates')}</button></div>
    ${r.last && !r.last.ok && html`<p class="warning">The update to ${r.last.version} didn't work ${when(r.last.at)}. ${heard(r.last.error)}</p>`}
    ${self ? html`<p class="muted">This updates the server, for everyone. One press makes a backup, installs the new version and starts the server again, on all servers in this folder. Your own app has its own button, in your settings under App.</p>`
      : html`<p>${tr(text)}</p><div class="setup"><pre>${commands}</pre><button type="button" class="btn quiet" onClick=${() => copy(commands, tr('Commands copied'))}>Copy</button></div>`}
    ${owner && r.preReleases !== undefined && html`<${Versions} r=${r} put=${put} />`}
    ${owner && html`<hr />${self && html`<${Toggle} label="Automatic updates" hint="The server looks every 10 minutes and installs a new version as soon as it is out, also while people are there. Everyone is told 5 minutes before, 1 minute before, and in the last 10 seconds." checked=${r.auto} onChange=${(autoUpdate) => put({ autoUpdate })} />`}
      ${admins}<hr /><p><button type="button" class="link" onClick=${async () => { const x = await attempt(api('DELETE', '/staff/update')); if (x) setR(x); }}>Stop looking for updates</button></p>`}`;
}
/** Only where the server was started by its own program, which then can set this up. */
export function Autostart() {
  const [r, setR] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => { api('GET', '/staff/autostart').then(setR, () => {}); }, []);
  if (!r) return null;
  const put = async (v) => { setBusy(true); const x = await attempt(api('PUT', '/staff/autostart', { on: v })); setR(x ?? { ...r }); setBusy(false); };
  return html`<${Toggle} label="Start this server with the computer" checked=${r.on} disabled=${busy || !r.how || r.how === 'docker'} onChange=${put}
    hint=${r.how === 'docker' ? tr('Docker does this by itself.') : r.how === 'boot' ? tr('It starts when the computer starts, before anyone signs in. All servers in this folder are started.') : r.how === 'login' ? tr('It starts when you sign in to this computer. All servers in this folder are started.') : tr("This server runs from its source code, so it can't set this up.")} />`;
}
