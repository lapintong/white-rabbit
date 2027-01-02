// The Stream Deck. Its plugin (streamdeck/) runs inside the Stream Deck software and connects to the app on this computer only,
// through a pipe of this user instead of a network port, so neither websites nor other computers can reach it. It gets in after
// the person allowed it once. The page of the server in use decides what every key shows and does.
import { app, dialog, shell } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tr } from './client/js/i18n.js';

const here = path.dirname(fileURLToPath(import.meta.url)), sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
/** The same rule is in the plugin. */
function place() {
  const own = process.env.WHITE_RABBIT_DATA, home = os.homedir();
  if (process.platform === 'win32') return `\\\\.\\pipe\\white-rabbit-deck-${sha(own || home.toLowerCase()).slice(0, 24)}`;
  return path.join(own || path.join(home, process.platform === 'darwin' ? 'Library/Application Support' : '.config', 'White Rabbit'), 'deck.sock');
}
/** The Stream Deck software exists for Windows and Mac. The test has a stand-in for it on Linux. */
const possible = process.platform !== 'linux' || !!process.env.WHITE_RABBIT_DATA;
/** Whether it seems to be on this computer. Only for a hint: it may be in a place that isn't known here. */
function installed() {
  if (process.platform === 'darwin') return ['/Applications', path.join(os.homedir(), 'Applications')].some((dir) => fs.existsSync(path.join(dir, 'Elgato Stream Deck.app')));
  return process.platform === 'win32' && !!process.env.APPDATA && fs.existsSync(path.join(process.env.APPDATA, 'Elgato', 'StreamDeck'));
}

const ID = /^[\w:.-]{1,200}$/, DOES = /^[\w:-]{0,80}$/, PICTURE = /^data:image\/png;base64,[A-Za-z0-9+/=]{0,200000}$/;
let works = null, allowed = null, refused = null, layouts = {}; // works: what main.js can do, allowed and refused: the fingerprint of a plugin's password, layouts: what the person put on the keys, per model
const PLUGIN = '1.1.2.0'; // the version in the plugin's manifest. An older plugin that is installed is offered the update
let plug = null, devices = [], slots = [], drawn = null, asking = false; // plug: the connection that was let in, drawn: the page that decides

const tell = (message, to = plug) => { if (to?.writable) to.write(`${JSON.stringify(message)}\n`); };
const info = () => ({ type: 'deck', found: possible, software: !!plug || installed(), on: !!plug, old: !!plug && plug.version !== PLUGIN, devices, layouts });
/** Tells every page whether there is a Stream Deck, and the one in use what is visible on it. */
export function tellDeck() {
  drawn = works?.page() ?? null;
  for (const page of works?.pages() ?? []) page.send('event', { ...info(), slots: page === drawn ? slots : [] });
}
/** Another server may be in use now. */
export const deckTurn = () => { if (plug && works.page() !== drawn) tellDeck(); };
export const deckSaved = () => ({ allowed, refused, layouts });

/* ---------- the plugin ---------- */

function enter(socket) {
  if (plug && plug !== socket) plug.destroy();
  plug = socket;
  [devices, slots] = [[], []]; // it says itself what is visible, and the pages draw everything again
  tell({ welcome: true });
  tellDeck();
}
/** Asks the person about a plugin that isn't known yet. After a no, only a press on the Stream Deck asks again. */
async function hello(socket, token, again) {
  if (typeof token !== 'string' || token.length < 30 || token.length > 200) return socket.destroy();
  socket.token = token;
  if (sha(token) === allowed) return enter(socket);
  if (asking || (sha(token) === refused && !again)) return;
  asking = true;
  const { response } = await dialog.showMessageBox({ type: 'question', title: 'White Rabbit', buttons: [tr('Allow'), tr("Don't allow")], defaultId: 1, cancelId: 1, noLink: true, message: tr('Let the Stream Deck control White Rabbit?'),
    detail: tr('Its keys could then mute you, leave calls, start your camera and play sounds. They show the names of people in your voice channel and of your sounds. Only allow it if you have just installed the White Rabbit plugin in the Stream Deck software.') });
  asking = false;
  [allowed, refused] = response === 0 ? [sha(token), null] : [allowed, sha(token)];
  works.save();
  if (response !== 0) return;
  if (!socket.destroyed) enter(socket);
}
const clean = {
  devices: (list) => list.slice(0, 20).filter((d) => ID.test(d?.id)).map((d) => ({ id: d.id, name: String(d.name ?? '').slice(0, 100), type: d.type | 0, columns: d.columns | 0, rows: d.rows | 0 })),
  slots: (list) => list.slice(0, 500).filter((s) => ID.test(s?.id) && ID.test(s.device) && DOES.test(s.does ?? '')).map((s) => ({ id: s.id, device: s.device, dial: s.dial === true, col: s.col | 0, row: s.row | 0, does: s.does ?? '', auto: s.auto === true })),
};
function heard(socket, m) {
  if (m.hello) { socket.version = m.version; return hello(socket, m.token); }
  if (m.again && socket.token && socket !== plug) return hello(socket, socket.token, true); // a key was pressed
  if (socket !== plug) return;
  if (Array.isArray(m.devices)) { devices = clean.devices(m.devices); tellDeck(); }
  if (Array.isArray(m.slots)) { slots = clean.slots(m.slots); tellDeck(); }
  const page = works.page(), slot = slots.find((s) => s.id === (m.press ?? m.turn));
  if (slot && !page) return works.open(); // no window, so there is nothing else a key could do
  if (slot && m.press) page.send('event', { type: 'deck-press', slot });
  if (slot && m.turn && Number.isFinite(m.by)) page.send('event', { type: 'deck-turn', slot, by: Math.max(-20, Math.min(20, Math.trunc(m.by))) });
  if (['key', 'dial'].includes(m.choices)) page?.send('event', { type: 'deck-choices', dial: m.choices === 'dial' });
}
function listen() {
  const file = place(), server = net.createServer((socket) => {
    let rest = '';
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('data', (data) => {
      const lines = (rest + data).split('\n');
      rest = lines.pop();
      if (rest.length > 200_000) return socket.destroy();
      for (const line of lines) { let m; try { m = JSON.parse(line); } catch { continue; } if (m && typeof m === 'object') heard(socket, m); }
    });
    socket.on('close', () => { if (socket === plug) { plug = null; devices = []; slots = []; tellDeck(); } });
  });
  server.maxConnections = 4;
  server.on('error', (e) => console.error('stream deck', e.code));
  if (process.platform !== 'win32') fs.rmSync(file, { force: true }); // left over from a crash. Only one app runs at a time
  server.listen(file, () => { if (process.platform !== 'win32') fs.chmodSync(file, 0o600); });
  app.on('will-quit', () => server.close());
}

/* ---------- the app ---------- */

/** `own`: { page() → the page in use, pages() → all of them, open(), act(id), save() }. */
export function startDeck(own, saved = {}) {
  works = own;
  allowed = typeof saved.allowed === 'string' ? saved.allowed : null;
  refused = typeof saved.refused === 'string' ? saved.refused : null;
  layouts = saved.layouts && typeof saved.layouts === 'object' ? saved.layouts : {};
  if (possible) listen();
}
/** What the pages ask for. Resolves to what went wrong, if anything. */
export async function deckDo(page, action, value) {
  if (action === 'info') return page.send('event', { ...info(), slots: page === works.page() ? slots : [] });
  if (action === 'mute') return works.act('mute');
  if (action === 'faces' && page === drawn && value && typeof value === 'object') {
    const faces = Object.entries(value).filter(([id, f]) => ID.test(id) && f && (f.image === undefined || PICTURE.test(f.image)));
    return tell({ faces: Object.fromEntries(faces.map(([id, f]) => [id, { image: f.image, title: String(f.title ?? '').slice(0, 100), value: String(f.value ?? '').slice(0, 40), level: typeof f.level === 'number' ? Math.max(0, Math.min(100, f.level)) : undefined }])) });
  }
  if (action === 'choices' && Array.isArray(value)) return tell({ choices: value.slice(0, 50).map(([group, items]) => [String(group), items.slice(0, 500).map(([id, name]) => [String(id), String(name)])]) });
  if (action === 'show') return tell({ show: devices.map((d) => d.id) });
  if (action === 'layout' && value && typeof value === 'object' && JSON.stringify(value).length < 50_000) { layouts = value; works.save(); return tellDeck(); }
  if (action === 'forget') { [allowed, refused] = [null, allowed]; works.save(); plug?.destroy(); return; }
  if (action === 'install') {
    refused = null;
    const file = path.join(app.getPath('temp'), 'White Rabbit.streamDeckPlugin');
    fs.writeFileSync(file, fs.readFileSync(path.join(here, 'deck.streamDeckPlugin')));
    return (await shell.openPath(file)) ? tr("The Stream Deck software didn't open. Is it installed on this computer?") : null;
  }
}
