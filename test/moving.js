// Moving people between voice channels, in Chromium. Part of: npm run test:e2e
import assert from 'node:assert/strict';
import { run } from './harness.js';

await run('moving', async ({ say, first, person, api, shot, pick }) => {
  const { page: ada, guild, link } = await first('Ada Moreau'), ben = await person('Ben Okafor', link), chi = await person('Chi Tran', link);
  for (const p of [ben, chi]) await p.locator('.composer').waitFor();
  const make = async (name, type = 'voice') => (await api(ada, 'POST', `/guilds/${guild}/channels`, { name, type })).id, [den, garden, secret] = [await make('Cellar'), await make('Garden'), await make('Secret')];
  const role = async (name, perms) => { const r = await api(ada, 'POST', `/guilds/${guild}/roles`, { name }); if (perms) await api(ada, 'PATCH', `/guilds/${guild}/roles/${r.id}`, { perms }); return r.id; };
  const MOVE = 1048576, guide = await role('Guide', MOVE), idOf = (p) => p.evaluate(async () => (await import('/js/store.js')).state.me.id), [adaId, benId, chiId] = [await idOf(ada), await idOf(ben), await idOf(chi)];
  await api(ada, 'PUT', `/channels/${secret}/overwrites/${guild}`, { allow: 0, deny: await ada.evaluate(async () => (await import('/js/perms.js')).P.CONNECT) });
  // A condition that loads a module first, which waitForFunction can't wait for.
  const until = async (p, fn, arg) => { for (let i = 0; i < 80; i++) { if (await p.evaluate(fn, arg)) return; await p.waitForTimeout(100); } throw new Error(`Nothing came of ${fn}`); };
  const join = (p, id) => p.evaluate(async (c) => (await import('/js/voice.js')).join(c), id);
  const where = (p) => p.evaluate(async () => (await import('/js/voice.js')).call.channelId), at = (p, id) => until(p, async (c) => { const { call } = await import('/js/voice.js'); return call.channelId === c && !call.joining; }, id);
  const move = (p, userId, channelId) => p.evaluate(async ([g, u, c]) => (await import('/js/store.js')).api('POST', `/guilds/${g}/move`, { userId: u, channelId: c }).then(() => 'moved', (e) => e.message), [guild, userId, channelId]);
  const inside = (p, channel, name) => p.locator('.channels li', { has: p.locator('.chan', { hasText: channel }) }).last().locator('.in-voice button', { hasText: name });
  await ben.evaluate(async () => { window.heard = []; (await import('/js/store.js')).on('sound', (k) => window.heard.push(k)); });
  for (const p of [ada, ben, chi]) await join(p, den);
  await inside(ada, 'Cellar', 'Chi Tran').waitFor();

  say('without the permission nobody can be moved');
  assert.match(await move(ben, chiId, garden), /permission/);
  assert.equal(await inside(ben, 'Cellar', 'Chi Tran').getAttribute('draggable'), 'false');
  await inside(ben, 'Cellar', 'Chi Tran').click({ button: 'right' });
  await pick(ben, 'Profile').waitFor();
  assert.equal(await pick(ben, 'Move to').count(), 0);
  await ben.keyboard.press('Escape');

  say('dragging someone, who hears and reads it, keeps the microphone as it was and stops the camera');
  await ben.evaluate(async () => { const v = await import('/js/voice.js'); v.toggleMute(); await v.toggleCam((await import('/js/camera.js')).startCam); });
  await until(ben, async () => !!(await import('/js/voice.js')).call.cam);
  await ben.evaluate(() => { window.heard.length = 0; });
  await inside(ada, 'Cellar', 'Ben Okafor').dragTo(ada.locator('.chan', { hasText: 'Garden' }));
  await at(ben, garden);
  await ben.getByText('Ada Moreau moved you to Garden.').waitFor();
  await shot(ben, 'moved');
  assert.deepEqual(await ben.evaluate(async () => { const { call } = await import('/js/voice.js'); return [call.mute, !!call.cam, window.heard]; }), [true, false, ['moved']]);
  await inside(ada, 'Garden', 'Ben Okafor').waitFor();

  say('the menu does the same, for people with the same role or a lower one');
  for (const u of [benId, chiId]) await api(ada, 'PATCH', `/guilds/${guild}/members/${u}`, { roles: [guide] });
  await until(ben, async ([g, m]) => (await import('/js/store.js')).state.guilds.get(g).perms & m, [guild, MOVE]);
  await inside(ben, 'Cellar', 'Chi Tran').click({ button: 'right' });
  await pick(ben, 'Move to').click();
  assert.equal(await pick(ben, 'Secret').count(), 0, 'not where one may not go');
  await shot(ben, 'move-menu');
  await pick(ben, 'Garden').click();
  await at(chi, garden);
  await inside(ben, 'Garden', 'Chi Tran').waitFor();
  assert.match(await move(ben, chiId, secret), /can't join/);
  const high = await role('High');
  await api(ada, 'PUT', `/guilds/${guild}/role-order`, { ids: [high, guide] });
  await api(ada, 'PATCH', `/guilds/${guild}/members/${chiId}`, { roles: [high] });
  assert.match(await move(ben, chiId, den), /same role/);
  assert.match(await move(ada, chiId, secret), /aren't allowed/);

  say('the SuperAdmin decides alone who may move them');
  assert.match(await move(ben, adaId, garden), /hasn't allowed/);
  await ada.locator('.members .person', { hasText: 'Ada Moreau' }).click();
  await ada.getByText('Others may move me between voice channels').click();
  await ada.getByRole('button', { name: 'Guide', exact: true }).click();
  await ada.locator('.chip.chosen', { hasText: 'Guide' }).waitFor();
  await shot(ada, 'movers');
  await ada.keyboard.press('Escape');
  await inside(ben, 'Cellar', 'Ada Moreau').click({ button: 'right' });
  await pick(ben, 'Move to').click();
  await pick(ben, 'Garden').click();
  await at(ada, garden);
  await inside(ben, 'Garden', 'Ada Moreau').waitFor();
  await api(ada, 'PUT', `/guilds/${guild}/movers`, { on: false });
  assert.match(await move(ben, adaId, den), /hasn't allowed/);
  assert.match(await api(ben, 'PUT', `/guilds/${guild}/movers`, { roles: [] }).then(() => '', (e) => e.message), /permission/);

  say('an app that is too old stays where it is, and the log has every move');
  await chi.evaluate(async (c) => (await import('/js/store.js')).sendLive('voice.join', { channelId: c, mute: false, deaf: false }), den);
  await chi.waitForTimeout(300);
  assert.match(await move(ada, chiId, garden), /too old/);
  assert.equal((await api(ada, 'GET', `/guilds/${guild}/audit`)).filter((a) => a.action === 'moved to another voice channel').length, 3);
});
