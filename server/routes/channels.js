import { all, get, newId, run, tx } from '../db.js';
import { deleteFile } from '../files.js';
import { fail, idList, int, limit, route, str } from '../http.js';
import { syncDm, syncGuild } from '../gateway.js';
import { ALL, P, channelPerms, memberContext } from '../perms.js';
import { audit, need } from './guilds.js';
import { messageChanged } from './messages.js';
import * as view from '../views.js';

/** The top of the channel list in the order in which people see it: channels without a category first, then categories. A separator
 *  stays where it was put. Keep in step with client/js/perms.js. */
export function topOrder(list) {
  const plain = (c) => !['category', 'separator'].includes(c.type), last = list.findLastIndex(plain);
  const first = list.filter((c, i) => c.type !== 'category' && i <= last);
  return [...first, ...list.filter((c) => !first.includes(c))];
}
/** Puts channels into a category, or at the top without one: behind `after`, or else where their kind goes. */
function place(g, parent, ids, after) {
  const here = all("SELECT id, type FROM channels WHERE guild_id = ? AND parent_id IS ? AND type != 'thread' ORDER BY position, id", g, parent), moving = here.filter((c) => ids.includes(c.id));
  const rest = here.filter((c) => !ids.includes(c.id)), list = parent ? rest : topOrder(rest), behind = list.findIndex((c) => c.id === after);
  const loose = !parent && moving.some((c) => !['category', 'separator'].includes(c.type)), at = behind >= 0 ? behind + 1 : loose ? list.findLastIndex((c) => !['category', 'separator'].includes(c.type)) + 1 : list.length;
  list.splice(at, 0, ...moving);
  list.forEach((c, i) => run('UPDATE channels SET position = ? WHERE id = ?', i, c.id));
}

/** Fetch a channel and check the caller's permissions in it. */
export function needChannel(id, userId, perm = P.VIEW) {
  const c = view.channelRow(id);
  const perms = channelPerms(c, userId);
  if (!(perms & P.VIEW)) fail(404, 'No such channel.');
  if ((perms & perm) !== perm) fail(403, "You don't have permission to do that here.");
  return c;
}

const cleanName = (type, v) => {
  if (type === 'separator') return str(v ?? '', 'Separator name', { max: 60 }); // a plain line has none
  const name = str(v, 'Channel name', { min: 1, max: 60 });
  return type === 'text' ? name.toLowerCase().replace(/\s+/g, '-') : name;
};
const category = (g, id) => (id ? get("SELECT id FROM channels WHERE id = ? AND guild_id = ? AND type = 'category'", id, g)?.id ?? fail(400, 'No such category.') : null);

route('POST /api/guilds/:g/channels', ({ userId, params: { g }, body }) => {
  need(g, userId, P.MANAGE_CHANNELS);
  if (!['text', 'voice', 'category', 'forum', 'watch', 'separator', 'calendar'].includes(body.type)) fail(400, 'Unknown channel type.');
  if (get("SELECT COUNT(*) AS n FROM channels WHERE guild_id = ? AND type != 'thread'", g).n >= 500) fail(400, 'This community has the most channels it can have.');
  const id = newId();
  const name = cleanName(body.type, body.name);
  const parent = body.type === 'category' ? null : category(g, body.parentId);
  tx(() => {
    run('INSERT INTO channels (id, guild_id, type, name, parent_id, open_history) VALUES (?, ?, ?, ?, ?, ?)', id, g, body.type, name, parent, ['forum', 'calendar'].includes(body.type) && body.openHistory === true);
    if (body.type === 'forum') {
      const top = newId();
      run('INSERT INTO boards (id, channel_id, name, holds_topics) VALUES (?, ?, ?, 0)', top, id, 'General');
      run('INSERT INTO boards (id, channel_id, name, parent_id) VALUES (?, ?, ?, ?)', newId(), id, 'Discussion', top);
    }
    place(g, parent, [id], body.after);
    if (body.private && body.type !== 'separator') run('INSERT INTO overwrites VALUES (?, ?, 0, ?)', id, g, P.VIEW);
  });
  audit(g, userId, body.type === 'separator' ? 'added a separator' : 'created the channel', name);
  syncGuild(g);
  return { id };
});

route('PATCH /api/channels/:c', ({ userId, params, body }) => {
  const c = needChannel(params.c, userId);
  if (c.type === 'dm') fail(400, "Direct messages can't be renamed.");
  if (c.type === 'group') {
    run('UPDATE channels SET name = ? WHERE id = ?', str(body.name ?? '', 'Group name', { max: 60 }), c.id);
    return syncDm(c.id);
  }
  if (!(c.type === 'thread' && c.owner_id === userId)) needChannel(c.id, userId, P.MANAGE_CHANNELS);
  run('UPDATE channels SET name = ?, topic = ?, slowmode = ?, open_history = ? WHERE id = ?',
    body.name === undefined ? c.name : cleanName(c.type, body.name),
    body.topic === undefined ? c.topic : str(body.topic, 'Topic', { max: 500 }),
    body.slowmode === undefined ? c.slowmode : int(body.slowmode, 'Slow mode', 0, 21600),
    body.openHistory === undefined ? c.open_history : body.openHistory === true, c.id);
  if (body.afk !== undefined) {
    if (c.type !== 'voice') fail(400, 'Only a voice channel can be the AFK channel.');
    const was = get('SELECT afk_channel, afk_minutes FROM guilds WHERE id = ?', c.guild_id), minutes = body.afkMinutes === undefined ? was.afk_minutes : int(body.afkMinutes, 'Minutes', 1, 240);
    if (body.afk === true) run('UPDATE guilds SET afk_channel = ?, afk_minutes = ? WHERE id = ?', c.id, minutes, c.guild_id); // there is only one, so it moves
    else if (was.afk_channel === c.id) run('UPDATE guilds SET afk_channel = NULL WHERE id = ?', c.guild_id);
  }
  const opened = body.openHistory !== undefined && body.openHistory !== !!c.open_history;
  audit(c.guild_id, userId, !opened ? 'changed the channel' : body.openHistory ? 'let new members read history in' : 'closed history to new members in', c.name);
  syncGuild(c.guild_id);
});

route('DELETE /api/channels/:c', ({ userId, params }) => {
  const c = needChannel(params.c, userId);
  if (!c.guild_id) fail(400, 'Close the conversation instead.');
  if (!(c.type === 'thread' && c.owner_id === userId)) needChannel(c.id, userId, P.MANAGE_CHANNELS);
  const banner = get('SELECT banner FROM forums WHERE channel_id = ?', c.id)?.banner;
  tx(() => {
    run("DELETE FROM channels WHERE parent_id = ? AND type = 'thread'", c.id);
    const inside = c.type === 'category' ? all('SELECT id FROM channels WHERE parent_id = ? ORDER BY position, id', c.id).map((x) => x.id) : [];
    run('DELETE FROM channels WHERE id = ?', c.id);
    if (inside.length) place(c.guild_id, null, inside); // they stay, without a category
  });
  deleteFile(banner);
  audit(c.guild_id, userId, c.type === 'separator' ? 'deleted a separator' : 'deleted the channel', c.name);
  syncGuild(c.guild_id);
});

/** groups: [{ parentId, ids }], with parentId null for the top level (categories and loose channels). */
route('PUT /api/guilds/:g/channel-order', ({ userId, params: { g }, body }) => {
  need(g, userId, P.MANAGE_CHANNELS);
  if (!Array.isArray(body.groups) || body.groups.length > 501) fail(400, 'Expected groups of channels.');
  tx(() => {
    for (const group of body.groups) {
      const parent = category(g, group?.parentId);
      idList(group.ids, 'Channels').forEach((id, i) => {
        const c = get("SELECT type FROM channels WHERE id = ? AND guild_id = ? AND type != 'thread'", id, g) ?? fail(400, 'The channels changed. Try again.');
        if (parent && c.type === 'category') fail(400, "Categories can't be nested.");
        if (!(channelPerms(view.channelRow(id), userId) & P.MANAGE_CHANNELS)) fail(403, "You can't move that channel.");
        run('UPDATE channels SET parent_id = ?, position = ? WHERE id = ?', parent, i, id);
      });
    }
  });
  syncGuild(g);
});

route('PUT /api/channels/:c/overwrites/:r', ({ userId, params, body }) => {
  const c = needChannel(params.c, userId, P.MANAGE_ROLES);
  if (!c.guild_id || c.type === 'thread') fail(400, 'This channel has no permissions of its own.');
  const role = get('SELECT * FROM roles WHERE id = ? AND guild_id = ?', params.r, c.guild_id) ?? fail(404, 'No such role.');
  const ctx = memberContext(c.guild_id, userId);
  if (role.id !== c.guild_id && role.position >= ctx.top) fail(403, 'You can only set permissions for roles below your own.');
  const allow = int(body.allow, 'Allow', 0, ALL), deny = int(body.deny, 'Deny', 0, ALL);
  const old = get('SELECT allow, deny FROM overwrites WHERE channel_id = ? AND role_id = ?', c.id, role.id) ?? { allow: 0, deny: 0 };
  if (allow & deny) fail(400, 'A permission is both allowed and denied.');
  if (((allow ^ old.allow) | (deny ^ old.deny)) & ~channelPerms(c, userId)) fail(403, "You can't change permissions you don't have.");
  if ((allow | deny) & P.ADMIN) fail(400, "Administrator can't be set per channel.");
  if (allow || deny) run('INSERT OR REPLACE INTO overwrites VALUES (?, ?, ?, ?)', c.id, role.id, allow, deny);
  else run('DELETE FROM overwrites WHERE channel_id = ? AND role_id = ?', c.id, role.id);
  audit(c.guild_id, userId, 'changed permissions in', c.name);
  syncGuild(c.guild_id);
});

route('POST /api/channels/:c/threads', ({ userId, params, body }) => {
  const c = needChannel(params.c, userId, P.THREADS | P.SEND);
  if (c.type !== 'text') fail(400, 'Threads can only start in text channels.');
  limit(`thread:${userId}`, 10, 60_000);
  const source = body.messageId ? get('SELECT id FROM messages WHERE id = ? AND channel_id = ?', body.messageId, c.id)?.id ?? fail(404, 'No such message.') : null;
  const existing = source && get('SELECT id FROM channels WHERE source_message_id = ?', source);
  if (existing) return { id: existing.id };
  const id = newId();
  run('INSERT INTO channels (id, guild_id, type, name, parent_id, owner_id, source_message_id, open_history) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, c.guild_id, 'thread', str(body.name, 'Thread name', { min: 1, max: 60 }), c.id, userId, source, c.open_history);
  syncGuild(c.guild_id);
  if (source) messageChanged(source);
  return { id };
});
