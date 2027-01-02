import crypto from 'node:crypto';
import { all, get, newId, randomToken, run, tx } from '../db.js';
import { createSession, endOtherSessions, endSession, loginHash, needLogin } from '../auth.js';
import { claimImage, deleteFile } from '../files.js';
import { clientIp, fail, idList, limit, route, str } from '../http.js';
import { broadcast, devicesChanged, disconnect, leaveVoice, staffChanged, syncDm, syncRelationships, toUser, toUsers, userChanged, voiceIn } from '../gateway.js';
import { hasOwner, levelOf, log, makeOwner, needOwnerCode, needSettled } from '../ranks.js';
import { settings } from '../settings.js';
import * as view from '../views.js';
import { bootId } from '../reach.js';
import { createGuild, creationInvite, invite, joinGuild, needOpen, removeMember, useCreationInvite } from './guilds.js';
import { API, OLDEST_APP } from '../version.js';

const handle = (v) => {
  const name = str(v, 'Username', { min: 2, max: 32 }).toLowerCase();
  if (!/^[a-z0-9_.]+$/.test(name) || ['everyone', 'here'].includes(name)) fail(400, 'Usernames can use letters, numbers, dots and underscores.');
  return name;
};
const taken = (name) => !!get('SELECT 1 FROM users WHERE username = ?', name);
const pick = (list) => list[crypto.randomInt(list.length)];
const FIRST = 'amber brave calm clever copper curious dusty eager early gentle golden hidden lucky mellow misty nimble quiet rapid silver sleepy snowy sunny velvet wandering'.split(' ');
const SECOND = 'badger beetle crane falcon fern finch fox hare heron lark lynx magpie maple marten moth otter owl pine raven robin sparrow swift willow wren'.split(' ');
/** Any pseudonym is fine and none is needed. The username follows from it, with digits added when that one is taken. */
function names(pseudonym) {
  const first = pick(FIRST), second = pick(SECOND), capital = (w) => w[0].toUpperCase() + w.slice(1);
  const plain = pseudonym.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^a-z0-9_.]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  const stem = plain.length >= 2 && !['everyone', 'here'].includes(plain) ? plain : `${first}_${second}`;
  let username = pseudonym ? stem : `${stem}_${crypto.randomInt(1000, 10000)}`;
  while (taken(username)) username = `${stem.slice(0, 25)}_${crypto.randomInt(1000, 1000000)}`;
  return { username, displayName: pseudonym || `${capital(first)} ${capital(second)}` };
}

// The exact version stays inside: it would tell strangers which weaknesses to try.
route('GET /api/info', () => ({ id: bootId, name: settings.name, icon: settings.icon, registration: settings.registration, ready: hasOwner(), language: settings.language, api: API, oldestApp: OLDEST_APP }), { open: true });

route('POST /api/auth/register', ({ req, body }) => {
  limit(`register:${clientIp(req)}`, 10, 3600_000);
  let from = null, maker = null;
  if (body.owner) needOwnerCode(body.owner);
  else {
    if (!hasOwner()) fail(403, "This server isn't set up yet. Its owner has to create the SuperAdmin account first.");
    if (body.invite) maker = creationInvite(String(body.invite)); // the SuperAdmin asked for this person, so closed doesn't count
    if (settings.registration === 'closed' && !maker) fail(403, 'New accounts are closed on this server.');
    if (body.invite) { if (!maker) { from = invite(String(body.invite)); needOpen(from.guild_id); } }
    else if (settings.registration !== 'open') fail(403, 'You need an invite link to create an account here.');
    if (from && get("SELECT standing FROM users WHERE id = ?", from.creator_id)?.standing !== 'active') fail(404, 'This invite is not valid or has expired.');
  }
  const { username, displayName } = names(str(body.pseudonym ?? '', 'Pseudonym', { max: 32 })), id = newId(), now = Date.now(), waits = !body.owner && !maker && settings.registration === 'approval'; // the SuperAdmin's own invite is the approval
  run('INSERT INTO users (id, username, display_name, login_hash, standing, created, invited_by, invite_guild, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, username, displayName, loginHash(body.login), waits ? 'pending' : 'active', now, (from ?? maker)?.creator_id, from?.guild_id, waits ? null : now);
  if (maker) { useCreationInvite(maker, id); staffChanged(); }
  if (from) run('UPDATE invites SET uses = uses + 1 WHERE code = ?', from.code);
  if (body.owner) {
    makeOwner(id);
    if (!get('SELECT 1 FROM guilds')) createGuild(id, `${displayName}'s community`); // so there is something to invite people to
  }
  else if (waits) staffChanged();
  else if (from) joinGuild(from.guild_id, id);
  return { ...createSession(id), waits };
}, { open: true });

route('POST /api/auth/login', ({ req, body }) => {
  limit(`login:${clientIp(req)}`, 30, 300_000);
  const user = get('SELECT id, standing, ban_reason FROM users WHERE login_hash = ?', loginHash(body.login)) ?? fail(401, 'There is no account with that number on this server.');
  if (user.standing === 'banned') fail(403, `This account is banned from this server.${user.ban_reason ? ` Reason: ${user.ban_reason}` : ''}`);
  return createSession(user.id);
}, { open: true });

route('POST /api/auth/logout', ({ userId, token }) => {
  endSession(token);
  disconnect(userId, { onlyToken: token });
  devicesChanged(userId);
}, { anyStanding: true });

const TAGS = 12;
/** Short words about someone, such as the games they play. The same word counts once. */
function tagList(v) {
  if (!Array.isArray(v) || v.length > TAGS) fail(400, `Use at most ${TAGS} tags.`);
  const tags = new Map();
  for (const x of v) { const t = str(x, 'Tag', { min: 1, max: 24 }).replace(/[\p{C}\s]+/gu, ' '); if (!tags.has(t.toLowerCase())) tags.set(t.toLowerCase(), t); }
  return [...tags.values()];
}
route('PATCH /api/me', ({ userId, body }) => {
  const old = get('SELECT * FROM users WHERE id = ?', userId);
  const next = { ...old };
  if (body.displayName !== undefined) next.display_name = str(body.displayName, 'Display name', { min: 1, max: 32 });
  if (body.username !== undefined) {
    next.username = handle(body.username);
    if (next.username !== old.username && taken(next.username)) fail(409, 'That username is taken.');
  }
  if (body.bio !== undefined) next.bio = str(body.bio, 'About me', { max: 300 });
  if (body.tags !== undefined) next.tags = JSON.stringify(tagList(body.tags));
  if (body.customStatus !== undefined) next.custom_status = str(body.customStatus, 'Custom status', { max: 80 });
  if (body.status !== undefined) next.status = ['online', 'idle', 'dnd', 'invisible'].includes(body.status) ? body.status : fail(400, 'Unknown status.');
  if (body.avatar !== undefined) next.avatar = body.avatar === null ? null : claimImage(body.avatar, userId);
  run('UPDATE users SET username = ?, display_name = ?, bio = ?, tags = ?, custom_status = ?, status = ?, avatar = ? WHERE id = ?',
    next.username, next.display_name, next.bio, next.tags, next.custom_status, next.status, next.avatar, userId);
  if (old.avatar !== next.avatar) deleteFile(old.avatar);
  userChanged(userId);
});

/** Change the account number: a new login secret, and the same keys sealed again with the new number. */
route('POST /api/me/number', ({ userId, token, body }) => {
  needLogin(userId, body.login);
  if (typeof body.sealed !== 'string' || body.sealed.length > 8192) fail(400, 'Bad key data.');
  tx(() => {
    run('UPDATE users SET login_hash = ? WHERE id = ?', loginHash(body.next), userId);
    run('UPDATE key_vaults SET sealed = ? WHERE user_id = ?', body.sealed, userId);
    endOtherSessions(userId, token);
  });
  disconnect(userId, { exceptToken: token });
  devicesChanged(userId);
});

/** Erase an account. Messages it sent stay in their conversations, still sealed, from “Deleted account”. */
route('POST /api/me/delete', ({ userId, body }) => {
  needLogin(userId, body.login);
  const owned = get('SELECT name FROM guilds WHERE owner_id = ?', userId);
  if (owned) fail(400, `You own ${owned.name}. Give it to someone else or delete it first.`);
  if (levelOf(userId) === 3) fail(400, 'Hand the server over to someone else first.');
  log(userId, 'deleted their account');
  eraseAccount(userId);
  staffChanged();
}, { anyStanding: true });
export function eraseAccount(userId) {
  const { avatar } = get('SELECT avatar FROM users WHERE id = ?', userId);
  const guilds = all('SELECT guild_id FROM members WHERE user_id = ?', userId);
  const related = all('SELECT other_id FROM relationships WHERE user_id = ? UNION SELECT user_id FROM relationships WHERE other_id = ?', userId, userId);
  leaveVoice(userId);
  disconnect(userId);
  for (const c of all("SELECT c.id, c.type, c.owner_id FROM channels c JOIN recipients r ON r.channel_id = c.id WHERE r.user_id = ? AND c.type = 'group'", userId)) removeFromGroup(c, userId);
  for (const { guild_id: g } of guilds) removeMember(g, userId);
  const sounds = all('SELECT file FROM sounds WHERE user_id = ?', userId), looks = all('SELECT file FROM looks WHERE user_id = ?', userId);
  tx(() => {
    for (const table of ['sounds', 'looks', 'sessions', 'relationships', 'reactions', 'reads', 'topic_reads', 'poll_voters', 'event_replies', 'silences', 'movers', 'identity_keys', 'key_vaults', 'key_backups', 'device_keys', 'mentions', 'bans']) run(`DELETE FROM ${table} WHERE user_id = ?`, userId);
    run('DELETE FROM relationships WHERE other_id = ?', userId);
    run('DELETE FROM key_signatures WHERE user_id = ? OR signer_id = ?', userId, userId);
    run(`UPDATE users SET username = ?, display_name = 'Deleted account', login_hash = ?, avatar = NULL, bio = '', tags = '[]', custom_status = '', status = 'invisible', standing = 'deleted', rank = '' WHERE id = ?`, `deleted_${userId}`, randomToken(), userId);
  });
  deleteFile(avatar);
  for (const { file } of [...sounds, ...looks]) deleteFile(file);
  if (looks.length) broadcast('looks', {});
  if (sounds.length) broadcast('sounds', {});
  userChanged(userId);
  for (const { other_id: other } of related) syncRelationships(other);
}
export function resetProfile(userId) {
  const { avatar } = get('SELECT avatar FROM users WHERE id = ?', userId), { username, displayName } = names('');
  run("UPDATE users SET username = ?, display_name = ?, avatar = NULL, bio = '', tags = '[]', custom_status = '' WHERE id = ?", username, displayName, userId);
  deleteFile(avatar);
  userChanged(userId);
}

/* ---------- friends and blocks ---------- */

const rel = (a, b) => get('SELECT type FROM relationships WHERE user_id = ? AND other_id = ?', a, b)?.type;
const setRel = (a, b, type) => run('INSERT INTO relationships VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET type = excluded.type', a, b, type);
const clearRel = (a, b) => run('DELETE FROM relationships WHERE user_id = ? AND other_id = ?', a, b);
const sharedDm = (a, b) => get(
  `SELECT c.id FROM channels c JOIN recipients x ON x.channel_id = c.id AND x.user_id = ?
   JOIN recipients y ON y.channel_id = c.id AND y.user_id = ? WHERE c.type = 'dm'`, a, b)?.id;

function befriend(userId, other) {
  if (other === userId) fail(400, "That's you.");
  const mine = rel(userId, other), theirs = rel(other, userId);
  if (mine === 'friend') fail(400, "You're already friends.");
  if (mine === 'blocked') fail(400, 'Unblock them first.');
  if (theirs === 'blocked') fail(403, "They aren't accepting friend requests.");
  tx(() => {
    if (mine === 'incoming') { setRel(userId, other, 'friend'); setRel(other, userId, 'friend'); }
    else { setRel(userId, other, 'outgoing'); setRel(other, userId, 'incoming'); }
  });
  syncRelationships(userId);
  syncRelationships(other);
}
route('POST /api/relationships', ({ userId, body }) => {
  limit(`friend:${userId}`, 20, 60_000);
  const username = str(body.username, 'Username', { min: 1 }).replace(/^@/, '');
  befriend(userId, get('SELECT id FROM users WHERE username = ?', username)?.id ?? fail(404, 'Nobody here has that username.'));
});
route('PUT /api/relationships/:id', ({ userId, params, body }) => {
  const other = params.id;
  if (!get('SELECT 1 FROM users WHERE id = ?', other)) fail(404, 'No such person.');
  if (body.type === 'friend') return befriend(userId, other);
  if (body.type !== 'blocked') fail(400, 'Unknown relationship.');
  if (other === userId) fail(400, "You can't block yourself.");
  tx(() => {
    setRel(userId, other, 'blocked');
    if (rel(other, userId) !== 'blocked') clearRel(other, userId);
  });
  const dm = sharedDm(userId, other);
  if (dm) voiceIn(dm).forEach((v) => leaveVoice(v.userId));
  syncRelationships(userId);
  syncRelationships(other);
});
route('DELETE /api/relationships/:id', ({ userId, params }) => {
  tx(() => {
    if (rel(params.id, userId) !== 'blocked') clearRel(params.id, userId);
    clearRel(userId, params.id);
  });
  syncRelationships(userId);
  syncRelationships(params.id);
});

/* ---------- direct messages ---------- */

const MAX_GROUP = 10;
const isFriend = (a, b) => rel(a, b) === 'friend';

route('POST /api/dms', ({ userId, body }) => {
  const others = idList(body.userIds, 'People', MAX_GROUP - 1).filter((u) => u !== userId);
  if (!others.length) fail(400, 'Choose at least one person.');
  if (others.length === 1 && !body.group) {
    const [other] = others;
    const existing = sharedDm(userId, other);
    if (existing) {
      run('UPDATE recipients SET closed = 0 WHERE channel_id = ? AND user_id = ?', existing, userId);
      toUser(userId, 'dm.sync', view.dm(existing, userId));
      return { id: existing };
    }
    const shareGuild = get('SELECT 1 FROM members a JOIN members b ON b.guild_id = a.guild_id WHERE a.user_id = ? AND b.user_id = ?', userId, other);
    if (!shareGuild && !isFriend(userId, other)) fail(403, 'You need to be friends or share a community to message them.');
    if (!isFriend(userId, other)) needSettled(userId);
  } else if (!others.every((o) => isFriend(userId, o))) fail(403, 'You can only add friends to a group.');
  limit(`dm:${userId}`, 20, 60_000);
  const id = newId();
  const group = others.length > 1 || !!body.group;
  tx(() => {
    run('INSERT INTO channels (id, type, owner_id) VALUES (?, ?, ?)', id, group ? 'group' : 'dm', group ? userId : null);
    // A new one-to-one DM stays hidden from the other person until something is said.
    for (const u of [userId, ...others]) run('INSERT INTO recipients VALUES (?, ?, ?)', id, u, !group && u !== userId);
  });
  syncDm(id);
  return { id };
});

const ownDm = (channelId, userId, group) => {
  const c = view.channelRow(channelId);
  if (!c || c.guild_id || !view.dm(c.id, userId).perms || (group && c.type !== 'group')) fail(404, 'No such conversation.');
  return c;
};
route('PUT /api/dms/:c/recipients/:u', ({ userId, params }) => {
  const c = ownDm(params.c, userId, true);
  if (!isFriend(userId, params.u)) fail(403, 'You can only add friends to a group.');
  if (get('SELECT COUNT(*) AS n FROM recipients WHERE channel_id = ?', c.id).n >= MAX_GROUP) fail(400, `Groups can have at most ${MAX_GROUP} people.`);
  run('INSERT OR IGNORE INTO recipients VALUES (?, ?, 0)', c.id, params.u);
  syncDm(c.id);
});
function removeFromGroup(c, target) {
  if (voiceIn(c.id).some((v) => v.userId === target)) leaveVoice(target);
  run('DELETE FROM recipients WHERE channel_id = ? AND user_id = ?', c.id, target);
  const left = all('SELECT user_id FROM recipients WHERE channel_id = ? ORDER BY rowid', c.id);
  if (!left.length) run('DELETE FROM channels WHERE id = ?', c.id);
  else if (c.owner_id === target) run('UPDATE channels SET owner_id = ? WHERE id = ?', left[0].user_id, c.id);
  toUsers([target], 'dm.remove', { id: c.id });
  syncDm(c.id);
}
route('DELETE /api/dms/:c/recipients/:u', ({ userId, params }) => {
  const c = ownDm(params.c, userId, true);
  if (c.owner_id !== userId) fail(403, 'Only the group owner can remove people.');
  if (params.u === userId) fail(400, 'Leave the group instead.');
  if (get('SELECT 1 FROM recipients WHERE channel_id = ? AND user_id = ?', c.id, params.u)) removeFromGroup(c, params.u);
});
/** Leave a group, or hide a one-to-one DM until the next message. */
route('DELETE /api/dms/:c', ({ userId, params }) => {
  const c = ownDm(params.c, userId);
  if (c.type === 'group') return removeFromGroup(c, userId);
  run('UPDATE recipients SET closed = 1 WHERE channel_id = ? AND user_id = ?', c.id, userId);
  toUser(userId, 'dm.remove', { id: c.id });
});
