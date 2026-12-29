// Forums. A forum is a channel with boards, a board holds topics, and a topic is its first post with the replies to it.
// Posts are ordinary end-to-end encrypted messages with the title sealed inside the first one. The server only knows who wrote
// when, where, and what moderators set.
import { all, get, newId, run, tx } from '../db.js';
import { toChannel } from '../gateway.js';
import { fail, idList, int, limit, route, str } from '../http.js';
import { P, channelPerms } from '../perms.js';
import { needSettled } from '../ranks.js';
import { forumAllows } from '../settings.js';
import { audit } from './guilds.js';
import { needChannel } from './channels.js';
import { findMentions, insert, needPace, removeMessage, sealedText } from './messages.js';
import * as view from '../views.js';

const TOPICS = 25, POSTS = 20;

/** The forum, if this person may do that in it. Both the community's roles and the SuperAdmin's rules have to allow it. */
export function needForum(id, userId, action) {
  const c = needChannel(id, userId);
  if (c.type !== 'forum') fail(400, 'This channel is not a forum.');
  if (action && !forumAllows(c, userId, action, channelPerms(c, userId))) fail(403, "You don't have permission to do that here.");
  return c;
}
const boardOf = (c, id) => get('SELECT * FROM boards WHERE id = ? AND channel_id = ?', String(id), c.id) ?? fail(404, 'That board is gone.');
export const topicOf = (c, id) => get('SELECT * FROM topics WHERE id = ? AND channel_id = ?', String(id), c.id) ?? fail(404, 'That topic is gone.');
const changed = (c) => toChannel(c, 'forum', { channelId: c.id });

// ?1 is the person and ?2 the forum in everything below.
const READ = `MAX(COALESCE((SELECT last_read FROM topic_reads WHERE user_id = ?1 AND channel_id = ?2 AND topic_id = t.id), ''), COALESCE((SELECT last_read FROM topic_reads WHERE user_id = ?1 AND channel_id = ?2 AND topic_id = ''), ''))`;
const ABOUT = `SELECT t.*, (SELECT COUNT(*) - 1 FROM messages WHERE topic_id = t.id) AS replies, l.author_id AS last_by, l.created AS last_at, t.last_id > ${READ} AS fresh,
  (SELECT COUNT(*) FROM mentions n JOIN messages m ON m.id = n.message_id WHERE n.user_id = ?1 AND n.channel_id = ?2 AND m.topic_id = t.id AND m.id > ${READ}) AS mentions
  FROM topics t JOIN messages l ON l.id = t.last_id WHERE t.channel_id = ?2`;
function topics(rows) {
  const first = new Map(rows.length ? view.messages(all('SELECT * FROM messages WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(rows.map((t) => t.id)))).map((m) => [m.id, m]) : []);
  return rows.map((t) => ({
    ...first.get(t.id), topic: { board: t.board_id, pinned: !!t.pinned, locked: !!t.locked, replies: t.replies, fresh: !!t.fresh, mentions: t.mentions, last: { id: t.last_id, by: view.user(t.last_by), at: t.last_at } },
  }));
}

/* ---------- reading ---------- */

route('GET /api/channels/:c/forum', ({ userId, params }) => {
  const c = needForum(params.c, userId);
  const boards = all('SELECT * FROM boards WHERE channel_id = ? ORDER BY position, id', c.id), latest = new Map();
  for (const b of boards) { const t = get(`${ABOUT} AND t.board_id = ?3 ORDER BY t.last_id DESC LIMIT 1`, userId, c.id, b.id); if (t) latest.set(b.id, t); }
  const shown = new Map(topics([...latest.values()]).map((m) => [m.topic.board, m]));
  return {
    boards: boards.map((b) => ({
      id: b.id, name: b.name, about: b.about, staffOnly: !!b.staff_only,
      topics: get('SELECT COUNT(*) AS n FROM topics WHERE board_id = ?', b.id).n, posts: get('SELECT COUNT(*) AS n FROM messages m JOIN topics t ON t.id = m.topic_id WHERE t.board_id = ?', b.id).n,
      fresh: !!get(`SELECT 1 FROM topics t WHERE t.board_id = ?3 AND t.channel_id = ?2 AND t.last_id > ${READ} LIMIT 1`, userId, c.id, b.id), latest: shown.get(b.id) ?? null,
    })),
  };
});
const pageOf = (query, pages) => Math.min(pages, Math.max(1, Math.trunc(Number(query.get('page'))) || 1));
route('GET /api/channels/:c/topics', ({ userId, params, query }) => {
  const c = needForum(params.c, userId), b = boardOf(c, query.get('board'));
  const { n } = get('SELECT COUNT(*) AS n FROM topics WHERE board_id = ?', b.id), pages = Math.max(1, Math.ceil(n / TOPICS)), page = pageOf(query, pages);
  return { page, pages, total: n, topics: topics(all(`${ABOUT} AND t.board_id = ?3 ORDER BY t.pinned DESC, t.last_id DESC LIMIT ${TOPICS} OFFSET ?4`, userId, c.id, b.id, (page - 1) * TOPICS)) };
});
/** One page of a topic: a numbered one, the one with a certain post, or the one with the first unread post. */
route('GET /api/channels/:c/topics/:t', ({ userId, params, query }) => {
  const c = needForum(params.c, userId), t = topicOf(c, params.t), row = get(`${ABOUT} AND t.id = ?3`, userId, c.id, t.id);
  const pages = Math.ceil((row.replies + 1) / POSTS), last = get(`SELECT ${READ} AS id FROM topics t WHERE t.id = ?3`, userId, c.id, t.id).id;
  const post = query.get('post') ?? (query.has('fresh') ? get('SELECT MIN(id) AS id FROM messages WHERE topic_id = ? AND id > ?', t.id, last).id ?? t.last_id : null);
  const page = post ? Math.min(pages, Math.floor(get('SELECT COUNT(*) AS n FROM messages WHERE topic_id = ? AND id < ?', t.id, post).n / POSTS) + 1) : pageOf(query, pages);
  const posts = view.messages(all('SELECT * FROM messages WHERE topic_id = ? ORDER BY id LIMIT ? OFFSET ?', t.id, POSTS, (page - 1) * POSTS));
  const written = all(`SELECT author_id AS id, COUNT(*) AS n FROM messages WHERE channel_id = ? AND author_id IN (SELECT value FROM json_each(?)) GROUP BY author_id`, c.id, JSON.stringify(posts.map((m) => m.author.id)));
  return { page, pages, start: (page - 1) * POSTS, first: topics([row])[0], posts, readTo: last, goTo: post, written: Object.fromEntries(written.map((w) => [w.id, w.n])) };
});
/** Marks a topic as read up to a post, or everything when no topic is named. */
route('POST /api/channels/:c/forum/read', ({ userId, params, body }) => {
  const c = needForum(params.c, userId), t = body.topic ? topicOf(c, body.topic) : null;
  const upTo = t ? get('SELECT id FROM messages WHERE id = ? AND topic_id = ?', String(body.post), t.id)?.id ?? fail(404, 'That message is gone.') : get('SELECT MAX(id) AS id FROM messages WHERE channel_id = ?', c.id).id;
  if (upTo) markTopic(userId, c.id, t?.id ?? '', upTo);
  if (!t) run("DELETE FROM topic_reads WHERE user_id = ? AND channel_id = ? AND topic_id != ''", userId, c.id);
});
const markTopic = (userId, channelId, topicId, id) =>
  run('INSERT INTO topic_reads VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET last_read = MAX(last_read, excluded.last_read)', userId, channelId, topicId, id);

/* ---------- writing ---------- */

const files = (c, userId, body) => {
  const list = idList(body.attachments ?? [], 'Attachments', 10);
  if (!list.length) return list;
  needSettled(userId);
  if (!forumAllows(c, userId, 'files', channelPerms(c, userId))) fail(403, "You can't attach files here.");
  return list;
};
route('POST /api/channels/:c/topics', ({ userId, params, body }) => {
  const c = needForum(params.c, userId, 'topics'), b = boardOf(c, body.board), perms = channelPerms(c, userId);
  if (b.staff_only && !forumAllows(c, userId, 'moderate', perms)) fail(403, 'Only moderators can start topics on this board.');
  const content = sealedText(body.sealed), attached = files(c, userId, body);
  limit(`topic:${userId}`, 10, 60_000);
  needPace(c, userId, perms);
  const m = insert(c, userId, { content, files: attached, board: b.id, ...findMentions(c, userId, body.mentions, [], perms) });
  markTopic(userId, c.id, m.id, m.id);
  return m;
});
/** Called for messages that are sent to a forum. */
export function reply(c, userId, body, quoted) {
  needForum(c.id, userId, 'replies');
  if (!body.topic) fail(400, 'This app is too old for forums. Update it to take part.');
  const t = topicOf(c, body.topic), perms = channelPerms(c, userId);
  if (t.locked && !forumAllows(c, userId, 'moderate', perms)) fail(403, 'This topic is locked.');
  if (quoted && quoted.topic_id !== t.id) fail(400, 'That post is in another topic.');
  const content = sealedText(body.sealed), attached = files(c, userId, body);
  limit(`message:${userId}`, 10, 8000);
  needPace(c, userId, perms);
  const starter = get('SELECT author_id FROM messages WHERE id = ?', t.id).author_id;
  const m = insert(c, userId, { content, replyTo: quoted?.id, files: attached, topic: t.id, ...findMentions(c, userId, body.mentions, [starter, quoted?.author_id], perms) });
  markTopic(userId, c.id, t.id, m.id);
  return m;
}

/* ---------- moderating ---------- */

route('PATCH /api/channels/:c/topics/:t', ({ userId, params, body }) => {
  const c = needForum(params.c, userId, 'moderate'), t = topicOf(c, params.t), author = get('SELECT u.username FROM messages m JOIN users u ON u.id = m.author_id WHERE m.id = ?', t.id).username;
  if (body.board !== undefined) boardOf(c, body.board);
  const flag = (v, old) => (v === undefined ? old : v === true ? 1 : 0), pinned = flag(body.pinned, t.pinned), locked = flag(body.locked, t.locked), board = body.board ?? t.board_id;
  run('UPDATE topics SET pinned = ?, locked = ?, board_id = ? WHERE id = ?', pinned, locked, board, t.id);
  const note = (action) => audit(c.guild_id, userId, action, author);
  if (pinned !== t.pinned) note(pinned ? 'pinned a topic of' : 'unpinned a topic of');
  if (locked !== t.locked) note(locked ? 'locked a topic of' : 'unlocked a topic of');
  if (board !== t.board_id) note('moved a topic of');
  changed(c);
});
route('DELETE /api/channels/:c/topics/:t', ({ userId, params }) => {
  const c = needForum(params.c, userId), t = topicOf(c, params.t), m = get('SELECT author_id FROM messages WHERE id = ?', t.id), staff = forumAllows(c, userId, 'moderate', channelPerms(c, userId));
  if (!staff) {
    if (m.author_id !== userId) fail(403, "You don't have permission to do that here.");
    if (t.locked) fail(403, 'This topic is locked.');
    if (get('SELECT 1 FROM messages WHERE topic_id = ? AND author_id != ?', t.id, userId)) fail(403, 'Others have replied, so only a moderator can delete this topic.');
  }
  removeMessage(t.id);
  if (m.author_id !== userId) audit(c.guild_id, userId, 'deleted a topic of', get('SELECT username FROM users WHERE id = ?', m.author_id).username);
});

const boardText = (body, old = {}) => [body.name === undefined ? old.name : str(body.name, 'Board name', { min: 1, max: 60 }), body.about === undefined ? old.about ?? '' : str(body.about, 'Description', { max: 200 }), body.staffOnly === undefined ? old.staff_only ?? 0 : body.staffOnly === true];
route('POST /api/channels/:c/boards', ({ userId, params, body }) => {
  const c = needForum(params.c, userId, 'boards'), { n, last } = get('SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS last FROM boards WHERE channel_id = ?', c.id);
  if (n >= 50) fail(400, 'This forum has the most boards it can have.');
  const id = newId(), [name, about, staff] = boardText(body);
  run('INSERT INTO boards VALUES (?, ?, ?, ?, ?, ?)', id, c.id, name ?? fail(400, 'Board name is required.'), about, last + 1, staff);
  audit(c.guild_id, userId, 'created the board', name);
  changed(c);
  return { id };
});
route('PATCH /api/channels/:c/boards/:b', ({ userId, params, body }) => {
  const c = needForum(params.c, userId, 'boards'), b = boardOf(c, params.b), [name, about, staff] = boardText(body, b);
  run('UPDATE boards SET name = ?, about = ?, staff_only = ? WHERE id = ?', name, about, staff, b.id);
  if (body.place !== undefined) {
    const ids = all('SELECT id FROM boards WHERE channel_id = ? ORDER BY position, id', c.id).map((x) => x.id).filter((x) => x !== b.id);
    ids.splice(int(body.place, 'Place', 0, 50), 0, b.id);
    tx(() => ids.forEach((id, i) => run('UPDATE boards SET position = ? WHERE id = ?', i, id)));
  }
  audit(c.guild_id, userId, 'changed the board', name);
  changed(c);
});
/** Topics are never deleted along with a board. They have to go to another one first. */
route('POST /api/channels/:c/boards/:b/remove', ({ userId, params, body }) => {
  const c = needForum(params.c, userId, 'boards'), b = boardOf(c, params.b), to = body.to ? boardOf(c, body.to) : null;
  if (get('SELECT COUNT(*) AS n FROM boards WHERE channel_id = ?', c.id).n < 2) fail(400, 'A forum needs at least one board.');
  if (to?.id === b.id || (!to && get('SELECT 1 FROM topics WHERE board_id = ?', b.id))) fail(400, 'Choose another board for its topics.');
  tx(() => {
    if (to) run('UPDATE topics SET board_id = ? WHERE board_id = ?', to.id, b.id);
    run('DELETE FROM boards WHERE id = ?', b.id);
  });
  audit(c.guild_id, userId, 'deleted the board', b.name);
  changed(c);
});

/** For the SuperAdmin: every forum on this server. Names are readable to whoever runs it anyway, posts are not. */
export const allForums = () => all(`SELECT c.id, c.name, g.id AS guildId, g.name AS community, (SELECT COUNT(*) FROM topics WHERE channel_id = c.id) AS topics,
  (SELECT COUNT(*) FROM messages WHERE channel_id = c.id) AS posts FROM channels c JOIN guilds g ON g.id = c.guild_id WHERE c.type = 'forum' ORDER BY g.name, c.position, c.id`).map((r) => ({ ...r }));
