// A server with several communities, the menu of a person, the @ button, the AFK channel and the patch notes in Chromium. Part of: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-communities-')), shots = process.env.SHOTS;
const callPort = await new Promise((r) => { const s = dgram.createSocket('udp4').bind(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: String(callPort) }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin, errors = [];
const browser = await chromium.launch({
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});
let step = 'start';
const say = (s) => { step = s; console.log('-', s); };
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
async function person(name, at) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write', 'microphone', 'camera'] }), page = await ctx.newPage();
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
const community = async (p, tab) => { await p.locator('.guild-name').click(); await p.getByRole('menuitem', { name: 'Community settings' }).click(); await p.getByRole('tab', { name: tab, exact: true }).click(); };
const item = (p, name, role = 'menuitem') => p.getByRole(role, { name, exact: true });
const entries = (p, where = '.menus > .menu') => p.locator(`${where} > .menu-entry > button`).allTextContents();
const member = (p, name) => p.locator('.members .person', { hasText: name });
const top = (p) => p.locator('dialog').last();
const api = (p, ...args) => p.evaluate(async (a) => (await import('/js/store.js')).api(...a), args);
const guildId = (p) => p.evaluate(async () => (await import('/js/store.js')).state.guildId);

try {
  say('two people join');
  const ada = await person('Ada Moreau', new URL(setup).pathname);
  await ada.getByRole('tab', { name: 'General', exact: true }).click();
  await ada.getByLabel('New accounts').selectOption('invite');
  await ada.getByLabel('Newcomers').selectOption('0');
  await ada.getByRole('button', { name: 'Save', exact: true }).click();
  await ada.getByText('Settings saved').waitFor();
  assert.ok(await ada.getByLabel('New accounts').isVisible(), 'Save keeps the page open');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ada.locator('.composer').waitFor();
  await ada.getByLabel('New accounts').waitFor({ state: 'detached' });
  const home = await guildId(ada), link = `/invite/${(await api(ada, 'POST', `/guilds/${home}/invites`, { hours: 0, maxUses: 0 })).code}`;
  const ben = await person('Ben Okafor', link);
  await ben.locator('.composer').waitFor();
  await api(ada, 'POST', `/guilds/${home}/roles`, { name: 'Anglers' });

  say('roles and single permissions from the menu');
  await member(ada, 'Ben Okafor').click({ button: 'right' });
  await item(ada, 'Roles').click();
  await item(ada, 'Anglers', 'menuitemcheckbox').click();
  await ada.locator('[role=menuitemcheckbox][aria-checked=true]', { hasText: 'Anglers' }).waitFor(); // the menu stays and shows it
  // The server role stands above them, as a choice of its own.
  const servers = item(ada, 'Member', 'menuitemradio'), places = await Promise.all([ada.getByText('Server role', { exact: false }).first().boundingBox(), servers.boundingBox(), ada.locator('.menu .menu hr').boundingBox(), ada.getByText('Community roles').boundingBox(), item(ada, 'Anglers', 'menuitemcheckbox').boundingBox()]);
  assert.deepEqual(places.map((b) => b.y), places.map((b) => b.y).sort((x, y) => x - y), 'server role, a line, community roles');
  assert.equal(await servers.getAttribute('aria-checked'), 'true');
  assert.equal(await item(ada, 'SuperAdmin', 'menuitemradio').count(), 0, 'not given here');
  await shot(ada, 'menu-roles');
  await item(ada, 'Server assistant', 'menuitemradio').click();
  await top(ada).getByRole('button', { name: 'Cancel' }).click();
  await member(ada, 'Ben Okafor').click({ button: 'right' });
  await item(ada, 'Permissions…').click();
  await top(ada).getByText('Server permissions').waitFor();
  await top(ada).getByRole('button', { name: 'Change', exact: true }).click();
  await item(ada, 'Server assistant', 'menuitemradio').click();
  await shot(ada, 'server-role-ask');
  await top(ada).getByRole('button', { name: 'Give the role' }).click();
  await top(ada).getByText('Handles reports and bans from the server').waitFor();
  const permission = (name) => top(ada).locator('.perm', { hasText: name });
  await permission('Kick members').click();
  await permission('Kick members').getByText('given to Ben Okafor alone').waitFor();
  await permission('Send messages').getByText('from everyone’s role').waitFor();
  assert.ok(await permission('Send messages').locator('input').isDisabled(), 'what a role allows is not taken away here');
  await shot(ada, 'permissions');
  await top(ada).getByRole('button', { name: 'Save', exact: true }).click();
  await ada.locator('dialog').waitFor({ state: 'detached' });
  await member(ada, 'Ben Okafor').click({ button: 'right' });
  await item(ada, 'Moderation').hover();
  await item(ada, 'Kick').waitFor();
  assert.ok(!(await ada.locator('.menu .menu .menu-entry').allTextContents()).some((x) => x.includes('White Rabbit')), 'the server has no place in this menu');
  await shot(ada, 'menu-moderation');
  for (const name of ['Time out', 'Kick', 'Ban']) assert.ok(!(await entries(ada)).includes(name), name);
  assert.ok((await entries(ada)).includes('Block'));
  await ada.keyboard.press('Escape');
  await ada.locator('.menu').first().waitFor({ state: 'detached' });

  say('a volume and a message from the menu');
  await member(ada, 'Ben Okafor').click({ button: 'right' });
  await ada.getByLabel('Volume of Ben Okafor').fill('0.4');
  assert.equal(await ada.evaluate(async () => Object.values((await import('/js/store.js')).prefs.volumes)[0]), 0.4);
  await ada.getByLabel('Message @Ben Okafor').fill('Tight lines!');
  await shot(ada, 'menu');
  await ada.keyboard.press('Enter');
  await ada.getByText('Sent to Ben Okafor').waitFor();
  await ben.locator('.person-tile').waitFor(); // the conversation shows up at the top
  await api(ada, 'POST', `/guilds/${home}/channels`, { name: 'Away', type: 'voice' });

  say('the @ button, and the menu on a mention and on an author');
  await ben.getByRole('button', { name: 'Mention someone' }).click();
  await ben.locator('.hints .off', { hasText: 'Anglers' }).getByText('Only people with the permission can mention this role.').waitFor();
  await ben.locator('.hints .off', { hasText: '@everyone' }).waitFor();
  await shot(ben, 'mention');
  await ben.locator('.hints li', { hasText: 'Ada Moreau' }).click();
  await ben.keyboard.type('hello'); await ben.keyboard.press('Enter');
  await ben.locator('.msg .mention, .log .mention').first().click({ button: 'right' });
  await ben.getByLabel('Message @Ada Moreau').waitFor();
  assert.ok((await entries(ben)).every((x) => !['Moderation', 'Roles', 'Permissions…'].includes(x)), 'nothing that Ben may not do');
  await ben.keyboard.press('Escape');
  await ada.locator('.log .avatar').last().click({ button: 'right' });
  await ada.getByLabel('Message @Ben Okafor').waitFor();
  await ada.keyboard.press('Escape');

  say('someone is invited to create a community, and sees no other');
  await manage(ada, 'Communities');
  await ada.getByRole('button', { name: 'Invite someone to create a community' }).click();
  await ada.getByRole('button', { name: 'Make the link' }).click();
  await ada.getByText('This link works once.').waitFor();
  const made = new URL(await top(ada).locator('input').inputValue()).pathname;
  await ada.keyboard.press('Escape');
  const dora = await person('Dora Lind', made);
  await dora.getByLabel('Name of your new community').fill('Harbour');
  await dora.getByRole('button', { name: 'Create community' }).click();
  await dora.locator('.composer').waitFor();
  const harbour = await guildId(dora);
  assert.deepEqual(await dora.evaluate(async () => { const { state } = await import('/js/store.js'); return [state.guilds.size, state.me.mayCreate]; }), [1, false]);
  assert.ok(!(await dora.evaluate(async () => JSON.stringify([...(await import('/js/store.js')).state.users.values()]))).includes('ben_okafor'));

  say('limits from above, and lower ones inside');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await manage(ada, 'Communities');
  const row = ada.locator('.hosted li', { hasText: 'Harbour' });
  await row.getByRole('button').last().click();
  await ada.getByRole('menuitem', { name: 'Set its limits…' }).click();
  await ada.getByRole('dialog', { name: 'Limits of Harbour' }).getByLabel('Members').fill('20');
  await top(ada).getByLabel('Largest file in MB').fill('50');
  await top(ada).getByRole('button', { name: 'Save', exact: true }).click();
  await row.getByText(/20 members/).waitFor();
  await shot(ada, 'communities');
  await community(dora, 'Limits');
  await dora.getByText(/20 members · files up to 50 MB/).waitFor();
  await dora.getByRole('spinbutton', { name: 'Members' }).fill('10');
  await dora.getByRole('button', { name: 'Save', exact: true }).click();
  await dora.getByText('Settings saved').waitFor();
  await shot(dora, 'limits');
  await dora.getByRole('button', { name: 'Save and close' }).click();

  say('the SuperAdmin visits with the switch on, and the owner is told');
  await row.getByRole('button').last().click();
  await item(ada, 'Suspend…').waitFor();
  assert.equal(await ada.getByRole('menuitem', { name: 'Join with admin rights…' }).count(), 0);
  await ada.keyboard.press('Escape');
  await item(ada, 'Suspend…').waitFor({ state: 'detached' });
  await ada.getByLabel('Let me join any community').check();
  await ada.waitForTimeout(300);
  await row.getByRole('button').last().click();
  await ada.getByRole('menuitem', { name: 'Join with admin rights…' }).click();
  await ada.getByRole('button', { name: 'Join', exact: true }).click();
  await dora.getByText('The SuperAdmin joined Harbour').waitFor();
  await shot(dora, 'visit');
  await dora.getByRole('button', { name: 'OK' }).click();
  await member(dora, 'Ada Moreau').waitFor();
  await ada.waitForFunction(async (id) => (await import('/js/store.js')).state.guildId === id, harbour);
  await community(dora, 'Audit log');
  await dora.getByText(/joined with the rights of an admin/).waitFor();
  await dora.keyboard.press('Escape');

  say('people who stay silent go to the AFK channel');
  await ada.evaluate(async (id) => (await import('/js/store.js')).go(id), home);
  const voice = (p, name) => p.locator('.chan', { hasText: name });
  await voice(ada, 'Away').hover();
  await ada.getByRole('button', { name: 'Settings for Away' }).click();
  await ada.getByLabel(/^AFK channel/).check();
  await ada.getByLabel('Minutes without speaking').fill('1');
  await shot(ada, 'afk');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ben.waitForFunction(async (id) => (await import('/js/store.js')).state.guilds.get(id).afk?.minutes === 1, home);
  const at = (p) => p.evaluate(async () => { const { state } = await import('/js/store.js'), { call } = await import('/js/voice.js'); return state.guilds.get(state.guildId).channels.find((c) => c.id === call.channelId)?.name; });
  for (const p of [ada, ben]) await voice(p, 'Welcome').last().locator('button').first().click();
  for (const p of [ada, ben]) await p.waitForFunction(() => document.querySelectorAll('.tile').length === 2, null, { timeout: 20_000 });
  await ben.evaluate(async (id) => { (await import('/js/voice.js')).toggleMute(); (await import('/js/store.js')).state.guilds.get(id).afk.minutes = 0.05; }, home); // three seconds
  await ben.getByText(/^You were moved to Away/).waitFor();
  for (let i = 0; i < 50 && (await at(ben)) !== 'Away'; i++) await ben.waitForTimeout(100);
  assert.equal(await at(ben), 'Away');
  assert.equal(await at(ada), 'Welcome', 'who speaks stays');
  await ben.getByText('This is the AFK channel.').waitFor();
  assert.equal(await ben.evaluate(async () => (await import('/js/voice.js')).maySpeak()), false);
  await shot(ben, 'afk-moved');
  await voice(ben, 'Welcome').last().locator('button').first().click();
  await ben.evaluate(async (id) => { const v = await import('/js/voice.js'), { state } = await import('/js/store.js'); v.call.screen = new MediaStream(); state.guilds.get(id).afk.minutes = 0.05; }, home);
  await ben.waitForTimeout(5500);
  assert.equal(await at(ben), 'Welcome', 'who shares the screen stays');
  await ben.evaluate(async () => { (await import('/js/voice.js')).call.screen = null; });

  say('what is new shows once after an update');
  await ben.evaluate(() => { const p = JSON.parse(localStorage.prefs); delete p.seenNotes; localStorage.prefs = JSON.stringify(p); });
  await ben.reload();
  await ben.getByRole('heading', { name: "What's new in White Rabbit 1.1" }).waitFor();
  await shot(ben, 'whats-new');
  await top(ben).getByRole('button', { name: 'Close' }).last().click();
  await ben.reload();
  await ben.locator('.composer, .stage').first().waitFor();
  await ben.waitForTimeout(800);
  assert.equal(await ben.locator('.whats-new').count(), 0);

  say('nothing readable reaches the server');
  const disk = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f));
  assert.ok(!disk.some((b) => b.includes('Tight lines')));
  assert.deepEqual(errors, []);
  console.log('all steps passed');
} catch (e) {
  console.error(`FAILED during "${step}"\n`, e, errors);
  if (shots) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: path.join(shots, `fail-${i}.png`) });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
