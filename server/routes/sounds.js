// The soundboard: one for the whole server. The sounds that come with the app aren't listed here, because every app has them.
// Uploaded sounds are not end-to-end encrypted, so that everyone gets all of them at once.
import { all, get, newId, run } from '../db.js';
import { claimSound, deleteFile } from '../files.js';
import { broadcast } from '../gateway.js';
import { fail, limit, route, str } from '../http.js';
import { LEVEL, levelOf, log, needSettled } from '../ranks.js';

const EACH = 50, TOTAL = 500;

/** Who added a sound is only shown to moderators: people in different communities don't otherwise learn about each other. */
route('GET /api/sounds', ({ userId }) => {
  const staff = levelOf(userId) >= LEVEL.moderator;
  return all('SELECT s.*, u.username FROM sounds s JOIN users u ON u.id = s.user_id ORDER BY s.id')
    .map((s) => ({ id: s.id, file: s.file, name: s.name, emoji: s.emoji, mine: s.user_id === userId, ...(staff && { by: s.username }) }));
});
route('POST /api/sounds', ({ userId, body }) => {
  needSettled(userId);
  limit(`sound:${userId}`, 20, 60_000);
  const name = str(body.name, 'Name', { min: 1, max: 24 });
  if (!/^\p{RGI_Emoji}$/v.test(body.emoji)) fail(400, 'Choose an emoji for the button.');
  if (get('SELECT COUNT(*) AS n FROM sounds WHERE user_id = ?', userId).n >= EACH) fail(400, `You can add up to ${EACH} sounds. Delete one first.`);
  if (get('SELECT COUNT(*) AS n FROM sounds').n >= TOTAL) fail(400, 'This server has the most sounds it can have.');
  const id = newId();
  run('INSERT INTO sounds (id, file, user_id, name, emoji) VALUES (?, ?, ?, ?, ?)', id, claimSound(body.file, userId), userId, name, body.emoji);
  broadcast('sounds', {});
  return { id };
});
route('DELETE /api/sounds/:s', ({ userId, params }) => {
  const s = get('SELECT * FROM sounds WHERE id = ?', params.s) ?? fail(404, 'No such sound.');
  if (s.user_id !== userId) {
    if (levelOf(userId) < LEVEL.moderator) fail(403, 'You can only delete sounds you added.');
    log(userId, 'deleted a sound of', s.user_id, s.name);
  }
  run('DELETE FROM sounds WHERE id = ?', s.id);
  deleteFile(s.file);
  broadcast('sounds', {});
});
