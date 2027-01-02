// Templates for the look of the app that people share with everyone on this server. Unlike one that is sent in a channel, they are not
// encrypted: whoever runs the server can see them. Everyone who uses one keeps a copy, so removing it here takes it away from nobody.
import { all, get, newId, run } from '../db.js';
import { claimAbove, deleteFile } from '../files.js';
import { broadcast } from '../gateway.js';
import { fail, limit, route } from '../http.js';
import { LEVEL, levelOf, log, needSettled } from '../ranks.js';
import { settings } from '../settings.js';
import { lookText, readLook } from '../../client/js/look.js';

/** Who added one is only shown to the server's staff: people in different communities don't otherwise learn about each other. */
route('GET /api/looks', ({ userId }) => {
  const staff = levelOf(userId) >= LEVEL.moderator, looks = all('SELECT l.*, u.username FROM looks l JOIN users u ON u.id = l.user_id ORDER BY l.id');
  return { each: settings.looksEach, looks: looks.map((l) => ({ id: l.id, look: JSON.parse(l.look), ...(l.file && { picture: { id: l.file, at: JSON.parse(l.at) } }), mine: l.user_id === userId, ...(staff && { by: l.username }) })) };
});
/** Known settings with allowed values only. */
function read(look) {
  try { return lookText(readLook(JSON.stringify(look)), 0); } catch { fail(400, "That isn't a White Rabbit template."); }
}
function save(userId, body, old) {
  needSettled(userId);
  limit(`look:${userId}`, 20, 60_000);
  const look = read(body.look);
  if (!old && get('SELECT COUNT(*) AS n FROM looks WHERE user_id = ?', userId).n >= settings.looksEach) fail(400, settings.looksEach ? `You can share up to ${settings.looksEach} templates here. Remove one first.` : 'Sharing templates with this server is switched off.');
  if (!old && get('SELECT COUNT(*) AS n FROM looks').n >= settings.looksTotal) fail(400, 'This server has the most templates it can have.');
  const picture = body.picture ? claimAbove(body.picture, userId) : null, id = old?.id ?? newId();
  run('INSERT OR REPLACE INTO looks (id, user_id, look, file, at) VALUES (?, ?, ?, ?, ?)', id, userId, look, picture?.id ?? null, JSON.stringify(picture?.at ?? null));
  deleteFile(old?.file);
  broadcast('looks', {});
  return { id };
}
const find = (id) => get('SELECT * FROM looks WHERE id = ?', id) ?? fail(404, 'No such template.');
route('POST /api/looks', ({ userId, body }) => save(userId, body));
route('PUT /api/looks/:l', ({ userId, params, body }) => {
  const old = find(params.l);
  if (old.user_id !== userId) fail(403, 'You can only change templates you added.');
  return save(userId, body, old);
});
route('DELETE /api/looks/:l', ({ userId, params }) => {
  const l = find(params.l);
  if (l.user_id !== userId) {
    if (levelOf(userId) < LEVEL.moderator) fail(403, 'You can only remove templates you added.');
    log(userId, 'removed a template of', l.user_id, JSON.parse(l.look).name);
  }
  run('DELETE FROM looks WHERE id = ?', l.id);
  deleteFile(l.file);
  broadcast('looks', {});
});
