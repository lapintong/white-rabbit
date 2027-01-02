// What people can put into messages and posts: link previews and pictures in forum posts. Run with: node test/posts.js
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

await run('posts', async ({ say, first, person, api, shot }) => {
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

  say('pictures stand in the text of a forum post, where their author puts them');
  const f = (await api(ada, 'POST', `/guilds/${guild}/channels`, { name: 'Burrow', type: 'forum' })).id, board = (await api(ada, 'GET', `/channels/${f}/forum`)).boards.find((b) => b.topicsHere)?.id ?? (await api(ada, 'POST', `/channels/${f}/boards`, { name: 'General' })).id;
  const visit = (p, at = '') => p.evaluate(async ([g, c, a]) => (await import('/js/store.js')).go(g, c, { at: a }), [guild, f, at]);
  await visit(ada, `b${board}`);
  await ada.getByRole('button', { name: 'New topic' }).click();
  const paper = ada.locator('.writer .paper'), lines = Array.from({ length: 4 }, (_, i) => `Paragraph ${i + 1}. ${'The rabbits dug all night and found a **golden** carrot near the old oak. '.repeat(5)}`);
  await ada.getByLabel('Title', { exact: true }).fill('Our dig');
  await paper.fill(lines.join('\n\n'));
  const paste = (name, color) => paper.evaluate((el, [n, data]) => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))], n, { type: 'image/png' })); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true })); }, [name, picture(600, 400, color).toString('base64')]);
  const caret = (after) => paper.evaluate((el, words) => { el.focus(); const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n; (n = walk.nextNode());) { const i = n.data.indexOf(words); if (i >= 0) { getSelection().collapse(n, i); return; } } throw new Error('not found'); }, after);
  await caret('Paragraph 2'); await paste('dig.png', [230, 120, 40]);
  const pic = (n) => paper.locator('.pic').nth(n);
  await pic(0).waitFor();
  await caret('Paragraph 3'); await paste('oak.png', [60, 150, 90]);
  await pic(1).waitFor();
  const about = (n) => pic(n).evaluate((x) => [x.dataset.side, Number(x.dataset.width)]);
  assert.deepEqual(await about(0), ['left', 50]);
  await shot(ada, 'pictures-writing');
  // The corner sets the size.
  await pic(0).click({ position: { x: 30, y: 30 } });
  const corner = await pic(0).locator('.corner.right').boundingBox(), area = await paper.boundingBox();
  await ada.mouse.move(corner.x + 8, corner.y + 8); await ada.mouse.down(); await ada.mouse.move(corner.x + 8 - area.width * 0.2, corner.y, { steps: 5 }); await ada.mouse.up();
  assert.ok(Math.abs((await about(0))[1] - 30) <= 2, String(await about(0)));
  // Dragging moves it, and the side follows the pointer.
  await pic(1).scrollIntoViewIfNeeded();
  const from = await pic(1).boundingBox(), paragraph = await paper.evaluate((el) => { const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(); for (let n; (n = walk.nextNode());) { const i = n.data.indexOf('Paragraph 4'); if (i >= 0) { r.setStart(n, i); r.setEnd(n, i + 200); const b = r.getBoundingClientRect(); return [b.right, b.top + 30]; } } });
  await ada.mouse.move(from.x + 40, from.y + 40); await ada.mouse.down(); await ada.mouse.move(area.x + area.width - 60, paragraph[1], { steps: 8 });
  await ada.locator('.drop-line[data-side=right]').waitFor();
  await shot(ada, 'pictures-moving');
  await ada.mouse.up();
  assert.equal((await about(1))[0], 'right');
  // The keyboard and the buttons do the same.
  await pic(0).focus();
  await ada.keyboard.press('ArrowRight');
  assert.equal((await about(0))[0], 'center');
  await ada.getByRole('button', { name: 'To the left, text beside it' }).click();
  await pic(0).focus(); await ada.keyboard.press('+');
  assert.deepEqual(await about(0), ['left', Number((await about(0))[1])]);
  const words = (await paper.innerText()).replace(/\s+/g, ' ').trim();
  assert.equal(words, lines.join(' ').replace(/\s+/g, ' ').trim(), 'moving pictures changes no text');
  await ada.getByRole('button', { name: 'Post topic' }).click();
  const post = (p) => p.locator('.post').first();
  await post(ada).locator('.pic img').nth(1).waitFor();
  const topic = (await ada.evaluate(async () => (await import('/js/store.js')).state.at)).split('-')[0];
  await visit(ben, topic);
  await post(ben).locator('.pic button:enabled').nth(1).waitFor();
  assert.equal(await post(ben).locator('.attachments').count(), 0, 'not below as well');
  assert.equal(await post(ben).locator('strong', { hasText: 'golden' }).count(), 20);
  await shot(ben, 'pictures-post');
  const sizes = await post(ben).locator('.pic').evaluateAll((l) => l.map((x) => [x.dataset.side, getComputedStyle(x).float, Math.round(x.offsetWidth / x.closest('.md').clientWidth * 100)]));
  assert.ok(sizes[0][0] === 'left' && sizes[0][1] === 'left' && sizes[1][1] === 'right', JSON.stringify(sizes));
  await ben.setViewportSize({ width: 390, height: 800 });
  assert.ok((await post(ben).locator('.pic').evaluateAll((l) => l.every((x) => getComputedStyle(x).float === 'none' && x.offsetWidth === x.closest('.md').clientWidth))), 'whole width on a phone');
  await shot(ben, 'pictures-phone');
  await ben.setViewportSize({ width: 1440, height: 860 });

  say('changing the post: a picture is removed, another is added, and the server keeps the right files');
  await post(ada).getByRole('button', { name: 'Edit' }).click();
  const edit = ada.locator('.post .paper');
  await edit.locator('.pic').nth(1).waitFor();
  await edit.locator('.pic').nth(1).click({ position: { x: 20, y: 20 } });
  await ada.keyboard.press('Delete');
  assert.equal(await edit.locator('.pic').count(), 1);
  await edit.evaluate((el, data) => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))], 'new.png', { type: 'image/png' })); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true })); }, picture(300, 300, [70, 90, 200]).toString('base64'));
  await edit.locator('.pic').nth(1).waitFor();
  await ada.locator('.post').getByRole('button', { name: 'Save', exact: true }).click();
  await post(ben).locator('button[aria-label="Open new.png"]:enabled').waitFor();
  assert.equal(await post(ben).locator('button[aria-label="Open oak.png"]').count(), 0);
  const files = await ada.evaluate(async () => { const { state } = await import('/js/store.js'); return state.chats.get(state.channelId).list[0].attachments.map((x) => x.name); });
  assert.deepEqual(files.sort(), ['dig.png', 'new.png']);

  say('writing as before: several lines, undo and a reply with only a picture');
  const answer = ada.locator('.writer .paper').last();
  await answer.click();
  await ada.keyboard.type('one'); await ada.keyboard.press('Enter'); await ada.keyboard.type('two');
  await ada.keyboard.press('Control+a'); await ada.getByRole('button', { name: 'Bold' }).last().click();
  assert.equal((await answer.innerText()).trim(), '**one\ntwo**');
  await answer.fill('');
  await answer.evaluate((el, data) => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))], 'alone.png', { type: 'image/png' })); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true })); }, picture(200, 200, [200, 60, 90]).toString('base64'));
  await ada.getByRole('button', { name: 'Reply', exact: true }).click();
  await ben.locator('.post button[aria-label="Open alone.png"]').waitFor();
}, { env: { PREVIEW_TEST_HOST: host } });
