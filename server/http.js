import fs from 'node:fs';
import { config } from './config.js';
import { sessionUser } from './auth.js';
import { get } from './db.js';

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    Object.assign(this, { status, extra });
  }
}
export const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

/** What a route returns to send a whole file. */
export class FileReply { constructor(file) { this.file = file; } }

const routes = [];
/** route('POST /api/guilds/:g', handler, { open: true }) */
export function route(spec, handler, opts = {}) {
  const [method, pattern] = spec.split(' ');
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
  routes.push({ method, re, keys, handler, ...opts });
}

const buckets = new Map();
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60_000).unref();
/** Allow `max` calls per `ms` for one key. */
export function limit(key, max, ms) {
  if (!config.rateLimits) return;
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) buckets.set(key, (b = { n: 0, reset: now + ms }));
  if (++b.n > max) {
    const wait = Math.ceil((b.reset - now) / 1000);
    fail(429, `Too many requests. Try again in ${wait}s.`, { retryAfter: wait });
  }
}

export function clientIp(req) {
  const fwd = config.trustProxy && req.headers['x-forwarded-for'];
  return fwd ? fwd.split(',').at(-1).trim() : req.socket.remoteAddress;
}

async function readJson(req, max) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    if ((size += c.length) > max) fail(413, 'Request too large.');
    chunks.push(c);
  }
  if (!size) return {};
  let body;
  try { body = JSON.parse(Buffer.concat(chunks)); } catch { fail(400, 'Invalid JSON.'); }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : fail(400, 'Expected a JSON object.');
}

export async function handleApi(req, res, url) {
  const reply = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(data ?? {}));
  };
  try {
    let known = false;
    for (const r of routes) {
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      known = true;
      if (r.method !== req.method) continue;
      const token = req.headers.authorization?.replace(/^Bearer /, '');
      const userId = r.open ? null : sessionUser(token) ?? fail(401, 'Please sign in.');
      if (userId) limit(`api:${userId}`, 300, 10_000);
      if (userId && !r.anyStanding && get('SELECT standing FROM users WHERE id = ?', userId).standing !== 'active') fail(403, 'Your account is waiting for approval.');
      let params;
      try { params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])); } catch { fail(400, 'Bad address.'); }
      const body = r.raw || req.method === 'GET' ? null : await readJson(req, r.max ?? 256 * 1024);
      const out = await r.handler({ req, userId, token, params, body, query: url.searchParams });
      if (out instanceof FileReply) {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(out.file).size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        return fs.createReadStream(out.file).on('error', () => res.destroy()).pipe(res);
      }
      if (!Buffer.isBuffer(out)) return reply(200, out);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': out.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return res.end(out);
    }
    fail(known ? 405 : 404, known ? 'Method not allowed.' : 'Not found.');
  } catch (e) {
    if (e.code === 'ECONNRESET') return;
    if (!(e instanceof HttpError)) console.error(req.method, url.pathname, e);
    if (res.headersSent) return res.destroy();
    if (e.status === 413) {
      res.setHeader('connection', 'close');
      // Closing while the rest is still arriving can cut the connection before the answer is read, so let it finish, within limits.
      if (!req.destroyed && !req.readableEnded) await new Promise((done) => { setTimeout(done, 5000).unref(); req.on('end', done).on('close', done).on('error', done).resume(); });
    }
    if (e.extra?.retryAfter) res.setHeader('retry-after', e.extra.retryAfter);
    reply(e.status ?? 500, { error: e instanceof HttpError ? e.message : 'Something went wrong on the server.', ...e.extra });
  }
}

/* ---------- input checks ---------- */

export function str(value, name, { min = 0, max = 100 } = {}) {
  if (typeof value !== 'string') fail(400, `${name} is required.`);
  const s = value.trim();
  if (s.length < min) fail(400, min === 1 ? `${name} can't be empty.` : `${name} needs at least ${min} characters.`);
  if (s.length > max) fail(400, `${name} can be at most ${max} characters.`);
  return s;
}
export function int(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(400, `${name} must be a whole number from ${min} to ${max}.`);
  return value;
}
export const idList = (value, name, max = 500) =>
  Array.isArray(value) && value.length <= max && value.every((x) => typeof x === 'string') ? [...new Set(value)] : fail(400, `${name} must be a list of ids.`);
