// Starts the real desktop app against a local server. Needs a display (on Linux without one: xvfb-run).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), desktop = path.join(root, 'desktop');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-desktop-'));
const servers = [];
async function serve(name, more = {}) {
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(root, 'server/index.js')], { env: { ...process.env, PORT: '0', INSTANCE_NAME: name, STUN_PORT: { Burrow: '34781', Warren: '34782' }[name] ?? '34783', DATA_DIR: path.join(tmp, name), ...more }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /https?:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
}
// A small stand-in for w2g.tv. It has a link of its own, one to elsewhere, a popup and a video that wants the whole screen.
const site = http.createServer((q, r) => {
  asked.push(q.headers['user-agent']);
  if (q.url === '/away') return r.writeHead(302, { location: 'https://elsewhere.invalid/' }).end();
  r.setHeader('content-type', 'text/html');
  r.end(`<!doctype html><title>${q.url}</title><h1>${q.url}</h1><a href="/room/?r=abc">room</a><br><a id="out" href="https://elsewhere.invalid/x">out</a><br><a id="tab" href="/tab" target="_blank">tab</a><br><button onclick="document.body.requestFullscreen()">full</button>`);
}), asked = [];
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const watchUrl = `http://127.0.0.1:${site.address().port}/en/`;
// A call into the app has no time limit of its own, so a hanging app would hold this up for ever.
const last = setTimeout(() => { console.error('the app hangs'); app?.process().kill('SIGKILL'); for (const s of servers) s.kill(); setTimeout(() => process.exit(1), 1000); }, 240_000);
const [setup, second] = await Promise.all([serve('Burrow'), serve('Warren')]);
const at = (link) => `app://localhost--${new URL(link).port}`;
// Test machines have no graphics card, so WebGL has to run in software there.
const launch = () => _electron.launch({
  executablePath: createRequire(path.join(desktop, 'package.json'))('electron'), args: [...(process.env.CI || process.getuid?.() === 0 ? ['--no-sandbox'] : []), '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader', desktop],
  env: { ...process.env, WHITE_RABBIT_DATA: path.join(tmp, 'profile'), XDG_CONFIG_HOME: path.join(tmp, 'config'), WHITE_RABBIT_WATCH: watchUrl }, timeout: 60_000,
});
const errors = [];
const windowAt = async (app, prefix) => {
  for (let i = 0; i < 150; i++) {
    const page = app.windows().find((w) => w.url().startsWith(prefix) && !w.isClosed());
    if (page) { page.setDefaultTimeout(15_000); return page; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no window at ${prefix}: ${app.windows().map((w) => w.url())}`);
};
let app;
try {
  app = await launch();
  let page = await windowAt(app, 'app://setup');
  /** The page reaches exactly to the lower edge of the window, also when nobody has resized it yet. */
  const fits = async (p) => {
    await p.waitForTimeout(1000);
    const [room, view] = await app.evaluate(({ BaseWindow }) => { const c = BaseWindow.getAllWindows()[0].contentView; return [c.getBounds(), c.children.find((v) => v.getVisible()).getBounds()]; });
    assert.deepEqual([view.width, view.height], [room.width, room.height], 'the bottom is not cut off');
    assert.ok(await app.evaluate(({ BaseWindow, screen }) => { const b = BaseWindow.getAllWindows()[0].getBounds(), a = screen.getPrimaryDisplay().workAreaSize; return b.width <= a.width && b.height <= a.height; }), 'the window fits on the screen');
  };
  await fits(page);
  const connect = async (address) => { await page.getByLabel('Server address').fill(address); await page.getByRole('button', { name: 'Connect' }).click(); };
  await connect('http://example.com');
  await page.getByText('only connects to encrypted').waitFor();
  await connect(setup);
  const signUp = async (p) => {
    p.on('pageerror', (e) => errors.push(e.stack));
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await p.getByRole('button', { name: 'Create account' }).click();
    await p.getByRole('button', { name: 'Download' }).waitFor();
    await p.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
    await p.getByRole('button', { name: "I've saved it" }).click();
    await p.getByRole('tab', { name: 'Server check' }).waitFor();
    await p.getByRole('button', { name: "I've saved it" }).waitFor({ state: 'detached' });
    await p.keyboard.press('Escape');
    await p.locator('dialog').waitFor({ state: 'detached' });
  };
  page = await windowAt(app, at(setup));
  await signUp(page);
  const box = page.locator('.composer textarea');
  await box.waitFor();
  // Right click in text boxes, with the real clipboard. The menu itself belongs to the system, so the test presses its entries.
  await app.evaluate(({ Menu }) => { Menu.prototype.popup = function () { global.textMenu = this; }; });
  const boxed = async (where) => { await app.evaluate(() => { global.textMenu = null; }); await where.click({ button: 'right' }); await page.waitForTimeout(300); return app.evaluate(() => global.textMenu?.items.map((i) => [i.role ?? i.type, i.label, i.enabled])); };
  const pressed = (role) => app.evaluate(({ BaseWindow }, r) => { const v = BaseWindow.getAllWindows()[0].contentView.children.find((x) => x.getVisible()); v.webContents.focus(); return v.webContents[r](); }, role);
  await box.fill('carrot');
  let entries = await boxed(box);
  assert.deepEqual(entries.map((x) => x[0].toLowerCase()), ['cut', 'copy', 'paste', 'separator', 'selectall']);
  assert.equal(entries[0][2], false, 'nothing is selected yet');
  await pressed('selectAll'); await box.evaluate((x) => x.select());
  entries = await boxed(box);
  assert.ok(entries[0][2] && entries[1][2]);
  await pressed('cut'); await page.waitForTimeout(200);
  assert.equal(await box.inputValue(), '');
  await pressed('paste'); await page.waitForTimeout(200);
  assert.equal(await box.inputValue(), 'carrot');
  await box.fill('');
  assert.equal(await boxed(page.locator('.members .person').first()), undefined, 'people keep their own menu');
  await page.keyboard.press('Escape');
  // A pasted file goes through the upload path, which the app relays to the server.
  await box.evaluate((el) => { const data = new DataTransfer(); data.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' })); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); });
  await box.fill('Sent from the desktop app');
  await box.press('Enter');
  await page.locator('.msg', { hasText: 'Sent from the desktop app' }).getByText('note.txt').waitFor();
  await page.locator('.chan button', { hasText: 'Welcome' }).last().click();
  await page.locator('.tile').waitFor();
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  // Voice detection runs in the audio thread, which loads its code by itself.
  assert.equal(await page.evaluate(async () => { const c = new AudioContext(); await c.audioWorklet.addModule('/js/gate-worklet.js'); return new AudioWorkletNode(c, 'gate').numberOfOutputs; }), 1);
  assert.equal(await page.evaluate(async () => { const { STARTERS } = await import('/js/soundboard.js'), files = await Promise.all(STARTERS.map((s) => fetch(s.url))); return files.filter((r) => r.ok && r.headers.get('content-type') === 'audio/mpeg').length; }), 12, 'the app brings its own sounds');
  // So does strong noise reduction, which is on from the start.
  assert.ok(await page.evaluate(async () => {
    const [{ prefs }, { openMic }] = await Promise.all([import('/js/store.js'), import('/js/mic.js')]);
    (await openMic()).close();
    return prefs.noise && prefs.denoise;
  }), 'strong noise reduction starts');
  // Hiding the background works from the app's own files.
  await page.getByRole('button', { name: 'Camera and background' }).click();
  await page.locator('.back', { hasText: 'Arcade' }).click();
  await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
  await page.locator('.tile video').waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector('.tile video').videoWidth > 0);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'desktop.png') });

  console.log('- Watch2Gether');
  // Watch2Gether is a browser of its own over the middle of the page.
  await page.evaluate(async () => { const { api, state } = await import('/js/store.js'); await api('POST', `/guilds/${state.guildId}/channels`, { type: 'watch', name: 'Watch2Gether' }); });
  await page.locator('.chan button', { hasText: 'Watch2Gether' }).click();
  await page.getByText("This website isn't part of White Rabbit").waitFor();
  assert.equal(asked.length, 0, 'nothing is loaded before the warning is accepted');
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'watch-warning.png') });
  await page.getByRole('button', { name: 'Open Watch2Gether' }).click();
  const film = await windowAt(app, watchUrl);
  const until = async (what, fn) => { for (let i = 0; i < 50; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(what); };
  await app.evaluate(({ shell }) => { global.opened = []; shell.openExternal = async (u) => { global.opened.push(u); }; });
  const frame = () => app.evaluate(({ BaseWindow }, u) => { const v = BaseWindow.getAllWindows()[0].contentView.children.find((x) => x.webContents.getURL().startsWith(u)); return v && { ...v.getBounds(), visible: v.getVisible() }; }, new URL(watchUrl).origin);
  const place = () => page.locator('.watch-room').evaluate((el) => { const r = el.getBoundingClientRect(), n = Math.round; return { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height), visible: true }; });
  const inPlace = () => until('the site is in its place', async () => JSON.stringify(await frame()) === JSON.stringify(await place()));
  await inPlace();
  assert.doesNotMatch(asked[0], /electron|rabbit/i);
  assert.equal(await film.evaluate(() => typeof window.whiteRabbit + typeof require), 'undefinedundefined');
  assert.equal(await film.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'heard', (e) => e.name)), 'NotAllowedError');
  await page.getByRole('button', { name: 'Members', exact: true }).click();
  await inPlace();
  await film.getByRole('link', { name: 'room' }).click();
  await until('the address follows', async () => /room\/\?r=abc$/.test(await page.getByLabel('Address of the page or room').inputValue()));
  await film.locator('#tab').click();
  await film.waitForURL('**/tab');
  await film.evaluate(() => { location.href = '/away'; });
  await page.waitForTimeout(300);
  await film.evaluate(() => { location.href = 'https://elsewhere.invalid/x'; });
  await page.waitForTimeout(300);
  assert.equal(new URL(film.url()).origin, new URL(watchUrl).origin, 'other websites stay out');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await film.waitForURL('**/room/?r=abc');
  await page.getByLabel('Address of the page or room').fill('https://elsewhere.invalid/');
  await page.getByLabel('Address of the page or room').press('Enter');
  await page.getByText('Only pages of w2g.tv open here').waitFor();
  // The app's own menus and dialogs would be behind it, so it makes room for them.
  await page.locator('.guild-name').click();
  await until('hidden behind a menu', async () => !(await frame()).visible);
  await page.keyboard.press('Escape');
  await inPlace();
  console.log('- a video in full screen');
  await film.getByRole('button', { name: 'full' }).click();
  await until('a video fills the window', async () => { const f = await frame(), w = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].contentView.getBounds()); return f.x === 0 && f.y === 0 && f.height === w.height; });
  console.log('- back from full screen');
  await film.evaluate(() => { document.exitFullscreen(); });
  await film.waitForFunction(() => !document.fullscreenElement);
  console.log('- out of full screen');
  await inPlace();
  await page.locator('.chan button', { hasText: 'Welcome' }).first().click();
  await until('hidden in other channels', async () => !(await frame()).visible);
  await page.getByText('Watch2Gether is open').waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'watch-behind.png') });
  await page.getByText('Watch2Gether is open').click();
  await inPlace();
  await page.locator('.watch-bar').getByRole('button', { name: 'Close Watch2Gether' }).click();
  await until('closed', async () => !(await frame()));
  await page.locator('.chan button', { hasText: 'Welcome' }).last().click();
  await page.locator('.tile video').waitFor();

  console.log('- several servers');
  // A second server, next to the first. Each page keeps running, and both show the whole list.
  await page.locator('.tile-btn.add').click();
  await page.getByLabel(/address of another White Rabbit server/).fill(second);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  const other = await windowAt(app, at(second));
  const onScreen = async (link) => {
    const views = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].contentView.children.filter((v) => v.getVisible()).map((v) => v.webContents.getURL()));
    for (let i = 0; i < 50; i++) { const v = await views(); if (v.length === 1 && v[0].startsWith(at(link))) return; await new Promise((r) => setTimeout(r, 100)); }
    assert.fail(`${link} is not on screen: ${await views()}`);
  };
  await signUp(other);
  await other.locator('.tile-btn.add').click();
  await other.getByLabel('Name of your new community').fill('Carrot fans');
  await other.getByRole('button', { name: 'Create community' }).click();
  await other.locator('.chan button', { hasText: 'Welcome' }).last().waitFor();
  assert.equal(await page.locator('.tile').count(), 1); // the call on the first server goes on
  const frames = await page.evaluate(async () => {
    const reader = new MediaStreamTrackProcessor({ track: (await import('/js/voice.js')).call.cam.getVideoTracks()[0].clone() }).readable.getReader(), until = Date.now() + 3000;
    let n = 0;
    while (Date.now() < until) { const { value } = await Promise.race([reader.read(), new Promise((r) => setTimeout(r, 3000, {}))]); if (value) { n++; value.close(); } }
    return [document.visibilityState, n];
  });
  console.log('  camera behind the other server:', frames.join(', '), 'frames in 3 s');
  assert.ok(frames[1] > 5, 'the background keeps moving while another server is in front');
  if (process.env.SHOTS) await other.screenshot({ path: path.join(process.env.SHOTS, 'desktop2.png') });
  // The buttons in another order: whole servers, and the communities of a server from another server's page.
  const labels = (p) => p.locator('.rail .tile-btn').evaluateAll((all) => all.map((x) => x.getAttribute('aria-label')));
  const settled = async (p, check, what) => { for (let i = 0; i < 50; i++) { if (check(await labels(p))) return; await p.waitForTimeout(100); } assert.fail(`${what}: ${await labels(p)}`); };
  const homes = (all) => all.filter((x) => x.startsWith('Friends and messages')).map((x) => /Burrow|Warren/.exec(x)?.[0]).join();
  const pick = async (target, item) => { await target.click({ button: 'right' }); await other.locator('.menu').getByText(item, { exact: true }).click(); };
  const before = homes(await labels(other));
  assert.match(before, /^(Burrow,Warren|Warren,Burrow)$/);
  await pick(other.locator('.tile-btn.home').last(), 'Move up');
  for (const p of [page, other]) await settled(p, (l) => homes(l) === before.split(',').reverse().join(), 'the servers changed places on both pages');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(await app.evaluate(({ app: a }) => a.getPath('userData')), 'settings.json'), 'utf8')).servers.map((x) => new URL(x).port), [second, setup].map((x) => new URL(x).port));
  await pick(other.locator('.tile-btn.home').last(), 'Move up');
  for (const p of [page, other]) await settled(p, (l) => homes(l) === before, 'and back on both pages');
  const carrots = (l) => l.indexOf('Carrot fans'), own = (l) => l.findIndex((x, i) => i && x !== 'Carrot fans' && /community$/.test(x) && Math.abs(i - carrots(l)) === 1);
  const last = carrots(await labels(page)) > own(await labels(page));
  await page.locator('.tile-btn[aria-label="Carrot fans"]').click({ button: 'right' });
  await page.locator('.menu').getByText(last ? 'Move up' : 'Move down', { exact: true }).click();
  for (const p of [page, other]) await settled(p, (l) => (carrots(l) > own(l)) !== last, 'the communities changed places on both pages');
  // Push to talk is heard while the page isn't in front, and nothing listens unless it is needed.
  const talk = (code, down) => app.evaluate(({ app: a }, [k, d]) => { const { UiohookKey, uIOhook } = process.getBuiltinModule('module').createRequire(`${a.getAppPath()}/`)('uiohook-napi'); uIOhook.keyToggle(UiohookKey[k], d ? 'down' : 'up'); }, [code, down]);
  const talking = (want) => page.waitForFunction(async (w) => (await import('/js/mic.js')).talking() === w, want, { timeout: 5000 });
  const never = async (why) => { await page.waitForTimeout(400); assert.equal(await page.evaluate(async () => (await import('/js/mic.js')).talking()), false, why); };
  const set = (patch) => page.evaluate(async (p) => { (await import('/js/store.js')).setPrefs(p); (await import('/js/mic.js')).applyInput(); }, patch);
  const allowed = await app.evaluate(({ systemPreferences }) => process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(false));
  if (!allowed) console.log('skipped the talk key: this Mac does not allow listening to it');
  else {
    await page.evaluate(() => { document.hasFocus = () => false; }); // Playwright makes every page believe that it is in front
    await talk('F9', true);
    await never('voice activity needs no key');
    await talk('F9', false);
    await set({ inputMode: 'push', talkKey: { code: 'F9', name: 'F9' } });
    await page.waitForTimeout(500);
    await talk('F8', true);
    await never('another key');
    await talk('F8', false);
    await talk('F9', true);
    await talking(true);
    await talk('F9', false);
    await talking(false);
    await set({ talkAnywhere: false });
    await page.waitForTimeout(300);
    await talk('F9', true);
    await never('turned off');
    await talk('F9', false);
    await set({ talkAnywhere: true, talkKey: { code: 'KeyV', name: 'V' } });
    await page.waitForTimeout(500);
    await talk('V', true);
    await talking(true);
    await talk('V', false);
    await talking(false);
    await set({ inputMode: 'voice' });
  }
  await other.locator('.chan button', { hasText: 'Welcome' }).last().click();
  await other.locator('.tile').waitFor();
  await page.locator('.tile').waitFor({ state: 'detached' }); // until another one starts
  await other.getByRole('button', { name: /'s community$/ }).first().click();
  await onScreen(setup);
  await page.getByRole('button', { name: 'Carrot fans' }).click();
  await onScreen(second);
  // A look chosen on one server is worn on all of them.
  await other.locator('.me > button').first().click();
  await other.getByRole('menuitem', { name: 'Change the look' }).click();
  await other.locator('.templates button', { hasText: 'Lagoon' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.layout === 'float');
  if (process.env.SHOTS) await other.screenshot({ path: path.join(process.env.SHOTS, 'desktop-look.png') });
  await other.getByRole('button', { name: 'Done' }).click();
  // The same goes for a picture above the channels, which the app keeps itself.
  await other.evaluate(async () => {
    const { prefs, setPrefs } = await import('/js/store.js'), { keepPicture } = await import('/js/above.js'), c = Object.assign(document.createElement('canvas'), { width: 32, height: 11 });
    c.getContext('2d').fillRect(0, 0, 32, 11);
    setPrefs({ look: { ...prefs.look, picture: await keepPicture(await new Promise((r) => c.toBlob(r)), null) } });
  });
  await page.waitForFunction(() => document.querySelector('.sidebar .banner img')?.naturalWidth === 32);
  // So is the language, and the window's own parts follow it. What a SuperAdmin sets only counts for that server.
  const speak = (p, lang) => p.evaluate(async (l) => (await import('/js/store.js')).setPrefs({ lang: l }), lang), spoken = (p, lang) => p.waitForFunction((l) => document.documentElement.lang === l, lang);
  const menus = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
  await speak(other, 'fr');
  await spoken(page, 'fr');
  for (const label of ['Serveur', 'Édition', 'Affichage']) assert.ok((await menus()).includes(label), label);
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === 'Serveur').submenu.items[0].click());
  const adding = await windowAt(app, 'app://setup');
  await adding.getByLabel('Adresse du serveur').fill('http://example.com');
  if (process.env.SHOTS) await adding.screenshot({ path: path.join(process.env.SHOTS, 'desktop-french.png') });
  await adding.getByRole('button', { name: 'Se connecter' }).click();
  await adding.getByText('ne se connecte qu').waitFor();
  await adding.getByRole('button', { name: 'Retour' }).click();
  await onScreen(second);
  await speak(other, 'en');
  await spoken(page, 'en');
  assert.ok((await menus()).includes('View'));
  const all = (language) => other.evaluate(async (l) => (await import('/js/store.js')).api('PATCH', '/staff/settings', { language: l }), language);
  await all('fr');
  await spoken(other, 'fr');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en', 'the other server keeps its language');
  assert.ok((await menus()).includes('View'));
  await all('choice');
  await spoken(other, 'en');
  // Neither server's page can read what belongs to the other.
  assert.equal(await page.evaluate((url) => fetch(url).then(() => 'read', () => 'blocked'), `${at(second)}/api/info`), 'blocked');
  errors.splice(0, errors.length, ...errors.filter((e) => !/Content Security Policy|Refused to connect|violates/.test(e)));
  await app.close();

  app = await launch();
  await windowAt(app, at(second));
  page = await windowAt(app, at(setup));
  await page.getByRole('button', { name: 'Carrot fans' }).waitFor();
  await page.getByRole('button', { name: /'s community$/ }).first().click();
  await page.locator('.chan button', { hasText: 'Welcome' }).first().click();
  await page.locator('.msg', { hasText: 'Sent from the desktop app' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.layout), 'float', 'the look is kept');
  await page.waitForFunction(() => document.querySelector('.sidebar .banner img')?.naturalWidth === 32);
  await page.getByRole('button', { name: 'Friends and messages on Warren' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from the list' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('button', { name: 'Carrot fans' }).waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);

  // A server with a certificate of its own: only after comparing, and only exactly that one.
  const certificate = (n) => {
    const [cert, key] = ['crt', 'key'].map((x) => path.join(tmp, `${n}.${x}`));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    return { TLS_CERT: cert, TLS_KEY: key, HOST: '127.0.0.1', PORT: '34790', print: new crypto.X509Certificate(fs.readFileSync(cert)).fingerprint256 };
  };
  // Starting with the computer: off until it is ticked, and gone again when it isn't. On a Mac it needs the finished app.
  if (process.platform !== 'darwin') {
    const entry = path.join(tmp, 'config', 'autostart', 'white-rabbit.desktop'), linux = process.platform === 'linux', has = () => page.evaluate(() => window.whiteRabbit.autostart());
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'App', exact: true }).click();
    const box = page.getByLabel(/^Start White Rabbit with the computer/);
    assert.equal(await box.isChecked(), false);
    await box.click();
    await page.waitForFunction(() => window.whiteRabbit.autostart());
    if (linux) assert.match(fs.readFileSync(entry, 'utf8'), /^Exec="[^"]+" "[^"]*desktop"$/m);
    await box.click();
    await page.waitForFunction(async () => !(await window.whiteRabbit.autostart()));
    assert.equal(await has(), false);
    if (linux) assert.equal(fs.existsSync(entry), false);
    await page.keyboard.press('Escape');
  }
  // The cross of the window, and the icon beside the clock.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'App', exact: true }).click();
  const cross = page.getByLabel(/^When I close the window/), win = (what) => app.evaluate(({ BaseWindow }, w) => { const b = BaseWindow.getAllWindows()[0]; return w === 'close' ? b.close() : [!!b, b?.isVisible(), b?.isMinimized()]; }, what);
  assert.equal(await cross.inputValue(), 'quit');
  await cross.selectOption('tray');
  await page.getByText(/^Calls and messages go on\. Open White Rabbit again/).waitFor();
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'profile', 'settings.json'), 'utf8')).closing, 'tray');
  await win('close');
  await page.waitForTimeout(300);
  assert.deepEqual((await win()).slice(0, 2), [true, false], 'the window is hidden and still there');
  assert.equal(await page.evaluate(() => fetch('/api/info').then((r) => r.status)), 200, 'the app goes on');
  await app.evaluate(({ app: a }) => a.emit('second-instance')); // starting it again brings the window back
  await page.waitForTimeout(300);
  assert.equal((await win())[1], true);
  await cross.selectOption('taskbar');
  await page.getByText(/^Calls and messages go on, and the window stays/).waitFor();
  await win('close');
  await page.waitForTimeout(300);
  assert.equal((await win())[0], true);
  await app.evaluate(({ app: a }) => a.emit('second-instance'));
  await cross.selectOption('quit');
  await page.getByText(/^You leave your call/).waitFor();
  await page.keyboard.press('Escape');
  // The icon: green only for this person's own voice, red while something is muted, and a menu that mutes and leaves.
  await app.evaluate(({ Tray }) => {
    global.pictures = [];
    const was = Tray.prototype.setImage, menu = Tray.prototype.setContextMenu;
    Tray.prototype.setImage = function (i) { const b = i.toBitmap(), w = Math.round(Math.sqrt(b.length / 4)), at = (x, y) => { const n = (Math.floor(y * w) * w + Math.floor(x * w)) * 4; return [...b.subarray(n, n + 3)]; }, edge = at(0.5, 0.12), badge = at(0.86, 0.7); global.pictures.push(badge[2] > 180 && badge[1] < 120 ? 'muted' : edge[1] > 120 && edge[2] < 90 ? 'green' : 'calm'); return was.call(this, i); };
    Tray.prototype.setContextMenu = function (m) { global.tray = m; return menu.call(this, m); };
  });
  const entry = (label) => app.evaluate((_, l) => { const i = global.tray?.items.find((x) => x.label === l); return i && [i.checked, i.enabled]; }, label), choose = (label) => app.evaluate((_, l) => global.tray.items.find((x) => x.label === l).click(), label);
  const soon = async (what, why) => { for (let i = 0; i < 100; i++) { if (await what()) return; await page.waitForTimeout(100); } assert.fail(`${why}: ${JSON.stringify(await app.evaluate(() => [global.pictures, global.tray?.items.map((x) => [x.label, x.checked, x.enabled])]))}`); };
  const pictures = (wait) => soon(() => app.evaluate((_, w) => w.every((x) => global.pictures.includes(x)), wait), `the icon becomes ${wait}`);
  await page.evaluate(async () => (await import('/js/store.js')).setPrefs({ denoise: false, autoSense: false, sense: -60 })); // the strong noise reduction takes away the beeps of the test's microphone
  await page.evaluate(async () => { const v = await import('/js/voice.js'); v.call.speaking.add('someone else'); v.toggleMute(); });
  await pictures(['muted']);
  assert.equal(await app.evaluate(() => global.pictures.includes('green')), false, 'nobody else makes it green');
  assert.deepEqual([await entry('Mute microphone'), await entry("Mute White Rabbit's sound"), await entry('Leave the voice channel')], [[true, true], [false, true], [false, false]]);
  await choose('Mute microphone');
  await soon(async () => !(await entry('Mute microphone'))[0], 'the tick goes');
  await page.locator('.chan button', { hasText: 'Welcome' }).last().click(); // the microphone of the test beeps
  await pictures(['green', 'calm']);
  assert.deepEqual(await entry('Leave the voice channel'), [false, true]);
  const views = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].contentView.children.map((v) => v.webContents.isAudioMuted())), mine = (what) => page.evaluate(async (w) => (await import('/js/voice.js')).call[w], what);
  await choose("Mute White Rabbit's sound");
  await soon(async () => (await mine('deaf')) && (await mine('mute')) && (await entry('Mute microphone'))[0], 'the sound takes the microphone with it');
  assert.ok((await views()).every(Boolean), 'every server is silent');
  await choose('Mute microphone');
  await soon(async () => !(await mine('mute')) && (await mine('deaf')), 'the microphone is open again, while the sound stays off');
  await page.getByRole('button', { name: 'Undeafen' }).first().click(); // the button in the app brings everything back
  await soon(async () => !(await mine('deaf')) && !(await views()).some(Boolean), 'the sound is back everywhere');
  await choose('Leave the voice channel');
  await soon(async () => !(await mine('channelId')) && !(await entry('Leave the voice channel'))[1], 'the call is over');
  // Keys that work while another program is in front are registered with the system, and only these.
  const registered = (keys) => app.evaluate(({ globalShortcut }, k) => k.map((x) => globalShortcut.isRegistered(x)), keys);
  assert.deepEqual(await registered(['Control+Shift+F9', 'Control+Shift+F10', 'Control+Shift+F12', 'Control+K']), process.platform === 'darwin' ? [false, false, false, false] : [true, true, false, false]);
  const [first, changed] = [certificate('first'), certificate('changed')], secure = 'https://localhost:34790';
  const answer = (response) => app.evaluate(({ dialog }, r) => { global.asked = []; dialog.showMessageBox = async (_, o) => { global.asked.push(o.detail); return { response: r }; }; }, response);
  await serve('Hollow', first);
  await answer(0);
  const add = async () => {
    await page.locator('.tile-btn.add').click();
    await page.getByLabel(/address of another White Rabbit server/).fill(secure);
    await page.getByRole('button', { name: 'Join', exact: true }).click();
  };
  await add();
  await page.getByText("certificate wasn't accepted").waitFor();
  assert.ok((await app.evaluate(() => global.asked))[0].includes(first.print));
  await answer(1);
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  const hollow = await windowAt(app, 'app://localhost--34790');
  await hollow.getByText("This server isn't set up yet").waitFor();
  const status = () => hollow.evaluate(() => fetch('/api/info').then(async (r) => [r.status, (await r.json()).error ?? '']));
  assert.equal((await status())[0], 200);
  const old = servers.pop();
  await new Promise((r) => { old.on('exit', r); old.kill(); });
  await serve('Hollow', changed);
  const [code, text] = await status();
  assert.equal(code, 502);
  assert.match(text, /certificate isn't valid/);
  console.log('desktop app: all steps passed');
} catch (e) {
  console.error(e, errors);
  process.exitCode = 1;
} finally {
  const child = app?.process(), stuck = setTimeout(() => { console.error('the app did not close by itself'); process.exitCode = 1; child?.kill('SIGKILL'); }, 20_000);
  await app?.close().catch(() => {});
  clearTimeout(stuck);
  site.close();
  clearTimeout(last);
  await Promise.all(servers.map((s) => new Promise((r) => { s.on('exit', r); s.kill(); })));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
