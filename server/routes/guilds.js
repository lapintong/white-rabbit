import { all, get, newId, randomToken, run, tx } from '../db.js';
import { claimAbove, claimImage, deleteFile } from '../files.js';
import { fail, idList, int, limit, route, str } from '../http.js';
import { callOf, leaveVoice, memberJoined, memberLeft, moveVoice, syncGuild, toUser, toUsers, voiceIn } from '../gateway.js';
import { needRoom, cleanLimits, isFull, limitsOf, memberCount, newLimits, storageOf } from '../limits.js';
import { ALL, DEFAULT, P, channelPerms, forumRules, memberContext } from '../perms.js';
import { permLabel } from '../../client/js/perms.js';
import { postSystem } from './messages.js';
import { LEVEL, levelOf, log, needSettled } from '../ranks.js';
import * as view from '../views.js';

/** The caller's standing in a guild. Outsiders get the same answer as for a guild that doesn't exist. */
export function need(guildId, userId, perm = 0) {
  const ctx = memberContext(guildId, userId) ?? fail(404, 'No such community.');
  if (perm && ctx.suspended) fail(403, 'This community is suspended.');
  if ((ctx.base & perm) !== perm) fail(403, "You don't have permission to do that.");
  return ctx;
}
export const audit = (guildId, userId, action, target = '') =>
  run('INSERT INTO audit VALUES (?, ?, ?, ?, ?, ?)', newId(), guildId, userId, action, target, Date.now());
const nameOf = (id) => get('SELECT username FROM users WHERE id = ?', id)?.username ?? 'unknown';

/* ---------- guilds ---------- */

/** Every community starts with a text and a voice channel. Whoever manages channels can rename them. */
export function createGuild(userId, name, image) {
  const id = newId();
  tx(() => {
    const icon = image ? claimImage(image, userId) : null;
    run('INSERT INTO guilds (id, name, icon, owner_id, limits) VALUES (?, ?, ?, ?, ?)', id, name, icon, userId, newLimits());
    run('INSERT INTO roles (id, guild_id, name, perms) VALUES (?, ?, ?, ?)', id, id, 'everyone', DEFAULT);
    run('INSERT INTO members (guild_id, user_id, joined) VALUES (?, ?, ?)', id, userId, Date.now());
    const add = (type, label, position, parent) => {
      const c = newId();
      run('INSERT INTO channels (id, guild_id, type, name, position, parent_id) VALUES (?, ?, ?, ?, ?, ?)', c, id, type, label, position, parent);
      return c;
    };
    add('text', 'Welcome', 0, add('category', 'Text channels', 0));
    add('voice', 'Welcome', 0, add('category', 'Voice channels', 1));
  });
  syncGuild(id);
  return id;
}

route('POST /api/guilds', ({ userId, body }) => {
  const mayCreate = levelOf(userId) === LEVEL.superadmin || get('SELECT may_create FROM users WHERE id = ?', userId).may_create > 0;
  if (!mayCreate) fail(403, 'Only the SuperAdmin of this server can let someone create a community.');
  limit(`guild:${userId}`, 10, 3600_000);
  const name = str(body.name, 'Community name', { min: 2 }), id = createGuild(userId, name, body.icon);
  run('UPDATE users SET may_create = MAX(may_create - 1, 0) WHERE id = ?', userId);
  log(userId, 'created the community', null, name);
  toUser(userId, 'me.update', view.me(userId));
  return { id };
});

/** Tells whoever runs a community something that they have to hear, now or when they come back. */
export function tellAdmins(guildId, kind, by) {
  const { name } = get('SELECT name FROM guilds WHERE id = ?', guildId), admins = all('SELECT user_id FROM members WHERE guild_id = ?', guildId).map((m) => m.user_id)
    .filter((u) => u !== by && (memberContext(guildId, u).owner || memberContext(guildId, u).base & (P.ADMIN | P.MANAGE_GUILD)));
  for (const u of admins) {
    run('INSERT INTO notices VALUES (?, ?, ?, ?, ?, ?)', newId(), u, kind, name, nameOf(by), Date.now());
    toUser(u, 'notices', view.notices(u));
  }
}
route('DELETE /api/me/notices/:n', ({ userId, params }) => { run('DELETE FROM notices WHERE id = ? AND user_id = ?', params.n, userId); toUser(userId, 'notices', view.notices(userId)); });

/** What a community may use and what it uses. */
route('GET /api/guilds/:g/limits', ({ userId, params }) => {
  need(params.g, userId, P.MANAGE_GUILD);
  return { ...limitsOf(params.g), members: memberCount(params.g), storage: storageOf(params.g) };
});

route('PATCH /api/guilds/:g', ({ userId, params, body }) => {
  need(params.g, userId, P.MANAGE_GUILD);
  const g = get('SELECT * FROM guilds WHERE id = ?', params.g);
  const name = body.name === undefined ? g.name : str(body.name, 'Community name', { min: 2 });
  needRoom(g.id, [body.icon, body.banner?.file].filter(Boolean).map(String));
  const limits = body.limits === undefined ? g.own_limits : JSON.stringify(cleanLimits(body.limits, JSON.parse(g.limits)));
  const rules = body.forumRules === undefined ? g.forum_rules : JSON.stringify(cleanRules(g.id, body.forumRules));
  const icon = body.icon === undefined ? g.icon : body.icon === null ? null : claimImage(body.icon, userId);
  const banner = body.banner === undefined ? { id: g.banner, at: JSON.parse(g.banner_at) } : body.banner === null ? null : claimAbove(body.banner, userId);
  run('UPDATE guilds SET name = ?, icon = ?, banner = ?, banner_at = ?, own_limits = ?, forum_rules = ? WHERE id = ?', name, icon, banner?.id ?? null, JSON.stringify(banner?.at ?? null), limits, rules, g.id);
  if (icon !== g.icon) deleteFile(g.icon);
  if ((banner?.id ?? null) !== g.banner) {
    deleteFile(g.banner);
    audit(g.id, userId, banner ? 'changed the picture above the channels' : 'removed the picture above the channels');
  }
  if (limits !== g.own_limits) audit(g.id, userId, 'changed the limits of the community');
  if (rules !== g.forum_rules) audit(g.id, userId, 'changed who may do what in forums');
  if (name === g.name && icon === g.icon) return syncGuild(g.id);
  audit(g.id, userId, 'updated the community', name);
  syncGuild(g.id);
});

function cleanRules(g, v) {
  const each = (r) => forumRules(r, (n) => int(n, 'Rank', 0, 3));
  return { all: each(v?.all), own: Object.fromEntries(Object.entries(v?.own ?? {}).filter(([c]) => get("SELECT 1 FROM channels WHERE id = ? AND guild_id = ? AND type = 'forum'", c, g)).map(([c, r]) => [c, each(r)])) };
}

route('PUT /api/guilds/:g/owner', ({ userId, params, body }) => {
  if (!need(params.g, userId).owner) fail(403, 'Only the owner can do that.');
  if (!memberContext(params.g, String(body.userId))) fail(404, "They aren't in this community.");
  run('UPDATE guilds SET owner_id = ? WHERE id = ?', body.userId, params.g);
  audit(params.g, userId, 'transferred ownership to', nameOf(body.userId));
  syncGuild(params.g);
});

route('DELETE /api/guilds/:g', ({ userId, params }) => {
  if (!need(params.g, userId).owner) fail(403, 'Only the owner can delete the community.');
  deleteGuild(params.g);
});
export function deleteGuild(g) {
  const params = { g };
  const members = all('SELECT user_id FROM members WHERE guild_id = ?', params.g).map((m) => m.user_id);
  const own = get('SELECT icon, banner FROM guilds WHERE id = ?', params.g), images = [own.icon, own.banner, ...all('SELECT id FROM emojis WHERE guild_id = ?', params.g).map((e) => e.id),
    ...all('SELECT f.banner FROM forums f JOIN channels c ON c.id = f.channel_id WHERE c.guild_id = ?', params.g).map((f) => f.banner)];
  for (const c of all("SELECT id FROM channels WHERE guild_id = ? AND type = 'voice'", params.g)) for (const v of voiceIn(c.id)) leaveVoice(v.userId);
  tx(() => {
    run('DELETE FROM channels WHERE guild_id = ?', params.g);
    run('DELETE FROM guilds WHERE id = ?', params.g);
  });
  images.forEach(deleteFile);
  toUsers(members, 'guild.remove', { id: params.g });
}

/* ---------- members ---------- */

export function removeMember(guildId, target) {
  for (const c of all("SELECT id FROM channels WHERE guild_id = ? AND type = 'voice'", guildId)) {
    if (voiceIn(c.id).some((v) => v.userId === target)) leaveVoice(target);
  }
  run('DELETE FROM members WHERE guild_id = ? AND user_id = ?', guildId, target);
  toUser(target, 'guild.remove', { id: guildId });
  memberLeft(guildId, target);
}
/** Moderation only works downwards: the target's highest role must be below yours. */
function needAbove(guildId, userId, target, perm) {
  const ctx = need(guildId, userId, perm);
  const other = memberContext(guildId, target);
  if (target === userId) fail(400, "You can't do that to yourself.");
  if (other && other.top >= ctx.top) fail(403, 'Their highest role is not below yours.');
  return { ctx, other };
}

route('POST /api/guilds/:g/leave', ({ userId, params }) => {
  if (need(params.g, userId).owner) fail(400, 'Transfer ownership or delete the community first.');
  removeMember(params.g, userId);
});

// Otherwise they could give themselves a role that opens a private channel.
const VISITOR = "As a visiting SuperAdmin you can't give yourself roles or permissions. Private channels stay closed to you until someone lets you in.";
const FOREVER = 8.64e15; // the last moment that a date can have
/** Voice and written messages are separate choices, each with a number of minutes, 0 to lift it, or -1 until someone lifts it. */
function silence(g, userId, u, other, wanted) {
  needAbove(g, userId, u, P.TIMEOUT);
  if (other.base === ALL) fail(403, "Administrators can't be silenced.");
  for (const [what, column] of [['voice', 'voice_until'], ['text', 'text_until']]) {
    if (wanted?.[what] === undefined) continue;
    const minutes = int(wanted[what], 'Silence', -1, 28 * 24 * 60), until = minutes < 0 ? FOREVER : minutes ? Date.now() + minutes * 60_000 : 0;
    run(`INSERT INTO silences (guild_id, user_id, ${column}) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET ${column} = excluded.${column}`, g, u, until);
    audit(g, userId, what === 'voice' ? (minutes > 0 ? `silenced (voice) for ${minutes} min` : minutes ? 'silenced (voice)' : 'ended the silence (voice)')
      : minutes > 0 ? `silenced (messages) for ${minutes} min` : minutes ? 'silenced (messages)' : 'ended the silence (messages)', nameOf(u));
  }
  run('DELETE FROM silences WHERE guild_id = ? AND user_id = ? AND voice_until <= ?3 AND text_until <= ?3', g, u, Date.now());
}

route('PATCH /api/guilds/:g/members/:u', ({ userId, params: { g, u }, body }) => {
  const ctx = need(g, userId);
  const other = memberContext(g, u) ?? fail(404, "They aren't in this community.");
  tx(() => {
    if (body.nick !== undefined) {
      if (u !== userId) needAbove(g, userId, u, P.MANAGE_ROLES);
      run('UPDATE members SET nick = ? WHERE guild_id = ? AND user_id = ?', str(body.nick ?? '', 'Nickname', { max: 32 }) || null, g, u);
    }
    if (body.roles !== undefined) {
      need(g, userId, P.MANAGE_ROLES);
      if (ctx.visiting && u === userId) fail(403, VISITOR);
      const want = new Set(idList(body.roles, 'Roles'));
      for (const r of all('SELECT id, position FROM roles WHERE guild_id = ? AND id != guild_id', g)) {
        if (want.has(r.id) === other.roleIds.has(r.id)) continue;
        if (r.position >= ctx.top) fail(403, 'You can only give or take roles below your own.');
        if (want.has(r.id)) run('INSERT INTO member_roles VALUES (?, ?, ?)', g, u, r.id);
        else run('DELETE FROM member_roles WHERE guild_id = ? AND user_id = ? AND role_id = ?', g, u, r.id);
      }
      audit(g, userId, 'changed the roles of', nameOf(u));
    }
    if (body.allow !== undefined) {
      needAbove(g, userId, u, P.MANAGE_ROLES);
      const before = get('SELECT allow FROM members WHERE guild_id = ? AND user_id = ?', g, u).allow, now = permBits(body.allow), changed = before ^ now;
      if (changed & ~ctx.base) fail(403, "You can't change permissions you don't have.");
      run('UPDATE members SET allow = ? WHERE guild_id = ? AND user_id = ?', now, g, u);
      for (const [key, bit] of Object.entries(P)) if (changed & bit) audit(g, userId, now & bit ? `gave the permission “${permLabel(key)}” to` : `took the permission “${permLabel(key)}” from`, nameOf(u));
    }
    if (body.timeoutMinutes !== undefined) {
      needAbove(g, userId, u, P.TIMEOUT);
      if (other.base === ALL) fail(403, "Administrators can't be timed out.");
      const minutes = int(body.timeoutMinutes, 'Timeout', 0, 28 * 24 * 60);
      run('UPDATE members SET timeout_until = ? WHERE guild_id = ? AND user_id = ?', minutes ? Date.now() + minutes * 60_000 : 0, g, u);
      audit(g, userId, minutes ? `timed out for ${minutes} min` : 'ended the timeout of', nameOf(u));
    }
    if (body.silence !== undefined) silence(g, userId, u, other, body.silence);
  });
  syncGuild(g);
});

route('DELETE /api/guilds/:g/members/:u', ({ userId, params: { g, u } }) => {
  if (!needAbove(g, userId, u, P.KICK).other) fail(404, "They aren't in this community.");
  removeMember(g, u);
  audit(g, userId, 'kicked', nameOf(u));
});

route('GET /api/guilds/:g/bans', ({ userId, params }) => {
  need(params.g, userId, P.BAN);
  return all('SELECT user_id, reason FROM bans WHERE guild_id = ?', params.g).map((b) => ({ user: view.user(b.user_id), reason: b.reason }));
});
route('PUT /api/guilds/:g/bans/:u', ({ userId, params: { g, u }, body }) => {
  const { other } = needAbove(g, userId, u, P.BAN);
  if (!get('SELECT 1 FROM users WHERE id = ?', u)) fail(404, 'No such person.');
  run('INSERT OR REPLACE INTO bans VALUES (?, ?, ?)', g, u, str(body.reason ?? '', 'Reason', { max: 300 }));
  if (other) removeMember(g, u);
  audit(g, userId, 'banned', nameOf(u));
});
route('DELETE /api/guilds/:g/bans/:u', ({ userId, params: { g, u } }) => {
  need(g, userId, P.BAN);
  if (run('DELETE FROM bans WHERE guild_id = ? AND user_id = ?', g, u).changes) audit(g, userId, 'unbanned', nameOf(u));
});

/* ---------- invites ---------- */

const INVITE_OK = '(expires = 0 OR expires > ?) AND (max_uses = 0 OR uses < max_uses)';
export const invite = (code) => get(`SELECT * FROM invites WHERE code = ? AND ${INVITE_OK}`, code, Date.now()) ?? fail(404, 'This invite is not valid or has expired.');
/** An invite of the SuperAdmin to create communities, if it is one. It works once. */
export const creationInvite = (code) => get('SELECT * FROM creation_invites WHERE code = ? AND (expires = 0 OR expires > ?)', code, Date.now());
export function useCreationInvite(i, userId) {
  run('DELETE FROM creation_invites WHERE code = ?', i.code);
  run('UPDATE users SET may_create = may_create + ? WHERE id = ?', i.communities, userId);
  log(userId, 'accepted the invite to create a community');
  toUser(userId, 'me.update', view.me(userId));
}

route('GET /api/guilds/:g/invites', ({ userId, params }) => {
  need(params.g, userId, P.MANAGE_GUILD);
  return all(`SELECT * FROM invites WHERE guild_id = ? AND ${INVITE_OK}`, params.g, Date.now())
    .map((i) => ({ code: i.code, creator: nameOf(i.creator_id), expires: i.expires, maxUses: i.max_uses, uses: i.uses }));
});
route('POST /api/guilds/:g/invites', ({ userId, params, body }) => {
  need(params.g, userId, P.INVITE);
  needSettled(userId);
  limit(`invite:${userId}`, 20, 60_000);
  const hours = int(body.hours ?? 168, 'Expiry', 0, 8760);
  const code = randomToken(8);
  run('INSERT INTO invites (code, guild_id, creator_id, expires, max_uses) VALUES (?, ?, ?, ?, ?)',
    code, params.g, userId, hours ? Date.now() + hours * 3600_000 : 0, int(body.maxUses ?? 0, 'Uses', 0, 1000));
  return { code };
});
route('DELETE /api/invites/:code', ({ userId, params }) => {
  const i = invite(params.code);
  if (i.creator_id !== userId) need(i.guild_id, userId, P.MANAGE_GUILD);
  run('DELETE FROM invites WHERE code = ?', i.code);
});
route('GET /api/invites/:code', ({ params }) => {
  const made = creationInvite(params.code);
  if (made) return { create: made.communities };
  const g = get(`SELECT g.id, g.name, g.icon, (SELECT COUNT(*) FROM members WHERE guild_id = g.id) AS members FROM guilds g WHERE id = ?`, invite(params.code).guild_id);
  return { ...g };
}, { open: true });
route('POST /api/invites/:code', ({ userId, params }) => {
  const made = creationInvite(params.code);
  if (made) { useCreationInvite(made, userId); return { create: made.communities }; }
  const i = invite(params.code), g = i.guild_id;
  if (memberContext(g, userId)) return { id: g };
  needOpen(g);
  if (!joinGuild(g, userId)) fail(403, 'You are banned from this community.');
  run('UPDATE invites SET uses = uses + 1 WHERE code = ?', i.code);
  return { id: g };
});
/** Fails if nobody new can come in. */
export function needOpen(g) {
  if (get('SELECT suspended FROM guilds WHERE id = ?', g).suspended) fail(403, 'This community is suspended.');
  if (isFull(g)) fail(403, 'This community is full.');
}
/** Returns false for someone who can't come in. `visiting` is the SuperAdmin, whom neither a ban nor a limit keeps out. */
export function joinGuild(g, userId, visiting = false) {
  if (memberContext(g, userId) || !get('SELECT 1 FROM guilds WHERE id = ?', g)) return true;
  if (!visiting && (get('SELECT 1 FROM bans WHERE guild_id = ? AND user_id = ?', g, userId) || isFull(g))) return false;
  tx(() => {
    run('INSERT INTO members (guild_id, user_id, joined, visiting) VALUES (?, ?, ?, ?)', g, userId, Date.now(), visiting);
    // Start with everything read, so old conversations don't show as new.
    run(`INSERT OR REPLACE INTO reads SELECT ?, c.id, MAX(m.id) FROM channels c JOIN messages m ON m.channel_id = c.id
         WHERE c.guild_id = ? GROUP BY c.id`, userId, g);
    run(`INSERT OR REPLACE INTO topic_reads SELECT ?, c.id, '', MAX(m.id) FROM channels c JOIN messages m ON m.channel_id = c.id
         WHERE c.guild_id = ? AND c.type = 'forum' GROUP BY c.id`, userId, g);
  });
  memberJoined(g, userId);
  const first = get("SELECT * FROM channels WHERE guild_id = ? AND type = 'text' ORDER BY position, id LIMIT 1", g);
  if (first) postSystem(first, userId, 'join');
  return true;
}

/* ---------- roles ---------- */

const roleRow = (g, id) => get('SELECT * FROM roles WHERE id = ? AND guild_id = ?', id, g) ?? fail(404, 'No such role.');
const permBits = (v) => (Number.isInteger(v) && v >= 0 && (v & ~ALL) === 0 ? v : fail(400, 'Unknown permissions.'));

route('POST /api/guilds/:g/roles', ({ userId, params: { g }, body }) => {
  need(g, userId, P.MANAGE_ROLES);
  if (get('SELECT COUNT(*) AS n FROM roles WHERE guild_id = ?', g).n >= 200) fail(400, 'This community has the most roles it can have.');
  const id = newId();
  tx(() => {
    run('UPDATE roles SET position = position + 1 WHERE guild_id = ? AND id != guild_id', g);
    run('INSERT INTO roles (id, guild_id, name, position) VALUES (?, ?, ?, 1)', id, g, str(body.name ?? 'New role', 'Role name', { min: 1, max: 50 }));
  });
  audit(g, userId, 'created the role', roleRow(g, id).name);
  syncGuild(g);
  return { id };
});
route('PATCH /api/guilds/:g/roles/:r', ({ userId, params: { g, r }, body }) => {
  const ctx = need(g, userId, P.MANAGE_ROLES);
  const role = roleRow(g, r);
  if (role.position >= ctx.top) fail(403, 'You can only change roles below your own.');
  if (body.perms !== undefined && (permBits(body.perms) ^ role.perms) & ~ctx.base) fail(403, "You can't change permissions you don't have.");
  const everyone = role.id === g;
  const color = body.color === undefined ? role.color : /^(#[0-9a-f]{6})?$/i.test(body.color) ? body.color : fail(400, 'Use a color such as #3aa6a0.');
  run('UPDATE roles SET name = ?, color = ?, perms = ?, hoist = ?, mentionable = ? WHERE id = ?',
    everyone || body.name === undefined ? role.name : str(body.name, 'Role name', { min: 1, max: 50 }), everyone ? '' : color,
    body.perms ?? role.perms, everyone ? 0 : !!(body.hoist ?? role.hoist), everyone ? 0 : !!(body.mentionable ?? role.mentionable), r);
  audit(g, userId, 'changed the role', role.name);
  syncGuild(g);
});
route('DELETE /api/guilds/:g/roles/:r', ({ userId, params: { g, r } }) => {
  const ctx = need(g, userId, P.MANAGE_ROLES);
  const role = roleRow(g, r);
  if (role.id === g) fail(400, "The everyone role can't be deleted.");
  if (role.position >= ctx.top) fail(403, 'You can only delete roles below your own.');
  run('DELETE FROM roles WHERE id = ?', r);
  audit(g, userId, 'deleted the role', role.name);
  syncGuild(g);
});
/** What becomes of the roles that the update to 1.1 made: 'keep' (also when nothing is said), 'remove', or the id of the role whose place its holders take. */
route('PUT /api/guilds/:g/copied-roles', ({ userId, params: { g }, body }) => {
  const ctx = need(g, userId, P.MANAGE_ROLES), { copied_roles: kept } = get('SELECT copied_roles FROM guilds WHERE id = ?', g), copied = JSON.parse(kept);
  if (ctx.visiting) fail(403, VISITOR);
  const below = (id) => { const role = roleRow(g, id); if (role.id === g || role.position >= ctx.top) fail(403, 'You can only change roles below your own.'); return role; };
  tx(() => {
    for (const id of copied) {
      const choice = body.choices?.[id], there = get('SELECT 1 FROM roles WHERE id = ? AND guild_id = ?', id, g);
      if (!there || (choice ?? 'keep') === 'keep') continue;
      const role = below(id);
      if (choice !== 'remove') {
        const into = below(str(choice, 'Role'));
        if (copied.includes(into.id)) fail(400, 'Choose another role to merge into.');
        run('INSERT OR IGNORE INTO member_roles SELECT guild_id, user_id, ? FROM member_roles WHERE guild_id = ? AND role_id = ?', into.id, g, id);
        audit(g, userId, 'merged a role into', into.name);
      }
      run('DELETE FROM roles WHERE id = ?', id);
      audit(g, userId, 'deleted the role', role.name);
    }
    const left = copied.filter((id) => get('SELECT 1 FROM roles WHERE id = ? AND guild_id = ?', id, g)); // they stay marked, and can still be merged or removed later
    run('UPDATE guilds SET copied_roles = ?, copied_decided = 1 WHERE id = ?', JSON.stringify(left), g);
  });
  syncGuild(g);
});
/** ids runs from highest to lowest and leaves out everyone. */
route('PUT /api/guilds/:g/role-order', ({ userId, params: { g }, body }) => {
  const ctx = need(g, userId, P.MANAGE_ROLES);
  const ids = idList(body.ids, 'Roles');
  const roles = new Map(all('SELECT id, position FROM roles WHERE guild_id = ? AND id != guild_id', g).map((r) => [r.id, r.position]));
  if (ids.length !== roles.size || !ids.every((id) => roles.has(id))) fail(400, 'The roles changed. Try again.');
  // Compare ranks, because deletions leave gaps in stored positions.
  const before = [...roles.keys()].sort((a, b) => roles.get(b) - roles.get(a));
  if (ids.some((id, i) => id !== before[i] && (roles.get(id) >= ctx.top || roles.get(before[i]) >= ctx.top))) fail(403, 'You can only move roles below your own.');
  tx(() => ids.forEach((id, i) => run('UPDATE roles SET position = ? WHERE id = ?', ids.length - i, id)));
  syncGuild(g);
});

/* ---------- moving people between voice channels ---------- */

route('POST /api/guilds/:g/move', ({ userId, params: { g }, body }) => {
  const ctx = need(g, userId), to = view.channelRow(String(body.channelId)), id = String(body.userId), them = memberContext(g, id), call = them && callOf(id), from = call && view.channelRow(call.channelId);
  if (to?.guild_id !== g || to.type !== 'voice') fail(404, 'No such channel.');
  if (from?.guild_id !== g || !(channelPerms(from, userId) & P.VIEW)) fail(404, "They aren't in a voice channel here any more.");
  // Who runs the server decides alone who may move them, and nobody may at first.
  if (levelOf(id) === LEVEL.superadmin) {
    const chosen = get('SELECT roles, users FROM movers WHERE guild_id = ? AND user_id = ?', g, id);
    if (!chosen || !view.movedBy({ roles: JSON.parse(chosen.roles), users: JSON.parse(chosen.users) }, userId, ctx)) fail(403, "The SuperAdmin hasn't allowed you to move them.");
  } else {
    need(g, userId, P.MOVE);
    if (them.top > ctx.top) fail(403, 'You can only move people with the same role as yours or a lower one.');
  }
  if (from.id === to.id) return;
  const mayEnter = (who) => (channelPerms(to, who) & (P.VIEW | P.CONNECT)) === (P.VIEW | P.CONNECT);
  if (!mayEnter(userId)) fail(403, "You can't join that channel.");
  if (!mayEnter(id)) fail(403, "They aren't allowed in that channel.");
  if (!call.movable) fail(409, 'Their app is too old to be moved. They can change the channel themselves.');
  limit(`move:${userId}`, 20, 10_000);
  audit(g, userId, 'moved to another voice channel', nameOf(id));
  moveVoice(id, to.id, userId);
});
/** The SuperAdmin chooses who may move them in this community. Without a list, nobody may. */
route('PUT /api/guilds/:g/movers', ({ userId, params: { g }, body }) => {
  need(g, userId);
  if (levelOf(userId) !== LEVEL.superadmin) fail(403, "You don't have permission to do that.");
  if (body.on === false) run('DELETE FROM movers WHERE guild_id = ? AND user_id = ?', g, userId);
  else {
    const roles = idList(body.roles ?? [], 'Roles').filter((r) => get('SELECT 1 FROM roles WHERE id = ? AND guild_id = ?', r, g)), users = idList(body.users ?? [], 'People').filter((u) => u !== userId && memberContext(g, u));
    run('INSERT OR REPLACE INTO movers VALUES (?, ?, ?, ?)', g, userId, JSON.stringify(roles), JSON.stringify(users));
  }
  syncGuild(g);
});

/* ---------- emoji and audit log ---------- */

route('POST /api/guilds/:g/emojis', ({ userId, params: { g }, body }) => {
  need(g, userId, P.MANAGE_EMOJI);
  const name = str(body.name, 'Emoji name', { min: 2, max: 32 });
  if (!/^\w+$/.test(name)) fail(400, 'Emoji names can use letters, numbers and underscores.');
  if (get('SELECT 1 FROM emojis WHERE guild_id = ? AND name = ? COLLATE NOCASE', g, name)) fail(409, 'That name is taken.');
  if (get('SELECT COUNT(*) AS n FROM emojis WHERE guild_id = ?', g).n >= 200) fail(400, 'This community has the most emoji it can have.');
  needRoom(g, [String(body.file)]);
  run('INSERT INTO emojis VALUES (?, ?, ?)', claimImage(body.file, userId, 512 * 1024), g, name);
  audit(g, userId, 'added the emoji', name);
  syncGuild(g);
});
route('DELETE /api/guilds/:g/emojis/:e', ({ userId, params: { g, e } }) => {
  need(g, userId, P.MANAGE_EMOJI);
  const emoji = get('SELECT * FROM emojis WHERE id = ? AND guild_id = ?', e, g) ?? fail(404, 'No such emoji.');
  run('DELETE FROM emojis WHERE id = ?', e);
  deleteFile(e);
  audit(g, userId, 'deleted the emoji', emoji.name);
  syncGuild(g);
});
route('GET /api/guilds/:g/audit', ({ userId, params }) => {
  need(params.g, userId, P.MANAGE_GUILD);
  return all('SELECT * FROM audit WHERE guild_id = ? ORDER BY id DESC LIMIT 100', params.g)
    .map((a) => ({ id: a.id, by: nameOf(a.user_id), action: a.action, target: a.target, created: a.created }));
});
