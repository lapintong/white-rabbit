// Drives the real client in Chromium with several people at once. Run with: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { signRelease } from '../server/release.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-e2e-'));
const shots = process.env.SHOTS;
const callPort = await new Promise((r) => { const s = dgram.createSocket('udp4').bind(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const outside = http.createServer((q, r) => r.end(JSON.stringify({ ip: '203.0.113.7', port: 443, reachable: false }))); // stands in for the site that tests the address
await new Promise((r) => outside.listen(0, '127.0.0.1', r));
// A newer release, and GitHub's answers about it.
const pair = crypto.generateKeyPairSync('ed25519'), update = signRelease({ server: '90.0.0', app: '90.0.0', files: {} }, pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'));
const github = http.createServer((q, r) => r.end(q.url.includes('/assets/') ? update : JSON.stringify({ tag_name: 'v90.0.0', assets: [{ name: 'update.json', id: 1 }] })));
await new Promise((r) => github.listen(0, '127.0.0.1', r));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: String(callPort), UPDATE_TEST_URL: `http://127.0.0.1:${github.address().port}`, UPDATE_TEST_KEY: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), REACH_TEST_URL: `http://127.0.0.1:${outside.address().port}` }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin;
const browser = await chromium.launch({
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});
const errors = [];
let step = 'start';
const say = (s) => { step = s; console.log('-', s); };

function watch(page, name) {
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(`${name} during "${step}": ${e.stack}`));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/status of (4\d\d)|GL Driver Message/.test(m.text())) errors.push(`${name} during "${step}": ${m.text()}`); });
  return page;
}
const manage = async (p, tab) => { await p.getByRole('button', { name: /^Server administration/ }).click(); await p.getByRole('tab', { name: tab }).click(); };
const approve = async (p, names) => {
  await manage(p, 'Requests');
  for (const n of names) await p.locator('.plain-list li', { hasText: n }).getByRole('button', { name: 'Approve' }).click();
  await p.getByText('Nobody is waiting.').waitFor();
  await p.keyboard.press('Escape');
};
/** The username follows from the pseudonym: “Ada Moreau” becomes ada_moreau. */
async function person(name, display, at, waits = true) {
  const ctx = await browser.newContext({ viewport: { width: 1320, height: 820 }, permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'] });
  // The test microphone beeps. Strong noise reduction, which is on from the start, rightly removes that.
  await ctx.addInitScript(() => localStorage.getItem('prefs') ?? localStorage.setItem('prefs', '{"denoise":false}'));
  const page = await ctx.newPage();
  watch(page, name);
  await page.goto(base + at);
  await page.getByLabel('Pseudonym (optional)').fill(display);
  await page.getByRole('button', { name: 'Create account' }).click();
  page.number = await saveNumber(page);
  await (waits ? page.getByRole('heading', { name: 'Waiting for approval' }) : page.locator('.app')).waitFor();
  return page;
}
async function saveNumber(page) {
  const dialog = page.getByRole('dialog', { name: 'Save your account number' });
  await dialog.waitFor();
  const number = await dialog.locator('.secret').textContent();
  assert.match(number, /^([0-9A-HJKMNP-TV-Z]{4} ){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await dialog.getByRole('button', { name: "I've saved it" }).click();
  await dialog.waitFor({ state: 'detached' });
  return number;
}
const signIn = async (p, number) => { await p.getByLabel('Account number', { exact: true }).fill(number); await p.getByRole('button', { name: 'Sign in', exact: true }).click(); };
/** The camera button shows a preview first. */
const camOn = async (p) => { await p.locator('.controls').getByRole('button', { name: 'Turn camera on' }).click(); await turnOn(p); };
const turnOn = async (p) => { await p.locator('.cam-view video').waitFor(); await p.getByRole('button', { name: 'Turn on camera', exact: true }).click(); await p.locator('.cam').waitFor({ state: 'detached' }); };
/** The average color of what someone sees of a person's camera, as [red, green, blue]. */
const seenColor = (p, who) => p.evaluate((n) => {
  const video = [...document.querySelectorAll('.tile')].find((x) => x.textContent.includes(n))?.querySelector('video'), c = Object.assign(document.createElement('canvas'), { width: 16, height: 9 }), x = c.getContext('2d');
  if (!video?.videoWidth) return [0, 0, 0];
  x.drawImage(video, 0, 0, 16, 9);
  const d = x.getImageData(0, 0, 16, 9).data;
  return [0, 1, 2].map((i) => Math.round(d.filter((_, k) => k % 4 === i).reduce((a, b) => a + b, 0) / 144));
}, who);
const untilColor = async (p, who, right, what) => { let c; for (let i = 0; i < 60; i++) { c = await seenColor(p, who); if (right(c)) return; await p.waitForTimeout(250); } assert.fail(`${what}: ${c}`); };
const box = (p) => p.locator('.composer textarea');
const send = async (p, text) => { await p.waitForFunction(() => !document.querySelector('dialog[open]')); await box(p).fill(text); await box(p).press('Enter'); await p.waitForFunction(() => !document.querySelector('.composer textarea').value); };
const openGeneral = async (p) => { await p.getByRole('button', { name: 'Night Garden' }).first().click(); await p.locator('.chan button', { hasText: 'general' }).click(); await box(p).waitFor(); };
const msg = (p, text) => p.locator('.log .msg', { hasText: text }).last();
const shot = async (p, name) => { if (shots) await p.screenshot({ path: path.join(shots, `${name}.png`) }); };
const png = await (async () => {
  const p = await browser.newPage();
  const data = await p.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 640, 360); g.addColorStop(0, '#f2b134'); g.addColorStop(1, '#1f7a6c'); x.fillStyle = g; x.fillRect(0, 0, 640, 360); return c.toDataURL().split(',')[1]; });
  await p.close();
  return Buffer.from(data, 'base64');
})();

try {
  say('create account and server');
  const ada = await person('ada', 'Ada Moreau', new URL(setup).pathname, false);
  // Setting up starts with the address. The test only runs after approval, and turns the app red when people can't get in.
  await ada.getByText('Nothing yet.').waitFor();
  await ada.getByRole('button', { name: 'Test from the internet' }).click();
  await ada.getByText('ifconfig.co learns').waitFor();
  await shot(ada, 'address-ask');
  await ada.getByRole('button', { name: 'Allow and test' }).click();
  await ada.locator('.bad-box').waitFor();
  await ada.getByRole('cell', { name: /^TCP 443/ }).scrollIntoViewIfNeeded();
  await shot(ada, 'ports');
  await shot(ada, 'address-failed');
  await ada.getByLabel('Domain name').fill('chat.nowhere.invalid');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ada.locator('html:not([data-trouble])').waitFor();
  await manage(ada, 'Address');
  await ada.getByRole('button', { name: 'Test from the internet' }).click();
  await ada.getByRole('button', { name: 'Allow and test' }).click();
  await ada.getByText("doesn't lead anywhere yet").last().waitFor();
  await ada.keyboard.press('Escape');
  await ada.locator('.trouble').waitFor();
  await shot(ada, 'trouble');
  await ada.getByRole('button', { name: 'Show how to fix it' }).click();
  await ada.getByRole('button', { name: 'I only use it on this computer' }).click();
  await ada.locator('.trouble').waitFor({ state: 'detached' });
  await ada.getByLabel('Domain name').fill('');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await manage(ada, 'Address');
  await ada.getByRole('button', { name: 'Next section: Server check' }).click();
  await ada.getByRole('button', { name: 'Enter speeds myself' }).click();
  await ada.getByLabel('Upload in Mbit/s').fill('100');
  await ada.getByLabel('Download in Mbit/s').fill('300');
  await ada.getByRole('button', { name: 'Check', exact: true }).click();
  await ada.getByText('people online at once').waitFor();
  await ada.waitForTimeout(200);
  await ada.getByText(/^Server version \d+\.\d+\.\d+ · App version \d+\.\d+\.\d+$/).waitFor();
  await shot(ada, 'check');
  await ada.getByRole('button', { name: 'Use these settings' }).click();
  await ada.getByText('The recommended settings are on').waitFor();
  assert.equal(await ada.evaluate(async () => (await import('/js/store.js')).state.config.streamHeight), 1080);
  await ada.getByRole('tab', { name: 'Updates' }).click();
  await ada.getByText('New versions come from github.com').waitFor(); // nothing is asked before the yes
  if (shots) await ada.screenshot({ path: path.join(shots, 'updates-ask.png') });
  await ada.getByRole('button', { name: 'Allow and check' }).click();
  await ada.getByText('Version 90.0.0 is available.').waitFor();
  await ada.getByText('git checkout v').waitFor(); // this server runs from the repository
  if (shots) await ada.screenshot({ path: path.join(shots, 'updates.png') });
  await ada.getByRole('tab', { name: 'Streaming' }).click();
  await ada.getByLabel('4K streaming').check();
  await ada.getByLabel('Highest frame rate').selectOption('0');
  await ada.waitForFunction(async () => { const { config } = (await import('/js/store.js')).state; return config.streamHeight === 2160 && config.streamFps === 0; });
  await ada.keyboard.press('Escape');
  // The first community is there from the start, with a Welcome channel of each kind, and an admin can rename them.
  await ada.locator('.tile-btn', { hasText: 'AM' }).click();
  await ada.getByRole('heading', { name: 'Welcome', exact: true }).waitFor();
  await ada.locator('.guild-name').click();
  await ada.getByRole('menuitem', { name: 'Leave community' }).waitFor({ state: 'detached' });
  await ada.getByRole('menuitem', { name: 'Community settings' }).click();
  await ada.getByLabel('Community name').fill('Night Garden');
  // The arrows go through the sections, and what was typed stays until it is saved.
  await ada.getByRole('button', { name: 'Next section: Roles' }).click();
  await ada.getByRole('button', { name: 'Create role' }).waitFor();
  await shot(ada, 'sections');
  await ada.getByRole('button', { name: 'Next section: Emoji' }).click();
  await ada.getByRole('button', { name: 'Previous section: Roles' }).click();
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ada.getByText('Settings saved').waitFor();
  await ada.locator('.guild-name', { hasText: 'Night Garden' }).waitFor();
  assert.equal(await ada.locator('.chan button', { hasText: 'Welcome' }).count(), 2);
  for (const [i, name] of [[0, 'general'], [0, 'Lounge']]) {
    await ada.getByRole('button', { name: 'Settings for Welcome' }).nth(i).click();
    await ada.getByLabel('Name', { exact: true }).fill(name);
    await ada.getByRole('button', { name: 'Save and close' }).click();
    await ada.locator('.chan button', { hasText: name }).waitFor();
  }
  await ada.getByRole('heading', { name: 'general', exact: true }).waitFor();

  say('invite two people by link');
  await ada.locator('.guild-name').click();
  await ada.getByRole('menuitem', { name: 'Invite people' }).click();
  const link = ada.getByLabel('Invite link');
  await ada.waitForFunction(() => document.querySelector('[aria-label="Invite link"]')?.value.includes('/invite/'));
  const invite = new URL(await link.inputValue()).pathname;
  await ada.keyboard.press('Escape');
  const [ben, chi] = await Promise.all([person('ben', 'Ben Okafor', invite), person('chi', 'Chi Tran', invite)]);
  await manage(ada, 'Requests');
  await ada.getByText('Invited by @ada_moreau to Night Garden').first().waitFor();
  await shot(ada, 'requests');
  await ada.keyboard.press('Escape');
  await approve(ada, ['Ben Okafor', 'Chi Tran']);
  for (const p of [ben, chi]) await box(p).waitFor();

  say('the SuperAdmin changes settings, nobody else can');
  assert.equal(await ben.getByRole('button', { name: /^Server administration/ }).count(), 0);
  await manage(ada, 'General');
  await ada.getByLabel('Newcomers').selectOption({ label: 'No limits' });
  await ada.getByText('Saved').first().waitFor();
  await shot(ada, 'general');
  await ada.getByRole('tab', { name: 'Network' }).click();
  await ada.getByLabel('Web port (TCP)').waitFor();
  await shot(ada, 'network');
  await ada.keyboard.press('Escape');
  await ada.getByText('Chi Tran').first().waitFor();

  say('messages, formatting and mentions');
  await send(ada, 'Welcome in! **First thing:** pick a night for the `meteor watch`.\n> Clear skies forecast from Thursday');
  await msg(ben, 'Clear skies').locator('strong').waitFor();
  assert.equal(await msg(ben, 'Clear skies').locator('blockquote').count(), 1);
  await send(ben, 'Thursday works. <img src=x onerror=alert(1)> stays plain text');
  assert.equal(await msg(ada, 'stays plain text').locator('.md img').count(), 0);
  await box(ben).pressSequentially('hey @ad');
  await ben.locator('.hints li').first().waitFor();
  await box(ben).press('Enter');
  await box(ben).pressSequentially('can you bring the telescope?');
  await box(ben).press('Enter');
  await ada.locator('.msg.pinged', { hasText: 'telescope' }).waitFor();

  say('typing notice, reply, reaction, edit');
  await box(chi).pressSequentially('hm');
  await ada.getByText('Chi Tran is typing…').waitFor();
  await box(chi).fill('');
  await msg(ada, 'telescope').hover();
  await msg(ada, 'telescope').getByRole('button', { name: 'Reply' }).click();
  await send(ada, 'Yes, and spare batteries');
  await msg(ben, 'spare batteries').locator('.reply-line', { hasText: 'telescope' }).waitFor();
  await msg(ben, 'spare batteries').hover();
  await msg(ben, 'spare batteries').getByRole('button', { name: 'Add reaction' }).click();
  await ben.getByLabel('Search emoji').fill('telescope');
  await ben.getByLabel('Search emoji').press('Enter');
  await ada.locator('.reactions button', { hasText: '🔭' }).click();
  await chi.locator('.reactions button', { hasText: '2' }).waitFor();
  await box(ada).press('ArrowUp');
  await ada.getByLabel('Edit message').fill('Yes, and two spare batteries');
  await ada.getByLabel('Edit message').press('Enter');
  await msg(chi, 'two spare batteries').getByText('edited').waitFor();

  say('attachments');
  const chooser = chi.waitForEvent('filechooser');
  await chi.getByRole('button', { name: 'Attach files' }).click();
  await (await chooser).setFiles([{ name: 'sky.png', mimeType: 'image/png', buffer: png }, { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('bring snacks') }]);
  await send(chi, 'Sky chart and plan');
  await ada.waitForFunction(() => { const i = document.querySelector('.image img'); return i?.complete && i.naturalWidth === 640; });
  await msg(ada, 'Sky chart').getByText('plan.txt').waitFor();

  say('a large file goes in parts and arrives whole');
  await chi.evaluate(() => {
    const bytes = new Uint8Array(40 * 1048576 + 7);
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
    window.sentFile = bytes;
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'film.bin'));
    document.querySelector('.composer textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await send(chi, 'The whole film');
  const digest = (p, get) => p.evaluate(async ([g]) => { const b = await eval(g)(); return [b.byteLength, [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].join()].join(' '); }, [get]);
  const film = ada.waitForEvent('download');
  await msg(ada, 'The whole film').getByRole('button', { name: /film\.bin/ }).click();
  const { createHash } = await import('node:crypto'), copy = fs.readFileSync(await (await film).path());
  assert.equal(`${copy.length} ${[...createHash('sha256').update(copy).digest()].join()}`, await digest(chi, '() => window.sentFile'));

  say('thread');
  await msg(ben, 'Sky chart').hover();
  await msg(ben, 'Sky chart').getByRole('button', { name: 'More actions' }).click();
  await ben.getByRole('menuitem', { name: 'Start thread' }).click();
  await ben.getByLabel('Thread name').fill('Snack list');
  await ben.getByRole('button', { name: 'Start thread' }).click();
  await ben.getByRole('heading', { name: 'Snack list' }).first().waitFor();
  await send(ben, 'Hot chocolate, obviously');
  await ada.getByRole('button', { name: 'Snack list' }).first().waitFor();
  await ben.locator('.chan button', { hasText: 'general' }).click();
  await shot(ada, 'chat');

  say('roles and a private channel');
  await ada.locator('.guild-name').click();
  await ada.getByRole('menuitem', { name: 'Community settings' }).click();
  await ada.getByRole('tab', { name: 'Roles' }).click();
  await ada.getByRole('button', { name: 'Create role' }).click();
  const name = ada.getByLabel('Name', { exact: true });
  await name.fill('Stargazer'); await name.press('Tab');
  await ada.locator('input[type=color]').fill('#7fd4ff');
  await ada.getByLabel('Show separately in the member list').check();
  await shot(ada, 'roles');
  await ada.getByRole('button', { name: 'Close', exact: true }).click();
  await ada.getByRole('button', { name: 'Create channel in Text channels' }).click();
  await ada.getByLabel('Name', { exact: true }).fill('Secret Spot');
  await ada.getByText('Private').click();
  await ada.getByRole('button', { name: 'Create', exact: true }).click();
  await ada.getByRole('heading', { name: 'secret-spot', exact: true }).waitFor();
  assert.equal(await ben.getByText('secret-spot').count(), 0);
  await ada.getByRole('button', { name: 'Settings for secret-spot' }).click();
  await ada.getByRole('tab', { name: 'Permissions' }).click();
  await ada.getByLabel('For role').selectOption({ label: 'Stargazer' });
  await ada.getByRole('radiogroup', { name: 'View channels' }).getByRole('radio', { name: 'Allow' }).click();
  await ada.getByRole('button', { name: 'Close', exact: true }).click();
  await ada.locator('.members .person', { hasText: 'Ben Okafor' }).click();
  await ada.getByLabel('Add a role').selectOption({ label: 'Stargazer' });
  await ben.getByText('secret-spot').waitFor();
  assert.equal(await chi.getByText('secret-spot').count(), 0);
  await ada.getByRole('button', { name: 'Close', exact: true }).click();
  await ada.locator('.chan button', { hasText: 'general' }).click();

  say('search and pins');
  await ada.getByRole('heading', { name: 'general', exact: true }).waitFor(); // the search box belongs to the open channel
  await ada.getByLabel('Search the manual, settings and messages').fill('from:ben_okafor telesc');
  await ada.getByLabel('Search the manual, settings and messages').press('Enter');
  await ada.locator('.results li', { hasText: 'bring the telescope' }).first().waitFor();
  await ada.getByRole('button', { name: 'Close search' }).click();

  say('long history scrolls and loads');
  for (let i = 0; i < 70; i++) await send(ada, `Star ${i}`);
  await msg(chi, 'Star 69').waitFor();
  const atBottom = () => chi.evaluate(() => { const l = document.querySelector('.log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 4; });
  assert.ok(await atBottom(), 'the list follows new messages');
  await chi.reload();
  await msg(chi, 'Star 69').waitFor();
  await chi.waitForTimeout(300);
  assert.ok(await atBottom(), 'the list opens at the bottom');
  await chi.evaluate(() => { document.querySelector('.log').scrollTop = 300; });
  await chi.locator('.msg', { hasText: 'Welcome in!' }).waitFor();
  assert.ok(await chi.evaluate(() => document.querySelector('.log').scrollTop > 300), 'position holds when older messages load');
  await chi.getByRole('button', { name: 'Jump to latest' }).click();

  say('voice channel with three people');
  for (const p of [ada, ben, chi]) { await p.locator('.chan button', { hasText: 'Lounge' }).click(); await p.getByRole('button', { name: 'Leave', exact: true }).waitFor(); }
  for (const p of [ada, ben, chi]) await p.waitForFunction(() => document.querySelectorAll('.tile').length === 3 && !document.querySelector('.tile small'));
  await ada.waitForFunction(() => [...document.querySelectorAll('.tile.speaking')].some((t) => t.textContent.includes('Ben'))); // the test microphone beeps
  for (const p of [ben, ada]) await camOn(p);
  for (const [p, who] of [[ada, 'Ben'], [chi, 'Ben'], [ben, 'Ada'], [chi, 'Ada']]) {
    await p.waitForFunction((n) => { const t = [...document.querySelectorAll('.tile')].find((x) => x.textContent.includes(n)); return t?.querySelector('video')?.videoWidth > 0; }, who);
  }
  // Slow machines need a moment before the camera is really being sent.
  let sent = [];
  for (let i = 0; i < 40 && !sent.some((x) => x.kind === 'video' && x.codec); i++) { await ben.waitForTimeout(250); sent = await ben.evaluate(async () => (await import('/js/voice.js')).sending()); }
  console.log('  sending', [...new Set(sent.map((s) => `${s.codec} ${s.width ? `${s.width}x${s.height}` : s.format} ${s.encoder ?? ''}`))].join(' | '));
  // Neither side gets to see an address of the other: only the made-up ones of the relay.
  const seen = await chi.evaluate(async () => (await import('/js/voice.js')).remoteAddresses());
  assert.ok(seen.length && seen.every((x) => /^198\.1[89]\./.test(x.address) && x.type === 'relay'), JSON.stringify(seen));
  const told = await chi.evaluate(async () => (await import('/js/voice.js')).remoteCandidates());
  assert.ok(told.length && told.every((x) => / 198\.1[89]\.\S+ \d+ typ relay raddr 0\.0\.0\.0 rport 0/.test(x)), told.join('\n'));
  assert.ok(sent.filter((s) => s.kind === 'audio').every((s) => s.codec === 'audio/opus' && /stereo=1/.test(s.format)));
  assert.ok(sent.some((s) => s.kind === 'video') && sent.filter((s) => s.kind === 'video').every((s) => /AV1|VP9|VP8/.test(s.codec)));
  await shot(chi, 'voice');

  say('camera backgrounds: ready-made, own, and never the room by mistake');
  const outsideCalls = [], camera = ben.locator('dialog', { has: ben.locator('.cam') }), options = () => ben.locator('.controls').getByRole('button', { name: 'Camera and background' }).click();
  ben.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(base)) outsideCalls.push(r.url()); });
  await untilColor(chi, 'Ben', ([r, g]) => g > r + 40, 'the test camera is green');
  const streamId = await ben.evaluate(async () => (await import('/js/voice.js')).call.cam.id);
  await options();
  // Test machines draw in software, so a small picture keeps the call itself from suffering.
  await camera.getByLabel('Quality').selectOption('480');
  await camera.getByLabel('Frames').selectOption('15');
  await camera.locator('.back', { hasText: 'Burning gate' }).click();
  await ben.waitForTimeout(200);
  await camera.locator('.cam-view[aria-busy=false] video').waitFor({ timeout: 20000 });
  await shot(ben, 'camera');
  assert.ok((([r, g]) => g > r + 40)(await seenColor(chi, 'Ben')), 'the others see no change before Apply');
  await camera.getByRole('button', { name: 'Apply' }).click();
  await camera.waitFor({ state: 'detached', timeout: 20000 });
  await untilColor(chi, 'Ben', ([r, g]) => r > g + 40, 'the others see the burning gate');
  assert.equal(await ben.evaluate(async () => (await import('/js/voice.js')).call.cam.getVideoTracks()[0].getSettings().height), 480);
  assert.equal(await ben.evaluate(async () => (await import('/js/voice.js')).call.cam.id), streamId, 'the call goes on with the same stream');
  await shot(chi, 'camera-background');
  await options();
  const blue = Buffer.from(await ben.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), x = c.getContext('2d'); x.fillStyle = '#1030e0'; x.fillRect(0, 0, 64, 64); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  const chooseBack = ben.waitForEvent('filechooser');
  await camera.getByRole('button', { name: 'Add your own' }).click();
  await (await chooseBack).setFiles({ name: 'my-secret-wall.png', mimeType: 'image/png', buffer: blue });
  await camera.getByLabel('Zoom').waitFor();
  await camera.getByRole('button', { name: 'Apply' }).click();
  await camera.waitFor({ state: 'detached', timeout: 20000 });
  await untilColor(chi, 'Ben', ([r, g, b]) => b > r + 60 && b > g + 60, 'the others see the own picture');
  // A background that is gone must not turn into a view of the room.
  await ben.locator('.controls').getByRole('button', { name: 'Turn camera off' }).click();
  await ben.evaluate(async () => { const { setPrefs, prefs } = await import('/js/store.js'); setPrefs({ cam: { ...prefs.cam, preview: false, background: 'own-gone' } }); });
  await ben.locator('.controls').getByRole('button', { name: 'Turn camera on' }).click();
  await ben.getByText('no longer on this device').waitFor();
  assert.equal(await ben.evaluate(async () => (await import('/js/voice.js')).call.cam), null);
  await ben.evaluate(async () => { const { setPrefs, prefs } = await import('/js/store.js'); setPrefs({ cam: { ...prefs.cam, background: 'blur' } }); });
  await ben.locator('.controls').getByRole('button', { name: 'Turn camera on' }).click();
  await untilColor(chi, 'Ben', ([r, g]) => g > r + 40, 'blurred, without a preview');
  await ben.evaluate(async () => { const { setPrefs, prefs } = await import('/js/store.js'); setPrefs({ cam: { ...prefs.cam, preview: true, background: 'none' } }); });
  assert.deepEqual(outsideCalls, [], 'hiding the background contacts nobody');
  await ben.locator('.controls').getByRole('button', { name: 'Turn camera off' }).click();
  await ada.waitForFunction(() => ![...document.querySelectorAll('.tile')].find((x) => x.textContent.includes('Ben')).querySelector('video'));
  // Two people who change something at the same moment still hear each other afterwards.
  const beeps = (p, who) => p.waitForFunction((n) => [...document.querySelectorAll('.tile.speaking')].some((t) => t.textContent.includes(n)), who);
  for (let i = 0; i < 6; i++) {
    await Promise.all([ada, ben, chi].map((p) => p.evaluate(async () => { await (await import('/js/voice.js')).toggleCam((await import('/js/camera.js')).startCam); })));
    await ada.waitForTimeout(600);
  }
  await ada.waitForTimeout(500);
  for (const [p, who] of [[ada, 'Ben'], [ada, 'Chi'], [ben, 'Ada'], [ben, 'Chi'], [chi, 'Ada'], [chi, 'Ben']]) await beeps(p, who);
  await ben.locator('.controls').getByRole('button', { name: 'Mute' }).click();

  say('soundboard');
  const board = (p) => p.getByRole('dialog', { name: 'Soundboard' });
  const sounding = (p, who) => p.waitForFunction((n) => [...document.querySelectorAll('.tile')].find((x) => x.textContent.includes(n))?.querySelector('.sounding'), who);
  await ben.locator('.controls').getByRole('button', { name: 'Soundboard' }).click();
  await board(ben).getByRole('button', { name: 'Quack' }).waitFor();
  assert.equal(await board(ben).locator('.board').first().locator('.sound').count(), 12);
  // Every starter sound can be opened, and isn't silent.
  const levels = await ben.evaluate(async () => {
    const { STARTERS } = await import('/js/soundboard.js'), c = new AudioContext();
    return Promise.all(STARTERS.map(async (s) => { const b = await c.decodeAudioData(await (await fetch(s.url)).arrayBuffer()); return [s.id, b.duration, b.getChannelData(0).reduce((top, x) => Math.max(top, Math.abs(x)), 0)]; }));
  });
  assert.ok(levels.every(([, seconds, top]) => seconds > 0.4 && seconds < 8 && top > 0.3), JSON.stringify(levels));
  await board(ben).getByRole('button', { name: 'Drum roll' }).click(); // Ben is muted, and is heard all the same
  await Promise.all([sounding(ada, 'Ben'), sounding(chi, 'Ben'), sounding(ben, 'Ben')]);
  await shot(ada, 'sounding');
  await board(ben).getByRole('button', { name: 'Drum roll' }).click(); // stops it
  await ada.waitForFunction(() => !document.querySelector('.sounding'));
  // Each listener decides how loud sounds are, apart from the voice.
  await ada.locator('.controls').getByRole('button', { name: 'Soundboard' }).click();
  const bensId = await ben.evaluate(async () => (await import('/js/store.js')).state.me.id);
  const benLevel = (p) => p.evaluate(async (id) => (await import('/js/voice.js')).soundLevel(id), bensId);
  await board(ada).getByLabel('Volume of Drum roll, only for you').fill('0');
  await board(ada).getByLabel('Volume of Quack, only for you').fill('1.5');
  await board(ben).getByRole('button', { name: 'Drum roll', exact: true }).click();
  await Promise.all([sounding(ada, 'Ben'), sounding(chi, 'Ben')]);
  assert.equal(await benLevel(ada), 0, 'Ada turned this sound off');
  assert.ok(Math.abs(await benLevel(chi) - 0.6) < 0.01, 'only for herself');
  await board(ada).getByLabel('Volume of Drum roll, only for you').fill('0.5'); // while it plays
  assert.ok(Math.abs(await benLevel(ada) - 0.3) < 0.01);
  await board(ben).getByRole('button', { name: 'Quack', exact: true }).click(); // another sound from the same person
  for (let i = 0; Math.abs(await benLevel(ada) - 0.9) > 0.01; i++) { assert.ok(i < 50, `Quack at ${await benLevel(ada)}`); await ada.waitForTimeout(100); }
  assert.ok(Math.abs(await benLevel(chi) - 0.6) < 0.01);
  await shot(ada, 'sound-volumes');
  await board(ada).getByLabel('Volume of all sounds, only for you').fill('0');
  const tone = (seconds) => { const n = Math.round(8000 * seconds), b = Buffer.alloc(44 + n * 2); b.write('RIFF'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.sin(i / 3) * 20000 * Math.abs(Math.sin(i / 50000) * Math.cos(i / 17000)), 44 + i * 2); return b; };
  const pickSound = async (p, seconds) => { const [f] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('dialog', { name: 'Add a sound' }).getByRole('button', { name: /^Choose a(nother)? / }).click()]); await f.setFiles({ name: 'our_victory-song.wav', mimeType: 'audio/wav', buffer: tone(seconds) }); };
  await board(ada).getByRole('button', { name: 'Add a sound' }).click();
  const adding = ada.getByRole('dialog', { name: 'Add a sound' }), times = async () => [await adding.getByLabel('Start (seconds)').inputValue(), await adding.getByLabel('End (seconds)').inputValue()].map(Number);
  // The app is drawn again in between, as it is whenever someone in the call speaks. That mustn't undo what is being typed.
  const redraw = () => ada.evaluate(async () => { (await import('/js/store.js')).update(); await new Promise((r) => setTimeout(r, 50)); });
  const type = async (label, value) => { await adding.getByLabel(label).fill(String(value)); await redraw(); await adding.getByLabel(label).press('Tab'); await redraw(); };
  await pickSound(ada, 700);
  await ada.getByText('over the 10 MB limit').waitFor();
  await pickSound(ada, 5);
  await adding.getByLabel('End (seconds)').waitFor();
  assert.deepEqual(await times(), [0, 5]);
  assert.equal(await adding.getByLabel('Allow more than 10 seconds').count(), 0);
  // A longer file gives ten seconds at most, wherever its ends are moved.
  await pickSound(ada, 140);
  await adding.getByLabel('Allow more than 10 seconds').waitFor();
  assert.deepEqual(await times(), [0, 10]);
  await type('End (seconds)', 40);
  assert.deepEqual(await times(), [30, 40]);
  await type('Start (seconds)', 20);
  assert.deepEqual(await times(), [20, 30]);
  await adding.getByLabel('End of the part').press('ArrowLeft');
  await redraw();
  assert.deepEqual(await times(), [20, 29.9]);
  const wave = await adding.locator('.wave').boundingBox(), spot = (t) => [wave.x + t / 140 * wave.width, wave.y + 40];
  await ada.mouse.move(...spot(25)); await ada.mouse.down(); await ada.mouse.move(...spot(75), { steps: 4 }); await ada.mouse.up(); // drags the part
  await redraw();
  const [dragged, end] = await times();
  assert.ok(Math.abs(dragged - 70) < 1 && Math.abs(end - dragged - 9.9) < 0.01, `${dragged} to ${end}`);
  await adding.getByLabel('Allow more than 10 seconds').check();
  await type('Start (seconds)', 5);
  await type('End (seconds)', 65);
  assert.deepEqual(await times(), [5, 65]);
  await shot(ada, 'sound-trim');
  await adding.getByLabel('Allow more than 10 seconds').uncheck();
  await redraw();
  assert.deepEqual(await times(), [5, 15]);
  // The files that come out have the right part in them, whatever way they are made.
  const made = await ada.evaluate(async () => {
    const { cut } = await import('/js/trim.js'), c = new AudioContext(), rate = c.sampleRate, max = 2 * 1048576;
    const buffer = c.createBuffer(2, rate * 200, rate); // silent, except from second 20 to 21 on the left and from 24 to 25 on the right
    for (const [i, at] of [[0, 20], [1, 24]]) { const d = buffer.getChannelData(i); for (let n = at * rate; n < (at + 1) * rate; n++) d[n] = Math.sin(n / 20) / 2; }
    const results = [], own = window.AudioEncoder;
    for (const [from, to, browser] of [[18, 28, 'any'], [18, 78, 'new'], [18, 190, 'new'], [18, 78, 'old']]) {
      if (browser === 'old') window.AudioEncoder = undefined;
      const file = await cut(buffer, { from, to }, max), b = await c.decodeAudioData(await file.arrayBuffer());
      window.AudioEncoder = own;
      const loud = (i, a, z) => { const d = b.getChannelData(Math.min(i, b.numberOfChannels - 1)).subarray((a - from) * b.sampleRate, (z - from) * b.sampleRate); return Math.sqrt(d.reduce((sum, x) => sum + x * x, 0) / d.length); };
      results.push({ type: file.type, fits: file.size <= max, size: file.size, off: b.duration - (to - from), channels: b.numberOfChannels, first: loud(0, 20.05, 20.95), second: loud(1, 24.05, 24.95), between: loud(0, 21.1, 23.9) });
    }
    return results;
  });
  assert.deepEqual(made.map((m) => [m.type, m.channels]), [['audio/wav', 2], ['audio/ogg', 2], ['audio/ogg', 2], ['audio/wav', 1]], JSON.stringify(made));
  assert.ok(made.every((m) => m.fits && Math.abs(m.off) < 0.02 && m.first > 0.15 && m.second > 0.15 && m.between < 0.01), JSON.stringify(made));
  assert.equal(await ada.getByLabel('Name', { exact: true }).inputValue(), 'our victory song');
  await ada.getByRole('button', { name: 'Choose an emoji' }).click();
  await ada.getByLabel('Search emoji').fill('trophy');
  await ada.getByLabel('Search emoji').press('Enter');
  await ada.getByRole('button', { name: 'Listen. Only you hear it' }).click();
  await ada.getByRole('button', { name: 'Stop', exact: true }).waitFor();
  await ada.waitForTimeout(500);
  assert.equal(await chi.locator('.sounding').count(), 0, 'trying a file out stays private');
  await shot(ada, 'sound-add');
  await ada.getByRole('dialog', { name: 'Add a sound' }).getByRole('button', { name: 'Add sound', exact: true }).click();
  await board(ada).getByRole('button', { name: 'our victory song', exact: true }).waitFor();
  await board(ben).getByRole('button', { name: 'our victory song' }).click(); // it is there for everyone at once
  await sounding(chi, 'Ben');
  const stored = await ben.evaluate(async () => { const { api } = await import('/js/store.js'), [s] = await api('GET', '/sounds'), b = await (await fetch(`/files/${s.file}`)).arrayBuffer(); return [b.byteLength, (await new AudioContext().decodeAudioData(b)).duration]; });
  assert.ok(stored[0] <= 2 * 1048576 && Math.abs(stored[1] - 10) < 0.01, `only the ten seconds were uploaded: ${stored}`);
  await shot(ben, 'soundboard');
  assert.equal(await board(ben).getByRole('button', { name: 'Delete our victory song' }).count(), 0);
  const volumes = (p) => p.evaluate(async () => (await import('/js/voice.js')).playing());
  assert.ok((await volumes(ada)).some((v) => v === 0) && (await volumes(ada)).some((v) => v === 1), 'the voice stays');
  assert.ok(!(await volumes(chi)).includes(0));
  await board(ada).getByRole('button', { name: 'Delete our victory song' }).click();
  await ada.getByRole('button', { name: 'Delete', exact: true }).click();
  await board(ben).getByRole('button', { name: 'our victory song' }).waitFor({ state: 'detached' });
  for (const p of [ada, ben]) { await p.keyboard.press('Escape'); await board(p).waitFor({ state: 'detached' }); }

  await chi.locator('.controls').getByRole('button', { name: 'Leave' }).click();
  await ada.waitForFunction(() => document.querySelectorAll('.tile').length === 2);

  say('screen share');
  // A canvas stands in for the screen, because there is no desktop to capture here.
  await ben.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { const c = Object.assign(document.createElement('canvas'), { width: 800, height: 500 }), x = c.getContext('2d'); setInterval(() => { x.fillStyle = `hsl(${Date.now() / 20 % 360} 60% 50%)`; x.fillRect(0, 0, 800, 500); }, 50); const s = c.captureStream(20), a = new AudioContext(), o = a.createOscillator(), out = a.createMediaStreamDestination(); o.connect(out); o.start(); s.addTrack(out.stream.getAudioTracks()[0]); return s; }; });
  const share = ben.getByRole('dialog', { name: 'Stream your screen' });
  const open = () => ben.locator('.controls').getByRole('button', { name: 'Stream your screen' }).click();
  await open();
  await share.getByLabel('Resolution').selectOption('2160');
  await share.getByLabel('Frames').selectOption('0');
  await share.getByText('This is demanding').waitFor();
  await shot(ben, 'stream');
  // The speed test fills in what fits, and people can still change it.
  assert.ok(await share.getByLabel('Hardware encoding').isChecked());
  await share.getByRole('button', { name: 'Find the best settings' }).click();
  await share.getByText(/You send [\d.]+ Mbit\/s to the server/).waitFor({ timeout: 30_000 });
  assert.notEqual(await share.getByLabel('Frames').inputValue(), '0');
  await shot(ben, 'stream-speed');
  await share.getByLabel('Resolution').selectOption('2160');
  await share.getByLabel('Frames').selectOption('0');
  await share.getByLabel('With my microphone').check();
  await share.getByRole('button', { name: 'Choose what to share' }).click();
  // On a slow computer the stream starts smaller, and can take 20 seconds to grow to its full size.
  const slowly = { timeout: 45_000 };
  await ada.waitForFunction(() => document.querySelector('.tile.screen video')?.videoWidth === 800, null, slowly);
  await ben.locator('.controls').getByRole('button', { name: 'Mute' }).waitFor(); // it was muted, and the stream turned it on
  await ben.locator('.tile.screen').getByText(/800×500, \d+ fps/).waitFor();
  let limits = []; // they are set once the connection has agreed on the stream
  for (let i = 0; i < 20 && !limits.some((l) => l.maxFramerate); i++) { await ben.waitForTimeout(200); limits = await ben.evaluate(async () => (await import('/js/voice.js')).screenLimits()); }
  assert.ok(limits.every((l) => l.maxFramerate === 240 && l.maxBitrate > 40e6), JSON.stringify(limits));
  // The person watching sets how loud the stream is, up to double, and the voices stay as they are.
  const loudness = () => ada.evaluate(async () => (await import('/js/voice.js')).playing().sort()), slider = ada.getByLabel('Volume of Ben Okafor’s stream, only for you');
  await slider.waitFor();
  await ada.locator('.tile.screen footer').getByText(/^[1-9]\d* fps$/).waitFor();
  assert.equal(await ben.locator('.stream-volume').count(), 0, 'your own stream has no volume');
  const calm = await loudness();
  await slider.fill('0.3');
  assert.deepEqual(await loudness(), [0.3, ...calm.slice(0, -1)].sort());
  await shot(ada, 'stream-volume');
  await slider.fill('2');
  assert.deepEqual(await loudness(), [...calm.slice(0, -1), 2].sort());
  // Above 100% the sound takes another way, so check that it really gets louder there.
  const heard = () => ada.evaluate(async () => (await import('/js/voice.js')).streamLoudness());
  await ada.waitForTimeout(600);
  const loud = await heard();
  await slider.fill('1');
  await ada.waitForTimeout(600);
  const normal = await heard();
  assert.ok(normal > 0.05 && loud > normal * 1.3, `loud ${loud}, normal ${normal}`);
  await ada.getByRole('button', { name: 'Silence this stream, only for you' }).click();
  assert.deepEqual(await loudness(), [0, ...calm.slice(0, -1)].sort());
  await ada.getByRole('button', { name: 'Hear this stream again' }).click();
  assert.deepEqual(await loudness(), calm);
  // Someone who stops watching stays in the call, and the stream isn't sent to them any more.
  const arrived = () => ada.evaluate(async () => (await import('/js/voice.js')).screenBytes());
  for (let i = 0; i < 2; i++) {
    await ada.getByRole('button', { name: 'Stop watching' }).click();
    await ada.waitForFunction(() => !document.querySelector('.tile.screen'));
    let bytes = -1, still = 0; // it takes a moment until the other side has stopped
    for (let n = 0; n < 30 && still < 3; n++) { const now = await arrived(); still = now === bytes ? still + 1 : 0; bytes = now; await ada.waitForTimeout(300); }
    assert.equal(still, 3, 'nothing of the stream arrives');
    assert.deepEqual(await loudness(), [0, ...calm.slice(0, -1)].sort());
    if (!i) await shot(ada, 'stream-left');
    await ada.getByRole('button', { name: 'Watch stream' }).click();
    await ada.waitForFunction(() => { const v = document.querySelector('.tile.screen video'); return v?.videoWidth === 800 && v.currentTime > 0; }, null, slowly);
    for (let n = 0; n < 30 && await arrived() <= bytes; n++) await ada.waitForTimeout(300);
    assert.ok(await arrived() > bytes, 'it arrives again');
    assert.deepEqual(await loudness(), calm);
  }
  await ada.getByRole('button', { name: 'Stop watching' }).click(); // the next stream is shown all the same
  await ben.locator('.controls').getByRole('button', { name: 'Stop sharing' }).click();
  await ada.waitForFunction(() => !document.querySelector('.tile.screen'));
  await open();
  await share.getByLabel('Without my microphone').check();
  await share.getByRole('button', { name: 'Choose what to share' }).click();
  await ada.locator('.tile.screen video').waitFor();
  // A direct connection takes a yes from both sides. Until then neither learns an address.
  const relayOnly = async (p) => (await p.evaluate(async () => (await import('/js/voice.js')).remoteCandidates())).every((x) => / typ relay raddr 0\.0\.0\.0 /.test(x));
  const ways = (p) => p.evaluate(async () => (await import('/js/voice.js')).way());
  const quality = ben.getByRole('dialog', { name: 'Stream quality' }), gear = () => ben.getByRole('button', { name: 'Stream quality' }).click();
  const offerDirect = async () => {
    await gear();
    await quality.getByLabel('Direct to viewers').check();
    await quality.getByText('This gives up some of your privacy').waitFor();
    await quality.getByRole('button', { name: 'Apply' }).click();
    assert.ok(await quality.isVisible(), 'it needs a clear yes');
    await quality.getByLabel('I understand, show my address').check();
    await shot(ben, 'stream-direct');
    await quality.getByRole('button', { name: 'Apply' }).click();
    await quality.waitFor({ state: 'detached' });
    await ada.getByRole('alertdialog', { name: 'Direct connection' }).waitFor();
  };
  const until = async (p, want) => { for (let i = 0; i < 60; i++) { if ((await ways(p)).every((w) => (w === 'relay') === want)) return; await p.waitForTimeout(250); } assert.fail(`${want ? 'relayed' : 'direct'} expected, got ${await ways(p)}`); };
  await offerDirect();
  await shot(ada, 'direct-offer');
  assert.ok(await relayOnly(ada) && await relayOnly(ben));
  await ada.getByRole('button', { name: 'Stay private' }).click();
  await ada.waitForTimeout(1000);
  assert.ok(await relayOnly(ada) && await relayOnly(ben));
  await until(ada, true);
  await gear();
  await quality.getByLabel('Private, through the server').check();
  await quality.getByRole('button', { name: 'Apply' }).click();
  await quality.waitFor({ state: 'detached' });
  await offerDirect();
  await ada.getByRole('button', { name: 'Show my address, go direct' }).click();
  await until(ada, false);
  await until(ben, false);
  await ada.locator('.tile.screen footer').getByText('direct', { exact: true }).waitFor();
  await ada.waitForFunction(() => document.querySelector('.tile.screen video')?.videoWidth > 0);
  // Joining again starts from scratch, on the relay.
  await ada.locator('.controls').getByRole('button', { name: 'Leave' }).click();
  await ada.getByRole('button', { name: 'Join voice' }).click();
  await ada.getByRole('alertdialog', { name: 'Direct connection' }).waitFor();
  await until(ada, true);
  assert.ok(await relayOnly(ada) && await relayOnly(ben));
  await ada.getByRole('button', { name: 'Stay private' }).click();
  await ben.locator('.controls').getByRole('button', { name: 'Unmute' }).waitFor();
  await ada.locator('.tile', { hasText: 'Ben Okafor' }).locator('svg').first().waitFor();
  await ben.locator('.controls').getByRole('button', { name: 'Stop sharing' }).click();

  say('voice settings');
  await ben.locator('.controls').getByRole('button', { name: 'Unmute' }).click();
  const speaks = (yes) => ada.waitForFunction((want) => !![...document.querySelectorAll('.tile.speaking')].find((t) => t.textContent.includes('Ben')) === want, yes);
  const quiet = async (why) => { await ada.waitForTimeout(1000); await speaks(false); for (let i = 0; i < 8; i++) { await ada.waitForTimeout(200); assert.equal(await ada.locator('.tile.speaking', { hasText: 'Ben' }).count(), 0, why); } };
  await speaks(true); // automatic sensitivity lets the beeps through
  await ben.getByRole('button', { name: 'Settings', exact: true }).click();
  await ben.getByRole('tab', { name: 'Voice', exact: true }).click();
  await ben.waitForFunction(() => document.querySelector('.level.open'));
  await ben.getByLabel('Find the sensitivity automatically').uncheck();
  await ben.locator('.settings label.field', { hasText: /^Sensitivity/ }).locator('input').fill('0');
  await quiet('nothing is as loud as the highest threshold');
  await ben.locator('.settings label.field', { hasText: /^Sensitivity/ }).locator('input').fill('-60');
  await speaks(true);
  await shot(ben, 'voice-settings');
  await ben.getByLabel('Microphone volume').fill('0');
  await quiet('the microphone volume is at zero');
  await ben.getByLabel('Microphone volume').fill('1');
  await speaks(true);
  const noise = ben.getByRole('radiogroup', { name: 'Reduce background noise' });
  await noise.getByRole('radio', { name: /^Strong/ }).check();
  // Until the filter has started, the call goes on with the microphone as it was. Changes wait for each other, so after one more it is in use.
  await ben.evaluate(async () => (await import('/js/voice.js')).restartMic());
  await ben.getByLabel('How much to remove').fill('1');
  const sense = ben.locator('.settings label.field', { hasText: /^Sensitivity/ }).locator('input');
  await sense.fill('-30');
  await quiet('strong noise reduction removes most of the beeps');
  assert.ok(await noise.getByRole('radio', { name: /^Strong/ }).isChecked(), 'this device can run it');
  await ben.getByLabel('How much to remove').fill('0.1');
  await speaks(true); // removing only a little lets them through again, without opening the microphone again
  await sense.fill('-60');
  // A recording is made before noise is removed, so that one recording is enough to compare.
  const level = () => ben.evaluate(async () => { const { watchLevel } = await import('/js/mic.js'); let most = -100; const stop = watchLevel((d) => { most = Math.max(most, d.level); }); await new Promise((r) => setTimeout(r, 2500)); stop(); return most; });
  await ben.getByRole('button', { name: 'Record your voice' }).click();
  await ben.getByRole('timer').getByText('0:03').waitFor();
  await quiet('the call does not hear a recording');
  await ben.getByRole('button', { name: 'Stop and listen' }).click();
  await ben.getByRole('button', { name: 'Stop playing' }).waitFor();
  await ben.evaluate(async () => { const { watchLevel } = await import('/js/mic.js'); await new Promise((r) => { const stop = watchLevel(() => { stop(); r(); }); }); }); // it is really playing
  await shot(ben, 'noise');
  const little = await level();
  await ben.getByLabel('How much to remove').fill('1');
  await ben.waitForTimeout(500);
  const much = await level();
  assert.ok(little > much + 15, `the slider works on a recording that is playing: ${little} and ${much}`);
  await quiet('the call does not hear the recording either');
  await ben.getByRole('button', { name: 'Stop playing' }).click();
  await ben.getByRole('button', { name: 'Play the recording' }).waitFor();
  await ben.locator('.recorder').getByRole('button', { name: 'Delete' }).click();
  await ben.getByRole('button', { name: 'Record your voice' }).waitFor();
  for (const name of [/^Off/, /^Light/]) { await noise.getByRole('radio', { name }).check(); await ben.waitForTimeout(500); await speaks(true); }
  await ben.getByRole('button', { name: 'Test the microphone' }).click();
  await ben.getByText('You hear yourself as others would.').waitFor();
  await quiet('the call does not hear a test');
  await ben.getByLabel('Cancel echo').uncheck(); // opens the microphone again, which must not end the silence
  await quiet('nor after changing a setting');
  await ben.getByText('You hear yourself as others would.').waitFor();
  await ben.getByRole('button', { name: 'Stop the test' }).click();
  await speaks(true);
  await ben.getByRole('radio', { name: /^Push to talk/ }).check();
  await quiet('the key is not held');
  await ben.getByRole('button', { name: 'Change key' }).click();
  await ben.keyboard.press('v');
  await ben.locator('.sound-row small', { hasText: /^V$/ }).waitFor();
  await shot(ben, 'push-to-talk');
  await ben.getByRole('button', { name: 'Save and close' }).click();
  await quiet('a new key is not held either');
  await ben.locator('.stage').click({ position: { x: 5, y: 5 } });
  await ben.keyboard.down('v');
  await speaks(true);
  await ben.getByRole('button', { name: 'Talking' }).waitFor();
  await ben.keyboard.up('v');
  await quiet('the key was let go');
  await ben.getByRole('button', { name: /^Hold to talk/ }).hover();
  await ben.mouse.down();
  await speaks(true);
  await ben.mouse.up();
  await quiet('the button was let go');
  await ben.getByRole('button', { name: 'Settings', exact: true }).click();
  await ben.getByRole('tab', { name: 'Voice', exact: true }).click();
  await ben.getByRole('button', { name: 'Reset voice settings' }).click();
  await noise.getByRole('radio', { name: /^Strong/, checked: true }).waitFor(); // the original setting
  await noise.getByRole('radio', { name: /^Light/ }).check();
  await ben.keyboard.press('Escape');
  await speaks(true);
  for (const p of [ada, ben]) await p.locator('.controls').getByRole('button', { name: 'Leave' }).click();

  say('sounds for what happens in a call');
  // None of the original sounds is silent or distorted.
  for (const [kind, loudest] of await ada.evaluate(async () => {
    const { SOUNDS } = await import('/js/sounds.js');
    return Promise.all(Object.values(SOUNDS).flat().map(async ([k, , , make]) => {
      const c = new OfflineAudioContext(1, 48000 * 3, 48000);
      make(c, c.destination, 0.02);
      return [k, (await c.startRendering()).getChannelData(0).reduce((m, x) => Math.max(m, Math.abs(x)), 0)];
    }));
  })) assert.ok(loudest > 0.03 && loudest <= 1.05, `${kind}: ${loudest}`);
  for (const p of [ada, ben]) await p.evaluate(async () => { window.heard = []; (await import('/js/store.js')).on('sound', (kind) => window.heard.push(kind)); });
  const hears = async (p, kinds, why) => {
    await p.waitForFunction((n) => window.heard.length >= n, kinds.length).catch(() => {});
    await p.waitForTimeout(300); // and nothing more
    assert.deepEqual((await p.evaluate(() => window.heard.splice(0))).sort(), [...kinds].sort(), why);
  };
  const press = (p, name) => p.locator('.controls').getByRole('button', { name, exact: true }).click();
  const lounge = (p) => p.locator('.chan button', { hasText: 'Lounge' }).click();
  await lounge(ada);
  await hears(ada, ['join'], 'joining');
  await lounge(ben);
  await hears(ben, ['join'], 'one sound, however many people are there already');
  await hears(ada, ['join'], 'someone else joins');
  await press(ben, 'Mute'); await hears(ben, ['mute']);
  await press(ben, 'Unmute'); await hears(ben, ['unmute']);
  await press(ben, 'Deafen'); await hears(ben, ['deafen'], 'only one sound, although it mutes too');
  await press(ben, 'Undeafen'); await hears(ben, ['undeafen']);
  await hears(ada, [], 'what others do with their microphone stays silent');
  await open();
  await share.getByLabel('With my microphone').check();
  await share.getByRole('button', { name: 'Choose what to share' }).click();
  await hears(ben, ['stream']);
  await hears(ada, ['stream']);
  await ada.locator('.tile.screen video').waitFor();
  await ada.getByRole('button', { name: 'Stop watching' }).click();
  await hears(ben, ['unwatch']);
  await ada.getByRole('button', { name: 'Watch stream' }).click();
  await hears(ben, ['watch']);
  await press(ben, 'Stop sharing');
  await hears(ben, ['unstream']);
  await hears(ada, ['unstream']);
  await ada.evaluate(async () => (await import('/js/store.js')).setPrefs({ inputMode: 'push' }));
  await ada.getByRole('button', { name: /^Hold to talk/ }).hover();
  await ada.mouse.down(); await hears(ada, ['talk']);
  await ada.mouse.up(); await hears(ada, ['untalk']);
  await ada.evaluate(async () => (await import('/js/store.js')).setPrefs({ inputMode: 'voice' }));
  // Each sound has a switch, and one switch covers them all.
  await ada.getByRole('button', { name: 'Settings', exact: true }).click();
  await ada.getByRole('tab', { name: 'Sounds' }).click();
  await ada.getByRole('switch', { name: 'Someone leaves your call' }).uncheck();
  await ada.getByRole('button', { name: 'Play: Someone joins your call' }).click();
  await shot(ada, 'sound-settings');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await press(ben, 'Leave');
  await hears(ben, ['disconnect']);
  await hears(ada, [], 'leaving is turned off');
  await ada.evaluate(async () => { const { setWanted } = await import('/js/sounds.js'); setWanted('leave', true); });
  await lounge(ben);
  await hears(ada, ['join']);
  await press(ben, 'Leave');
  await hears(ada, ['leave'], 'leaving is turned on again');
  await ada.evaluate(async () => (await import('/js/store.js')).setPrefs({ sounds: false }));
  await press(ada, 'Leave');
  await hears(ada, [], 'all sounds are off');
  await ada.evaluate(async () => (await import('/js/store.js')).setPrefs({ sounds: true }));
  await ben.evaluate(() => { window.heard.length = 0; });

  say('friends, direct message and a call');
  for (const p of [ada, ben]) await p.getByRole('button', { name: 'Friends and messages' }).click();
  await ada.getByLabel('Add a friend by username').fill('ben_okafor');
  await ada.getByRole('button', { name: 'Send request' }).click();
  await ben.getByRole('button', { name: /^Requests/ }).click();
  await ben.getByRole('button', { name: 'Accept' }).click();
  await ada.getByRole('button', { name: /^All/ }).click();
  await ada.getByRole('button', { name: 'Message Ben Okafor' }).click();
  await send(ada, 'Pick you up at nine?');
  await ben.locator('.chan.dm', { hasText: 'Ada Moreau' }).locator('.badge').waitFor();
  await ben.locator('.rail').getByRole('button', { name: 'Ada Moreau' }).click(); // an unread conversation has a button of its own
  await ben.locator('.dm-side', { hasText: '@ada_moreau' }).waitFor();
  await ben.locator('.rail').getByRole('button', { name: 'Ada Moreau' }).waitFor({ state: 'detached' });
  await shot(ben, 'dm');
  await ben.getByRole('button', { name: 'Friends', exact: true }).click();
  await ben.getByRole('button', { name: 'Find or start a conversation' }).click();
  await shot(ben, 'dm-find');
  await ben.getByPlaceholder('Who do you want to talk to?').fill('moreau');
  await ben.keyboard.press('Enter');
  await ben.locator('.dm-side', { hasText: '@ada_moreau' }).waitFor();
  await ada.getByRole('button', { name: 'Start video call' }).click();
  await turnOn(ada);
  await ben.getByText('is calling with video').waitFor();
  assert.ok(await ada.evaluate(async () => (await import('/js/voice.js')).call.dialing), 'the caller hears ringing too');
  await ben.getByRole('button', { name: 'Answer with video' }).click();
  await turnOn(ben);
  await ada.waitForFunction(async () => !(await import('/js/voice.js')).call.dialing);
  for (const p of [ada, ben]) await p.waitForFunction(() => document.querySelectorAll('.tile video').length === 2);
  await hears(ada, ['answer'], 'answering has its own sound');
  await hears(ben, ['message', 'answer']);
  await msg(ben, 'Pick you up at nine?').waitFor();
  for (const p of [ada, ben]) await p.waitForFunction(() => document.querySelectorAll('.tile').length === 2 && !document.querySelector('.tile small'));
  await shot(ben, 'dm-call');

  say('names and logos');
  await ada.getByRole('button', { name: /^Server (?!admin)/ }).click();
  await ada.getByRole('menuitem', { name: 'Change name and logo' }).click();
  const logo = Buffer.from(await ada.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 400, height: 200 }), x = c.getContext('2d'); x.fillStyle = '#e0503c'; x.fillRect(0, 0, 400, 200); x.fillStyle = '#ffd166'; x.arc(200, 100, 70, 0, 7); x.fill(); return c.toDataURL().split(',')[1]; }), 'base64');
  const chooseLogo = async () => { const [f] = await Promise.all([ada.waitForEvent('filechooser'), ada.getByRole('button', { name: 'Change logo' }).click()]); await f.setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logo }); };
  await chooseLogo();
  await ada.locator('.logo-cut').hover();
  await shot(ada, 'logo');
  await ada.getByRole('button', { name: 'Use this logo' }).click();
  await ada.locator('.guild-icon img').waitFor();
  await shot(ada, 'server-logo');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  for (const p of [ada, ben]) await p.locator('.tile-btn.home img').waitFor();
  assert.deepEqual(await ben.evaluate(async () => { const b = await createImageBitmap(await (await fetch(document.querySelector('.tile-btn.home img').src)).blob()); return [b.width, b.height]; }), [256, 256]);
  await ada.locator('.rail').getByRole('button', { name: 'Night Garden' }).click({ button: 'right' });
  await ada.getByRole('menuitem', { name: 'Change name and logo' }).click();
  await chooseLogo();
  await ada.getByRole('button', { name: 'Use this logo' }).click();
  await ben.locator('.rail').getByRole('button', { name: 'Night Garden' }).locator('img').waitFor();
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await shot(ada, 'logos');

  say('settings, light theme and small screens');
  await chi.getByRole('button', { name: 'Settings', exact: true }).click();
  await chi.getByRole('tab', { name: 'Video' }).click();
  await chi.getByRole('button', { name: 'Test my camera' }).click();
  await chi.locator('.cam-view video').waitFor();
  await chi.locator('.back', { hasText: 'Forest' }).click();
  await shot(chi, 'video-settings');
  await chi.getByRole('tab', { name: 'Profile' }).click();
  await chi.locator('.cam-view video').waitFor({ state: 'detached' }); // the camera stops with the section out of view
  await chi.getByRole('button', { name: 'Save and close' }).click();
  await chi.getByText('Settings saved').waitFor();
  assert.equal(await chi.evaluate(async () => (await import('/js/store.js')).prefs.cam.background), 'forest');
  await chi.getByRole('button', { name: 'Settings', exact: true }).click();
  await chi.getByLabel('Custom status').fill('Counting stars');
  await chi.getByRole('button', { name: 'Save and close' }).click();
  await chi.getByRole('button', { name: 'Settings', exact: true }).click();
  await chi.getByRole('tab', { name: 'Sounds' }).click();
  const wav = Buffer.alloc(44 + 8000); // a second of silence
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + 8000, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(8000, 40); wav.fill(128, 44);
  const chooseSound = chi.waitForEvent('filechooser');
  await chi.getByRole('button', { name: 'Choose a file: Ringing' }).click();
  await (await chooseSound).setFiles({ name: 'my-ring.wav', mimeType: 'audio/wav', buffer: wav });
  await chi.getByText('my-ring.wav').waitFor();
  await chi.getByRole('button', { name: 'Play: Ringing' }).click();
  await shot(chi, 'sounds');
  await chi.getByRole('tab', { name: 'App' }).click();
  await chi.getByLabel('Theme').selectOption('light');
  await chi.getByRole('button', { name: 'Close', exact: true }).click();
  await chi.locator('.chan button', { hasText: 'general' }).click();
  await chi.waitForTimeout(400);
  await shot(chi, 'light');
  await chi.setViewportSize({ width: 390, height: 780 });
  await chi.getByRole('button', { name: 'Members' }).click();
  await chi.waitForTimeout(300);
  await shot(chi, 'phone');
  assert.ok(await chi.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing overflows on a phone');
  await chi.getByRole('button', { name: 'Open channel list' }).click();
  await chi.waitForTimeout(300);
  await shot(chi, 'phone-list');

  say('French, by choice or for everyone');
  await chi.setViewportSize({ width: 1320, height: 820 });
  if (await chi.locator('.shade').isVisible()) await chi.locator('.shade').click();
  await chi.getByRole('button', { name: 'Settings', exact: true }).click();
  await chi.getByRole('tab', { name: 'Account' }).click();
  await chi.getByLabel('Language').selectOption('fr');
  await chi.getByRole('tab', { name: 'Compte' }).waitFor();
  assert.equal(await chi.evaluate(() => document.documentElement.lang), 'fr');
  await shot(chi, 'french-account');
  await chi.keyboard.press('Escape');
  await chi.locator('.log .msg').last().waitFor();
  await shot(chi, 'french');
  await send(chi, 'Cancel'); // what people write is never translated
  await msg(chi, 'Cancel').waitFor();
  assert.equal(await ben.evaluate(() => document.documentElement.lang), 'en', 'only Chi chose it');
  await manage(ada, 'General');
  await ada.getByLabel('Language for everyone').selectOption('fr');
  await ada.getByLabel('Langue pour tout le monde').waitFor();
  await ben.getByRole('button', { name: 'Paramètres', exact: true }).click();
  await ben.getByRole('tab', { name: 'Compte' }).click();
  assert.ok(await ben.getByLabel('Langue').isDisabled());
  assert.equal(await ben.getByLabel('Langue').inputValue(), 'fr');
  await shot(ben, 'french-for-everyone');
  const visitor = await (await browser.newContext({ locale: 'en-US' })).newPage();
  await visitor.goto(base);
  await visitor.getByRole('button', { name: 'Se connecter', exact: true }).waitFor(); // before signing in as well
  await visitor.context().close();
  await ada.getByLabel('Langue pour tout le monde').selectOption('choice');
  await ada.getByLabel('Language for everyone').waitFor();
  await ada.keyboard.press('Escape');
  assert.ok(await ben.getByLabel('Language').isEnabled());
  await ben.keyboard.press('Escape');
  await chi.getByRole('button', { name: 'Paramètres', exact: true }).click();
  await chi.getByRole('tab', { name: 'Compte' }).click();
  await chi.getByLabel('Langue').selectOption('auto');
  await chi.getByRole('tab', { name: 'Account' }).waitFor();
  await chi.reload();
  await box(chi).waitFor();
  assert.equal(await chi.evaluate(() => document.documentElement.lang), 'en');

  say('change the look: templates, own colors, sharing and undo');

  const attr = (k) => chi.evaluate((key) => document.documentElement.dataset[key], k), paint = (sel, prop) => chi.evaluate(([s, p]) => getComputedStyle(document.querySelector(s))[p], [sel, prop]);
  const editor = chi.getByRole('complementary', { name: 'Your look' }), choose = (name) => editor.locator('.templates button', { has: chi.getByText(name, { exact: true }) }).first().click();
  if (await chi.locator('.shade').isVisible()) await chi.locator('.shade').click();
  await chi.getByRole('button', { name: 'Settings', exact: true }).click();
  await chi.getByRole('tab', { name: 'App' }).click();
  await chi.getByRole('button', { name: 'Change the look' }).click();
  await editor.waitFor();
  assert.equal(await attr('layout'), 'flat', 'everybody starts with the original look');
  await shot(chi, 'look-classic');
  await choose('Wonder');
  assert.equal(await attr('messages'), 'bubbles');
  assert.equal(await paint('.app', 'backgroundColor'), 'rgb(255, 201, 212)');
  await send(chi, 'I like this one');
  assert.equal(await paint('.log .own .body', 'backgroundColor'), 'rgb(217, 30, 74)');
  await shot(chi, 'look-wonder');
  await editor.getByRole('button', { name: 'Dark', exact: true }).click();
  await shot(chi, 'look-wonder-dark');
  for (const t of ['Lagoon', 'Citrus', 'Ink']) { await choose(t); await editor.locator('.templates [aria-pressed=true]', { has: chi.getByText(t, { exact: true }) }).waitFor(); await shot(chi, `look-${t.toLowerCase()}`); }
  await choose('Citrus');
  await editor.getByLabel('Highlight').fill('#3355ff');
  await editor.getByLabel('Name', { exact: true }).fill('Chi blue');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await editor.locator('.templates', { hasText: 'Chi blue' }).waitFor();
  // What a friend sends is only ever read as colors and choices.
  await editor.getByText('Copy or edit as text').click();
  const shared = editor.getByLabel('Template as text');
  await shared.fill(JSON.stringify({ name: '<img src=x>', dark: { ground: 'url(https://evil.example/x)', panel: '#101010', accent: '#00ccaa' }, font: 'x; background: url(//evil.example)', layout: 'float' }));
  await editor.getByRole('button', { name: 'Use this text' }).click();
  await editor.locator('.templates b', { hasText: '<img src=x>' }).waitFor();
  assert.ok(!(await chi.evaluate(() => document.adoptedStyleSheets.map((s) => [...s.cssRules].map((r) => r.cssText).join()).join())).includes('evil'), 'nothing foreign reaches the styles');
  await editor.getByRole('button', { name: 'Undo' }).click();
  await editor.locator('.templates b', { hasText: '<img src=x>' }).waitFor({ state: 'detached' });
  await choose('Lagoon');
  const chooseWall = chi.waitForEvent('filechooser');
  await editor.getByRole('button', { name: 'Use my own picture', exact: true }).click();
  await (await chooseWall).setFiles({ name: 'wall.png', mimeType: 'image/png', buffer: png });
  await chi.waitForFunction(() => getComputedStyle(document.querySelector('.app')).backgroundImage.startsWith('url("blob:'));
  await shot(chi, 'look-picture');
  await chi.reload();
  await chi.locator('.app').waitFor();
  assert.equal(await attr('layout'), 'float', 'the look is still there after a reload');
  await chi.waitForFunction(() => getComputedStyle(document.querySelector('.app')).backgroundImage.startsWith('url("blob:'));
  await openGeneral(chi);
  await chi.locator('.me > button').first().click();
  await chi.getByRole('menuitem', { name: 'Change the look' }).click();
  await editor.getByLabel('Pattern').selectOption('waves');
  await chi.setViewportSize({ width: 390, height: 780 });
  await chi.waitForTimeout(300);
  await shot(chi, 'look-phone');
  assert.ok(await chi.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the editor fits on a phone');
  await chi.setViewportSize({ width: 1320, height: 820 });
  for (const t of ['Hellfire', 'Deep Space', 'Flight Deck', 'Neon Coast', 'Frontline', 'Hardwood', 'Badlands', 'Outbreak', 'Big Hunt', 'Forest Song', 'Night Ops', 'Gridiron', 'Secret Agent', 'Arcade', 'Pocket', 'Quest', 'Starship', 'Blocks', 'Racer']) { await choose(t); await chi.waitForTimeout(150); await shot(chi, `game-${t.toLowerCase().replace(' ', '-')}`); }
  await choose('Chi blue');
  await editor.getByLabel('Name of this template').fill('Chi quest');
  await editor.getByLabel('Font').selectOption('Texturina');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await editor.locator('.templates b', { hasText: 'Chi quest' }).waitFor();
  await editor.locator('.templates b', { hasText: 'Chi blue' }).waitFor({ state: 'detached' });
  await editor.getByRole('button', { name: 'Share with people here' }).click();
  await chi.getByLabel('Where').waitFor();
  await shot(chi, 'look-share');
  await chi.getByRole('button', { name: 'Share', exact: true }).click();
  await chi.getByText('Chi quest was shared').waitFor();
  await openGeneral(ben);
  await ben.locator('.look-card', { hasText: 'Chi quest' }).last().scrollIntoViewIfNeeded();
  await shot(ben, 'look-card');
  await ben.locator('.look-card', { hasText: 'Chi quest' }).getByRole('button', { name: 'Use this look' }).click();
  await ben.waitForFunction(() => getComputedStyle(document.body).fontFamily.includes('Texturina'));
  await ben.locator('.templates b', { hasText: 'Chi quest' }).waitFor();
  await shot(ben, 'look-used');
  await ben.getByRole('button', { name: 'Undo' }).click();
  await ben.waitForFunction(() => document.documentElement.dataset.layout === 'flat');
  assert.equal(await ben.locator('.templates b', { hasText: 'Chi quest' }).count(), 0);
  await ben.getByRole('button', { name: 'Done' }).click();
  await choose('Classic');
  await editor.getByRole('button', { name: 'Done' }).click();

  say('a second device signs in with the account number and reads everything');
  const ctx = await browser.newContext({ viewport: { width: 1320, height: 820 } });
  const ada2 = watch(await ctx.newPage(), 'ada2');
  await ada2.goto(base);
  assert.equal(await ada2.getByLabel('Account number').getAttribute('spellcheck'), 'false'); // some browsers send checked text to a service
  await signIn(ada2, ada.number.slice(0, -4));
  await ada2.getByText("isn't a complete account number").waitFor();
  await signIn(ada2, `${ada.number.slice(0, -4)}${ada.number.endsWith('0000') ? '1111' : '0000'}`);
  await ada2.getByText('no account with that number').waitFor();
  await shot(ada2, 'sign-in');
  await signIn(ada2, ada.number.toLowerCase());
  await ada2.locator('.app').waitFor();
  await openGeneral(ada2);
  await ada2.getByLabel('Search the manual, settings and messages').fill('from:ben_okafor telescope');
  await ada2.getByLabel('Search the manual, settings and messages').press('Enter');
  await ada2.locator('.results li', { hasText: 'bring the telescope' }).first().waitFor();
  await send(ada2, 'Hello from my new laptop');
  await openGeneral(ben);
  await msg(ben, 'from my new laptop').waitFor();
  await send(ben, 'Got it on both');
  await msg(ada2, 'Got it on both').waitFor();
  await openGeneral(ada);
  await msg(ada, 'Got it on both').waitFor();

  say('newcomers cannot read earlier messages unless the channel allows it');
  await ada.getByRole('button', { name: 'Settings for general' }).click();
  await ada.getByText('New members can read earlier messages').click();
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ada.getByText('open history').waitFor();
  await ben.getByText('open history').waitFor();
  await send(ben, 'House rules: bring a red torch');
  const dee = await person('dee', 'Dee Laurent', invite);
  await approve(ada, ['Dee Laurent']);
  await msg(dee, 'House rules: bring a red torch').waitFor({ timeout: 25000 });
  assert.equal(await dee.getByText('Got it on both').count(), 0);
  assert.ok(await dee.locator('.locked').count() > 5);
  await shot(dee, 'newcomer');
  await send(dee, 'Thanks for having me');
  await msg(ada, 'Thanks for having me').waitFor();

  say('matching safety codes');
  const code = async (p, who) => { await p.locator('.members .person', { hasText: who }).click({ button: 'right' }); await p.getByRole('menuitem', { name: 'Verify security keys' }).click(); const t = await p.locator('.safety').textContent(); return t; };
  const [x, y] = [await code(ada, 'Ben Okafor'), await code(ben, 'Ada Moreau')];
  assert.match(x, /^\d{60}$/);
  assert.equal(x, y);
  await ada.getByRole('button', { name: 'The codes match' }).click();
  await ada.getByText('You verified them.').waitFor();
  for (const p of [ada, ben]) await p.keyboard.press('Escape');

  say('a replaced identity stops sending until it is accepted');
  await ben.getByRole('button', { name: 'Settings', exact: true }).click();
  await ben.getByRole('tab', { name: 'Account' }).click();
  const section = (action) => ben.locator('form', { has: ben.getByRole('button', { name: action }) });
  await section('Replace keys').getByLabel('Your account number').fill(chi.number);
  await section('Replace keys').getByRole('button').click();
  await ben.getByText("That isn't this account's number.").waitFor();
  await section('Replace keys').getByLabel('Your account number').fill(ben.number);
  await section('Replace keys').getByRole('button').click();
  await ben.getByText('Your encryption keys were replaced.').waitFor();
  await shot(ben, 'account');
  await ben.getByRole('button', { name: 'Close', exact: true }).click();
  await box(ada).fill('Is that you?');
  await box(ada).press('Enter');
  await ada.getByText('has new security keys').waitFor();
  await shot(ada, 'keys-changed');
  await ada.getByRole('button', { name: 'Accept new keys' }).click();
  await ada.getByRole('dialog').waitFor({ state: 'detached' });
  await send(ada, 'Is that you?');
  await openGeneral(ben);
  await msg(ben, 'Is that you?').waitFor();

  say('a changed account number works, the old one does not');
  await ben.getByRole('button', { name: 'Settings', exact: true }).click();
  await ben.getByRole('tab', { name: 'Account' }).click();
  await section('Get a new number').getByLabel('Your account number').fill(ben.number);
  await section('Get a new number').getByRole('button').click();
  const next = await saveNumber(ben);
  assert.notEqual(next, ben.number);
  await ben.getByRole('button', { name: 'Sign out' }).click();
  await signIn(ben, ben.number);
  await ben.getByText('no account with that number').waitFor();
  await signIn(ben, next);
  await ben.locator('.app').waitFor();
  await openGeneral(ben);
  await msg(ben, 'Is that you?').waitFor();
  await msg(ben, 'Got it on both').waitFor(); // sent before the keys were replaced
  assert.equal(await ben.evaluate(() => localStorage.getItem('accountNumber')), null);

  say('streaming limits reach everyone');
  await manage(ada, 'Streaming');
  await ada.getByLabel('4K streaming').uncheck();
  await ada.getByLabel('Highest resolution').selectOption({ value: '1080' });
  await ada.getByLabel('Highest frame rate').selectOption({ value: '30' });
  for (const c of ['AV1', 'H.265', 'VP9']) await ada.getByLabel(c, { exact: true }).uncheck();
  await shot(ada, 'streaming');
  await ada.getByRole('tab', { name: 'Network' }).click();
  await shot(ada, 'network');
  await ada.getByLabel('Hide internet addresses in calls').uncheck(); // the next call connects directly
  await ben.waitForFunction(async () => !(await import('/js/store.js')).state.config.hideAddresses);
  await ben.waitForFunction(async () => (await import('/js/store.js')).state.config.codecs.length === 2);
  await ada.keyboard.press('Escape');
  await ben.locator('.chan button', { hasText: 'Lounge' }).click();
  await ben.getByRole('button', { name: 'Leave', exact: true }).waitFor();
  await ada.locator('.chan button', { hasText: 'Lounge' }).click();
  await camOn(ada);
  await ben.waitForFunction(() => [...document.querySelectorAll('.tile')].find((x) => x.textContent.includes('Ada'))?.querySelector('video')?.videoWidth > 0);
  let limited = [];
  for (let i = 0; i < 40 && !limited.length; i++) { await ada.waitForTimeout(250); limited = (await ada.evaluate(async () => (await import('/js/voice.js')).sending())).filter((x) => x.kind === 'video' && x.codec); }
  const direct = await ben.evaluate(async () => (await import('/js/voice.js')).remoteAddresses());
  assert.ok(direct.some((x) => x.type === 'host'), JSON.stringify(direct));
  assert.ok(limited.length && limited.every((x) => /H264|VP8/.test(x.codec)), JSON.stringify(limited));
  await ben.evaluate(async () => (await import('/js/store.js')).setPrefs({ share: { height: 2160, fps: 0, mic: true, sound: true } }));
  await open();
  await share.waitFor();
  assert.deepEqual(await share.getByLabel('Resolution').locator('option:enabled').evaluateAll((l) => l.map((x) => x.value)), ['1080', '720']);
  assert.deepEqual(await share.getByLabel('Frames').locator('option').evaluateAll((l) => l.map((x) => x.value)), ['30', '15']);
  await ben.keyboard.press('Escape');
  for (const p of [ada, ben]) await p.locator('.controls').getByRole('button', { name: 'Leave' }).click();
  for (const p of [ada, ben]) await openGeneral(p);

  say('report, promotion, ban and audit log');
  await box(dee).fill('Buy cheap telescopes now');
  await box(dee).press('Enter');
  await dee.getByRole('button', { name: 'Accept new keys' }).click(); // those Ben replaced above
  await send(dee, 'Buy cheap telescopes now');
  await msg(ben, 'cheap telescopes').hover();
  await msg(ben, 'cheap telescopes').getByRole('button', { name: 'More actions' }).click();
  await ben.getByRole('menuitem', { name: 'Report' }).click();
  await ben.getByRole('button', { name: 'Send report' }).click();
  await manage(ada, 'People');
  const row = (n) => ada.locator('.table tr', { hasText: n });
  await row('Dee Laurent').getByText('@ada_moreau').nth(1).waitFor(); // invited by and approved by
  await shot(ada, 'people');
  await ada.getByRole('button', { name: 'Actions for Ben Okafor' }).click();
  await ada.getByRole('menuitem', { name: 'Give the server role “Server assistant”' }).click();
  await ada.getByRole('dialog', { name: 'Make Ben Okafor a server assistant?' }).getByRole('button', { name: 'Give the role' }).click();
  await row('Ben Okafor').getByText('Server assistant').waitFor();
  const saved = ada.waitForEvent('download');
  await ada.getByRole('button', { name: 'Save as CSV' }).click();
  assert.match(fs.readFileSync(await (await saved).path(), 'utf8'), /"Dee Laurent","dee_laurent","Member","Active","ada_moreau","ada_moreau"/);
  await ada.keyboard.press('Escape');
  await manage(ben, 'Reports');
  assert.equal(await ben.getByRole('tab', { name: 'People' }).count(), 0);
  await ben.locator('.reports').getByText('Buy cheap telescopes now').waitFor(); // opened with the moderator's own keys
  await shot(ben, 'reports');
  await ben.getByRole('button', { name: 'Delete message' }).click();
  await ben.getByText('There are no open reports.').waitFor();
  await ben.keyboard.press('Escape');
  await ada.waitForFunction(() => !document.querySelector('.log').textContent.includes('cheap telescopes'));
  // Dee is still fetching the keys to earlier messages when the ban signs them out.
  let release, fetching;
  const held = new Promise((r) => { release = r; }), started = new Promise((r) => { fetching = r; });
  await dee.route('**/files/*', async (r) => { fetching(); const answer = await r.fetch(); await held; await r.fulfill({ response: answer }); });
  await dee.evaluate(async () => { const { findChannel, state } = await import('/js/store.js'); (await import('/js/crypto.js')).wantHistory(findChannel(state.channelId), 1); });
  await started;
  await ben.locator('.members .person', { hasText: 'Dee Laurent' }).click({ button: 'right' });
  await ben.getByRole('menuitem', { name: 'Profile' }).waitFor();
  assert.equal(await ben.getByRole('menuitem', { name: 'Moderation' }).count(), 0, 'a rank on the server gives no power inside the community');
  await ben.getByRole('menuitem', { name: 'Profile' }).click();
  await ben.locator('.block.of-server').getByText('Member', { exact: true }).waitFor();
  await shot(ben, 'profile-server');
  await ben.getByRole('button', { name: 'Ban from the server…' }).click();
  await ben.getByLabel('Reason (optional)').fill('Advertising');
  await ben.getByRole('button', { name: 'Ban', exact: true }).click();
  await dee.getByLabel('Account number', { exact: true }).waitFor();
  await dee.waitForTimeout(500);
  release();
  await dee.waitForTimeout(300);
  await signIn(dee, dee.number);
  await dee.getByText('Advertising').waitFor();
  await manage(ada, 'Audit log');
  await ada.getByText('@ben_okafor banned @dee_laurent: Advertising').waitFor();
  await shot(ada, 'log');
  await ada.keyboard.press('Escape');

  say('nothing readable reaches the server');
  const db = new DatabaseSync(path.join(dir, 'white-rabbit.db'), { readOnly: true });
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n > 70);
  db.close();
  const disk = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f));
  for (const secret of ['white-rabbit-look', 'Chi quest', 'telescope', 'spare batteries', 'red torch', 'bring snacks', 'plan.txt', 'sky.png', 'my-secret-wall', 'Pick you up', 'cheap telescopes', 'fingerprint', ada.number, ada.number.replace(/ /g, '')]) {
    assert.ok(!disk.some((b) => b.includes(secret)), `found “${secret}” in the server's files`);
  }

  say('an app that is too old for the server says so');
  const late = await (await browser.newContext()).newPage();
  await late.route('**/api/info', (r) => r.fulfill({ json: { name: 'White Rabbit', registration: 'open', ready: true, api: 99, oldestApp: 99 } }));
  await late.goto(base);
  await late.getByRole('heading', { name: 'This app needs an update' }).waitFor();
  await shot(late, 'outdated');

  assert.deepEqual(errors, []);
  console.log('all steps passed');
} catch (e) {
  console.error(`FAILED during "${step}"\n`, e, errors);
  if (shots) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: path.join(shots, `fail-${i}.png`) });
  process.exitCode = 1;
} finally {
  await browser.close();
  outside.close();
  github.close();
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
