// The desktop app. It runs its own copy of the client and only exchanges data with the chosen servers,
// so a server can't change the code that handles your keys. All servers stay connected, each in a view of its own.
import { BaseWindow, BrowserWindow, Menu, WebContentsView, app, desktopCapturer, dialog, ipcMain, net, protocol, screen, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { choose, heard, language, setLanguage, tr } from './client/js/i18n.js';
import { autostart, refreshAutostart, setAutostart } from './autostart.js';
import { forget, talkKey } from './talk-key.js';
import { canUpdate, tidy, updateApp } from './updater.js';
import { closing, comeBack, drawTray, keepOpen, lightTray, makeTray, readClosing, setClosing } from './tray.js';
import { registerKeys } from './shortcuts.js';
import { textEntries } from './textmenu.js';
import { deckDo, deckSaved, deckTurn, startDeck } from './deck.js';
import { askWatch, closeWatch, isWatch, hushWatch, isWatchView, leaveWatch, placeWatch, watchFocused } from './watch.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.join(here, 'client');
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
if (process.env.WHITE_RABBIT_DATA) app.setPath('userData', process.env.WHITE_RABBIT_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
// The spell checker downloads word lists from Google as soon as a session exists, even when it is off. Without a language there is nothing to download.
app.on('session-created', (s) => { s.setSpellCheckerLanguages([]); s.setSpellCheckerEnabled(false); });

let win = null, setup = null, active = null; // the window, the view for adding a server, and the address of the server on screen
const servers = []; // { address, view, report, status }
let quiet = false; // whether the sound of the whole app is off
let trials = 0, look = null, pins = {}; // host → fingerprint of a certificate that the person compared and accepted

/** Only encrypted servers, except on this same computer. */
function checkAddress(text) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`); } catch { throw new Error("That doesn't look like an address."); }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('White Rabbit only connects to encrypted https:// servers.');
  return url.origin;
}
// Each server gets an origin of its own, so one server's keys and settings are out of reach of another's.
const originFor = (address) => `app://${new URL(address).host.replace(':', '--')}`;

/* ---------- window and views ---------- */

const save = () => fs.writeFileSync(settingsFile(), JSON.stringify({ servers: servers.map((s) => s.address), active, pins, look, closing: closing(), deck: deckSaved() }));
function load() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { /* the first start */ }
  pins = saved.pins ?? {};
  look = saved.look ?? null;
  readClosing(saved.closing);
  startDeck(works, saved.deck);
  for (const text of saved.servers ?? [saved.server]) {
    try { const address = checkAddress(text); if (!find(address)) servers.push({ address, view: null, report: null }); } catch { /* not an address */ }
  }
  active = (find(saved.active) ?? servers[0])?.address ?? null;
}
const find = (address) => servers.find((s) => s.address === address);

/** The room inside the window also changes without the window being resized: when the menu bar appears just after the start. */
function fit() {
  if (!win) return;
  const { width, height } = win.contentView.getBounds();
  for (const view of win.contentView.children) if (!isWatchView(view)) view.setBounds({ x: 0, y: 0, width, height });
  placeWatch(shown());
}
function addView(url, server) {
  const view = new WebContentsView({ webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false,
    backgroundThrottling: false, // calls and messages go on while another server is on screen
    additionalArguments: server ? [`--server=${server}`, ...(canUpdate() ? ['--can-update'] : [])] : [] } });
  view.setBackgroundColor('#11201f');
  win.contentView.addChildView(view);
  view.webContents.on('page-title-updated', () => title());
  for (const gone of ['did-navigate', 'destroyed', 'render-process-gone']) view.webContents.on(gone, () => { forget(view.webContents); lightTray(view, false); leaveWatch(view); const s = servers.find((x) => x.view === view); if (s) s.status = null; deckTurn(); });
  view.webContents.on('context-menu', (_, at) => { const entries = textEntries(at); if (entries) Menu.buildFromTemplate(entries).popup({ window: win, frame: at.frame ?? undefined }); });
  view.webContents.setAudioMuted(quiet);
  view.webContents.loadURL(url);
  return view;
}
function removeView(view) {
  if (!view) return;
  leaveWatch(view);
  if (win) win.contentView.removeChildView(view);
  view.webContents.close();
}
const shown = () => setup ?? find(active)?.view;
const title = () => win?.setTitle(shown()?.webContents.getTitle() || 'White Rabbit');
/** Every view draws the whole column of servers, so each gets the list. It never leaves this computer. */
function tell() {
  const list = servers.map((s) => ({ address: s.address, ...s.report }));
  for (const s of servers) s.view?.webContents.send('event', { type: 'servers', list, shown: !setup && s.address === active });
}
function show(address) {
  if (address) { removeView(setup); setup = null; active = address; save(); }
  else setup ??= addView('app://setup/setup.html');
  fit();
  for (const s of servers) s.view.setVisible(!setup && s.address === active);
  placeWatch(shown());
  shown().webContents.focus();
  title();
  tell();
  deckTurn();
}
function open() {
  const room = screen.getPrimaryDisplay().workAreaSize; // a small screen gets a window that fits on it
  win = new BaseWindow({ width: Math.min(1280, room.width), height: Math.min(820, room.height), minWidth: 380, minHeight: 480, backgroundColor: '#11201f', title: 'White Rabbit', icon: path.join(here, 'icon.png') });
  win.on('resize', fit);
  win.contentView.on('bounds-changed', fit);
  win.on('focus', () => { if (!watchFocused()) shown()?.webContents.focus(); });
  win.on('close', (e) => { if (!keepOpen(e, win)) closeWatch(); });
  for (const end of ['query-session-end', 'session-end']) win.on(end, () => app.quit()); // Windows is shutting down
  win.on('closed', () => {
    win = null;
    for (const s of servers) { removeView(s.view); Object.assign(s, { view: null, report: null, status: null }); }
    removeView(setup);
    setup = null;
  });
  for (const s of servers) s.view = addView(`${originFor(s.address)}/`, s.address);
  show(active);
}
/* A self-signed certificate is only as good as the comparison of its fingerprint. Once accepted, exactly that one counts, and only for that host. */
const hex = (base64) => Buffer.from(base64, 'base64').toString('hex').toUpperCase().match(/../g).join(':');
const trustPins = () => session.defaultSession.setCertificateVerifyProc(({ hostname, certificate, errorCode }, done) => done(errorCode && pins[hostname] && hex(certificate.fingerprint.replace(/^sha256\//, '')) === pins[hostname] ? 0 : -3)); // -3 is Chromium's own answer
const fingerprintOf = (address) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(address);
  const s = tls.connect({ host: hostname, port: Number(port || 443), servername: hostname, rejectUnauthorized: false, timeout: 10_000 }, () => { resolve(s.getPeerCertificate().fingerprint256); s.destroy(); });
  s.on('error', reject).on('timeout', () => s.destroy(new Error('timeout')));
});
/** Shows the fingerprint and asks. Returns whether the certificate may be used from now on. */
async function comparePin(address) {
  const { hostname } = new URL(address), fingerprint = await fingerprintOf(address);
  const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'White Rabbit', buttons: [tr('Cancel'), find(address) ? tr('It is the same, restart and connect') : tr('It is the same, connect')], defaultId: 0, cancelId: 0, noLink: true,
    message: pins[hostname] ? tr`The certificate of ${hostname} is a different one now` : tr`${hostname} uses a certificate it made itself`,
    detail: `${tr('Nobody has checked that this is really the server. Ask the person who runs it for the fingerprint, in person or over a channel you trust. They find it under Address. Only connect if it is exactly this one:')}\n\n${fingerprint}\n\n${tr('If it differs, someone may be posing as the server.')}` });
  if (response !== 1) return false;
  pins[hostname] = fingerprint;
  save();
  if (find(address)) { app.relaunch(); app.exit(); } // Chromium keeps refusing a certificate that it refused before, until the next start
  return true;
}
/** Connects to one more server. Accepts an address or an invite link. Resolves to what went wrong, if anything. */
async function add(text) {
  try {
    text = String(text).trim();
    const address = checkAddress(text);
    // Asked in a session that is thrown away, because the real one would remember a refusal.
    const trial = session.fromPartition(`trial-${++trials}`), info = (from) => from.fetch(`${address}/api/info`, { credentials: 'omit' });
    const res = await info(trial).catch(async (x) => {
      if (!/CERT/.test(x.message)) throw new Error("Can't reach that server.");
      if (pins[new URL(address).hostname] === await fingerprintOf(address) || await comparePin(address)) return info(session.defaultSession);
      throw new Error("That server's security certificate wasn't accepted.");
    });
    if (typeof (await res.json().catch(() => null))?.registration !== 'string') throw new Error("That isn't a White Rabbit server.");
    if (!win) return null;
    let first = new URL(/^https?:/i.test(text) ? text : `https://${text}`).pathname;
    if (!/^\/(invite|owner)\/[\w-]+$/.test(first)) first = '/';
    const known = find(address), url = originFor(address) + first;
    if (!known) servers.push({ address, view: addView(url, address), report: null });
    else if (first !== '/') known.view.webContents.loadURL(url);
    setImmediate(() => win && show(address)); // after the answer has reached the page that asked
    return null;
  } catch (x) {
    return x.message;
  }
}
function remove(address) {
  const s = find(address);
  if (!s) return;
  servers.splice(servers.indexOf(s), 1);
  if (!servers.some((x) => new URL(x.address).hostname === new URL(address).hostname)) delete pins[new URL(address).hostname];
  if (active === address) active = servers[0]?.address ?? null;
  save();
  show(active);
  removeView(s.view);
}

/* ---------- content ---------- */

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };
const policy = (server) => `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' app: blob: data:; media-src 'self' blob:; connect-src 'self' ${server ? server.replace(/^http/, 'ws') : ''}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;

const translated = (html) => html.replace(/>([^<>]*\p{L}[^<>]*)</gu, (_, text) => `>${tr(text)}<`).replace('lang="en"', `lang="${language()}"`);

async function serve(request) {
  const url = new URL(request.url);
  const setup = url.host === 'setup', server = servers.find((s) => originFor(s.address) === `app://${url.host}`)?.address;
  if (!setup && !server) return new Response('Not found', { status: 404 });
  if (!setup && /^\/(api|files)\//.test(url.pathname)) {
    const headers = new Headers();
    for (const name of ['authorization', 'content-type', 'range']) if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    try {
      return await net.fetch(server + url.pathname + url.search, { method: request.method, headers, body: request.body, duplex: 'half', credentials: 'omit', redirect: 'error', bypassCustomProtocolHandlers: true });
    } catch (e) {
      return Response.json({ error: `Can't reach ${new URL(server).host}. ${/CERT/.test(e.message) ? "Its security certificate isn't valid. If the server got a new self-signed one, add its address again to compare it." : ''}` }, { status: 502 });
    }
  }
  const root = setup ? here : clientDir;
  let file = path.join(root, path.normalize(decodeURIComponent(url.pathname)));
  if (setup && !['setup.html', 'setup.js', 'picker.html', 'picker.js', 'ui.css'].includes(path.basename(file))) return new Response('Not found', { status: 404 });
  if (!file.startsWith(root + path.sep) || !path.extname(file)) file = path.join(clientDir, 'index.html');
  if (setup && file.endsWith('.html')) return new Response(translated(fs.readFileSync(file, 'utf8')), { headers: { 'content-type': TYPES['.html'], 'content-security-policy': policy(), 'x-content-type-options': 'nosniff' } });
  const res = await net.fetch(pathToFileURL(file).href).catch(() => null);
  if (!res) return new Response('Not found', { status: 404 });
  return new Response(res.body, { headers: { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-security-policy': policy(server), 'x-content-type-options': 'nosniff' } });
}

/* ---------- screen sharing ---------- */

let picking = null;
async function pickScreen() {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 } });
  if (!sources.length) return null;
  const picker = new BrowserWindow({ parent: win, modal: true, width: 780, height: 560, title: tr('Share your screen'), autoHideMenuBar: true, backgroundColor: '#11201f', webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true } });
  const choice = new Promise((done) => { picking = { id: picker.webContents.id, done, list: sources.map((s) => ({ id: s.id, name: s.name, picture: s.thumbnail.toDataURL() })) }; picker.on('closed', () => done(null)); });
  picker.loadURL('app://setup/picker.html');
  const id = await choice;
  picking = null;
  if (!picker.isDestroyed()) picker.close();
  return sources.find((s) => s.id === id) ?? null;
}
ipcMain.handle('screens', (e) => (picking?.id === e.sender.id ? picking.list : []));
ipcMain.handle('screen', (e, id) => { if (picking?.id === e.sender.id) picking.done(id); });

/* ---------- messages from the pages ---------- */

const isPage = (e, view) => !!view && e.sender === view.webContents && e.senderFrame === view.webContents.mainFrame;
const from = (e) => servers.find((s) => isPage(e, s.view));
ipcMain.handle('add', async (e, text) => (isPage(e, setup) ? heard(await add(text)) : from(e) ? add(text) : 'Not allowed.')); // a server's page translates by itself
ipcMain.handle('setup', (e) => { if (from(e)) show(null); });
ipcMain.handle('back', (e) => { if (isPage(e, setup) && active) show(active); });
ipcMain.handle('can-go-back', (e) => isPage(e, setup) && !!active);
ipcMain.handle('remove', (e, address) => { if (from(e)) remove(address); });
ipcMain.handle('open', (e, address, guildId) => {
  const s = find(address);
  if (!from(e) || !s || !win) return;
  comeBack(win);
  show(address);
  if (guildId !== undefined) s.view.webContents.send('event', { type: 'go', guildId });
});
ipcMain.on('report', (e, report) => {
  const s = from(e);
  if (!s) return;
  // One call at a time, so no microphone stays on in a server that isn't on screen.
  if (report.call && !s.report?.call) for (const o of servers) if (o !== s) o.view.webContents.send('event', { type: 'hangup' });
  if (!s.report && look) s.view.webContents.send('event', { type: 'look', look }); // it has just started
  s.report = report;
  tell();
});

/** Colors and choices only, the same on every server. The servers themselves never get them, and the pages check them again. */
ipcMain.handle('talk-key', (e, code) => (from(e) && (code === null || /^\w{1,30}$/.test(code)) ? talkKey(e.sender, code) : null));
/** The page asks for the update and lends its sign-in, because only members get the file. What is installed is decided by the signature alone. */
ipcMain.handle('autostart', (e, on) => (from(e) ? (typeof on === 'boolean' ? setAutostart(on) : autostart()) : null));
/** What the cross of the window does: 'quit', 'taskbar' or 'tray'. */
ipcMain.handle('closing', (e, choice) => { if (!from(e)) return null; if (choice !== undefined) { setClosing(choice); save(); } return closing(); });
ipcMain.on('speaking', (e, on) => { const s = from(e); if (s) lightTray(s.view, on === true); });
/* What the keys, the icon beside the clock and the Stream Deck do. A call comes first, or else the server on screen. */
const used = () => servers.find((s) => s.status?.call) ?? find(active);
const toPage = (s, event) => s?.view?.webContents.send('event', event);
/** Every sound of the app: all servers with their calls, ringing and notices, and Watch2Gether. Other programs go on. */
function setQuiet(on) {
  quiet = on;
  for (const s of servers) { s.view?.webContents.setAudioMuted(on); toPage(s, { type: 'quiet', on }); }
  hushWatch(on);
  drawTray();
}
function act(id) {
  if (id === 'open') return bring();
  if (id === 'quiet') return setQuiet(!quiet);
  const s = used();
  if (id === 'mute') { const on = !s?.status?.mute; for (const o of servers) toPage(o, { type: 'act', id, on }); return; } // the next call on any server starts like this
  toPage(s, { type: 'act', id });
}
const now = () => ({ mute: !!used()?.status?.mute, quiet, call: !!used()?.status?.call });
ipcMain.on('status', (e, status) => {
  const s = from(e);
  if (!s || !status || typeof status !== 'object') return;
  if (!s.status && quiet) toPage(s, { type: 'quiet', on: true }); // it has just started
  s.status = { mute: status.mute === true, deaf: status.deaf === true, call: status.call === true, name: String(status.name ?? '').slice(0, 200) };
  drawTray();
  deckTurn();
});
ipcMain.handle('deck', (e, action, value) => (from(e) ? deckDo(e.sender, action, value) : null));
ipcMain.on('quiet', (e, on) => { if (from(e)) setQuiet(on === true); });
ipcMain.on('come', (e) => { const s = from(e); if (s && win) { comeBack(win); if (s.address !== active || setup) show(s.address); } });
/** The keys that work while another program is in front. Resolves to the actions whose keys are taken. */
ipcMain.handle('shortcuts', (e, list) => (from(e) ? registerKeys(list, act) : []));
ipcMain.handle('update', (e, token) => {
  const s = from(e);
  if (!s || typeof token !== 'string') return;
  updateApp(s.address, token, (state) => { for (const o of servers) o.view?.webContents.send('event', { type: 'update', state }); });
});
ipcMain.on('watch', (e, action, value) => { const s = from(e); if (s && win) askWatch(win, s.view, shown(), action, value); });
ipcMain.on('look', (e, chosen) => {
  const s = from(e);
  if (!s || JSON.stringify(chosen)?.length > 200_000) return;
  look = chosen;
  save();
  speak();
  for (const o of servers) if (o !== s) o.view?.webContents.send('event', { type: 'look', look });
  sweepPictures();
});
/** A person's own pictures above the channels. They belong to the look, which is the same on every server, so they can't be kept by one server's page. */
const pictures = () => path.join(app.getPath('userData'), 'pictures');
ipcMain.handle('picture', (e, id, bytes) => {
  if (!from(e) || !/^above-[a-z0-9-]{1,40}$/.test(id)) return null;
  const file = path.join(pictures(), id);
  if (!bytes) return fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (!(bytes instanceof Uint8Array) || bytes.length > 6 * 1048576) throw new Error('That picture is too large.');
  fs.mkdirSync(pictures(), { recursive: true });
  fs.writeFileSync(file, bytes);
  return null;
});
/** Those that no look uses any more go after a day, so that Undo can bring them back. */
function sweepPictures() {
  const used = JSON.stringify(look ?? null);
  for (const id of fs.existsSync(pictures()) ? fs.readdirSync(pictures()) : []) {
    const file = path.join(pictures(), id);
    if (!used.includes(`"${id}"`) && fs.statSync(file).mtimeMs < Date.now() - 86_400_000) fs.rmSync(file, { force: true });
  }
}

/** Another order for the servers in the column, or for the communities of one server, which that server's own page keeps. */
ipcMain.on('order', (e, change) => {
  if (!from(e)) return;
  const { servers: wanted, address, guilds } = change ?? {};
  if (Array.isArray(wanted)) {
    const place = (s) => { const i = wanted.indexOf(s.address); return i < 0 ? Infinity : i; };
    servers.sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
    save();
    tell();
  } else if (Array.isArray(guilds) && guilds.length <= 1000 && guilds.every((g) => typeof g === 'string')) find(address)?.view?.webContents.send('event', { type: 'order', guilds });
});

/* ---------- start ---------- */

app.on('web-contents-created', (_, contents) => {
  if (isWatch(contents)) return; // watch.js has rules of its own
  contents.on('will-navigate', (e) => { if (!e.url.startsWith('app://')) e.preventDefault(); });
  contents.on('will-attach-webview', (e) => e.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
});
const bring = () => (win ? comeBack(win) : app.isReady() && open());
app.on('second-instance', bring);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', bring);

const front = () => watchFocused() ?? shown()?.webContents;
const zoom = (by) => { const c = front(); if (c) c.zoomLevel = by && c.zoomLevel + by; };

const line = { type: 'separator' }, mac = process.platform === 'darwin';
function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu', submenu: [{ role: 'about', label: tr('About White Rabbit') }, line, { role: 'services', label: tr('Services') }, line,
      { role: 'hide', label: tr('Hide White Rabbit') }, { role: 'hideOthers', label: tr('Hide others') }, { role: 'unhide', label: tr('Show all') }, line, { role: 'quit', label: tr('Quit White Rabbit') }] }] : []),
    { label: tr('Server'), submenu: [{ label: tr('Add a server…'), click: () => win && show(null) }, line, mac ? { role: 'close', label: tr('Close window') } : { role: 'quit', label: tr('Quit') }] },
    { role: 'editMenu', label: tr('Edit::menu'), submenu: [{ role: 'undo', label: tr('Undo') }, { role: 'redo', label: tr('Redo') }, line, { role: 'cut', label: tr('Cut') }, { role: 'copy', label: tr('Copy') }, { role: 'paste', label: tr('Paste') },
      { role: 'delete', label: tr('Delete') }, line, { role: 'selectAll', label: tr('Select all') }] },
    { label: tr('View'), submenu: [{ label: tr('Reload'), accelerator: 'CmdOrCtrl+R', click: () => front()?.reload() }, line,
      { label: tr('Zoom in'), accelerator: 'CmdOrCtrl+Plus', click: () => zoom(0.5) }, { label: tr('Zoom out'), accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.5) }, { label: tr('Actual size'), accelerator: 'CmdOrCtrl+0', click: () => zoom(0) }, line,
      { role: 'togglefullscreen', label: tr('Full screen') }] },
  ]));
}
/** What the icon beside the clock and the Stream Deck use. */
const works = { open: bring, act, now, save, page: () => used()?.view?.webContents ?? null, pages: () => servers.map((s) => s.view?.webContents).filter((c) => c && !c.isDestroyed()) };
/** The person's own choice, or else the system's language. What a SuperAdmin sets for a server only counts in that server's view. */
const speak = async () => { if (await setLanguage(choose(look?.lang, app.getPreferredSystemLanguages())) && app.isReady()) { menu(); makeTray(works); } };

app.whenReady().then(async () => {
  load();
  await speak();
  tidy();
  refreshAutostart();
  trustPins();
  protocol.handle('app', serve);
  const allowed = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen', 'display-capture', 'speaker-selection', 'persistent-storage']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(servers.some((s) => s.view?.webContents === contents) && allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => allowed.has(permission));
  session.defaultSession.setDisplayMediaRequestHandler(async (request, done) => {
    try {
      const video = await pickScreen();
      // Sharing the computer's sound along with the screen only works on Windows.
      done(video ? { video, ...(process.platform === 'win32' && request.audioRequested && { audio: 'loopback' }) } : null);
    } catch (e) { console.error('screen share', e); done(null); }
  }, { useSystemPicker: true });
  menu();
  makeTray(works);
  open();
});
