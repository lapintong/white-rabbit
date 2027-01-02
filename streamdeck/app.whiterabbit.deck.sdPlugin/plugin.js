// The White Rabbit plugin for the Stream Deck. It passes presses and turns to the White Rabbit app on this computer and shows
// what the app sends back. It knows nothing about channels, people or sounds by itself, and never contacts another computer.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/* ---------- the app ---------- */

/** Where the app listens: a pipe or a file of this user, never a network port. The same rule is in desktop/deck.js. */
function place() {
  const own = process.env.WHITE_RABBIT_DATA, home = os.homedir();
  if (process.platform === 'win32') return `\\\\.\\pipe\\white-rabbit-deck-${crypto.createHash('sha256').update(own || home.toLowerCase()).digest('hex').slice(0, 24)}`;
  return path.join(own || path.join(home, process.platform === 'darwin' ? 'Library/Application Support' : '.config', 'White Rabbit'), 'deck.sock');
}

const { Version: version } = JSON.parse(fs.readFileSync(new URL('manifest.json', import.meta.url), 'utf8'));
let app = null, welcome = false, token = null, asking = null; // asking: the settings page of a key that waits for its choices
const slots = new Map(), devices = new Map(); // what is visible on the Stream Decks: id → { device, dial, col, row, does, auto }
const tell = (message) => { if (app?.writable) app.write(`${JSON.stringify(message)}\n`); };
const tellSlots = () => welcome && tell({ slots: [...slots].map(([id, s]) => ({ id, ...s })) });
const tellDevices = () => welcome && tell({ devices: [...devices.values()] });

function connect() {
  if (app || !token) return;
  let rest = '';
  app = net.connect(place());
  app.setEncoding('utf8');
  app.on('connect', () => tell({ hello: 1, token, version }));
  app.on('data', (data) => {
    const lines = (rest + data).split('\n');
    rest = lines.pop();
    for (const line of lines) { try { heard(JSON.parse(line)); } catch { /* not for this version */ } }
  });
  app.on('error', () => {}); // White Rabbit isn't running. It is tried again below
  app.on('close', () => {
    app = null;
    faces.clear();
    if (welcome) for (const [id, s] of slots) blank(id, s);
    welcome = false;
    setTimeout(connect, 3000);
  });
}
function heard(m) {
  if (m.welcome) { welcome = true; tellDevices(); tellSlots(); }
  if (m.faces && typeof m.faces === 'object') for (const [id, face] of Object.entries(m.faces)) { if (slots.has(id)) faces.set(id, face); show(id, face); }
  if (Array.isArray(m.show)) for (const { id, type } of devices.values()) if (m.show.includes(id) && PROFILES[type]) send('switchToProfile', own, { profile: PROFILES[type] }, { device: id });
  if (m.choices && asking) { send('sendToPropertyInspector', asking, { choices: m.choices }); asking = null; }
}

/* ---------- the Stream Deck ---------- */

const PROFILES = { 0: 'profiles/White Rabbit', 1: 'profiles/White Rabbit Mini', 2: 'profiles/White Rabbit XL', 7: 'profiles/White Rabbit +', 9: 'profiles/White Rabbit Neo', 13: 'profiles/White Rabbit + XL' };
const given = Object.fromEntries(process.argv.flatMap((a, i, all) => (a.startsWith('-') ? [[a.slice(1), all[i + 1]]] : [])));
const own = given.pluginUUID, deck = new WebSocket(`ws://127.0.0.1:${given.port}`);
const send = (event, context, payload, more) => deck.send(JSON.stringify({ event, context, ...(payload && { payload }), ...more }));

/** What each key and dial shows. The Stream Deck software goes back to the rabbit when it brings up a profile or a page, often without saying so before. */
const faces = new Map(), again = new Set();
let soon = null;
/** Draws a key that came up again, and once more when the software has settled, because it can drop a picture that arrives too early. */
function redraw(id) {
  show(id, faces.get(id));
  again.add(id);
  clearTimeout(soon);
  soon = setTimeout(() => { for (const x of again) show(x, faces.get(x)); again.clear(); }, 700);
}
/** Shows a key or a dial as the app draws it. */
function show(id, face) {
  const s = slots.get(id);
  if (!s || !face) return;
  if (!s.dial) return send('setImage', id, { image: face.image });
  const level = typeof face.level === 'number';
  send('setFeedback', id, { title: face.title ?? '', value: face.value ?? '', icon: face.image ?? '', indicator: { value: level ? face.level : 0, enabled: level } });
}
/** Without the app, a key shows the rabbit. */
const blank = (id, s) => (s.dial ? send('setFeedback', id, { title: 'White Rabbit', value: '', icon: 'images/key.png', indicator: { value: 0, enabled: false } }) : send('setImage', id, {}));

const device = (id, { name = '', type = 0, size = {} } = {}) => devices.set(id, { id, name, type, columns: size.columns ?? 0, rows: size.rows ?? 0 });
const keep = ({ context, device, payload: { controller, coordinates, settings = {} } }) => slots.set(context, { device, dial: controller === 'Encoder', col: coordinates?.column ?? 0, row: coordinates?.row ?? 0, does: settings.does ?? '', auto: settings.auto === true });
const EVENTS = {
  didReceiveGlobalSettings({ payload }) {
    token ??= payload.settings?.token;
    if (!token) send('setGlobalSettings', own, { token: token = crypto.randomBytes(32).toString('base64url') });
    connect();
  },
  willAppear(e) { keep(e); if (welcome) { redraw(e.context); tellSlots(); } else blank(e.context, slots.get(e.context)); },
  didReceiveSettings(e) { if (slots.has(e.context)) { keep(e); redraw(e.context); tellSlots(); } },
  willDisappear({ context }) { slots.delete(context); faces.delete(context); tellSlots(); },
  keyDown({ context }) { if (welcome) tell({ press: context }); else { send('showAlert', context); tell({ again: true }); } },
  dialDown({ context }) { if (welcome) tell({ press: context }); else tell({ again: true }); },
  touchTap({ context }) { if (welcome) tell({ press: context }); },
  dialRotate({ context, payload }) { if (welcome) tell({ turn: context, by: payload.ticks }); },
  deviceDidConnect(e) { device(e.device, e.deviceInfo); tellDevices(); },
  deviceDidChange(e) { device(e.device, e.deviceInfo); tellDevices(); },
  deviceDidDisconnect(e) { devices.delete(e.device); tellDevices(); },
  sendToPlugin({ context, payload }) {
    if (!payload?.choices) return;
    if (!welcome) return send('sendToPropertyInspector', context, { choices: null });
    asking = context;
    tell({ choices: slots.get(context)?.dial ? 'dial' : 'key' });
  },
};
deck.addEventListener('open', () => {
  for (const d of JSON.parse(given.info).devices ?? []) device(d.id, d);
  deck.send(JSON.stringify({ event: given.registerEvent, uuid: own }));
  send('getGlobalSettings', own);
});
deck.addEventListener('message', ({ data }) => { const e = JSON.parse(data); EVENTS[e.event]?.(e); });
deck.addEventListener('close', () => process.exit());
