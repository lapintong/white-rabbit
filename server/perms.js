import { get, all, onAccessChange } from './db.js';

// Keep in step with client/js/perms.js.
export const P = {
  VIEW: 1, SEND: 2, ATTACH: 4, REACT: 8, INVITE: 16, CONNECT: 32, SPEAK: 64, VIDEO: 128, THREADS: 256,
  MENTION_EVERYONE: 512, MANAGE_MESSAGES: 1024, MANAGE_CHANNELS: 2048, MANAGE_ROLES: 4096, MANAGE_EMOJI: 8192,
  MANAGE_GUILD: 16384, KICK: 32768, BAN: 65536, TIMEOUT: 131072, ADMIN: 262144,
  POLLS: 524288, MOVE: 1048576,
};
export const ALL = Object.values(P).reduce((a, b) => a | b, 0);
export const DEFAULT = P.VIEW | P.SEND | P.ATTACH | P.REACT | P.INVITE | P.CONNECT | P.SPEAK | P.VIDEO | P.THREADS;
// Ranks of the server count for nothing in here. Only the SuperAdmin can come into a community with the rights of its admins, and only
// while the switch for that is on. Even then no private channel opens by itself: that would hand them its encryption keys.
const VISITOR = ALL & ~P.ADMIN, VISITOR_TOP = 1e8;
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
    `SELECT m.timeout_until, m.allow, m.visiting, g.owner_id, g.suspended, u.rank, s.voice_until, s.text_until FROM members m JOIN guilds g ON g.id = m.guild_id JOIN users u ON u.id = m.user_id
     LEFT JOIN silences s ON s.guild_id = m.guild_id AND s.user_id = m.user_id
     WHERE m.guild_id = ? AND m.user_id = ?`, guildId, userId);
  if (!m) return null;
  // The @everyone role has the same id as its guild.
  const roles = all(
    `SELECT id, perms, position FROM roles WHERE guild_id = ? AND (id = guild_id OR id IN
     (SELECT role_id FROM member_roles WHERE guild_id = ? AND user_id = ?))`, guildId, guildId, userId);
  const owner = m.owner_id === userId, visiting = !!m.visiting && m.rank === 'superadmin' && !owner;
  if (m.suspended) return { owner, suspended: true, base: 0, roleIds: new Set(), top: owner ? Infinity : 0, quiet: 0, extra: 0 };
  let base = roles.reduce((a, r) => a | r.perms, m.allow);
  if (owner || base & P.ADMIN) base = ALL;
  const top = owner ? Infinity : visiting ? VISITOR_TOP : Math.max(...roles.map((r) => r.position)), timedOut = m.timeout_until > Date.now() && base !== ALL && !visiting;
  if (visiting) base |= VISITOR;
  const now = Date.now(), quiet = base === ALL || visiting ? 0 : (m.voice_until > now ? NO_VOICE : 0) | (m.text_until > now ? NO_TEXT : 0);
  return {
    owner, timedOut, quiet, base: (timedOut ? base & P.VIEW : base) & ~quiet,
    roleIds: new Set(roles.map((r) => r.id)),
    top, visiting, extra: visiting ? VISITOR & ~P.VIEW : 0,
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
  if (p & P.VIEW) p |= ctx.extra;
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
  if (!channel) return 0;
  const p = apply(ctx, channel.guild_id, overwritesFor(channel));
  // Nobody speaks in the AFK channel, the owner included.
  return p & P.SPEAK && get('SELECT 1 FROM guilds WHERE id = ? AND afk_channel = ?', channel.guild_id, channel.id) ? p & ~P.SPEAK : p;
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

/** How high someone stands in a community, worked out from its own roles: 3 its owner, 2 who manages it, 1 who moderates, 0 everyone else. Keep in step with client/js/perms.js. */
export const standing = (ctx) => (ctx.owner ? 3 : ctx.base & P.MANAGE_GUILD ? 2 : ctx.base & (P.MANAGE_MESSAGES | P.KICK | P.BAN | P.TIMEOUT) ? 1 : 0);

/** What the community's roles have to allow for each thing people do in forums. */
const FORUM = { topics: P.SEND | P.THREADS, replies: P.SEND, files: P.SEND | P.ATTACH, moderate: P.MANAGE_MESSAGES, boards: P.MANAGE_CHANNELS };
/** The lowest standing for each of them. 0 leaves it to the roles alone. */
export const forumRules = (v, clean) => Object.fromEntries(Object.keys(FORUM).map((k) => [k, clean(v?.[k] ?? 0)]));
const NO_RULES = Object.fromEntries(Object.keys(FORUM).map((k) => [k, 0]));
export function rulesOf(c) {
  const { all = NO_RULES, own = {} } = JSON.parse(get('SELECT forum_rules FROM guilds WHERE id = ?', c.guild_id).forum_rules);
  return own[c.id] ?? all;
}
/** Whether the roles and the rules of the community both let someone do this. Keep in step with client/js/perms.js. */
export const forumAllows = (c, userId, action, perms) => (perms & FORUM[action]) === FORUM[action] && standing(memberContext(c.guild_id, userId)) >= rulesOf(c)[action];
