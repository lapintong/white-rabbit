import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import crypto from 'node:crypto';
import { all, filePath, get, run } from './db.js';
import { fail, limit, route } from './http.js';
import { settings } from './settings.js';
import { LEVEL, levelOf } from './ranks.js';

const ADMIN_UPLOAD = 2048 * 1048576;

// Only these are ever shown in the page. Anything else, SVG and HTML included, is sent as a download.
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/webm', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4']);

const MB = 1048576;
/** Members have the limit from the settings, admins 2 GB, and the SuperAdmin none. */
function maxUpload(userId) {
  const level = levelOf(userId);
  return level >= LEVEL.superadmin ? Infinity : level >= LEVEL.admin ? ADMIN_UPLOAD : settings.maxUploadMb * MB;
}
/** Adds what the request carries to a file, or leaves the file as it was. Resolves to the new size. */
async function receive(req, id, at, max) {
  const tooBig = `Files can be at most ${max >= ADMIN_UPLOAD ? '2 GB' : `${max / MB} MB`}.`, room = max + max / 500 + MB; // sealing adds a little
  const announced = Number(req.headers['content-length']) || 0, disk = fs.statfsSync(path.dirname(filePath(id)));
  if (at + announced > room) fail(413, tooBig);
  if (announced + 500 * MB > disk.bavail * disk.bsize) fail(507, "The server's disk is almost full. Tell whoever runs the server.");
  let size = at;
  const meter = new Transform({ transform(chunk, _, cb) { (size += chunk.length) > room ? cb(new Error('too big')) : cb(null, chunk); } });
  try {
    await pipeline(req, meter, fs.createWriteStream(filePath(id), at ? { flags: 'r+', start: at } : { flags: 'wx' }));
  } catch (e) {
    if (at) fs.truncateSync(filePath(id), at); else fs.rmSync(filePath(id), { force: true });
    if (e.message === 'too big') fail(413, tooBig);
    throw e;
  }
  return size;
}
route('POST /api/uploads', async ({ req, userId, query }) => {
  limit(`upload:${userId}`, 40, 60_000);
  const id = crypto.randomBytes(18).toString('base64url');
  const name = (query.get('name') || 'file').replace(/[\\/\x00-\x1f]/g, '_').slice(-120);
  const mime = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase().slice(0, 80) || 'application/octet-stream';
  const size = await receive(req, id, 0, maxUpload(userId));
  run('INSERT INTO files (id, owner_id, name, mime, size, created) VALUES (?, ?, ?, ?, ?, ?)', id, userId, name, mime, size, Date.now());
  return { id, name, mime, size };
}, { raw: true });
/** Large files arrive in parts, one after the other. A part that got lost on the way can be sent again. */
const receiving = new Set();
route('POST /api/uploads/:id', async ({ req, userId, params: { id }, query }) => {
  const f = get('SELECT * FROM files WHERE id = ? AND owner_id = ? AND used = 0 AND message_id IS NULL', id, userId) ?? fail(404, 'Start the upload again.');
  if (receiving.has(id) || Number(query.get('at')) !== f.size) fail(409, 'That part is out of order.', { size: f.size });
  receiving.add(id);
  try {
    const size = await receive(req, id, f.size, maxUpload(userId));
    run('UPDATE files SET size = ? WHERE id = ?', size, id);
    return { size };
  } finally { receiving.delete(id); }
}, { raw: true });

/** Claim an upload as an avatar, icon or emoji. */
export function claimImage(id, userId, maxBytes = 8 * 1048576) {
  const f = typeof id === 'string' && get('SELECT * FROM files WHERE id = ? AND owner_id = ? AND used = 0', id, userId);
  if (!f) fail(400, 'Upload the image first.');
  if (!f.mime.startsWith('image/') || !INLINE.has(f.mime)) fail(400, 'Use a PNG, JPEG, GIF or WebP image.');
  if (f.size > maxBytes) fail(400, `That image is too large. Use one under ${Math.floor(maxBytes / 1024)} KB.`);
  run('UPDATE files SET used = 1 WHERE id = ?', id);
  return id;
}
/** Claim an upload as a picture above the channels. `at` says which part of a moving picture is seen: x and y in percent, and the zoom. */
export function claimAbove(picture, userId) {
  const at = picture?.at ?? null;
  if (at !== null && !(Array.isArray(at) && at.length === 3 && at.every(Number.isFinite) && at[0] >= 0 && at[0] <= 100 && at[1] >= 0 && at[1] <= 100 && at[2] >= 1 && at[2] <= 8)) fail(400, 'Choose the part of the picture again.');
  return { id: claimImage(picture?.file, userId, 5 * MB), at };
}
/** Claim an upload for the soundboard. */
export function claimSound(id, userId) {
  const f = typeof id === 'string' && get('SELECT * FROM files WHERE id = ? AND owner_id = ? AND used = 0 AND message_id IS NULL', id, userId);
  if (!f) fail(400, 'Upload the sound first.');
  if (!f.mime.startsWith('audio/') || !INLINE.has(f.mime)) fail(400, 'Use an MP3, M4A, OGG, WAV or WebM file.');
  if (f.size > 2 * MB) { deleteFile(id); fail(400, 'That sound is too large. Use one up to 2 MB.'); }
  run('UPDATE files SET used = 1 WHERE id = ?', id);
  return id;
}
export function deleteFile(id) {
  if (!id) return;
  run('DELETE FROM files WHERE id = ?', id);
  fs.rmSync(filePath(id), { force: true });
}
/** Uploads nobody attached within a day, and attachments whose message is gone. */
export function sweepFiles() {
  for (const f of all('SELECT id FROM files WHERE used = 0 AND message_id IS NULL AND created < ?', Date.now() - 86_400_000)) deleteFile(f.id);
}

/** Files have unguessable addresses and are readable by anyone who has one, because <img> can't send a token. */
export function serveFile(req, res, id) {
  const f = get('SELECT * FROM files WHERE id = ?', id);
  if (!f || !fs.existsSync(filePath(id))) { res.writeHead(404).end('Not found'); return; }
  const inline = INLINE.has(f.mime);
  const headers = {
    'content-type': inline ? f.mime : 'application/octet-stream',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, max-age=31536000, immutable', 'accept-ranges': 'bytes', 'referrer-policy': 'no-referrer',
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  let start = 0, end = f.size - 1, status = 200;
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, f.size - Number(m[2]));
    if (m[1] && m[2]) end = Math.min(end, Number(m[2]));
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${f.size}` }).end(); return; }
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${f.size}`;
  }
  headers['content-length'] = Math.max(0, end - start + 1);
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || !f.size) { res.end(); return; }
  fs.createReadStream(filePath(id), { start, end }).on('error', () => res.destroy()).pipe(res);
}
