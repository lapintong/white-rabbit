// Pictures above the channels and shared templates, in Chromium. Part of: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-pictures-')), shots = process.env.SHOTS;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin, errors = [];
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }).catch((e) => { server.kill(); throw e; });
let step = 'start';
const say = (s) => { step = s; console.log('-', s); };
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
async function person(name, at, more = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1320, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'], ...more }), page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(`${name} during "${step}": ${e.stack}`));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/status of (4\d\d)/.test(m.text())) errors.push(`${name} during "${step}": ${m.text()}`); });
  await page.goto(base + at);
  await page.getByLabel('Pseudonym (optional)').fill(name);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
  await page.getByRole('button', { name: "I've saved it" }).click();
  return page;
}
const manage = async (p, tab) => { await p.getByRole('button', { name: /^Server administration/ }).click(); await p.getByRole('tab', { name: tab, exact: true }).click(); };
const api = (p, ...args) => p.evaluate(async (a) => (await import('/js/store.js')).api(...a), args);
const top = (p) => p.locator('dialog').last();
const closeAll = async (p) => { while (await p.locator('dialog[open]').count()) { await p.keyboard.press('Escape'); await p.waitForTimeout(100); } };
/** A picture made of stripes from left to right: red, green, blue. */
const stripes = (p) => p.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 1500, height: 300 }), g = c.getContext('2d'); ['#f00', '#0f0', '#00f'].forEach((x, i) => { g.fillStyle = x; g.fillRect(i * 500, 0, 500, 300); }); return c.toDataURL('image/png').split(',')[1]; }).then((x) => Buffer.from(x, 'base64'));
// Two frames of 2 × 2, red and blue, that take turns.
const gif = Buffer.from('47494638396102000200910000ff00000000ff00000000000021ff0b4e45545343415045322e30030100000021f904000a0000002c00000000020002000002030400050021f904000a0000002c00000000020002000002034c1205003b', 'hex');
const banner = (p) => p.locator('.sidebar .banner');
/** What is seen in the middle of a picture above the channels. */
const color = async (p) => { const b = await banner(p).boundingBox(), png = (await p.screenshot({ clip: { x: b.x + b.width / 2 - 2, y: b.y + b.height / 2 - 2, width: 4, height: 4 } })).toString('base64'); return p.evaluate(async (x) => { const i = new Image(); i.src = `data:image/png;base64,${x}`; await i.decode(); const c = document.createElement('canvas').getContext('2d'); c.drawImage(i, 0, 0); return [...c.getImageData(1, 1, 1, 1).data].slice(0, 3).map((v) => (v > 200 ? 1 : v < 60 ? 0 : 0.5)).join(); }, png); };
const until = async (p, want, why) => { let now; for (let i = 0; i < 40; i++) { now = await color(p).catch(() => null); if (now === want) return; await p.waitForTimeout(150); } assert.equal(now, want, why); };
const choose = async (p, button, file) => { const asked = p.waitForEvent('filechooser'); await button.click(); await (await asked).setFiles(file); await p.getByRole('dialog', { name: 'Adjust the picture' }).waitFor(); };
const use = async (p) => { await p.getByRole('button', { name: 'Use this picture' }).click(); await p.getByRole('dialog', { name: 'Adjust the picture' }).waitFor({ state: 'detached' }); };

try {
  say('two people join');
  const ada = await person('Ada Moreau', new URL(setup).pathname);
  await ada.getByRole('tab', { name: 'General', exact: true }).click();
  await ada.getByLabel('New accounts').selectOption('invite');
  await ada.getByLabel('Newcomers').selectOption('0');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ada.locator('.composer').waitFor();
  const home = await ada.evaluate(async () => (await import('/js/store.js')).state.guildId), link = `/invite/${(await api(ada, 'POST', `/guilds/${home}/invites`, { hours: 0, maxUses: 0 })).code}`;
  const ben = await person('Ben Okafor', link), png = { name: 'stripes.png', mimeType: 'image/png', buffer: await stripes(ada) };
  await ben.locator('.composer').waitFor();
  assert.equal(await banner(ben).count(), 0, 'the original look has no scene');

  say('the picture of a person, adjusted and kept on the device');
  await ben.locator('.me > button').first().click();
  await ben.getByRole('menuitem', { name: 'Change the look' }).click();
  const editor = ben.getByRole('complementary', { name: 'Your look' }), own = editor.getByRole('button', { name: 'Use my own picture above the channels' });
  const uploads = []; ben.on('request', (r) => { if (r.url().includes('/api/uploads')) uploads.push(r.url()); });
  await choose(ben, own, png);
  await shot(ben, 'above-adjust');
  const cut = ben.getByRole('img', { name: 'The picture. The arrow keys move it.' }), box = await cut.boundingBox();
  await ben.mouse.move(box.x + 300, box.y + 40); await ben.mouse.down(); await ben.mouse.move(box.x + 2, box.y + 40, { steps: 4 }); await ben.mouse.up();
  await use(ben);
  await until(ben, '0,0,1', 'dragged to the blue end');
  await choose(ben, own, png);
  await ben.getByLabel('Size', { exact: true }).fill('3');
  await use(ben);
  await until(ben, '0,1,0', 'the middle is green');
  await editor.getByText('In a browser, your picture only shows on this server.').scrollIntoViewIfNeeded();
  await shot(ben, 'above-own');
  await ben.reload();
  await until(ben, '0,1,0', 'it is there after a reload');
  assert.deepEqual(uploads, [], 'it is not sent anywhere');

  say("the server's picture stands before it, and a community's before that");
  await manage(ada, 'General');
  await choose(ada, top(ada).getByRole('button', { name: 'Choose a picture' }), png);
  for (let i = 0; i < 40; i++) await ada.keyboard.press('ArrowRight');
  await ada.getByRole('img', { name: 'The picture. The arrow keys move it.' }).focus();
  for (let i = 0; i < 40; i++) await ada.keyboard.press('ArrowRight');
  await use(ada);
  await until(ben, '1,0,0', 'the red end, for everyone');
  await top(ada).locator('.above-now img').scrollIntoViewIfNeeded();
  await shot(ada, 'above-server');
  await closeAll(ada);
  await ada.locator('.guild-name').click();
  await ada.getByRole('menuitem', { name: 'Community settings' }).click();
  await ada.getByRole('tab', { name: 'Overview', exact: true }).click();
  await choose(ada, top(ada).getByRole('button', { name: 'Choose a picture' }), png);
  await use(ada);
  await until(ben, '0,1,0', "the community's");
  await top(ada).locator('.above-now img').waitFor();
  await shot(ada, 'above-community');
  await ben.locator('.me > button').first().click();
  await ben.getByRole('menuitem', { name: 'Change the look' }).click();
  await editor.getByText("This community has its own picture, so your choice doesn't show here.").waitFor();
  await editor.getByLabel('Scene above the channels').selectOption('off');
  await ben.waitForTimeout(200);
  assert.equal(await banner(ben).locator('img').count(), 1, 'nobody switches it off for themselves');
  await editor.getByRole('button', { name: 'Undo' }).click();
  await ben.locator('.rail button').first().click();
  await until(ben, '1,0,0', "direct messages show the server's");
  await editor.getByText("This server has its own picture, so your choice doesn't show here.").waitFor();

  say('moving pictures stay whole, and stand still for those who want less motion');
  await api(ada, 'PATCH', `/guilds/${home}`, { banner: null });
  await closeAll(ada);
  await manage(ada, 'General');
  await choose(ada, top(ada).getByRole('button', { name: 'Change picture' }), { name: 'move.gif', mimeType: 'image/gif', buffer: gif });
  await use(ada);
  const now = await ada.evaluate(async () => (await import('/js/store.js')).state.config.banner);
  assert.deepEqual(now.at, [50, 50, 1]);
  assert.equal((await (await fetch(`${base}/files/${now.id}`)).arrayBuffer()).byteLength, gif.length);
  const cleo = await person('Cleo Park', link, { reducedMotion: 'reduce' });
  await banner(cleo).locator('canvas').waitFor();
  await until(cleo, '1,0,0', 'the first picture');
  await ben.waitForFunction(() => document.querySelector('.sidebar .banner img')?.naturalWidth === 2);
  await closeAll(ada);

  say('a template for everyone on this server, with and without the picture');
  await editor.getByLabel('Highlight').fill('#3355ff');
  await editor.getByLabel('Name', { exact: true }).fill('Night pier');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await editor.getByRole('button', { name: 'Share with people here' }).click();
  await ben.getByRole('radio', { name: /Add to this server/ }).check();
  await top(ben).getByText('You have added 0 of 10.').waitFor();
  assert.equal(await ben.getByLabel('Include my own picture').isChecked(), false);
  await shot(ben, 'look-share-server');
  await ben.getByRole('button', { name: 'Add to this server', exact: true }).click();
  await ben.getByText('Night pier is on this server now').waitFor();
  assert.equal((await api(ben, 'GET', '/looks')).looks[0].picture, undefined, 'the picture stays here without the tick');
  await editor.getByRole('button', { name: 'Share with people here' }).click();
  await ben.getByRole('radio', { name: /Add to this server/ }).check();
  await ben.getByLabel('Include my own picture').check();
  await ben.getByRole('button', { name: 'Replace it on this server' }).click();
  await ben.getByRole('dialog', { name: 'Share this look' }).waitFor({ state: 'detached' });
  const { looks } = await api(ben, 'GET', '/looks');
  assert.deepEqual([looks.length, looks[0].by, !!looks[0].picture], [1, undefined, true]);
  await ada.locator('.me > button').first().click();
  await ada.getByRole('menuitem', { name: 'Change the look' }).click();
  const adas = ada.getByRole('complementary', { name: 'Your look' }), tile = adas.locator('.templates button', { has: ada.getByText('Night pier', { exact: true }) });
  await adas.getByText('With a picture · @ben_okafor').waitFor();
  await tile.click();
  await shot(ada, 'look-from-server');
  await api(ada, 'PUT', '/staff/banner', { banner: null });
  await until(ada, '0,1,0', "Ben's picture came along");
  await adas.getByRole('button', { name: 'Remove Night pier' }).click();
  await top(ada).getByRole('button', { name: 'Remove', exact: true }).click();
  await tile.waitFor({ state: 'detached' });
  assert.equal((await fetch(`${base}/files/${looks[0].picture.id}`)).status, 404);
  await ada.reload();
  await until(ada, '0,1,0', 'whoever uses it keeps a copy');

  say('a template in a channel, with the picture, sealed');
  await ben.locator('.rail button', { hasText: 'AM' }).first().click();
  await editor.getByRole('button', { name: 'Share with people here' }).click();
  await ben.getByLabel('Include my own picture').check();
  await ben.getByRole('button', { name: 'Share', exact: true }).click();
  await ben.getByText('Night pier was shared').waitFor();
  const card = cleo.locator('.look-card', { hasText: 'Night pier' });
  await card.getByRole('button', { name: 'Use this look' }).click();
  await until(cleo, '0,1,0', 'it came along, and can be opened');
  await cleo.getByLabel('Scene above the channels').selectOption('hills');
  await banner(cleo).locator('svg').waitFor();

  say('nothing readable reaches the server');
  await new Promise((r) => { server.on('exit', r); server.kill(); });
  const all = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f).toString('latin1')).join('');
  assert.ok(!all.includes('white-rabbit-look'), 'the message with the template is sealed');
  assert.ok(!all.includes('stripes.png') && !all.includes('move.gif'), 'nor the names of the files');
  assert.deepEqual(errors, []);
  console.log('pictures: all steps passed');
} catch (e) {
  console.error(`FAILED during "${step}"\n`, e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
