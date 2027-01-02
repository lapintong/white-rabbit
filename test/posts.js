// What people can put into messages and posts: link previews. Run with: node test/posts.js
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { run } from './harness.js';

/** A picture of one color as a PNG file. */
export function picture(width, height, [r, g, b]) {
  const part = (type, data) => { const all = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(all.length + 8); out.writeUInt32BE(data.length); all.copy(out, 4); out.writeUInt32BE(zlib.crc32(all), all.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(width).fill(Buffer.from([r, g, b])))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(row)))), part('IEND', Buffer.alloc(0))]);
}

const asked = [], site = http.createServer((q, r) => {
  asked.push(q.url);
  if (q.url === '/big.png') { r.setHeader('content-type', 'image/png'); return r.end(picture(1200, 630, [240, 120, 40])); }
  r.setHeader('content-type', 'text/html; charset=utf-8');
  r.end(`<title>${q.url === '/burrow' ? 'How rabbits dig' : 'Carrot prices'}</title><meta name="description" content="A burrow has <b>many</b> rooms."><meta property="og:image" content="/big.png"><meta property="og:site_name" content="The Warren Times">`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
site.unref();
const host = `127.0.0.1:${site.address().port}`;

await run('posts', async ({ say, first, person, api, shot, db }) => {
  const { page: ada, guild, link } = await first('Ada Moreau'), ben = await person('Ben Okafor', link);
  await ben.locator('.composer').waitFor();
  const write = async (p, text) => { await p.locator('.composer textarea').fill(text); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelector('.composer textarea').value === ''); };
  const cards = (p) => p.locator('.log .link-card');

  say('a link in a channel gets a preview, which readers see without asking anyone');
  await write(ada, `Look at http://${host}/burrow, and not at \`http://${host}/code\` or ||http://${host}/spoiler||`);
  await cards(ben).first().waitFor();
  assert.equal(await cards(ben).count(), 1);
  for (const words of ['How rabbits dig', 'The Warren Times', host]) await cards(ben).first().getByText(words).waitFor();
  assert.match(await cards(ben).locator('img').getAttribute('src'), /^data:image\/webp/);
  assert.equal(await cards(ben).getAttribute('href'), `http://${host}/burrow`);
  assert.deepEqual(asked, ['/burrow', '/big.png'], 'the server asked once, and only for that link');
  await shot(ben, 'preview');

  say('changing a message keeps its preview, and a new link gets one');
  await ada.locator('.msg', { hasText: 'Look at' }).hover();
  await ada.locator('.msg', { hasText: 'Look at' }).getByRole('button', { name: 'Edit' }).click();
  await ada.locator('.editor textarea').fill(`See http://${host}/burrow and http://${host}/prices`);
  await ada.keyboard.press('Enter');
  await cards(ben).nth(1).waitFor();
  assert.deepEqual(asked.filter((x) => x !== '/big.png'), ['/burrow', '/prices']);

  say('a preview for a link that is not in the text is not shown');
  await ada.evaluate(async () => {
    const { seal } = await import('/js/crypto.js'), { api: call, channel } = await import('/js/store.js'), c = channel();
    const url = 'https://good.example/', p = { url, title: 'Real' };
    await call('POST', `/channels/${c.id}/messages`, { sealed: await seal(c, 'message', { body: `Trick ${url}`, previews: [p, { url: 'https://bad.example/', title: 'Fake' }, { url, title: 'With a picture from elsewhere', picture: { src: 'https://bad.example/x.png', width: 10, height: 10 } }] }), attachments: [], mentions: {} });
  });
  const trick = ben.locator('.msg', { hasText: 'Trick' });
  await trick.getByText('Real').waitFor();
  assert.equal(await trick.getByText('Fake').count() + await trick.locator('img[src*=bad]').count(), 0);

  say('each person and the SuperAdmin can switch previews off, and direct messages never have them');
  const before = asked.length;
  await ben.evaluate(async () => (await import('/js/store.js')).setPrefs({ previews: false }));
  await write(ben, `Mine http://${host}/private`);
  await ada.locator('.msg', { hasText: 'Mine' }).waitFor();
  await api(ada, 'PATCH', '/staff/settings', { linkPreviews: false });
  await ada.waitForTimeout(300);
  await write(ada, `Off http://${host}/off`);
  await api(ada, 'PATCH', '/staff/settings', { linkPreviews: true });
  await ada.waitForTimeout(300);
  await ada.evaluate(async () => { const s = await import('/js/store.js'), other = [...s.state.users.values()].find((u) => u.username === 'ben_okafor'), c = await s.api('POST', '/dms', { userIds: [other.id] }); s.go(null, c.id); });
  await ada.locator('.composer textarea').waitFor();
  await ada.waitForTimeout(300);
  await write(ada, `Secret http://${host}/secret`);
  await ada.locator('.msg', { hasText: 'Secret' }).waitFor();
  const refused = await ada.evaluate(async (u) => { const s = await import('/js/store.js'); return s.api('POST', `/channels/${s.state.channelId}/previews`, { urls: [u] }).then(() => 'fetched', (e) => e.message); }, `http://${host}/secret`);
  assert.match(refused, /Direct messages/);
  assert.equal(asked.length, before);
}, { env: { PREVIEW_TEST_HOST: host } });
