import { get, all, onAccessChange } from './db.js';

// Keep in step with client/js/perms.js.
export const P = {
  VIEW: 1, SEND: 2, ATTACH: 4, REACT: 8, INVITE: 16, CONNECT: 32, SPEAK: 64, VIDEO: 128, THREADS: 256,
  MENTION_EVERYONE: 512, MANAGE_MESSAGES: 1024, MANAGE_CHANNELS: 2048, MANAGE_ROLES: 4096, MANAGE_EMOJI: 8192,
  MANAGE_GUILD: 16384, KICK: 32768, BAN: 65536, TIMEOUT: 131072, ADMIN: 262144,
  POLLS: 524288,
};
export const ALL = Object.values(P).reduce((a, b) => a | b, 0);
export const DEFAULT = P.VIEW | P.SEND | P.ATTACH | P.REACT | P.INVITE | P.CONNECT | P.SPEAK | P.VIDEO | P.THREADS;
// Moderators and admins of the whole server, in the communities they belong to. They never see a private channel because of
// their rank: that would hand them its encryption keys.
const MODERATOR = P.MANAGE_MESSAGES | P.KICK | P.BAN | P.TIMEOUT, ADMIN = MODERATOR | P.MANAGE_CHANNELS | P.INVITE | P.POLLS;
const RANKS = { moderator: { perms: MODERATOR, weight: 1e6 }, admin: { perms: ADMIN, weight: 2e6 }, superadmin: { perms: ADMIN, weight: 3e6 } };
const DM = P.VIEW | P.SEND | P.ATTACH | P.REACT | P.CONNECT | P.SPEAK | P.VIDEO;

// Answers that stay true until the database says that access changed. A running timeout or silence ends by itself, so it isn't kept.
/** What someone who is silenced can't do. */
const NO_VOICE = P.SPEAK, NO_TEXT = P.SEND | P.ATTACH | P.REACT | P.THREADS | P.POLLS;
const contexts = new Map(), granted = new Map(), watching = new Map();
// Only access that someone has is kept, so newcomers need no more than new lists of who can see a channel.
onAccessChange((added) => { watching.clear(); if (!added) { contexts.clear(); granted.clear(); } });

/** Everything needed to work out one member's permissions in a guild, or null if they are not in it. */
export function memberContext(guildId, userId) {
  const key = `${guildId} ${userId}`;
  if (contexts.has(key)) return contexts.get(key);
  const ctx = findContext(guildId, userId);
  if (ctx && !ctx.timedOut && !ctx.quiet) contexts.set(key, ctx);
  return ctx;
}
function findContext(guildId, userId) {
  const m = get(
    `SELECT m.timeout_until, g.owner_id, u.rank, s.voice_until, s.text_until FROM members m JOIN guilds g ON g.id = m.guild_id JOIN users u ON u.id = m.user_id
     LEFT JOIN silences s ON s.guild_id = m.guild_id AND s.user_id = m.user_id
     WHERE m.guild_id = ? AND m.user_id = ?`, guildId, userId);
  if (!m) return null;
  // The @everyone role has the same id as its guild.
  const roles = all(
    `SELECT id, perms, position FROM roles WHERE guild_id = ? AND (id = guild_id OR id IN
     (SELECT role_id FROM member_roles WHERE guild_id = ? AND user_id = ?))`, guildId, guildId, userId);
  const owner = m.owner_id === userId;
  let base = roles.reduce((a, r) => a | r.perms, 0);
  if (owner || base & P.ADMIN) base = ALL;
  const rank = RANKS[m.rank], timedOut = m.timeout_until > Date.now() && base !== ALL, top = owner ? Infinity : Math.max(...roles.map((r) => r.position));
  if (rank) base |= rank.perms;
  const now = Date.now(), quiet = base === ALL ? 0 : (m.voice_until > now ? NO_VOICE : 0) | (m.text_until > now ? NO_TEXT : 0);
  return {
    owner, timedOut, quiet, base: (timedOut ? base & P.VIEW : base) & ~quiet,
    roleIds: new Set(roles.map((r) => r.id)),
    top, weight: Math.max(top, rank?.weight ?? 0), rankPerms: timedOut ? 0 : rank?.perms ?? 0, // top is about roles, weight about people
  };
}

function overwritesFor(channel) {
  const own = all('SELECT role_id, allow, deny FROM overwrites WHERE channel_id = ?', channel.id);
  if (own.length || !channel.parent_id) return own;
  return all('SELECT role_id, allow, deny FROM overwrites WHERE channel_id = ?', channel.parent_id);
}

function apply(ctx, guildId, overwrites) {
  if (!ctx) return 0;
  if (ctx.base === ALL) return ALL;
  let p = ctx.base, allow = 0, deny = 0;
  for (const o of overwrites) {
    if (o.role_id === guildId) p = (p & ~o.deny) | o.allow;
    else if (ctx.roleIds.has(o.role_id)) { allow |= o.allow; deny |= o.deny; }
  }
  p = (p & ~deny) | allow;
  if (p & P.VIEW) p |= ctx.rankPerms;
  if (ctx.timedOut) p &= P.VIEW;
  p &= ~ctx.quiet;
  return p & P.VIEW ? p : 0;
}

/** A channel with no overwrites of its own uses its category's; a thread always uses its parent channel's. */
export function channelPerms(channel, userId) {
  if (!channel) return 0;
  const key = `${channel.id} ${userId}`;
  if (granted.has(key)) return granted.get(key);
  const perms = findPerms(channel, userId);
  const ctx = channel.guild_id && memberContext(channel.guild_id, userId);
  if (perms && !ctx?.timedOut && !ctx?.quiet) granted.set(key, perms);
  return perms;
}
function findPerms(channel, userId) {
  if (!channel.guild_id) {
    return get('SELECT 1 FROM recipients WHERE channel_id = ? AND user_id = ?', channel.id, userId) ? DM : 0;
  }
  const ctx = memberContext(channel.guild_id, userId);
  if (channel.type === 'thread') channel = get('SELECT * FROM channels WHERE id = ?', channel.parent_id);
  return channel ? apply(ctx, channel.guild_id, overwritesFor(channel)) : 0;
}

/** Ids of everyone who can see a channel. Callers must not change the list. */
export function viewers(channel) {
  if (!watching.has(channel.id)) {
    watching.set(channel.id, channel.guild_id
      ? all('SELECT user_id FROM members WHERE guild_id = ?', channel.guild_id).map((r) => r.user_id).filter((u) => channelPerms(channel, u) & P.VIEW)
      : all('SELECT user_id FROM recipients WHERE channel_id = ?', channel.id).map((r) => r.user_id));
  }
  return watching.get(channel.id);
}
