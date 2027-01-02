import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import zlib from 'node:zlib';
import { config, publicAddress } from './config.js';
import { closeDb } from './db.js';
import { handleApi } from './http.js';
import { serveFile, sweepFiles } from './files.js';
import { attachGateway } from './gateway.js';
import { relayAnswered, startRelay } from './relay.js';
import './routes/users.js';
import './routes/guilds.js';
import './routes/channels.js';
import './routes/messages.js';
import './routes/forum.js';
import './routes/polls.js';
import './routes/previews.js';
import './routes/calendar.js';
import './routes/keys.js';
import './routes/staff.js';
import './routes/sounds.js';
import './routes/looks.js';
import './routes/speed.js';
import { ownerNotice } from './ranks.js';
import { keepRouterOpen, seen } from './reach.js';
import { settings } from './settings.js';
import { keepUpdated } from './update.js';
import { VERSION } from './version.js';

process.title = 'whiterabbitserver'; // the name in the list of processes

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp3': 'audio/mpeg', '.txt': 'text/plain' };
const SECURITY = {
  'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(self), display-capture=(self)', 'cross-origin-opener-policy': 'same-origin',
};
if (config.tls || config.trustProxy) SECURITY['strict-transport-security'] = 'max-age=31536000';
const zipped = new Map();

const MAX_ADDRESS = 2048; // the app's own addresses are far shorter
/** The file's details, or undefined if there is none. An address the system can't look up, such as an overlong one, is no file either. */
function lookUp(file) {
  try { const stat = fs.statSync(file); return stat.isFile() ? stat : undefined; } catch { return undefined; }
}

function serveClient(req, res, pathname) {
  let file = path.join(config.clientDir, path.normalize(pathname));
  let stat = file.startsWith(config.clientDir + path.sep) ? lookUp(file) : undefined;
  if (!stat) {
    if (path.extname(pathname)) return res.writeHead(404).end('Not found');
    file = path.join(config.clientDir, 'index.html'); // app addresses such as /invite/abc
    stat = fs.statSync(file);
  }
  const etag = `"${stat.size.toString(36)}-${stat.mtimeMs.toString(36)}"`;
  const headers = { ...SECURITY, etag, 'cache-control': 'no-cache', 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' };
  if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
  if (req.method === 'HEAD') return res.writeHead(200, headers).end();
  if (stat.size < 2048 || ['.woff2', '.mp3', '.gz'].includes(path.extname(file)) || !/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
    res.writeHead(200, headers);
    return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }
  if (!zipped.has(etag)) zipped.set(etag, new Promise((done, bad) => zlib.gzip(fs.readFileSync(file), (e, out) => (e ? bad(e) : done(out)))));
  zipped.get(etag).then((out) => res.writeHead(200, { ...headers, vary: 'accept-encoding', 'content-encoding': 'gzip' }).end(out), (e) => { zipped.delete(etag); broken(req, res, e); });
}

/** One request that goes wrong gets an error, and the server carries on for everyone else. */
function broken(req, res, e) {
  console.error(req.method, req.url.slice(0, 200), e);
  if (res.headersSent) res.destroy(); else res.writeHead(500).end('Something went wrong on the server.');
}
async function handler(req, res) {
  try { await answer(req, res); } catch (e) { broken(req, res, e); }
}
function answer(req, res) {
  if (req.url.length > MAX_ADDRESS) return res.writeHead(414).end('Address too long');
  let url, pathname;
  try {
    url = new URL(req.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return res.writeHead(400).end('Bad request');
  }
  if (pathname === '/api/info') seen(req).catch((e) => console.error('reach', e));
  if (pathname.startsWith('/api/')) return handleApi(req, res, url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  if (pathname.includes('\0')) return res.writeHead(400).end('Bad request');
  if (pathname.startsWith('/files/')) return serveFile(req, res, pathname.slice(7));
  serveClient(req, res, pathname);
}

const server = config.tls
  ? https.createServer({ cert: fs.readFileSync(config.tlsCert), key: fs.readFileSync(config.tlsKey), minVersion: 'TLSv1.3' }, handler)
  : http.createServer(handler);
const stopGateway = attachGateway(server);
const stopRelay = startRelay();
sweepFiles();
const stopRenewing = keepRouterOpen();
const stopUpdating = keepUpdated();
const sweeper = setInterval(sweepFiles, 3600_000);

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${config.port} is already in use. Set PORT to another number.` : e);
  process.exit(1);
});
relayAnswered.then(() => server.listen(config.port, config.host, () => {
  const local = `${config.tls ? 'https' : 'http'}://localhost:${server.address().port}`;
  console.log(`${settings.name} is running at ${local} (server version ${VERSION})`);
  console.log(`Data is kept in ${config.dataDir}`);
  ownerNotice(local, publicAddress());
  if (process.connected) process.send({ up: true });
}));

function stop() {
  clearInterval(sweeper);
  stopUpdating();
  stopRenewing();
  stopGateway();
  stopRelay();
  server.close(() => { closeDb(); process.exit(0); });
  server.closeAllConnections();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
