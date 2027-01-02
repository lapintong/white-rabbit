// The channel list, the order of the buttons, polls and the newest templates in Chromium, with two people. Part of: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-polls-')), shots = process.env.SHOTS;
// Calls go through the server's relay, which needs a port of its own.
const callPort = await new Promise((r) => { const s = dgram.createSocket('udp4').bind(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: String(callPort) }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin, errors = [];
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }), args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
let step = 'start';
const say = (s) => { step = s; console.log('-', s); };
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(300); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
async function person(name, at) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write', 'microphone'] }), page = await ctx.newPage();
  await ctx.addInitScript(() => localStorage.getItem('prefs') ?? localStorage.setItem('prefs', '{"denoise":false}')); // the test microphone only beeps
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
/** The channel list from top to bottom. A line without words is "-". */
const list = (p) => p.locator('.channels').evaluate((ul) => [...ul.querySelectorAll('.cat-head > button:first-child, .chan > button:first-child, .separator')].map((x) => x.textContent.trim() || '-'));
const settles = async (read, want) => { let now; for (let i = 0; i < 60; i++) { now = await read(); try { assert.deepEqual(now, want); return; } catch { await new Promise((r) => setTimeout(r, 50)); } } assert.deepEqual(now, want); };
const menu = async (p, target, item) => { await target.click({ button: 'right' }); await p.locator('.menu').getByText(item, { exact: true }).click(); };
const head = (p, name) => p.locator('.cat-head > button', { hasText: name }), chan = (p, name) => p.locator('.chan > button', { hasText: name }).first();
const add = async (p, what) => { await p.getByRole('button', { name: 'Add to this list' }).click(); await p.locator('.menu').getByText(what, { exact: true }).click(); };

try {
  say('two people join');
  const ada = await person('Ada Moreau', new URL(setup).pathname);
  await ada.getByRole('tab', { name: 'General', exact: true }).click();
  await ada.getByLabel('New accounts').selectOption('invite');
  await ada.getByLabel('Newcomers').selectOption('0');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await ada.locator('.composer').waitFor();
  const link = await ada.evaluate(async () => { const { api, state } = await import('/js/store.js'); return `/invite/${(await api('POST', `/guilds/${state.guildId}/invites`, { hours: 0, maxUses: 0 })).code}`; });
  const ben = await person('Ben Okafor', link);
  await ben.locator('.composer').waitFor();

  say('categories and separators');
  await add(ada, 'Create category');
  await ada.locator('dialog input[name=name]').fill('Game night');
  await ada.getByRole('button', { name: 'Create', exact: true }).click();
  await head(ada, 'Game night').waitFor();
  await add(ada, 'Add a separator');
  await ada.getByRole('button', { name: 'Add', exact: true }).click();
  await settles(() => list(ada), ['Text channels', 'Welcome', 'Voice channels', 'Welcome', 'Game night', '-']);
  await menu(ada, chan(ada, 'Welcome'), 'Add a separator below');
  await ada.locator('dialog input[name=name]').fill('Quiet corner');
  await ada.getByRole('button', { name: 'Add', exact: true }).click();
  await ada.locator('.cat-head', { hasText: 'Text channels' }).getByRole('button', { name: /^Create channel in/ }).click();
  await ada.locator('dialog input[name=name]').fill('reading');
  await ada.getByRole('button', { name: 'Create', exact: true }).click();
  await settles(() => list(ben), ['Text channels', 'Welcome', 'Quiet corner', 'reading', 'Voice channels', 'Welcome', 'Game night', '-']);
  assert.equal(await ben.getByRole('button', { name: 'Add to this list' }).count(), 0);

  say('moving them by menu and by dragging');
  await menu(ada, head(ada, 'Game night'), 'Move up');
  await settles(() => list(ben), ['Text channels', 'Welcome', 'Quiet corner', 'reading', 'Game night', 'Voice channels', 'Welcome', '-']);
  await ada.locator('.separator').last().dragTo(head(ada, 'Game night'));
  await settles(() => list(ben), ['Text channels', 'Welcome', 'Quiet corner', 'reading', '-', 'Game night', 'Voice channels', 'Welcome']);
  await chan(ada, 'reading').dragTo(head(ada, 'Game night'));
  await settles(() => list(ben), ['Text channels', 'Welcome', 'Quiet corner', '-', 'Game night', 'reading', 'Voice channels', 'Welcome']);
  await menu(ada, chan(ada, 'reading'), 'Move to a category…');
  await ada.getByLabel('Category').selectOption({ label: 'No category' });
  await ada.getByRole('button', { name: 'Move', exact: true }).click();
  await settles(() => list(ben), ['reading', 'Text channels', 'Welcome', 'Quiet corner', '-', 'Game night', 'Voice channels', 'Welcome']);
  await menu(ada, chan(ada, 'reading'), 'Move to a category…');
  await ada.getByLabel('Category').selectOption({ label: 'Game night' });
  await ada.getByRole('button', { name: 'Move', exact: true }).click();
  await settles(() => list(ben), ['Text channels', 'Welcome', 'Quiet corner', '-', 'Game night', 'reading', 'Voice channels', 'Welcome']);
  await menu(ada, head(ada, 'Game night'), 'Rename and settings');
  await ada.locator('dialog input[name=name]').fill('Books and games');
  await ada.getByRole('button', { name: 'Save and close' }).click();
  await head(ben, 'Books and games').waitFor();
  await ada.getByRole('button', { name: 'Add to this list' }).hover();
  await shot(ada, 'channel-list');

  say('the server buttons in another order, for one person only');
  await ada.evaluate(async () => { const { api } = await import('/js/store.js'); for (const name of ['Board Gamers', 'Chess Club']) await api('POST', '/guilds', { name }); });
  const rail = (p) => p.locator('.rail .tile-btn:not(.home, .add)').evaluateAll((l) => l.map((x) => x.title).filter((t) => !t.startsWith('Server administration')));
  await ada.locator('.tile-btn[title="Chess Club"]').waitFor();
  const [first] = await rail(ada);
  await ada.locator('.tile-btn[title="Chess Club"]').dragTo(ada.locator(`.tile-btn[title="${first}"]`));
  await settles(() => rail(ada), ['Chess Club', first, 'Board Gamers']);
  await menu(ada, ada.locator(`.tile-btn[title="${first}"]`), 'Move down');
  await settles(() => rail(ada), ['Chess Club', 'Board Gamers', first]);
  await ada.reload();
  await ada.locator('.composer').waitFor();
  assert.deepEqual(await rail(ada), ['Chess Club', 'Board Gamers', first]);
  await shot(ada, 'server-order');
  await menu(ada, ada.locator(`.tile-btn[title="${first}"]`), 'Move up');

  say('a poll in a text channel');
  assert.equal(await ben.getByRole('button', { name: 'Create a poll' }).count(), 0, 'not without the permission');
  await chan(ada, 'Welcome').click();
  await ada.getByRole('button', { name: 'Create a poll' }).click();
  await ada.getByLabel('Question').fill('Which day suits you?');
  await ada.getByLabel('Answer 1', { exact: true }).fill('Friday');
  await ada.getByRole('button', { name: 'Add to message' }).click();
  await ada.getByText('A poll needs at least two answers.').waitFor();
  await ada.getByLabel('Answer 2', { exact: true }).fill('Saturday');
  await ada.getByRole('button', { name: 'Add an answer' }).click();
  await ada.getByLabel('Answer 3', { exact: true }).fill('Sunday');
  await ada.getByLabel('Closes').selectOption({ label: 'In 3 days' });
  await shot(ada, 'poll-dialog');
  await ada.getByRole('button', { name: 'Add to message' }).click();
  await ada.locator('.pending-poll', { hasText: 'Which day suits you?' }).waitFor();
  await ada.locator('.composer textarea').fill('Next game night');
  await ada.locator('.composer textarea').press('Enter');
  const poll = (p, q = 'Which day suits you?') => p.locator('.poll', { hasText: q }), counts = (p, q) => () => poll(p, q).locator('li small').allTextContents();
  await poll(ben).waitFor();
  assert.equal(await ada.locator('.pending-poll').count(), 0);
  await poll(ben).getByRole('radio', { name: 'Saturday' }).click();
  await settles(counts(ada), ['0', '1', '0']);
  await poll(ada).getByRole('radio', { name: 'Friday' }).click();
  await settles(counts(ben), ['1', '1', '0']);
  await poll(ada).getByRole('radio', { name: 'Saturday' }).click();
  await settles(counts(ben), ['0', '2', '0']);
  await poll(ben).getByRole('radio', { name: 'Saturday' }).click();
  await settles(counts(ben), ['0', '1', '0']);
  await poll(ben).getByRole('radio', { name: 'Sunday' }).click();
  await settles(counts(ada), ['0', '1', '1']);
  await ben.reload();
  await poll(ben).waitFor();
  assert.equal(await poll(ben).getByRole('radio', { name: 'Sunday' }).getAttribute('aria-checked'), 'true', 'this device remembers its own vote');
  await shot(ben, 'poll');
  assert.equal(await poll(ben).getByRole('button', { name: 'Close poll' }).count(), 0);
  // As if Ben used another device: the app knows that there is a vote, but not which.
  await ben.evaluate(() => localStorage.removeItem('ballots'));
  await ben.reload();
  await poll(ben).getByText('You voted on another device.').waitFor();
  assert.equal(await poll(ben).locator('[aria-checked=true]').count(), 0);
  // The words around the poll can be changed without losing it.
  await ada.locator('.msg', { hasText: 'Next game night' }).hover();
  await ada.locator('.msg', { hasText: 'Next game night' }).getByRole('button', { name: 'Edit', exact: true }).click();
  await ada.locator('.editor textarea').fill('Our next game night');
  await ada.locator('.editor textarea').press('Enter');
  await ben.locator('.msg', { hasText: 'Our next game night' }).locator('.poll', { hasText: 'Saturday' }).waitFor();
  await settles(counts(ben), ['0', '1', '1']);
  await poll(ada).getByRole('button', { name: 'Close poll' }).click();
  await ada.locator('dialog').getByRole('button', { name: 'Close poll' }).click();
  for (const p of [ada, ben]) await poll(p).getByText('Closed').waitFor();
  assert.ok(await poll(ada).getByRole('radio', { name: 'Friday' }).isDisabled());

  say('the permission for a role, and a poll in a forum with several answers');
  await ada.evaluate(async () => {
    const { api, guild } = await import('/js/store.js'), { P } = await import('/js/perms.js'), g = guild(), all = g.roles.find((r) => r.id === g.id);
    await api('PATCH', `/guilds/${g.id}/roles/${g.id}`, { perms: all.perms | P.POLLS });
    await api('POST', `/guilds/${g.id}/channels`, { type: 'forum', name: 'Forum' });
  });
  await ben.getByRole('button', { name: 'Create a poll' }).waitFor();
  await chan(ben, 'Forum').click();
  await ben.locator('.forum-list .topic', { hasText: 'Discussion' }).click();
  await ben.getByRole('button', { name: 'New topic' }).click();
  await ben.locator('.topic-title').fill('Snacks');
  await ben.getByRole('button', { name: 'Create a poll' }).click();
  await ben.getByLabel('Question').fill('What should I bring?');
  await ben.getByLabel('Answer 1', { exact: true }).fill('Crisps');
  await ben.getByLabel('Answer 2', { exact: true }).fill('Fruit');
  await ben.getByText('People can choose several answers').click();
  await ben.getByRole('button', { name: 'Add to message' }).click();
  await ben.getByRole('button', { name: 'Post topic' }).click();
  await poll(ben, 'What should').waitFor();
  await chan(ada, 'Forum').click();
  await ada.locator('.forum-list .last .link', { hasText: 'Snacks' }).click();
  await poll(ada, 'What should').getByRole('checkbox', { name: 'Crisps' }).click();
  await settles(counts(ben, 'What should'), ['1', '0']);
  await poll(ada, 'What should').getByRole('checkbox', { name: 'Fruit' }).click();
  await settles(counts(ben, 'What should'), ['1', '1']);
  await poll(ben, 'What should').getByText('1 person voted').waitFor();
  await shot(ada, 'poll-forum');

  say('nothing readable about a poll reaches the server');
  const stored = fs.readdirSync(dir).filter((f) => f.startsWith('white-rabbit.db')).map((f) => fs.readFileSync(path.join(dir, f), 'latin1')).join('');
  for (const secret of ['Which day suits', 'Saturday', 'Crisps', 'What should I']) assert.ok(!stored.includes(secret), secret);

  say('the new templates');
  for (const p of [ada, ben]) await chan(p, 'Welcome').click();
  for (const text of ['Who brings the dice?', 'I do, and the snacks too']) { await ada.locator('.composer textarea').fill(text); await ada.locator('.composer textarea').press('Enter'); await ben.locator('.msg', { hasText: text }).waitFor(); }
  await ben.locator('.composer textarea').fill('See you there');
  await ben.locator('.composer textarea').press('Enter');
  await ada.locator('.msg', { hasText: 'See you there' }).waitFor();
  await ben.locator('.chan button', { hasText: 'Welcome' }).last().click();
  await ada.locator('.in-voice', { hasText: 'Ben Okafor' }).waitFor();
  for (const id of ['old-school', 'lucky', 'tibz', 'zeltragh']) for (const theme of ['light', 'dark']) {
    await ada.evaluate(async ([id, theme]) => { const { setPrefs } = await import('/js/store.js'), { TEMPLATES } = await import('/js/look.js'); setPrefs({ theme, look: structuredClone(TEMPLATES.find((t) => t.id === id)) }); }, [id, theme]);
    await shot(ada, `look-${id}-${theme}`);
  }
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
