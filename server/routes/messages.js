import { all, get, newId, run, tx } from '../db.js';
import { deleteFile } from '../files.js';
import { fail, idList, limit, route } from '../http.js';
import { presence, syncDm, toChannel, toUser } from '../gateway.js';
import { P, channelPerms, viewers } from '../perms.js';
import { needChannel } from './channels.js';
import { audit } from './guilds.js';
import { needSettled } from '../ranks.js';
import * as view from '../views.js';

const canRead = (c) => (c.type === 'category' ? fail(400, 'Categories have no messages.') : c);
const row = (c, id) => get('SELECT * FROM messages WHERE id = ? AND channel_id = ?', id, c.id) ?? fail(404, 'That message is gone.');
const markRead = (userId, channelId, id) =>
  run('INSERT INTO reads VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET last_read = MAX(last_read, excluded.last_read)', userId, channelId, id);

export function messageChanged(id) {
  const m = view.message(id);
  toChannel(view.channelRow(m.channelId), 'message.update', m);
}
function insert(c, authorId, { type = 'default', content = '', replyTo = null, files = [], everyone = false, mentioned = [] }) {
  const id = newId();
  tx(() => {
    run('INSERT INTO messages (id, channel_id, author_id, type, content, reply_to, created, everyone) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, c.id, authorId, type, content, replyTo, Date.now(), everyone);
    for (const f of files) {
      if (!run('UPDATE files SET message_id = ? WHERE id = ? AND owner_id = ? AND used = 0 AND message_id IS NULL', id, f, authorId).changes) fail(400, 'An attachment is missing. Upload it again.');
    }
    for (const u of mentioned) run('INSERT INTO mentions VALUES (?, ?, ?)', u, c.id, id);
    markRead(authorId, c.id, id);
  });
  const message = view.message(id);
  toChannel(c, 'message.create', message);
  return message;
}
export const postSystem = (c, userId, type) => insert(c, userId, { type });

/** Accept only encrypted messages, so a faulty client can't store readable text by mistake. */
function sealedText(v) {
  const ok = v && v.algorithm === 'm.megolm.v1.aes-sha2' && ['ciphertext', 'session_id', 'sender_key', 'device_id'].every((k) => typeof v[k] === 'string') && Object.keys(v).length <= 5;
  if (!ok) fail(400, 'Messages must be end-to-end encrypted.');
  const text = JSON.stringify(v);
  return text.length <= 96 * 1024 ? text : fail(413, 'That message is too long.');
}

/** The server can't read messages, so the sender's app says who should be notified and the server checks that it may. */
function findMentions(c, authorId, wanted, reply, perms) {
  const present = viewers(c);
  const out = new Set();
  let everyone = false;
  if (!c.guild_id) present.forEach((u) => out.add(u)); // every direct message counts
  else {
    const users = new Set(idList(wanted?.users ?? [], 'Mentions', 100));
    present.forEach((u) => users.has(u) && out.add(u));
    if (reply && present.includes(reply.author_id)) out.add(reply.author_id);
    if (['everyone', 'here'].includes(wanted?.everyone) && perms & P.MENTION_EVERYONE) {
      everyone = true;
      present.forEach((u) => (wanted.everyone === 'everyone' || presence(u) !== 'offline') && out.add(u));
    }
    for (const r of idList(wanted?.roles ?? [], 'Mentions', 20)) {
      const role = get('SELECT mentionable FROM roles WHERE id = ? AND guild_id = ?', r, c.guild_id);
      if (!role || !(role.mentionable || perms & P.MENTION_EVERYONE)) continue;
      const holders = new Set(all('SELECT user_id FROM member_roles WHERE role_id = ?', r).map((x) => x.user_id));
      present.forEach((u) => holders.has(u) && out.add(u));
    }
  }
  out.delete(authorId);
  for (const u of out) if (get("SELECT 1 FROM relationships WHERE user_id = ? AND other_id = ? AND type = 'blocked'", u, authorId)) out.delete(u);
  return { everyone, mentioned: [...out] };
}

route('GET /api/channels/:c/messages', ({ userId, params, query }) => {
  const c = canRead(needChannel(params.c, userId));
  const n = Math.min(100, Math.max(1, Number(query.get('limit')) || 50));
  const older = (id, k) => all('SELECT * FROM messages WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?', c.id, id, k).reverse();
  const newer = (id, k) => all('SELECT * FROM messages WHERE channel_id = ? AND id >= ? ORDER BY id LIMIT ?', c.id, id, k);
  if (query.get('around')) {
    const at = query.get('around'), half = n >> 1;
    const a = older(at, half), b = newer(at, half);
    return { messages: view.messages([...a, ...b]), before: a.length === half, after: b.length === half };
  }
  if (query.get('after')) {
    const rows = newer(`${query.get('after')}!`, n); // '!' sorts straight after the id itself
    return { messages: view.messages(rows), after: rows.length === n };
  }
  const rows = older(query.get('before') || '~', n);
  return { messages: view.messages(rows), before: rows.length === n };
});

route('POST /api/channels/:c/messages', ({ userId, params, body }) => {
  const c = canRead(needChannel(params.c, userId, P.SEND));
  if (c.type === 'dm' && view.dmBlocked(c.id)) fail(403, "You can't message this person.");
  const perms = channelPerms(c, userId);
  const files = idList(body.attachments ?? [], 'Attachments', 10);
  if (files.length) needSettled(userId);
  if (files.length && !(perms & P.ATTACH)) fail(403, "You can't attach files here.");
  const content = sealedText(body.sealed);
  const reply = body.replyTo ? row(c, String(body.replyTo)) : null;
  limit(`message:${userId}`, 10, 8000);
  if (c.slowmode && !(perms & (P.MANAGE_MESSAGES | P.MANAGE_CHANNELS))) {
    const last = get('SELECT MAX(created) AS t FROM messages WHERE channel_id = ? AND author_id = ?', c.id, userId).t ?? 0;
    const wait = Math.ceil((last + c.slowmode * 1000 - Date.now()) / 1000);
    if (wait > 0) fail(429, `Slow mode is on. You can post again in ${wait}s.`, { retryAfter: wait });
  }
  if (!c.guild_id && get('SELECT 1 FROM recipients WHERE channel_id = ? AND closed = 1', c.id)) {
    run('UPDATE recipients SET closed = 0 WHERE channel_id = ?', c.id);
    syncDm(c.id);
  }
  return insert(c, userId, { content, replyTo: reply?.id, files, ...findMentions(c, userId, body.mentions, reply, perms) });
});

route('PATCH /api/channels/:c/messages/:m', ({ userId, params, body }) => {
  const c = needChannel(params.c, userId, P.SEND);
  const m = row(c, params.m);
  if (m.author_id !== userId || m.type !== 'default') fail(403, 'You can only edit your own messages.');
  run('UPDATE messages SET content = ?, edited = ? WHERE id = ?', sealedText(body.sealed), Date.now(), m.id);
  messageChanged(m.id);
});

route('DELETE /api/channels/:c/messages/:m', ({ userId, params }) => {
  const c = needChannel(params.c, userId);
  const m = row(c, params.m);
  if (m.author_id !== userId) needChannel(c.id, userId, P.MANAGE_MESSAGES);
  removeMessage(m.id);
  if (m.author_id !== userId && c.guild_id) audit(c.guild_id, userId, 'deleted a message of', get('SELECT username FROM users WHERE id = ?', m.author_id).username);
});
export function removeMessage(id) {
  const c = view.channelRow(get('SELECT channel_id FROM messages WHERE id = ?', id).channel_id), files = all('SELECT id FROM files WHERE message_id = ?', id);
  run('DELETE FROM messages WHERE id = ?', id);
  files.forEach((f) => deleteFile(f.id));
  toChannel(c, 'message.delete', { id, channelId: c.id });
}

/* ---------- reactions and pins ---------- */

route('PUT /api/channels/:c/messages/:m/reactions/:emoji', ({ userId, params }) => {
  const c = needChannel(params.c, userId, P.REACT);
  const m = row(c, params.m);
  if (c.type === 'dm' && view.dmBlocked(c.id)) fail(403, "You can't react here.");
  const custom = /^<:(\w{2,32}):([\w-]+)>$/.exec(params.emoji);
  if (custom ? !get('SELECT 1 FROM emojis WHERE id = ? AND name = ?', custom[2], custom[1]) : !/^(\p{RGI_Emoji})$/v.test(params.emoji)) fail(400, 'Unknown emoji.');
  const kinds = all('SELECT DISTINCT emoji FROM reactions WHERE message_id = ?', m.id);
  if (kinds.length >= 20 && !kinds.some((k) => k.emoji === params.emoji)) fail(400, 'This message has the most reactions it can have.');
  run('INSERT OR IGNORE INTO reactions VALUES (?, ?, ?, ?)', m.id, userId, params.emoji, Date.now());
  messageChanged(m.id);
});
route('DELETE /api/channels/:c/messages/:m/reactions/:emoji', ({ userId, params }) => {
  const m = row(needChannel(params.c, userId), params.m);
  run('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', m.id, userId, params.emoji);
  messageChanged(m.id);
});

function setPinned(pinned) {
  return ({ userId, params }) => {
    const c = view.channelRow(params.c);
    const m = row(needChannel(params.c, userId, c?.guild_id ? P.MANAGE_MESSAGES : P.SEND), params.m);
    run('UPDATE messages SET pinned = ? WHERE id = ?', pinned, m.id);
    messageChanged(m.id);
  };
}
route('PUT /api/channels/:c/messages/:m/pin', setPinned(true));
route('DELETE /api/channels/:c/messages/:m/pin', setPinned(false));
route('GET /api/channels/:c/pins', ({ userId, params }) =>
  view.messages(all('SELECT * FROM messages WHERE channel_id = ? AND pinned = 1 ORDER BY id DESC LIMIT 100', needChannel(params.c, userId).id)));

/* ---------- read state ---------- */

route('POST /api/channels/:c/read', ({ userId, params, body }) => {
  const c = needChannel(params.c, userId);
  const id = row(c, String(body.messageId)).id;
  markRead(userId, c.id, id);
  toUser(userId, 'read', { channelId: c.id, lastRead: id });
});
