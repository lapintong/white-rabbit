// Turns database rows into what clients receive.
import { reach } from './reach.js';
import { all, get } from './db.js';
import { limitsOf } from './limits.js';
import { P, channelPerms, memberContext, rulesOf } from './perms.js';
import { publicSettings } from './settings.js';
import { presence, voiceIn } from './gateway.js';
import { appUpdate, mayUpdate } from './update.js';
import { restartNotice } from './restart.js';
import { VERSION } from './version.js';

export const channelRow = (id) => get('SELECT * FROM channels WHERE id = ?', id);

function userView(r) {
  return {
    id: r.id, username: r.username, displayName: r.display_name, avatar: r.avatar, bio: r.bio, tags: JSON.parse(r.tags),
    customStatus: r.custom_status, status: presence(r.id, r.status), rank: r.rank,
  };
}
export const user = (id) => userView(get('SELECT * FROM users WHERE id = ?', id));
export function me(id) {
  const { status, may_create: n } = get('SELECT status, may_create FROM users WHERE id = ?', id), u = user(id);
  return { ...u, chosenStatus: status, mayCreate: u.rank === 'superadmin' || n > 0 };
}
/** What someone still has to read, such as the SuperAdmin joining the community they run. */
export const notices = (id) => all('SELECT id, kind, community, by_name AS byName, created FROM notices WHERE user_id = ? ORDER BY id', id).map((n) => ({ ...n }));

export function members(guildId) {
  const roles = new Map();
  for (const r of all('SELECT user_id, role_id FROM member_roles WHERE guild_id = ?', guildId)) {
    if (!roles.has(r.user_id)) roles.set(r.user_id, []);
    roles.get(r.user_id).push(r.role_id);
  }
  return all(`SELECT m.nick, m.joined, m.timeout_until, m.allow, m.visiting, s.voice_until, s.text_until, u.* FROM members m JOIN users u ON u.id = m.user_id
    LEFT JOIN silences s ON s.guild_id = m.guild_id AND s.user_id = m.user_id WHERE m.guild_id = ?`, guildId)
    .map((r) => ({ user: userView(r), nick: r.nick, joined: r.joined, timeoutUntil: r.timeout_until, ...(r.allow && { allow: r.allow }), ...(r.visiting && r.rank === 'superadmin' && { visiting: true }), ...(r.voice_until && { noVoice: r.voice_until }), ...(r.text_until && { noText: r.text_until }), roles: roles.get(r.id) ?? [] }));
}

function readStates(userId, where, arg) {
  return new Map(all(
    `SELECT c.id, (SELECT MAX(id) FROM messages WHERE channel_id = c.id) AS lastMessageId, r.last_read AS lastRead,
       (SELECT COUNT(*) FROM mentions WHERE user_id = ?1 AND channel_id = c.id AND message_id > COALESCE(r.last_read, '')) AS mentions
     FROM channels c LEFT JOIN reads r ON r.channel_id = c.id AND r.user_id = ?1 WHERE ${where} = ?2`, userId, arg,
  ).map(({ id, ...rest }) => [id, rest]));
}

/** The roles that the update to 1.1 made, for those who manage roles. While nobody has decided about them, whoever may do so for all of them is asked. */
function copied(g, ctx) {
  const ids = ctx.base & P.MANAGE_ROLES && !ctx.visiting ? JSON.parse(g.copied_roles) : [], rows = ids.map((id) => get('SELECT position FROM roles WHERE id = ? AND guild_id = ?', id, g.id));
  const there = ids.filter((_, i) => rows[i]);
  return { ...(there.length && { copied: there }), ...(there.length && !g.copied_decided && rows.every((r) => !r || r.position < ctx.top) && { copiedRoles: there }) };
}
/** Who let themselves be moved by this person, and for a SuperAdmin their own choice. */
function movers(g, userId, ctx) {
  const list = all("SELECT v.user_id AS id, v.roles, v.users FROM movers v JOIN users u ON u.id = v.user_id WHERE v.guild_id = ? AND u.rank = 'superadmin'", g.id).map((r) => ({ id: r.id, roles: JSON.parse(r.roles), users: JSON.parse(r.users) }));
  const own = list.find((r) => r.id === userId), may = list.filter((r) => r.id !== userId && movedBy(r, userId, ctx)).map((r) => r.id);
  return { ...(own && { movers: { roles: own.roles, users: own.users } }), ...(may.length && { mayMove: may }) };
}
export const movedBy = ({ roles, users }, userId, ctx) => users.includes(userId) || roles.some((r) => ctx.roleIds.has(r));
export function guild(guildId, userId, memberList = members(guildId)) {
  const g = get('SELECT * FROM guilds WHERE id = ?', guildId);
  const ctx = memberContext(guildId, userId);
  const reads = readStates(userId, 'c.guild_id', guildId);
  const overwrites = all('SELECT o.* FROM overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.guild_id = ?', guildId);
  const channels = all('SELECT * FROM channels WHERE guild_id = ? ORDER BY position, id', guildId)
    .map((c) => ({ row: c, perms: channelPerms(c, userId) }));
  // A category stays visible while anything inside it is.
  const parents = new Set(channels.filter((c) => c.perms & P.VIEW).map((c) => c.row.parent_id));
  const visible = channels.filter((c) => c.perms & P.VIEW || parents.has(c.row.id));
  return {
    id: g.id, name: g.name, icon: g.icon, ownerId: g.owner_id, perms: ctx.base, top: ctx.owner ? 1e9 : ctx.top, limits: limitsOf(guildId).limits, ...(ctx.base & P.MANAGE_GUILD && { forumRules: JSON.parse(g.forum_rules) }), ...(g.suspended && { suspended: true }),
    ...(g.banner && { banner: { id: g.banner, at: JSON.parse(g.banner_at) } }),
    ...copied(g, ctx), ...movers(g, userId, ctx),
    ...(g.afk_channel && { afk: { channelId: g.afk_channel, minutes: g.afk_minutes } }),
    roles: all('SELECT id, name, color, perms, position, hoist, mentionable FROM roles WHERE guild_id = ? ORDER BY position DESC', guildId),
    emojis: all('SELECT id, name FROM emojis WHERE guild_id = ? ORDER BY name', guildId),
    channels: visible.map(({ row: c, perms }) => ({
      id: c.id, guildId, type: c.type, name: c.name, topic: c.topic, parentId: c.parent_id, position: c.position,
      slowmode: c.slowmode, openHistory: !!c.open_history, ownerId: c.owner_id, perms, ...reads.get(c.id),
      ...(c.type === 'forum' && { rules: rulesOf(c) }),
      overwrites: overwrites.filter((o) => o.channel_id === c.id).map((o) => ({ roleId: o.role_id, allow: o.allow, deny: o.deny })),
    })),
    members: memberList,
    voice: visible.filter((c) => c.row.type === 'voice').flatMap((c) => voiceIn(c.row.id)),
  };
}

export function dm(channelId, userId) {
  const c = channelRow(channelId);
  const r = readStates(userId, 'c.id', channelId).get(channelId);
  return {
    id: c.id, type: c.type, name: c.name, ownerId: c.owner_id, topic: '', slowmode: 0, perms: channelPerms(c, userId), ...r,
    recipients: all('SELECT u.* FROM recipients r JOIN users u ON u.id = r.user_id WHERE r.channel_id = ?', channelId).map(userView),
    voice: voiceIn(channelId),
  };
}

/** True when either side of a one-to-one DM has blocked the other. */
export const dmBlocked = (channelId) => !!get(
  `SELECT 1 FROM recipients a JOIN recipients b ON b.channel_id = a.channel_id AND b.user_id != a.user_id
   JOIN relationships r ON r.user_id = a.user_id AND r.other_id = b.user_id AND r.type = 'blocked' WHERE a.channel_id = ?`, channelId);

export const relationships = (userId) =>
  all('SELECT r.type, u.* FROM relationships r JOIN users u ON u.id = r.other_id WHERE r.user_id = ?', userId)
    .map((r) => ({ type: r.type, user: userView(r) }));

export function toDevice(deviceId) {
  const rows = all('SELECT id, json FROM to_device WHERE device_id = ? ORDER BY id LIMIT 100', deviceId);
  return {
    events: rows.map((r) => JSON.parse(r.json)), upTo: rows.at(-1)?.id ?? 0,
    oneTimeKeys: get('SELECT COUNT(*) AS n FROM one_time_keys WHERE device_id = ? AND fallback = 0', deviceId).n,
    fallbackUnused: !!get('SELECT 1 FROM one_time_keys WHERE device_id = ? AND fallback = 1 AND used = 0', deviceId),
  };
}

export const ready = (userId, deviceId) => ({
  me: me(userId), deviceId, hasIdentity: !!get("SELECT 1 FROM identity_keys WHERE user_id = ? AND usage = 'master'", userId),
  toDevice: toDevice(deviceId),
  guilds: all('SELECT guild_id FROM members WHERE user_id = ? ORDER BY joined, guild_id', userId).map((r) => guild(r.guild_id, userId)),
  dms: all('SELECT channel_id FROM recipients WHERE user_id = ? AND closed = 0', userId).map((r) => dm(r.channel_id, userId)),
  relationships: relationships(userId),
  notices: notices(userId), config: publicSettings(), update: appUpdate(), restart: restartNotice(), staff: staffCounts(userId),
});

/** What is waiting for the moderators, for those who are one. */
export function staffCounts(userId) {
  const { rank } = get('SELECT rank FROM users WHERE id = ?', userId);
  return rank ? {
    version: VERSION, canUpdate: mayUpdate(rank),
    requests: get("SELECT COUNT(*) AS n FROM users WHERE standing = 'pending'").n, reports: get('SELECT COUNT(*) AS n FROM reports WHERE handled_by IS NULL').n,
    ...(rank === 'superadmin' && { reach }),
  } : null;
}

/** What everyone may know about a poll: how often each answer was chosen, and by how many people altogether. */
export function poll(p) {
  const totals = Object.fromEntries(JSON.parse(p.options).map((o) => [o, 0]));
  for (const { choice, n } of all('SELECT j.value AS choice, COUNT(*) AS n FROM ballots b, json_each(b.choices) j WHERE b.message_id = ? GROUP BY j.value', p.message_id)) totals[choice] = n;
  return { multiple: !!p.multiple, ends: p.ends, closed: p.ends !== null && p.ends <= Date.now(), totals, people: get('SELECT COUNT(*) AS n FROM ballots WHERE message_id = ?', p.message_id).n };
}

/** Who has answered an event. What they said is sealed. */
export const answers = (id) => all('SELECT user_id AS userId, sealed FROM event_replies WHERE message_id = ? ORDER BY user_id', id).map((r) => ({ ...r }));

const sealed = (r) => (r.content ? JSON.parse(r.content) : null);
export function messages(rows) {
  if (!rows.length) return [];
  const ids = JSON.stringify(rows.map((r) => r.id));
  const group = (list) => {
    const m = new Map();
    for (const { mid, ...rest } of list) m.has(mid) ? m.get(mid).push(rest) : m.set(mid, [rest]);
    return m;
  };
  const files = group(all('SELECT message_id AS mid, id, size FROM files WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY rowid', ids));
  const reactions = group(all('SELECT message_id AS mid, emoji, user_id AS userId FROM reactions WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY created, rowid', ids));
  const mentions = group(all('SELECT message_id AS mid, user_id AS userId FROM mentions WHERE message_id IN (SELECT value FROM json_each(?))', ids));
  const threads = group(all('SELECT source_message_id AS mid, id, name FROM channels WHERE source_message_id IN (SELECT value FROM json_each(?))', ids));
  const replies = new Map(all('SELECT * FROM messages WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(rows.map((r) => r.reply_to).filter(Boolean))).map((r) => [r.id, { id: r.id, channelId: r.channel_id, author: user(r.author_id), sealed: sealed(r), created: r.created, edited: r.edited }]));
  const polls = new Map(all('SELECT * FROM polls WHERE message_id IN (SELECT value FROM json_each(?))', ids).map((p) => [p.message_id, poll(p)]));
  const answered = group(all('SELECT message_id AS mid, user_id AS userId, sealed FROM event_replies WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY user_id', ids));
  const authors = new Map();
  const author = (id) => authors.get(id) ?? (authors.set(id, user(id)), authors.get(id));
  return rows.map((r) => {
    const byEmoji = new Map();
    for (const x of reactions.get(r.id) ?? []) byEmoji.has(x.emoji) ? byEmoji.get(x.emoji).push(x.userId) : byEmoji.set(x.emoji, [x.userId]);
    return {
      id: r.id, channelId: r.channel_id, ...(r.topic_id && { topicId: r.topic_id }), type: r.type, author: author(r.author_id), sealed: sealed(r),
      created: r.created, edited: r.edited, pinned: !!r.pinned, everyone: !!r.everyone,
      replyTo: r.reply_to ? replies.get(r.reply_to) ?? { id: r.reply_to, deleted: true } : null,
      attachments: files.get(r.id) ?? [], reactions: [...byEmoji].map(([emoji, users]) => ({ emoji, users })),
      mentions: (mentions.get(r.id) ?? []).map((m) => m.userId), thread: threads.get(r.id)?.[0] ?? null, ...(polls.has(r.id) && { poll: polls.get(r.id) }), ...(answered.has(r.id) && { answers: answered.get(r.id) }),
    };
  });
}
export const message = (id) => messages([get('SELECT * FROM messages WHERE id = ?', id)])[0];
