// The Stream Deck: the real desktop app and the real plugin, with a small stand-in for the Stream Deck software between them.
// Needs a display (on Linux without one: xvfb-run), like desktop.js.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { _electron } from 'playwright-core';
import { MODELS } from '../streamdeck/build.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), desktop = path.join(root, 'desktop'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-deck-')), profile = path.join(tmp, 'profile');
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(root, 'server/index.js')], { env: { ...process.env, PORT: '0', STUN_PORT: '34785', DATA_DIR: path.join(tmp, 'server') }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /https?:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const until = async (what, why) => { for (let i = 0; i < 120; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(why); };

/* ---------- the stand-in ---------- */

const PLUS = { id: 'plus', name: 'Stream Deck +', type: 7, size: { columns: 4, rows: 2 } }, XL = { id: 'xl', name: 'Stream Deck XL', type: 2, size: { columns: 8, rows: 4 } };
const images = new Map(), dials = new Map(), got = []; // what the keys and dials show, and everything the plugin said
let socket = null, kept = {}, plugin = null, settings = new Map();
const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }), say = (event, more) => socket.send(JSON.stringify({ event, ...more }));
wss.on('connection', (s) => {
  socket = s;
  s.on('message', (data) => {
    const m = JSON.parse(data);
    got.push(m);
    if (m.event === 'setGlobalSettings') kept = m.payload;
    if (m.event === 'getGlobalSettings') say('didReceiveGlobalSettings', { payload: { settings: kept } });
    if (m.event === 'setImage') images.set(m.context, m.payload.image);
    if (m.event === 'setFeedback') dials.set(m.context, m.payload);
  });
});
await new Promise((r) => wss.on('listening', r));
const start = async () => {
  const folder = path.join(root, 'streamdeck/app.whiterabbit.deck.sdPlugin');
  plugin = spawn(process.execPath, [path.join(folder, 'plugin.js'), '-port', String(wss.address().port), '-pluginUUID', 'own', '-registerEvent', 'registerPlugin', '-info', JSON.stringify({ application: { language: 'en' }, devices: [PLUS, XL] })], { env: { ...process.env, WHITE_RABBIT_DATA: profile }, stdio: 'inherit', cwd: folder });
  await until(() => got.some((m) => m.event === 'getGlobalSettings'), 'the plugin starts');
};
const at = (device, controller, column, row) => `${device.id}-${controller}-${column}-${row}`;
const appear = (event, device, controller, column, row) => say(event, { action: 'x', context: at(device, controller, column, row), device: device.id, payload: { controller, coordinates: { column, row }, settings: settings.get(at(device, controller, column, row)) ?? { auto: true } } });
/** What the Stream Deck software does when it shows the profile. */
function fill(device) {
  const [, columns, rows, turns] = Object.values(MODELS).find(([, c, r]) => c === device.size.columns && r === device.size.rows);
  for (let n = 0; n < columns * rows; n++) appear('willAppear', device, 'Keypad', n % columns, Math.floor(n / columns));
  for (let n = 0; n < turns; n++) appear('willAppear', device, 'Encoder', n, 0);
}
const key = (device, n) => at(device, 'Keypad', n % device.size.columns, Math.floor(n / device.size.columns)), press = (context) => say('keyDown', { context, payload: {} });

/* ---------- the test ---------- */

let app;
const errors = [], last = setTimeout(() => { console.error('the test hangs'); app?.process().kill('SIGKILL'); plugin?.kill(); server.kill(); setTimeout(() => process.exit(1), 1000); }, 150_000);
try {
  app = await _electron.launch({ executablePath: createRequire(path.join(desktop, 'package.json'))('electron'), args: [...(process.env.CI || process.getuid?.() === 0 ? ['--no-sandbox'] : []), '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader', ...(process.env.NETLOG ? [`--log-net-log=${process.env.NETLOG}`] : []), desktop],
    env: { ...process.env, WHITE_RABBIT_DATA: profile, XDG_CONFIG_HOME: path.join(tmp, 'config') }, timeout: 60_000 });
  const view = async (prefix) => { let w; await until(() => (w = app.windows().find((x) => x.url().startsWith(prefix))), `no window at ${prefix}`); w.setDefaultTimeout(15_000); return w; };
  const first = await view('app://setup');
  await first.getByLabel('Server address').fill(setup);
  await first.getByRole('button', { name: 'Connect' }).click();
  const page = await view('app://localhost');
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
  await page.getByRole('button', { name: "I've saved it" }).click();
  await page.getByRole('tab', { name: 'Server check' }).waitFor();
  await page.getByRole('button', { name: "I've saved it" }).waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  const shot = (name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }), mine = (what) => page.evaluate(async (w) => (await import('/js/voice.js')).call[w], what), pref = (what) => page.evaluate(async (w) => (await import('/js/store.js')).prefs[w], what);
  const answer = (response) => app.evaluate(({ dialog }, r) => { global.asked = 0; dialog.showMessageBox = async () => { global.asked++; return { response: r }; }; }, response), asked = () => app.evaluate(() => global.asked);

  console.log('· the app offers the plugin before it is installed');
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Shortcuts' }).click();
  await page.getByRole('button', { name: 'Send to Stream Deck' }).click();
  if (process.platform === 'linux') await page.getByText("The Stream Deck software wasn't found on this computer.").waitFor();
  await shot('deck-install');
  await app.evaluate(({ shell }) => { shell.openPath = async (file) => { global.opened = file; return ''; }; });
  await page.getByRole('button', { name: 'Install the plugin' }).click();
  await until(() => app.evaluate(() => global.opened), 'the plugin is handed to the Stream Deck software');
  const packed = await app.evaluate(() => global.opened);
  assert.match(packed, /White Rabbit\.streamDeckPlugin$/);
  assert.ok(fs.statSync(packed).size > 10_000);
  const close = async () => { while (await page.locator('dialog').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); } };
  await close();
  await page.evaluate(async () => (await import('/js/soundboard.js')).openSoundboard());
  await page.getByRole('button', { name: 'Send to Stream Deck' }).waitFor();
  await close();

  console.log('· nothing works before the person allowed it');
  await answer(1);
  await start();
  await until(async () => (await asked()) === 1, 'the app asks about the plugin');
  assert.ok(kept.token.length > 30);
  fill(PLUS); fill(XL);
  await until(() => images.size === 40, 'every key shows something');
  assert.ok([...images.values()].every((x) => !x), 'only the rabbit of the plugin itself');
  press(key(PLUS, 0));
  await until(async () => (await asked()) === 2, 'a press asks once more');
  assert.equal(await mine('mute'), false);
  await answer(0);
  press(key(PLUS, 0));
  await until(() => [...images.values()].filter(Boolean).length === 40, 'the keys get their pictures');
  assert.equal(await mine('mute'), false, 'the press that asked did nothing else');
  if (process.platform !== 'darwin') assert.deepEqual(await app.evaluate(({ session }) => session.defaultSession.getSpellCheckerLanguages()), [], 'no word lists come from Google');
  const file = () => JSON.parse(fs.readFileSync(path.join(profile, 'settings.json'), 'utf8'));
  assert.ok(file().deck.allowed && !JSON.stringify(file()).includes(kept.token), 'the password of the plugin itself is not kept');
  assert.deepEqual([0, 1, 2, 3].map((n) => dials.get(at(PLUS, 'Encoder', n, 0)).title), ['Microphone', 'White Rabbit', 'Not in a call', 'Soundboard']);

  console.log('· keys and dials');
  const before = images.get(key(PLUS, 0));
  press(key(PLUS, 0));
  await until(() => mine('mute'), 'the microphone is muted');
  await until(() => images.get(key(PLUS, 0)) !== before && images.get(key(XL, 0)) === images.get(key(PLUS, 0)), 'both Stream Decks show it');
  await until(() => dials.get(at(PLUS, 'Encoder', 0, 0)).value === 'Muted', 'and so does the dial');
  say('dialDown', { context: at(PLUS, 'Encoder', 0, 0), payload: {} });
  await until(async () => !(await mine('mute')) && images.get(key(PLUS, 0)) === before, 'the dial opens it again');
  say('dialRotate', { context: at(PLUS, 'Encoder', 0, 0), payload: { ticks: -4 } });
  say('dialRotate', { context: at(PLUS, 'Encoder', 3, 0), payload: { ticks: 100 } });
  await until(async () => (await pref('micVolume')) === 0.8 && (await pref('board')) === 1, 'the volumes follow');
  await until(() => dials.get(at(PLUS, 'Encoder', 0, 0)).indicator.value === 40 && dials.get(at(PLUS, 'Encoder', 0, 0)).value === '80%', 'the touch strip shows the level');

  console.log('· keys that come up again without having gone away');
  for (const again of [false, true]) { // the software may also drop the first pictures
    const [pictures, strips] = [new Map(images), new Map(dials)];
    images.clear(); dials.clear();
    fill(PLUS); fill(XL);
    if (again) { await until(() => images.size === 40, 'the first pictures'); images.clear(); dials.clear(); }
    await until(() => images.size === 40 && dials.size === 4, 'every key and dial is drawn again');
    for (const [id, x] of pictures) assert.equal(images.get(id), x);
    for (const [id, x] of strips) assert.deepEqual(dials.get(id), x);
    await page.waitForTimeout(900);
  }

  console.log('· choosing in the app');
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Shortcuts' }).click();
  await page.getByText('Connected. Choose what each key and dial does.').waitFor();
  await shot('deck-offer');
  await page.getByRole('button', { name: 'Set up', exact: true }).click();
  await shot('deck-plus');
  assert.equal(await page.getByRole('button', { name: 'Update the plugin' }).count(), 0, 'the plugin is the one that comes with the app');
  const empty = images.get(key(PLUS, 7));
  await page.getByRole('button', { name: 'Key 4 in row 2: Empty' }).click();
  await page.getByLabel('Key 8').selectOption('noise');
  await until(() => images.get(key(PLUS, 7)) !== empty, 'the key changes at once');
  assert.deepEqual(file().deck.layouts, { '4x2': { keys: { 7: 'noise' } } });
  press(key(PLUS, 7));
  await until(async () => (await pref('noise')) === false, 'and does what was chosen');
  await page.getByRole('button', { name: 'Stream Deck XL' }).click();
  await page.getByRole('button', { name: 'Key 8 in row 4: Stop sound' }).waitFor();
  await page.waitForTimeout(300);
  await shot('deck-xl');
  await page.getByRole('button', { name: 'Show on the Stream Deck' }).click();
  await until(() => got.filter((m) => m.event === 'switchToProfile').length === 2, 'the profiles come up');
  assert.deepEqual(got.filter((m) => m.event === 'switchToProfile').map((m) => [m.device, m.payload.profile]), [['plus', 'profiles/White Rabbit +'], ['xl', 'profiles/White Rabbit XL']]);
  while (await page.locator('dialog').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }

  console.log('· the soundboard');
  await page.evaluate(async () => (await import('/js/soundboard.js')).openSoundboard());
  await page.getByRole('button', { name: 'Send to Stream Deck' }).click();
  await shot('deck-sounds');
  await page.getByRole('checkbox', { name: 'Quack' }).uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Send', exact: true }).click();
  assert.equal((await pref('deckSounds')).length, 11);
  while (await page.locator('dialog').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }
  await until(() => images.get(key(PLUS, 7)) !== images.get(key(PLUS, 6)) && images.get(key(XL, 12)) === images.get(key(XL, 31)), 'eleven sounds on the large one, two pages on the small one');
  const one = images.get(key(PLUS, 1));
  press(key(PLUS, 7));
  await until(() => images.get(key(PLUS, 1)) !== one, 'the next page');
  press(key(PLUS, 7));
  await until(() => images.get(key(PLUS, 1)) === one, 'and the first one again');
  const sounding = () => page.evaluate(async () => (await import('/js/soundboard.js')).playingSound());
  press(key(PLUS, 2));
  await page.waitForTimeout(500);
  assert.equal(await sounding(), null, 'nothing plays outside a voice channel');
  await page.locator('.chan button', { hasText: 'Welcome' }).last().click();
  await until(() => mine('channelId'), 'in the call');
  await until(() => dials.get(at(PLUS, 'Encoder', 2, 0)).title === 'Nobody else is here', 'the third dial waits for people');
  await until(() => images.get(key(PLUS, 1)) !== one, 'the sounds light up');
  press(key(PLUS, 4));
  await until(async () => (await sounding()) === 'trombone', 'the sound plays');
  say('dialDown', { context: at(PLUS, 'Encoder', 3, 0), payload: {} });
  await until(async () => !(await sounding()), 'the fourth dial stops it');
  const back = images.get(key(PLUS, 0));
  press(key(PLUS, 0));
  await until(() => images.get(key(PLUS, 0)) !== back, 'back to the other keys');
  press(key(PLUS, 2));
  await until(async () => !(await mine('channelId')), 'the third key leaves the call');

  console.log('· a key in the profile of the person');
  say('sendToPlugin', { action: 'x', context: key(PLUS, 5), payload: { choices: true } });
  await until(() => got.some((m) => m.event === 'sendToPropertyInspector' && m.payload.choices?.length === 3), 'the Stream Deck software gets the list');
  const list = got.findLast((m) => m.event === 'sendToPropertyInspector').payload.choices.flatMap(([, items]) => items.map(([id]) => id));
  assert.ok(list.includes('mute') && list.includes('sound:airhorn') && list.includes('sounds'));
  settings.set(key(PLUS, 5), { does: 'mute' });
  appear('didReceiveSettings', PLUS, 'Keypad', 1, 1);
  await until(() => images.get(key(PLUS, 5)) === images.get(key(PLUS, 0)), 'it shows the microphone');
  if (process.env.SHOTS) for (const [id, x] of images) if (x) fs.writeFileSync(path.join(process.env.SHOTS, `deck-key-${id}.png`), Buffer.from(x.split(',')[1], 'base64'));
  if (process.env.SHOTS) for (const [id, x] of dials) if (x.icon) fs.writeFileSync(path.join(process.env.SHOTS, `deck-dial-${id}.png`), Buffer.from(x.icon.split(',')[1], 'base64'));

  console.log('· coming back, and being sent away');
  await answer(1);
  const known = new Promise((r) => plugin.on('exit', r));
  plugin.kill();
  await known;
  images.clear(); got.length = 0;
  await start();
  fill(PLUS);
  await until(() => [...images.values()].filter(Boolean).length === 8, 'the known plugin gets in by itself');
  assert.equal(await asked(), 0);
  await page.evaluate(async () => (await import('/js/store.js')).desktop.deck('forget'));
  await until(() => [...images.values()].every((x) => !x), 'after disconnecting, the keys show the rabbit again');
  await page.waitForTimeout(3500);
  assert.equal(await asked(), 0, 'and the app does not ask until a key is pressed');
  const stranger = (await import('node:net')).connect(path.join(profile, 'deck.sock'));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(profile, 'deck.sock')).mode & 0o077, 0, 'only this user can connect');
    stranger.write(`${JSON.stringify({ press: key(PLUS, 0) })}\n${JSON.stringify({ devices: [] })}\n`);
    await page.waitForTimeout(300);
    assert.equal(await mine('mute'), false, 'without the password nothing is heard');
  }
  stranger.on('error', () => {});
  stranger.destroy();
  assert.deepEqual(errors, []);
  console.log('stream deck: all steps passed');
} catch (e) {
  console.error(e, errors);
  process.exitCode = 1;
} finally {
  plugin?.kill();
  await app?.close().catch(() => {});
  clearTimeout(last);
  wss.close();
  socket?.terminate();
  await new Promise((r) => { server.on('exit', r); server.kill(); });
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
