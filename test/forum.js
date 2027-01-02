// Forums, the member column and Watch2Gether in Chromium, with three people. Part of: npm run test:e2e
// Set CHROMIUM to a browser's path if Playwright doesn't find one, and SHOTS to a folder to keep screenshots.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-forum-')), shots = process.env.SHOTS;
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, RATE_LIMITS: 'off', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, STUN_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin, errors = [];
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' });
let step = 'start';
const say = (s) => { step = s; console.log('-', s); };
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
async function person(name, at) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] }), page = await ctx.newPage();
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
/** The settings of the community on screen. */
const community = async (p, tab) => { await p.locator('.guild-name').click(); await p.getByRole('menuitem', { name: 'Community settings' }).click(); await p.getByRole('tab', { name: tab, exact: true }).click(); };
const chan = (p, name) => p.locator('.chan button', { hasText: name }).first();
const text = (p) => p.locator('.writer .paper').last();
const post = (p, t) => p.locator('.post', { hasText: t }).last();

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

  say('the members stand on the right of every page, with their rank');
  const names = (p) => p.locator('.members .person').evaluateAll((l) => l.map((x) => [x.querySelector('b').textContent, x.querySelector('.rank').textContent, x.classList.contains('here')]));
  await ada.locator('.members .person').nth(2).waitFor();
  assert.deepEqual(await names(ada), [['Ada Moreau', 'SuperAdmin', true], ['Ben Okafor', 'Member', true], ['Chi Nguyen', 'Member', true]]);
  await ada.locator('.tile-btn.home').click();
  await ada.getByRole('heading', { name: 'Friends' }).waitFor();
  assert.equal((await names(ada)).length, 3);
  await shot(ada, 'members-friends');
  await ada.locator('.tile-btn').nth(2).click();
  await ada.getByRole('button', { name: 'Members', exact: true }).click();
  await ada.locator('.members').waitFor({ state: 'detached' });
  await ada.reload();
  await ada.locator('.composer').waitFor();
  assert.equal(await ada.locator('.members').count(), 0, 'it stays closed');
  await ada.getByRole('button', { name: 'Members', exact: true }).click();
  await ada.locator('.members').waitFor();
  await shot(ada, 'members');

  say('a forum is added from the settings of the community');
  await community(ada, 'Forum');
  await ada.getByText('There is no forum yet.').waitFor();
  await ada.getByRole('button', { name: 'Add a forum' }).click();
  assert.equal(await ada.getByLabel('Name', { exact: true }).inputValue(), 'Forum');
  await shot(ada, 'forum-create');
  await ada.getByRole('button', { name: 'Create', exact: true }).click();
  await ada.locator('.forum-group').getByRole('button', { name: 'General', exact: true }).waitFor();
  await ada.locator('.forum-list .topic', { hasText: 'Discussion' }).waitFor();
  await ada.getByRole('button', { name: 'Add category' }).click();
  await ada.locator('dialog input[name=name]').fill('Announcements');
  await ada.getByLabel('Description').fill('News from the people who run this place');
  await ada.getByLabel('Who starts topics here').selectOption('staff');
  await ada.getByRole('button', { name: 'Save', exact: true }).click();
  await ada.getByRole('button', { name: 'Actions for Announcements' }).click();
  await ada.getByRole('menuitem', { name: 'Move up' }).click();
  await ada.waitForFunction(() => document.querySelector('.forum-in .topic').textContent === 'Announcements');

  say('a topic with formatting, a file and replies');
  await chan(ben, 'Forum').click();
  await ben.locator('.topic', { hasText: 'Announcements' }).click();
  await ben.getByText('Nobody has started a topic in this section.').waitFor();
  assert.equal(await ben.getByRole('button', { name: 'New topic' }).count(), 0);
  await ben.locator('.crumbs button').first().click();
  await ben.locator('.topic', { hasText: 'Discussion' }).click();
  await ben.getByRole('button', { name: 'New topic' }).click();
  await ben.getByLabel('Title').fill('Moonlight picnic plans');
  await text(ben).fill('Who brings the lantern?');
  await text(ben).selectText();
  await ben.getByRole('button', { name: 'Bold' }).click();
  assert.equal(await text(ben).innerText(), '**Who brings the lantern?**');
  await text(ben).press('End');
  await text(ben).pressSequentially('\n\n- blankets\n- carrots\n\n@ada_moreau any idea?');
  await ben.getByRole('button', { name: 'Preview' }).click();
  await ben.locator('.preview strong', { hasText: 'lantern' }).waitFor();
  await ben.getByRole('button', { name: 'Keep writing' }).click();
  await text(ben).evaluate((el) => { const data = new DataTransfer(); data.items.add(new File(['map'], 'secret-map.txt', { type: 'text/plain' })); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); });
  await shot(ben, 'forum-writer');
  await ben.getByRole('button', { name: 'Post topic' }).click();
  await ben.getByRole('heading', { name: 'Moonlight picnic plans' }).waitFor();
  await ben.locator('.post strong', { hasText: 'lantern' }).waitFor();
  await ben.locator('.post').getByText('secret-map.txt').waitFor();
  // Ada is looking at the list of boards, which follows by itself.
  await ada.locator('.last', { hasText: 'Moonlight picnic plans' }).waitFor();
  await shot(ada, 'forum-boards');
  await ada.locator('.last .link', { hasText: 'Moonlight picnic plans' }).click();
  await post(ada, 'lantern').getByRole('button', { name: 'Quote' }).click();
  await text(ada).fill('I have two of them.');
  await ada.getByRole('button', { name: 'Reply', exact: true }).click();
  await post(ada, 'I have two').locator('.quoted', { hasText: 'Who brings the lantern?' }).waitFor();
  await post(ben, 'I have two').waitFor(); // live
  await post(ben, 'I have two').locator('.rank', { hasText: 'SuperAdmin' }).waitFor();
  await post(ada, 'I have two').getByRole('button', { name: 'React' }).click();
  await ada.locator('.emoji-picker .grid button').first().click();
  await post(ben, 'I have two').locator('.reactions button').waitFor();
  await post(ada, 'I have two').getByRole('button', { name: 'Edit', exact: true }).click();
  await ada.locator('.post .paper').fill('I have three of them.');
  await ada.locator('.post').getByRole('button', { name: 'Save' }).click();
  await post(ben, 'I have three').getByText('edited').waitFor();
  await ben.locator('.post').first().getByRole('button', { name: 'Edit', exact: true }).click();
  await ben.locator('.post').first().getByLabel('Title').fill('Moonlight picnic on Friday');
  await ben.locator('.post').first().getByRole('button', { name: 'Save' }).click();
  await ada.getByRole('heading', { name: 'Moonlight picnic on Friday' }).waitFor();
  await shot(ada, 'forum-topic');

  say('newcomers cannot read what was written before them');
  const dee = await join('Dee Laurent');
  await chan(dee, 'Forum').click();
  await dee.locator('.topic', { hasText: 'Discussion' }).click();
  await dee.locator('.topic', { hasText: 'A topic you can’t open' }).waitFor();

  say('moderation');
  await ada.getByRole('button', { name: 'Pin', exact: true }).click();
  await ada.getByRole('button', { name: 'Lock', exact: true }).click();
  await ben.getByText('The topic is locked, so nobody can reply.').waitFor();
  assert.equal(await ben.getByRole('button', { name: 'Quote' }).count(), 0);
  await ada.getByRole('button', { name: 'Move', exact: true }).click();
  await ada.getByLabel('Section').selectOption({ label: 'Announcements' });
  await ada.getByRole('dialog').getByRole('button', { name: 'Move', exact: true }).click();
  await ada.locator('.crumbs button', { hasText: 'Announcements' }).waitFor();
  await ada.getByRole('button', { name: 'Unlock', exact: true }).click();
  await text(ben).waitFor();
  await chi.evaluate(async () => {
    const { api, state, guild } = await import('/js/store.js'), { seal } = await import('/js/crypto.js'), c = guild().channels.find((x) => x.type === 'forum');
    const { boards } = await api('GET', `/channels/${c.id}/forum`), board = boards.find((b) => b.name === 'Discussion').id, post = (path, content, more) => seal(c, 'message', content).then((sealed) => api('POST', `/channels/${c.id}/${path}`, { sealed, attachments: [], mentions: {}, ...more }));
    let last;
    for (let i = 1; i <= 27; i++) last = await post('topics', { title: `Carrot number ${i}`, body: 'Crunch' }, { board });
    for (let i = 1; i <= 24; i++) await post('messages', { topic: last.id, body: `Bite ${i}` }, { topic: last.id });
  });

  say('pages, unread marks and search');
  await ben.locator('.crumbs button').first().click();
  await ben.locator('.forum-list .fresh .topic', { hasText: 'Discussion' }).click();
  await ben.locator('.topics li', { hasText: 'Carrot number 27' }).waitFor();
  assert.equal(await ben.locator('.topics li').count(), 25);
  await shot(ben, 'forum-topics');
  await ben.getByRole('button', { name: 'Page 2' }).first().click();
  await ben.locator('.topics li', { hasText: 'Carrot number 1' }).last().waitFor();
  await ben.locator('.crumbs button').last().click();
  await ben.locator('.topic', { hasText: 'Carrot number 27' }).click();
  await post(ben, 'Bite 1').waitFor();
  await ben.getByRole('button', { name: 'Page 2' }).last().click();
  await post(ben, 'Bite 24').waitFor();
  assert.equal(await ben.locator('.post').count(), 5);
  await ben.locator('.crumbs button').last().click();
  await ben.locator('.topics li:not(.fresh)', { hasText: 'Carrot number 27' }).waitFor();
  await ben.getByLabel('Search the manual, settings and messages').fill('lantern');
  await ben.getByLabel('Search the manual, settings and messages').press('Enter');
  await ben.locator('.results .post-title', { hasText: 'Moonlight picnic on Friday' }).waitFor();
  await ben.locator('.results > li', { hasText: 'Moonlight' }).getByRole('button', { name: 'Jump' }).click();
  await ben.getByRole('heading', { name: 'Moonlight picnic on Friday' }).waitFor();
  await ben.locator('.crumbs button').first().click();
  await ben.getByRole('button', { name: 'Mark all as read' }).click();
  await ben.getByRole('button', { name: 'Mark all as read' }).waitFor({ state: 'detached' });

  say('rules by rank');
  await community(ada, 'Forum');
  await ada.getByLabel('Its own rules').check();
  await ada.locator('.forums .rules label', { hasText: 'Start topics' }).locator('select').selectOption({ label: 'Moderators and above' });
  await shot(ada, 'forum-rules');
  await ada.keyboard.press('Escape');
  await ben.locator('.topic', { hasText: 'Discussion' }).click();
  await ben.locator('.topics').waitFor();
  assert.equal(await ben.getByRole('button', { name: 'New topic' }).count(), 0);

  say('admins shape the forum: banner, levels and titles');
  assert.equal(await ben.getByRole('button', { name: 'Customise forum' }).count(), 0);
  await ada.locator('.crumbs button').first().click();
  await ada.getByRole('button', { name: 'Customise forum' }).click();
  await ada.getByText('This forum has no banner.').waitFor();
  const picture = Buffer.from(await ada.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 3000, height: 900 }), p = c.getContext('2d'), sky = p.createLinearGradient(0, 0, 0, 900);
    sky.addColorStop(0, '#1b1440'); sky.addColorStop(0.6, '#a8406b'); sky.addColorStop(1, '#ffb36b');
    p.fillStyle = sky; p.fillRect(0, 0, 3000, 900); p.fillStyle = '#ffe9b8'; p.beginPath(); p.arc(2100, 420, 130, 0, 7); p.fill();
    for (const [color, base, high] of [['#5a2a5c', 620, 190], ['#331a45', 730, 130], ['#170d29', 830, 90]]) { p.fillStyle = color; p.beginPath(); p.moveTo(0, 900); for (let x = 0; x <= 3000; x += 10) p.lineTo(x, base - high * (Math.sin(x / 310 + high) * 0.6 + Math.sin(x / 130) * 0.3)); p.lineTo(3000, 900); p.fill(); }
    return [...new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer())];
  }));
  const chooser = ada.waitForEvent('filechooser');
  await ada.getByRole('button', { name: 'Choose a picture' }).click();
  await (await chooser).setFiles({ name: 'holiday.png', mimeType: 'image/png', buffer: picture });
  await ada.locator('canvas.banner-now').waitFor();
  await ada.getByRole('button', { name: 'Slim' }).click();
  await ada.getByLabel('Up or down').fill('0.8');
  await shot(ada, 'forum-setup-banner');
  await ada.getByRole('tab', { name: 'Levels' }).click();
  await ada.getByLabel(/Levels above the topics/).selectOption('3');
  await ada.getByLabel('Level 1: name', { exact: true }).fill('World');
  await ada.getByLabel('Level 1: name for several').fill('Worlds');
  await ada.getByLabel('topic: name', { exact: true }).fill('Quest');
  await ada.getByLabel('topic: name for several').fill('Quests');
  await shot(ada, 'forum-setup-levels');
  await ada.getByRole('tab', { name: 'Titles' }).click();
  await ada.getByLabel('Text size').selectOption('40');
  await ada.getByLabel('Font', { exact: true }).selectOption('Texturina');
  await ada.getByRole('button', { name: 'Center' }).click();
  await ada.getByLabel('Titles to change').selectOption({ label: 'World' });
  await ada.getByRole('button', { name: 'Capital letters' }).click();
  await ada.getByLabel('Background').fill('#7a1f4b');
  await shot(ada, 'forum-setup-titles');
  await ada.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await ben.locator('.crumbs button').first().click();
  await ben.locator('.forum-banner').waitFor();
  assert.deepEqual(await ben.locator('.forum-banner').evaluate((i) => i.decode().then(() => [i.naturalWidth, i.naturalHeight, i.clientWidth < 1200])), [1920, 320, true]);
  assert.deepEqual(await ben.locator('.forum-head h2').evaluate((h) => { const s = getComputedStyle(h); return [s.fontSize, s.textAlign, s.fontFamily.includes('Texturina')]; }), ['40px', 'center', true]);
  assert.equal(await ben.locator('.forum-group > header').last().evaluate((h) => getComputedStyle(h).backgroundColor), 'rgb(122, 31, 75)');
  await ben.locator('.count small', { hasText: 'Quests' }).first().waitFor();

  say('sections inside sections');
  await ada.locator('.count small', { hasText: 'Quests' }).first().waitFor();
  await ada.getByRole('button', { name: 'Actions for Discussion' }).click();
  await ada.getByRole('menuitem', { name: 'Add section' }).click();
  await ada.locator('dialog input[name=name]').fill('Recipes');
  await ada.getByLabel(/A title style of its own/).check();
  await ada.getByRole('button', { name: 'Italic' }).click();
  await shot(ada, 'forum-section');
  await ada.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await ben.locator('.kids button', { hasText: 'Recipes' }).click();
  await ben.locator('.crumbs button', { hasText: 'Discussion' }).waitFor();
  assert.equal(await ben.locator('.forum-head h2').evaluate((h) => getComputedStyle(h).fontStyle), 'italic');
  await ada.getByRole('button', { name: 'Actions for Announcements' }).click();
  await ada.getByRole('menuitem', { name: 'Move into…' }).click();
  await ada.getByLabel('Into').selectOption({ label: 'General' });
  await ada.getByRole('dialog').getByRole('button', { name: 'Move' }).click();
  await ada.locator('.forum-group .topic', { hasText: 'Announcements' }).waitFor();
  await shot(ada, 'forum-levels');
  await ada.getByRole('button', { name: 'Customise forum' }).click();
  await ada.getByRole('tab', { name: 'Levels' }).click();
  await ada.getByLabel(/Levels above the topics/).selectOption('2');
  await ada.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await ada.getByText('Some sections are deeper than that.').waitFor();
  await ada.keyboard.press('Escape');
  await ada.locator('.topic', { hasText: 'Announcements' }).click();
  await ada.locator('.topic', { hasText: 'Moonlight picnic on Friday' }).click();

  say('a look of its own');
  await ada.getByRole('button', { name: 'Look of the forum' }).click();
  const colors = () => ada.evaluate(() => [getComputedStyle(document.querySelector('.forum')).backgroundColor, getComputedStyle(document.querySelector('.sidebar')).backgroundColor]);
  const before = await colors();
  await ada.getByLabel('A look of its own').check();
  await ada.locator('.templates button', { hasText: 'Quest' }).click();
  await ada.getByRole('button', { name: 'Above the post' }).click();
  await ada.locator('.top-author').first().waitFor();
  const after = await colors();
  assert.notEqual(after[0], before[0]);
  assert.equal(after[1], before[1], 'the rest of the app keeps its look');
  await shot(ada, 'forum-look');
  await ada.getByRole('button', { name: 'Undo' }).click();
  await ada.waitForFunction(() => !document.querySelector('.top-author'));
  await ada.getByRole('button', { name: 'Done' }).click();
  await ada.setViewportSize({ width: 420, height: 800 });
  await shot(ada, 'forum-narrow');
  assert.ok(await ada.evaluate(() => document.querySelector('.forum').scrollWidth <= document.querySelector('.forum').clientWidth + 1), 'fits on a phone');
  await ada.setViewportSize({ width: 1440, height: 860 });

  say('deleting');
  await ada.getByRole('group', { name: 'Moderate' }).getByRole('button', { name: 'Delete' }).click();
  await ada.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await ada.getByRole('heading', { name: 'Forum', level: 2 }).waitFor();

  say('Watch2Gether in a web browser');
  await ada.locator('.guild-name').click();
  await ada.getByRole('menuitem', { name: 'Create channel' }).click();
  await ada.getByRole('radio', { name: 'Watch2Gether' }).check();
  assert.equal(await ada.getByLabel('Name', { exact: true }).inputValue(), 'Watch2Gether');
  await ada.getByRole('button', { name: 'Create', exact: true }).click();
  const open = ada.getByRole('link', { name: 'Open Watch2Gether in a new tab' });
  await open.waitFor();
  assert.deepEqual([await open.getAttribute('href'), await open.getAttribute('rel')], ['https://w2g.tv/en/', 'noopener noreferrer']);
  await shot(ada, 'watch-browser');

  say('French');
  await ada.evaluate(async () => (await import('/js/store.js')).setPrefs({ lang: 'fr' }));
  await chan(ada, 'Forum').click();
  await ada.getByRole('button', { name: 'Personnaliser le forum' }).waitFor();
  await shot(ada, 'forum-french');

  say('nothing readable reaches the server');
  const disk = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f));
  for (const secret of ['picnic', 'lantern', 'secret-map', 'Carrot number', 'Crunch']) assert.ok(!disk.some((b) => b.includes(secret)), `found “${secret}” in the server's files`);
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
