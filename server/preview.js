// Link previews: fetches a page that someone is about to link to and takes its title, description and picture from it.
// Nothing is stored or logged. The sender's app seals the result inside the encrypted message.
//
// People choose the addresses, so this must never reach anything inside the server's own network. Every address is checked after
// the name was looked up, the connection goes to exactly that address, and each redirect is checked again.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import zlib from 'node:zlib';
import { config } from './config.js';

const PAGE = 512 * 1024, PICTURE = 2 * 1024 * 1024, TIME = 3000, HOPS = 4;
const AGENT = 'Mozilla/5.0 (compatible; WhiteRabbit link preview)';

const closed = new net.BlockList(), open6 = new net.BlockList();
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) closed.addSubnet(range.split('/')[0], Number(range.split('/')[1]), 'ipv4');
// The public part of IPv6 is one block. Left out of it are ranges that lead to IPv4 addresses or nowhere.
open6.addSubnet('2000::', 3, 'ipv6');
for (const [range, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) closed.addSubnet(range, bits, 'ipv6');

/** Whether an address belongs to the public internet and not to this computer. */
export function isPublic(address) {
  const family = net.isIP(address);
  if (!family || Object.values(os.networkInterfaces()).flat().some((x) => x.address === address)) return false;
  return family === 4 ? !closed.check(address, 'ipv4') : open6.check(address, 'ipv6') && !closed.check(address, 'ipv6');
}
/** Looks a name up and gives only public addresses. One that isn't public makes the whole name suspicious. */
function lookup(host, options, done) {
  dns.lookup(host, { all: true }, (e, list) => {
    if (e || !list.length || !list.every((x) => isPublic(x.address))) return done(e ?? new Error('Not a public address'));
    options.all ? done(null, list) : done(null, list[0].address, list[0].family);
  });
}

/** One page or picture, at most `max` bytes. A page may be cut off there, a picture may not. */
function load(address, { max, cut, accept, signal }, hops = HOPS) {
  return new Promise((done, failed) => {
    const url = new URL(address), host = url.hostname.replace(/^\[|\]$/g, ''), test = config.previewTest && url.host === config.previewTest;
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Not a web address');
    // Names are checked by `lookup`. An address made of numbers never gets there.
    if (!test && (url.port || host === config.domain || (net.isIP(host) && !isPublic(host)))) throw new Error('Not a public address');
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      agent: false, signal, ...(!test && { lookup }), headers: { 'user-agent': AGENT, accept, 'accept-encoding': 'gzip, br', 'accept-language': 'en;q=0.8, *;q=0.5' },
    }, (res) => {
      const { statusCode: code, headers } = res;
      if ([301, 302, 303, 307, 308].includes(code) && headers.location) {
        res.destroy();
        if (!hops) return failed(new Error('Too many redirects'));
        return void (async () => load(new URL(headers.location, url).href, { max, cut, accept, signal }, hops - 1))().then(done, failed);
      }
      if (code !== 200) { res.destroy(); return failed(new Error(`Status ${code}`)); }
      const packed = { gzip: zlib.createGunzip, br: zlib.createBrotliDecompress }[headers['content-encoding']]?.(), body = packed ? res.pipe(packed) : res, chunks = [];
      let size = 0;
      const end = () => { done({ url: url.href, type: headers['content-type'] ?? '', body: Buffer.concat(chunks).subarray(0, max) }); res.destroy(); packed?.destroy(); };
      res.on('error', failed);
      // What counts is the size after unpacking, so a small file can't grow into a huge one.
      body.on('data', (d) => { chunks.push(d); if ((size += d.length) > max) { if (cut) end(); else { failed(new Error('Too large')); res.destroy(); packed?.destroy(); } } }).on('end', end).on('error', failed);
    });
    request.on('error', failed);
  });
}

const NAMES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç' };
const clean = (text, max) => (text ?? '').replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (all, n, hex, name) => {
  const code = n ? Number(n) : hex ? parseInt(hex, 16) : 0;
  return code ? (code <= 0x10ffff ? String.fromCodePoint(code) : '') : NAMES[name?.toLowerCase()] ?? all;
}).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max);

/** The words of a page about itself. Only ever read as text. */
export function describePage(html) {
  const found = {};
  for (const [tag] of html.matchAll(/<meta\b(?:[^<>"']|"[^"]{0,2000}"|'[^']{0,2000}'){1,500}>/gi)) {
    const part = Object.fromEntries([...tag.matchAll(/\s(name|property|content)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map(([, k, a, b, c]) => [k.toLowerCase(), a ?? b ?? c]));
    const key = (part.property ?? part.name)?.toLowerCase();
    if (key && part.content) found[key] ??= part.content;
  }
  const pick = (max, ...keys) => clean(keys.map((k) => found[k]).find(Boolean), max);
  return {
    title: pick(200, 'og:title', 'twitter:title') || clean(/<title\b[^<>]{0,500}>([^<]{1,2000})/i.exec(html)?.[1], 200),
    about: pick(300, 'og:description', 'twitter:description', 'description'), site: pick(60, 'og:site_name'), picture: clean(found['og:image:secure_url'] ?? found['og:image'] ?? found['twitter:image'] ?? found['twitter:image:src'], 2000),
  };
}
function textOf(body, type) {
  const start = body.subarray(0, 2048).toString('latin1'), name = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(start)?.[1] ?? 'utf-8';
  try { return new TextDecoder(name).decode(body); } catch { return new TextDecoder().decode(body); }
}
const starts = (b, ...bytes) => bytes.every((x, i) => b[i] === x);
/** What kind of picture it really is, whatever the site says. Drawings with code in them (SVG) are left out. */
const kindOf = (b) => (starts(b, 0x89, 0x50, 0x4e, 0x47) ? 'image/png' : starts(b, 0xff, 0xd8, 0xff) ? 'image/jpeg' : starts(b, 0x47, 0x49, 0x46, 0x38) ? 'image/gif' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);

/** { title, about, site, picture: { mime, data } }, or null if there is nothing to show. */
export async function preview(address) {
  try {
    const page = await load(address, { max: PAGE, cut: true, accept: 'text/html,application/xhtml+xml,image/*;q=0.8', signal: AbortSignal.timeout(TIME) });
    const shown = (body) => { const mime = kindOf(body); return mime && { mime, data: body.toString('base64') }; };
    if (/^image\//i.test(page.type)) { const whole = page.body.length < PAGE && shown(page.body); return whole ? { title: '', about: '', site: '', picture: whole } : null; }
    if (!/^(text\/html|application\/xhtml)/i.test(page.type)) return null;
    const { picture, ...words } = describePage(textOf(page.body, page.type));
    if (!words.title) return null;
    const image = picture && await load(new URL(picture, page.url).href, { max: PICTURE, accept: 'image/webp,image/png,image/jpeg,image/gif', signal: AbortSignal.timeout(TIME) }).then((x) => shown(x.body)).catch(() => null);
    return { ...words, ...(image && { picture: image }) };
  } catch { return null; }
}
