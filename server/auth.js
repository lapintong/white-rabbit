import crypto from 'node:crypto';
import { get, run, randomToken } from './db.js';
import { fail, limit } from './http.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const LIFETIME = 60 * 24 * 3600 * 1000; // sessions end after 60 days without use

// People have an account number instead of a name and password. It never reaches the server: the client derives
// a 256-bit login secret from it, and only a hash of that is stored. It is random, so it can't be guessed from the hash.
/** The stored form of a login secret. */
export const loginHash = (login) => sha(typeof login === 'string' && /^[\w-]{43}$/.test(login) ? login : fail(400, "That isn't a login secret."));
/** Sensitive changes ask for the login secret again, so a stolen session isn't enough. */
export function needLogin(userId, login) {
  limit(`login:${userId}`, 10, 300_000);
  if (typeof login !== 'string' || get('SELECT login_hash FROM users WHERE id = ?', userId).login_hash !== sha(login)) fail(403, "That isn't your account number.");
}

export function createSession(userId) {
  const token = randomToken();
  const deviceId = crypto.randomBytes(8).toString('hex').toUpperCase();
  run('INSERT INTO sessions (token_hash, user_id, device_id, last_used) VALUES (?, ?, ?, ?)', sha(token), userId, deviceId, Date.now());
  return { token, deviceId, userId };
}
export const deviceOf = (token) => get('SELECT device_id FROM sessions WHERE token_hash = ?', sha(token))?.device_id;
export function sessionUser(token) {
  if (typeof token !== 'string' || !token) return null;
  const s = get('SELECT user_id, last_used FROM sessions WHERE token_hash = ?', sha(token));
  if (!s || s.last_used < Date.now() - LIFETIME) return null;
  if (s.last_used < Date.now() - 3600_000) run('UPDATE sessions SET last_used = ? WHERE token_hash = ?', Date.now(), sha(token));
  return s.user_id;
}
export const endSession = (token) => run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
export const endOtherSessions = (userId, token) => run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', userId, sha(token));
