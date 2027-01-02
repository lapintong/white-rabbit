// Link previews: what is read from a page, and that nothing inside the server's own network can be reached through them.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import zlib from 'node:zlib';
import { config } from '../server/config.js';
import { describePage, isPublic, preview } from '../server/preview.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('only addresses on the public internet can be reached', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'ff02::1', 'localhost', '']) assert.equal(isPublic(a), false, a);
  for (const a of ['8.8.8.8', '172.32.0.1', '93.184.215.14', '2606:4700:4700::1111', '2a00:1450:4001::1']) assert.equal(isPublic(a), true, a);
});

test('the words of a page', () => {
  assert.deepEqual(describePage(`<html><head><title>Other</title><meta property="og:title" content="Carrots &amp; &#99;abbage &lt;3"><meta content='All <b>about</b>
    them' name=description><meta property="og:image" content="/a.png"></head>`), { title: 'Carrots & cabbage <3', about: 'All <b>about</b> them', site: '', picture: '/a.png' });
  assert.equal(describePage('<TITLE>\n Plain </TITLE>').title, 'Plain');
  const started = Date.now();
  describePage('<meta '.repeat(90_000)); describePage(`${'<meta "'.repeat(1)}${'<meta '.repeat(80_000)}`); describePage(`<meta ='${"<meta '".repeat(70_000)}`); describePage(`${'<meta x'.repeat(70_000)}'`); describePage('<title '.repeat(70_000)); describePage(`<meta ${'name '.repeat(100_000)}`);
  assert.ok(Date.now() - started < 1500, 'a page made to keep the server busy');
});

test('fetching: redirects, limits, and nothing but the one host that is allowed here', async () => {
  const asked = [], secret = http.createServer((q, r) => { asked.push(`secret ${q.url}`); r.setHeader('content-type', 'text/html'); r.end('<title>Router</title>'); });
  const site = http.createServer((q, r) => {
    asked.push(q.url);
    const page = (body, more = {}) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...more }); r.end(body); };
    if (q.url === '/page') return page('<title>Été</title><meta property="og:image" content="/p.png">');
    if (q.url === '/p.png') { r.setHeader('content-type', 'image/png'); return r.end(PNG); }
    if (q.url === '/svg') return page('<title>Drawing</title><meta property="og:image" content="/x.svg">');
    if (q.url === '/x.svg') { r.setHeader('content-type', 'image/png'); return r.end('<svg xmlns="http://www.w3.org/2000/svg"/>'); }
    if (q.url === '/moved') { r.writeHead(302, { location: '/page' }); return r.end(); }
    if (q.url === '/loop') { r.writeHead(302, { location: '/loop' }); return r.end(); }
    if (q.url === '/inside') { r.writeHead(302, { location: `http://127.0.0.1:${secret.address().port}/` }); return r.end(); }
    if (q.url === '/name') { r.writeHead(302, { location: 'http://localhost/' }); return r.end(); }
    if (q.url === '/picture-inside') return page(`<title>Trick</title><meta property="og:image" content="http://127.0.0.1:${secret.address().port}/x.png">`);
    if (q.url === '/packed') return page(zlib.gzipSync(`<title>Small</title>${' '.repeat(5e7)}`), { 'content-encoding': 'gzip' });
    if (q.url === '/slow') return void r.writeHead(200, { 'content-type': 'text/html' }).write('<title>Slow');
    if (q.url === '/file') { r.setHeader('content-type', 'application/zip'); return r.end('PK'); }
    r.writeHead(404); r.end('<title>Lost</title>');
  });
  await Promise.all([secret, site].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
  const host = `127.0.0.1:${site.address().port}`, at = (x) => preview(`http://${host}${x}`);
  assert.equal(await at('/page'), null, 'this computer is out of reach');
  assert.deepEqual(asked, []);
  config.previewTest = host;
  const picture = { mime: 'image/png', data: PNG.toString('base64') };
  assert.deepEqual(await at('/page'), { title: 'Été', about: '', site: '', picture });
  assert.equal((await at('/moved')).title, 'Été');
  assert.deepEqual(await at('/p.png'), { title: '', about: '', site: '', picture });
  assert.deepEqual(await at('/svg'), { title: 'Drawing', about: '', site: '' });
  assert.deepEqual(await at('/picture-inside'), { title: 'Trick', about: '', site: '' });
  assert.equal((await at('/packed')).title, 'Small');
  for (const x of ['/loop', '/inside', '/name', '/file', '/nothing']) assert.equal(await at(x), null, x);
  const started = Date.now();
  assert.equal(await at('/slow'), null);
  assert.ok(Date.now() - started < 4000);
  for (const url of [`http://user:pw@${host}/page`, 'ftp://example.com/', 'file:///etc/passwd', 'nonsense']) assert.equal(await preview(url), null, url);
  assert.ok(!asked.some((x) => x.startsWith('secret')), 'nothing inside was asked for');
  for (const s of [secret, site]) { s.closeAllConnections(); s.close(); }
});
