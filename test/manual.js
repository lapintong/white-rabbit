// The manual, the search box at the top and "Show me", in Chromium. Part of: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-manual-')), shots = process.env.SHOTS;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin, errors = [], sent = [];
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }).catch((e) => { server.kill(); throw e; });
let step = 'start';
const say = (s) => { step = s; console.log('-', s); };
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
async function open(name, at, more = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1320, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'], ...more }), page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(`${name} during "${step}": ${e.stack}`));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/status of (4\d\d)/.test(m.text())) errors.push(`${name} during "${step}": ${m.text()}`); });
  page.on('request', (r) => sent.push(`${r.url()} ${r.postData() ?? ''}`));
  page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));
  await page.goto(base + at);
  return page;
}
async function person(name, at, more) {
  const page = await open(name, at, more);
  await page.getByLabel('Pseudonym (optional)').fill(name);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
  await page.getByRole('button', { name: "I've saved it" }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  return page;
}
const api = (p, ...args) => p.evaluate(async (a) => (await import('/js/store.js')).api(...a), args);
const top = (p) => p.locator('dialog[open]').last(), box = (p) => p.getByLabel('Search the manual, settings and messages'), results = (p) => p.getByRole('listbox', { name: 'Results' });
const closeAll = async (p) => { while (await p.locator('dialog[open]').count()) { await p.keyboard.press('Escape'); await p.waitForTimeout(100); } };

try {
  say('the manual opens before anyone has signed in, without the one for admins');
  const ada = await open('Ada', new URL(setup).pathname);
  await ada.getByRole('button', { name: 'Manual', exact: true }).click();
  const book = ada.getByRole('dialog', { name: 'Manual', exact: true });
  await book.getByRole('heading', { name: 'Create an account' }).waitFor();
  assert.equal(await book.getByRole('button', { name: 'For admins' }).count(), 0);
  assert.equal(await book.getByRole('button', { name: 'Show me' }).count(), 0);
  await ada.keyboard.press('Escape');
  await book.waitFor({ state: 'detached' });
  await ada.getByLabel('Pseudonym (optional)').fill('Ada');
  await ada.getByRole('button', { name: 'Create account' }).click();
  await ada.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
  await ada.getByRole('button', { name: "I've saved it" }).click();
  await top(ada).waitFor();
  await ada.waitForTimeout(800);
  await closeAll(ada);
  const guild = await ada.evaluate(async () => { const { state, go } = await import('/js/store.js'); const g = [...state.guilds.values()][0]; go(g.id); return { id: g.id, name: g.name }; });
  await ada.getByPlaceholder(/^Message #/).fill('My new microphone arrived');
  await ada.keyboard.press('Enter');
  await ada.getByText('My new microphone arrived').waitFor();

  say('the box finds topics and settings while typing, also with a typo');
  await box(ada).fill('microhpone');
  await results(ada).getByRole('option', { name: /Set up your microphone/ }).waitFor();
  await results(ada).getByRole('option', { name: /^Microphone Settings > Voice/ }).waitFor();
  await box(ada).fill('micro');
  await results(ada).locator('mark').first().waitFor();
  await shot(ada, 'manual-search');

  say('the keys choose, Enter opens the topic, and Show me points at the control');
  await ada.keyboard.press('ArrowDown');
  await ada.keyboard.press('ArrowUp');
  assert.match(await results(ada).locator('[aria-selected=true]').innerText(), /Set up your microphone/);
  await ada.keyboard.press('Enter');
  const admins = ada.getByRole('dialog', { name: 'Manual', exact: true });
  await admins.getByRole('heading', { name: 'Set up your microphone' }).waitFor();
  await shot(ada, 'manual-topic');
  await admins.getByRole('button', { name: 'Show me' }).click();
  await ada.locator('.tip').getByText('Step 3 of 4').waitFor();
  const at = await ada.locator('.ring-around').boundingBox(), field = await ada.locator('label.field').filter({ hasText: 'Microphone' }).first().boundingBox();
  assert.ok(at.x < field.x && at.y < field.y && at.x + at.width > field.x + field.width && at.y + at.height > field.y + field.height, 'the ring is around the field');
  await shot(ada, 'manual-show');
  await ada.getByRole('button', { name: 'Show the next step' }).click();
  await ada.locator('.tip').getByText('Step 4 of 4').waitFor();
  await ada.getByRole('button', { name: 'Back to the manual' }).click();
  await admins.getByRole('heading', { name: 'Set up your microphone' }).waitFor();
  assert.equal(await ada.locator('.ring-around').count(), 0);
  await closeAll(ada);

  say('a setting opens from the results and is marked for a moment');
  await box(ada).fill('compact');
  await results(ada).getByRole('option', { name: /^Compact messages/ }).click();
  await ada.locator('.pointer.brief .ring-around').waitFor();
  await ada.getByRole('tab', { name: 'App', exact: true, selected: true }).waitFor();
  await ada.locator('.pointer').waitFor({ state: 'detached' });
  await closeAll(ada);

  say('Shift and Enter searches the messages, and words with a colon always do');
  await box(ada).fill('microphone');
  await ada.keyboard.press('Shift+Enter');
  await ada.getByRole('complementary', { name: 'Search results' }).getByText('My new microphone arrived').waitFor();
  await ada.getByRole('button', { name: 'Close search' }).click();
  await box(ada).fill('in:welcome microphone');
  await ada.keyboard.press('Enter');
  await ada.getByRole('complementary', { name: 'Search results' }).getByText('My new microphone arrived').waitFor();
  await ada.getByRole('button', { name: 'Close search' }).click();

  say('the question mark of a page opens its topic, and the admin manual names the French buttons too');
  await ada.getByRole('button', { name: /^Server administration/ }).click();
  await ada.getByRole('tab', { name: 'Updates', exact: true }).click();
  await ada.getByRole('button', { name: 'Open the manual for this page' }).click();
  const admin = ada.getByRole('dialog', { name: 'Admin manual' });
  await admin.getByRole('heading', { name: 'Update the server' }).waitFor();
  await admin.getByText('Updates (Mises à jour)').waitFor();
  await shot(ada, 'manual-admin');
  await admin.getByLabel('Search the manuals').fill('router');
  await admin.getByRole('button', { name: /^Ports, firewall and router/ }).click();
  await admin.getByRole('heading', { name: 'Ports, firewall and router' }).waitFor();
  await closeAll(ada);

  say('everything that Show me points at is there');
  const voice = await ada.evaluate(async () => { const { state } = await import('/js/store.js'); return state.guildId; });
  assert.equal(voice, guild.id);
  const missing = await ada.evaluate(async () => {
    const { loadBook, shows, showMe } = await import('/js/manual.js'), { set } = await import('/js/store.js'), book = await loadBook(), out = [], wait = (t) => new Promise((r) => setTimeout(r, t));
    for (const t of book.topics) {
      if (shows(t).length !== t.show.length) out.push(`${t.id}: not offered`);
      for (let i = 0; i < shows(t).length; i++) {
        await showMe(t, i);
        const { at, on } = shows(t)[i], ring = document.querySelector('.ring-around'), root = document.querySelector('dialog[open] .tab-body:not([hidden])');
        if (!ring) out.push(`${t.id}: ${at} ${on}: no ring`);
        else if (on && root && Math.abs(ring.getBoundingClientRect().height - Math.min(innerHeight, root.getBoundingClientRect().height)) < 30 && ring.getBoundingClientRect().height > 300) out.push(`${t.id}: ${at} ${on}: only the page`);
        [...document.querySelectorAll('.tip button')].at(-1)?.click();
        set({ modals: [], styling: false });
        await wait(30);
      }
    }
    return out;
  });
  assert.deepEqual(missing, []);

  say('and every setting in the results is where it says');
  const lost = await ada.evaluate(async () => {
    const { loadBook, canOpen, openSetting } = await import('/js/manual.js'), { set } = await import('/js/store.js'), book = await loadBook(), out = [];
    for (const p of book.places) {
      if (p.app || !canOpen(p.at)) continue;
      await openSetting({ place: p.at, on: p.on });
      if (!document.querySelector('.ring-around')) out.push(`${p.at}: ${p.on}`);
      set({ modals: [], styling: false });
      await new Promise((r) => setTimeout(r, 90));
    }
    return out;
  });
  // These only appear once the server may look for updates, has a domain name or has other members. Until then their page opens.
  assert.deepEqual(lost.filter((x) => !/^server\/Updates|Certificate|Give this community/.test(x)), []);

  say('someone without rights finds neither the admin manual nor settings of the server');
  await api(ada, 'PATCH', '/staff/settings', { registration: 'invite' });
  const { code } = await api(ada, 'POST', `/guilds/${guild.id}/invites`, {});
  const ben = await person('Ben', `/invite/${code}`);
  await ben.getByPlaceholder(/^Message #/).waitFor();
  await box(ben).fill('link previews');
  await results(ben).getByRole('option', { name: /^Link previews Messages and channels/ }).waitFor();
  assert.equal(await results(ben).getByText('Server administration').count(), 0);
  await box(ben).fill('certificate');
  await results(ben).getByText('Nothing in the manual or the settings').waitFor();
  await ben.keyboard.press('Escape');
  await ben.locator('.me > button').first().click();
  await ben.locator('.menu').getByText('Manual', { exact: true }).click();
  await ben.getByRole('dialog', { name: 'Manual' }).getByRole('heading', { name: 'Create an account' }).waitFor();
  assert.equal(await ben.getByRole('button', { name: 'For admins' }).count(), 0);
  await closeAll(ben);
  assert.ok(!(await ben.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('manual/admin')))));

  say('in French, and on a phone');
  const chi = await open('Chi', '/', { viewport: { width: 390, height: 780 }, hasTouch: true, locale: 'fr-FR' });
  await chi.getByRole('button', { name: 'Manuel', exact: true }).click();
  const livre = chi.getByRole('dialog', { name: 'Manuel' });
  await livre.getByRole('button', { name: 'Créer un compte' }).waitFor();
  await shot(chi, 'manual-phone-list');
  await livre.getByLabel('Chercher dans le manuel').fill('reduire bruit');
  await livre.getByRole('button', { name: /Réduire les bruits de fond/ }).click();
  await livre.getByRole('heading', { name: 'Réduire les bruits de fond' }).waitFor();
  await shot(chi, 'manual-phone-topic');
  await livre.getByRole('button', { name: 'Tous les sujets' }).click();
  await livre.getByLabel('Chercher dans le manuel').waitFor();
  await ben.setViewportSize({ width: 390, height: 780 });
  await ben.evaluate(async () => { const { set, setPrefs } = await import('/js/store.js'); setPrefs({ lang: 'fr' }); set({ drawer: false }); });
  await ben.getByRole('button', { name: 'Chercher', exact: true }).or(ben.getByRole('button', { name: 'Rechercher', exact: true })).click();
  await ben.getByLabel('Chercher dans le manuel, les paramètres et les messages').fill('micro');
  await ben.getByRole('option', { name: /Régler votre microphone/ }).waitFor();
  await shot(ben, 'manual-phone-search');
  await ben.getByRole('option', { name: /Régler votre microphone/ }).click();
  await ben.getByRole('button', { name: 'Montrer', exact: true }).click();
  await ben.locator('.tip').getByText('Étape 3 sur 4').waitFor();
  await shot(ben, 'manual-phone-show');

  say('the server never learns what was looked for');
  assert.deepEqual(sent.filter((x) => /microhpone|compact|reduire|certificate/i.test(x)), []);
  assert.deepEqual(errors, []);
  console.log('All steps passed.');
} catch (e) {
  console.error(`Failed during "${step}"`);
  if (shots) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: path.join(shots, `failed-${i}.png`) }).catch(() => {});
  console.error(e, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
