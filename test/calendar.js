// Calendars, silenced and muted people, profile tags, streams in full screen and the server update in Chromium. Part of: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-calendar-')), shots = process.env.SHOTS;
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
const chan = (p, name) => p.locator('.chan button', { hasText: name }).first();

try {
  say('two people join');
  const ada = await person('Ada Moreau', new URL(setup).pathname);
  await ada.getByRole('tab', { name: 'General', exact: true }).click();
  await ada.getByLabel('New accounts').selectOption('invite');
  await ada.getByLabel('Newcomers').selectOption('0');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ada.locator('.composer').waitFor();
  const link = await ada.evaluate(async () => { const { api, state } = await import('/js/store.js'); return `/invite/${(await api('POST', `/guilds/${state.guildId}/invites`, { hours: 0, maxUses: 0 })).code}`; });
  const join = async (name) => { const p = await person(name, link); await p.locator('.composer').waitFor(); return p; };
  const ben = await join('Ben Okafor'), chi = await join('Chi Nguyen');

  const dialog = (p, name) => p.getByRole('dialog', { name }), can = (p, name) => p.getByRole('button', { name, exact: true });
  const localDay = (n) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const menuOf = async (p, name) => { await p.locator('.members .person', { hasText: name }).click({ button: 'right' }); };

  say('tags in the profile');
  await can(ben, 'Settings').click();
  for (const t of ['Diablo IV', 'chess']) { await ben.getByLabel('Tags', { exact: true }).fill(t); await ben.getByLabel('Tags', { exact: true }).press('Enter'); }
  await ben.getByLabel('Tags', { exact: true }).fill('DCS World'); // typed but not added
  await ben.locator('.chip.tag').nth(1).waitFor();
  await shot(ben, 'tags-edit');
  await can(ben, 'Save and close').click();
  await ada.locator('.members .person', { hasText: 'Ben Okafor' }).click();
  await ada.locator('.chip.tag', { hasText: 'DCS World' }).waitFor();
  assert.deepEqual(await ada.locator('.chip.tag').allTextContents(), ['Diablo IV', 'chess', 'DCS World']);
  await shot(ada, 'tags-profile');
  await ada.keyboard.press('Escape');

  say('a calendar channel');
  await ada.evaluate(async () => { const { openModal } = await import('/js/ui.js'), { ChannelDialog } = await import('/js/settings.js'), { state } = await import('/js/store.js'); openModal(ChannelDialog, { g: state.guilds.get(state.guildId) }); });
  const make = dialog(ada, 'Create channel');
  await make.getByText('Calendar', { exact: true }).click();
  assert.equal(await make.getByLabel('Name', { exact: true }).inputValue(), 'Calendar');
  await shot(ada, 'calendar-create');
  await can(make, 'Create').click();
  await can(ada, 'New event').click();
  const edit = dialog(ada, 'New event'), week = localDay(7);
  await edit.getByLabel('Title').fill('Raid night');
  await edit.getByLabel('First day').fill(week);
  await edit.getByLabel('Start time').fill('20:00');
  await edit.getByLabel('End time').fill('22:30');
  assert.equal(await edit.getByLabel('Last day').inputValue(), week);
  await edit.getByLabel('Repeats').selectOption('week');
  await edit.getByLabel('Place (optional)').fill('Voice channel Welcome');
  await edit.getByLabel('Description (optional)').fill('Bring **potions**.');
  await edit.locator('.colors label').nth(3).click();
  await edit.locator('.guests li', { hasText: 'Ben Okafor' }).click();
  await shot(ada, 'calendar-edit');
  await can(edit, 'Add event').click();
  await edit.waitFor({ state: 'detached' });

  say('the invited person sees a badge, opens it and answers');
  await ben.locator('.chan', { hasText: 'Calendar' }).locator('.badge').waitFor();
  assert.equal(await chi.locator('.chan', { hasText: 'Calendar' }).locator('.badge').count(), 0);
  for (const p of [ben, chi]) { await chan(p, 'Calendar').click(); await p.locator('.calendar-bar').waitFor(); await can(p, 'List').click(); }
  await ben.locator('.agenda-row', { hasText: 'Raid night' }).nth(1).waitFor(); // it repeats
  await ben.getByText('You are invited').first().waitFor();
  await ben.locator('.agenda-row', { hasText: 'Raid night' }).first().click();
  const event = (p) => dialog(p, 'Raid night');
  await can(event(ben), 'Going').click();
  await event(ben).getByRole('heading', { name: 'Going · 1' }).waitFor();
  await event(ben).locator('strong, b', { hasText: 'potions' }).waitFor();
  assert.equal(await can(event(ben), 'Edit').count(), 0);
  await shot(ben, 'calendar-event');
  await ben.keyboard.press('Escape');
  await ben.locator('.agenda-row', { hasText: '1 going' }).waitFor();
  assert.equal(await ben.locator('.agenda-row', { hasText: '1 going' }).count(), 1, 'an answer is for one date');
  await chi.locator('.agenda-row').first().click();
  await can(event(chi), 'Maybe').click();
  await can(ada, 'List').click();
  await ada.locator('.agenda-row').first().click();
  await event(ada).getByRole('heading', { name: 'Maybe · 1' }).waitFor();
  await can(event(chi), 'Maybe').click(); // takes it back
  await event(ada).getByRole('heading', { name: 'Maybe · 1' }).waitFor({ state: 'detached' });
  await chi.keyboard.press('Escape');

  say('changing it, and cancelling one date');
  await can(event(ada), 'Edit').click();
  await dialog(ada, 'Edit event').getByLabel('Start time').fill('21:00');
  assert.equal(await dialog(ada, 'Edit event').getByLabel('End time').inputValue(), '23:30');
  await can(dialog(ada, 'Edit event'), 'Save').click();
  await ben.getByText('The date, the time or the place of this event changed.').waitFor();
  const count = await chi.locator('.agenda-row').count();
  await can(event(ada), 'Cancel this date').click();
  await dialog(ada, 'Cancel this date?').getByRole('button', { name: 'Cancel this date' }).click();
  await chi.waitForFunction((n) => document.querySelectorAll('.agenda-row').length <= n && !document.querySelector('.agenda-row small')?.textContent.includes('going'), count);
  await event(ada).waitFor({ state: 'detached' });

  say('the server learns nothing about it, and the app reminds people');
  await can(ada, 'New event').click();
  const at = new Date(Date.now() + 10 * 60_000), hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  await edit.getByLabel('Title').fill('Quick duel');
  await edit.getByLabel('First day').fill(`${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`);
  await edit.getByLabel('Start time').fill(hhmm);
  await edit.getByLabel('Everyone who sees this calendar').check();
  await can(edit, 'Add event').click();
  await ben.getByText(/Quick duel: It starts at/).waitFor({ timeout: 20_000 });
  const dated = async (title, start, end, color, more = {}) => ada.evaluate(async ({ more, ...x }) => { const { api, state, findChannel } = await import('/js/store.js'), { seal } = await import('/js/crypto.js'), c = findChannel(state.channelId); await api('POST', `/channels/${c.id}/messages`, { event: true, mentions: {}, sealed: await seal(c, 'message', { body: '', event: { ...x, zone: 'UTC', guests: 'all', ...more } }) }); }, { title, start, end, color, more });
  await dated('LAN party', localDay(3), localDay(5), 1, { allDay: true });
  await dated('Movie evening', `${localDay(1)}T19:00`, `${localDay(1)}T22:00`, 2, { repeat: 'week' });
  await dated('Council', `${localDay(2)}T18:00`, `${localDay(2)}T19:00`, 4);
  await ben.locator('.agenda-row', { hasText: 'LAN party' }).first().waitFor();
  await shot(ben, 'calendar-list');
  await can(ada, 'Month').click();
  await can(ada, 'Next month').click();
  await ada.locator('.event', { hasText: 'Movie evening' }).first().waitFor();
  await shot(ada, 'calendar-month');
  const stored = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.db/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'latin1')).join('');
  for (const secret of ['Raid night', 'Quick duel', 'potions', 'LAN party']) assert.ok(!stored.includes(secret), secret);

  say('the calendar is still there after a reload');
  await chi.reload();
  await chi.locator('.event, .agenda-row').first().waitFor();
  assert.equal(await chi.getByText("can't be shown").count(), 0);

  say('silenced in writing and in calls, as two choices');
  await chan(ben, 'Welcome').click();
  await ben.locator('.composer').waitFor();
  await menuOf(ada, 'Ben Okafor');
  await ada.getByRole('menuitem', { name: 'Moderation' }).click();
  await ada.getByRole('menuitem', { name: 'Silence…' }).click();
  const quiet = dialog(ada, 'Silence Ben Okafor');
  await quiet.getByLabel(/^Voice/).uncheck();
  await quiet.locator('select').selectOption('60');
  await shot(ada, 'silence');
  await can(quiet, 'Save').click();
  await ben.getByPlaceholder(/a moderator silenced you until/).waitFor();
  assert.ok(await ben.locator('.composer textarea').isDisabled());
  await shot(ben, 'silenced');
  for (const p of [ada, ben, chi]) { await p.locator('.chan button', { hasText: 'Welcome' }).last().click(); }
  for (const p of [ada, ben, chi]) await p.waitForFunction(() => document.querySelectorAll('.tile').length === 3, null, { timeout: 20_000 });
  const speaks = (p) => p.evaluate(async () => (await import('/js/voice.js')).maySpeak());
  assert.equal(await speaks(ben), true);
  await menuOf(ada, 'Ben Okafor');
  await ada.getByRole('menuitem', { name: 'Moderation' }).click();
  await ada.getByRole('menuitem', { name: 'Change the silence…' }).click();
  await quiet.getByLabel(/^Voice/).check(); await quiet.getByLabel(/^Written/).uncheck();
  await quiet.locator('select').selectOption('-1');
  await can(quiet, 'Save').click();
  await ben.getByText('A moderator silenced you. Nobody hears you here.').waitFor();
  assert.equal(await speaks(ben), false);
  await shot(ben, 'silenced-call');
  await menuOf(ada, 'Ben Okafor');
  await ada.getByRole('menuitem', { name: 'Moderation' }).click();
  await ada.getByRole('menuitem', { name: 'Change the silence…' }).click();
  await quiet.getByLabel(/^Voice/).uncheck();
  await can(quiet, 'Save').click();
  await ben.getByText('A moderator silenced you. Nobody hears you here.').waitFor({ state: 'detached' });

  say('muting an admin for oneself');
  const hearing = () => ben.evaluate(async () => (await import('/js/voice.js')).playing().filter((v) => v > 0).length);
  for (let i = 0; i < 100 && (await hearing()) < 2; i++) await ben.waitForTimeout(100); // until both others are connected
  const before = await hearing();
  assert.equal(before, 2);
  await menuOf(ben, 'Ada Moreau');
  await shot(ben, 'mute-menu');
  await ben.getByRole('menuitem', { name: 'Mute for me' }).click();
  assert.equal(await hearing(), before - 1);
  await ben.locator('.tile .hushed').waitFor();
  assert.equal(await ada.locator('.hushed').count(), 0, 'nobody else sees it');

  say('a stream in full screen can be made smaller and left');
  await ada.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }), x = c.getContext('2d'); setInterval(() => { const g = x.createLinearGradient(0, 0, 1280, 720); g.addColorStop(0, '#16324f'); g.addColorStop(1, '#6b2d5c'); x.fillStyle = g; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#f2b134'; x.beginPath(); x.arc(200 + (Date.now() / 10) % 900, 380, 60, 0, 7); x.fill(); }, 50); return c.captureStream(20); }; });
  await ada.locator('.controls').getByRole('button', { name: 'Stream your screen' }).click();
  await can(dialog(ada, 'Stream your screen'), 'Choose what to share').click();
  const tile = ben.locator('.tile.screen');
  await ben.waitForFunction(() => document.querySelector('.tile.screen video')?.videoWidth > 0, null, { timeout: 45_000 });
  await can(tile, 'Full screen').click();
  await can(tile, 'Reduce').waitFor();
  await tile.hover();
  await shot(ben, 'full-screen');
  await ben.waitForFunction(() => document.querySelector('.tile.screen.resting'), null, { timeout: 6000 });
  await ben.mouse.move(300, 300); await ben.mouse.move(320, 320);
  await can(tile, 'Reduce').click();
  await can(tile, 'Full screen').click();
  await can(tile, 'Leave the stream').click();
  await ben.waitForFunction(() => !document.fullscreenElement && !document.querySelector('.tile.screen video'));
  assert.equal(await ben.evaluate(async () => !!(await import('/js/voice.js')).call.channelId), true, 'still in the call');

  say('the server update: button, permission and warnings');
  const report = { version: '1.0.0', app: '1.0.0', agreed: true, how: 'self', latest: { server: '1.0.1', app: '1.0.1' }, checked: Date.now(), problem: null, last: null, docker: false, auto: false, admins: false, pre: false, preReleases: false, installing: null };
  await ada.route('**/api/staff/update**', (r) => { const m = r.request().method(); if (r.request().url().endsWith('/install')) report.installing = m === 'POST' ? { version: '1.0.1', step: 'wait', part: 1, in: 299_000 } : null; r.fulfill({ json: report }); });
  await manage(ada, 'Updates');
  await ada.locator('.server-btn').waitFor();
  await shot(ada, 'server-update');
  await ada.getByLabel('Server managers can update the server').click();
  await ada.waitForFunction(async () => (await (await import('/js/store.js')).api('GET', '/staff/settings')).settings.adminUpdates === true);
  // Releases at first. Pre-releases only after a warning.
  const setting = () => ada.evaluate(async () => (await (await import('/js/store.js')).api('GET', '/staff/settings')).settings.preReleases);
  await ada.getByRole('radio', { name: /^Pre-releases too/ }).click();
  const sure = dialog(ada, 'Get pre-releases too?');
  await sure.waitFor();
  assert.equal(await setting(), false);
  assert.ok(await ada.getByRole('radio', { name: /^Releases/ }).isChecked());
  await shot(ada, 'pre-releases-ask');
  Object.assign(report, { pre: true, preReleases: true });
  await can(sure, 'Get pre-releases').click();
  await ada.getByText('If you go back to releases, this server keeps 1.0.0 until a newer release is out.').waitFor();
  assert.equal(await setting(), true);
  assert.equal(await ada.locator('.server-update .pre-label').count(), 1);
  await shot(ada, 'pre-releases');
  await ada.locator('.server-btn').click();
  const start = dialog(ada, 'Update the server to version 1.0.1?');
  await start.waitFor();
  await shot(ada, 'server-update-start');
  await can(start, 'Server Update').click();
  const warn = (p, ms) => p.evaluate(async (ms) => { const { emit, state, update } = await import('/js/store.js'); state.restart = ms === null ? null : { version: '1.0.1', at: Date.now() + ms }; emit('restart', ms === null ? null : { version: '1.0.1', in: ms }); update(); }, ms);
  await warn(ada, 299_000); await warn(ben, 299_000);
  const follow = dialog(ada, 'Server Update to version 1.0.1');
  await follow.getByText(/The server restarts in 4:5/).waitFor();
  await ben.getByText(/Server Update in 4:5\d/).waitFor();
  await shot(ben, 'warning-5min');
  await can(follow, 'Call it off').click();
  await follow.getByText('The update was called off.').waitFor();
  await warn(ben, 9_500);
  await ben.locator('.countdown b').waitFor();
  await shot(ben, 'warning-10s');
  await warn(ben, null);
  await ben.locator('.countdown').waitFor({ state: 'detached' });

  assert.deepEqual(errors, []);
  console.log('ok');
} catch (e) {
  console.error(`failed during: ${step}`, e, errors);
  if (shots) for (const [i, c] of browser.contexts().entries()) await c.pages()[0]?.screenshot({ path: path.join(shots, `failed-${i}.png`) });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
