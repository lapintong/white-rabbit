// Who runs this server. Ranks count everywhere on it, unlike roles, which belong to one community.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { get, newId, randomToken, run } from './db.js';
import { fail } from './http.js';
import { settings } from './settings.js';

export const LEVEL = { '': 0, moderator: 1, admin: 2, superadmin: 3 };
export const levelOf = (userId) => LEVEL[get('SELECT rank FROM users WHERE id = ?', userId)?.rank ?? ''];
export const needLevel = (userId, level) => (levelOf(userId) >= level ? levelOf(userId) : fail(403, "You don't have permission to do that."));
/** Everyone only has power over people of a lower rank. */
export function needOver(userId, target, level) {
  const mine = needLevel(userId, level);
  const row = get("SELECT * FROM users WHERE id = ? AND standing != 'deleted'", target) ?? fail(404, 'No such person.');
  if (target === userId) fail(400, "You can't do that to yourself.");
  if (LEVEL[row.rank] >= mine) fail(403, 'Their rank is not below yours.');
  return row;
}
export const log = (by, action, target = null, detail = '') => run('INSERT INTO staff_log VALUES (?, ?, ?, ?, ?, ?)', newId(), by, action, target, detail, Date.now());

/** Until they are trusted, newcomers can talk but not send files, invite, or write to strangers. */
export function needSettled(userId) {
  if (!settings.newcomerHours) return;
  const u = get('SELECT rank, trusted, approved_at FROM users WHERE id = ?', userId), left = u.approved_at + settings.newcomerHours * 3600_000 - Date.now();
  if (!u.rank && !u.trusted && left > 0) fail(403, `New members can do this after a while. For you, in ${left > 3600_000 ? `${Math.ceil(left / 3600_000)} hours` : `${Math.ceil(left / 60_000)} minutes`}.`);
}

/* ---------- the SuperAdmin ---------- */

// The SuperAdmin account is made with a one-time code that only someone with access to this computer can read.
const file = path.join(config.dataDir, 'owner-code.txt');
export const hasOwner = () => !!get("SELECT 1 FROM users WHERE rank = 'superadmin'");
const code = () => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return null; } };
export function needOwnerCode(given) {
  const real = code(), sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
  if (!real || !crypto.timingSafeEqual(sha(real), sha(given))) fail(403, "This setup link isn't valid any more. Run “white-rabbit owner” on the server to get a new one.");
}
export function makeOwner(userId) {
  run("UPDATE users SET rank = 'admin' WHERE rank = 'superadmin' AND id != ?", userId);
  run("UPDATE users SET rank = 'superadmin', standing = 'active', approved_at = COALESCE(approved_at, ?) WHERE id = ?", Date.now(), userId);
  fs.rmSync(file, { force: true });
  log(userId, 'became SuperAdmin');
}
export function ownerNotice(local, address) {
  if (hasOwner()) return;
  if (!code()) fs.writeFileSync(file, randomToken(18), { mode: 0o600 });
  console.log(`\nOne step left: create the SuperAdmin account, which runs this server. Open this link once on this computer:\n\n    ${local}/owner/${code()}\n${address ? `\nOr from elsewhere:\n\n    ${address}/owner/${code()}\n` : ''}`);
}
