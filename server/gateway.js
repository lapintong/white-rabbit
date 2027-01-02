import { WebSocketServer } from 'ws';
import { all, get, run } from './db.js';
import { P, channelPerms, memberContext, viewers } from './perms.js';
import { config } from './config.js';
import { settings, ownRelay } from './settings.js';
import { closeRelay, openRelay, relayUp } from './relay.js';
import { deviceOf, sessionUser } from './auth.js';
import * as view from './views.js';

const conns = new Map(); // userId -> Set of sockets
const voice = new Map(); // userId -> { channelId, socket, mute, deaf, cam, screen }

/* ---------- sending ---------- */

const send = (ws, t, d) => ws.readyState === 1 && ws.send(JSON.stringify({ t, d }));

export function toUser(userId, t, d) {
  for (const ws of conns.get(userId) ?? []) send(ws, t, d);
}
const AS_TEXT = { binary: false };
/** Each id is there once. */
export function toUsers(ids, t, d) {
  const bytes = Buffer.from(JSON.stringify({ t, d })); // prepared once for everyone
  for (const id of ids) for (const ws of conns.get(id) ?? []) if (ws.readyState === 1) ws.send(bytes, AS_TEXT);
}
export const toChannel = (channel, t, d) => toUsers(viewers(channel), t, d);

/* ---------- presence ---------- */

export function presence(userId, status) {
  const set = conns.get(userId);
  if (!set?.size) return 'offline';
  status ??= get('SELECT status FROM users WHERE id = ?', userId)?.status ?? 'offline';
  if (status === 'invisible') return 'offline';
  if (status === 'online' && [...set].every((ws) => ws.idle)) return 'idle';
  return status;
}

/** Everyone who shares a guild, a DM or a friendship with this user, plus the user. */
export function audience(userId) {
  return all(
    `SELECT b.user_id AS id FROM members a JOIN members b ON b.guild_id = a.guild_id WHERE a.user_id = ?1
     UNION SELECT b.user_id FROM recipients a JOIN recipients b ON b.channel_id = a.channel_id WHERE a.user_id = ?1
     UNION SELECT other_id FROM relationships WHERE user_id = ?1 AND type != 'blocked' UNION SELECT ?1`, userId,
  ).map((r) => r.id);
}
/** Tell everyone who may write to this person that their devices or keys changed. */
export const devicesChanged = (userId) => toUsers(audience(userId), 'keys.changed', { userId });
/** Hand a device its waiting key messages. They stay stored until the device confirms them. */
export function deliver(deviceId) {
  for (const set of conns.values()) for (const ws of set) if (ws.deviceId === deviceId) send(ws, 'to_device', view.toDevice(deviceId));
}
export function userChanged(userId) {
  toUsers(audience(userId), 'user.update', view.user(userId));
  toUser(userId, 'me.update', view.me(userId));
}

/* ---------- snapshots ---------- */

export const voiceIn = (channelId) => [...voice].filter(([, v]) => v.channelId === channelId).map(([userId, v]) => voiceView(userId, v));
function voiceView(userId, v) {
  const ch = view.channelRow(v.channelId);
  const perms = channelPerms(ch, userId), silenced = !!(ch.guild_id && memberContext(ch.guild_id, userId)?.quiet & P.SPEAK);
  return {
    userId, channelId: v.channelId, mute: v.mute, deaf: v.deaf,
    cam: perms & P.VIDEO ? v.cam : null, screen: perms & P.VIDEO ? v.screen : null, canSpeak: !!(perms & P.SPEAK), ...(silenced && { silenced }),
  };
}

/** Structural changes resend the whole guild as each member may see it. That keeps clients from ever holding hidden channels. */
export function syncGuild(guildId) {
  for (const [userId, v] of voice) {
    const ch = view.channelRow(v.channelId);
    if (!ch || (ch.guild_id === guildId && !(channelPerms(ch, userId) & P.CONNECT))) leaveVoice(userId);
  }
  const members = view.members(guildId);
  for (const m of members) if (conns.has(m.user.id)) toUser(m.user.id, 'guild.sync', view.guild(guildId, m.user.id, members));
}
/** Someone came or went. Everyone else only needs to hear that, which matters in servers with many people. */
export function memberJoined(guildId, userId) {
  const members = view.members(guildId), member = members.find((m) => m.user.id === userId);
  for (const m of members) if (m !== member) toUser(m.user.id, 'member.add', { guildId, member });
  toUser(userId, 'guild.sync', view.guild(guildId, userId, members));
}
export const memberLeft = (guildId, userId) => toUsers(all('SELECT user_id FROM members WHERE guild_id = ?', guildId).map((r) => r.user_id), 'member.remove', { guildId, userId });
export function syncDm(channelId) {
  for (const { user_id } of all('SELECT user_id FROM recipients WHERE channel_id = ? AND closed = 0', channelId)) {
    if (conns.has(user_id)) toUser(user_id, 'dm.sync', view.dm(channelId, user_id));
  }
}
export function syncRelationships(userId) {
  toUser(userId, 'relationships', view.relationships(userId));
}

/* ---------- voice ---------- */

export function leaveVoice(userId) {
  const v = voice.get(userId);
  if (!v) return;
  voice.delete(userId);
  closeRelay(v.relay.username);
  send(v.socket, 'voice.left', { channelId: v.channelId });
  const data = { userId, channelId: v.channelId, left: true };
  const ch = view.channelRow(v.channelId);
  if (ch) toChannel(ch, 'voice.state', data);
  else toUsers(conns.keys(), 'voice.state', data);
}

/**
 * Someone moves a person to another voice channel. The person's own app changes the channel, because only it has the keys to the call.
 * An app that doesn't follow is taken out of the old channel.
 */
export const callOf = (userId) => voice.get(userId);
export function moveVoice(userId, channelId, by) {
  const v = voice.get(userId), from = v.channelId;
  send(v.socket, 'voice.move', { from, channelId, by });
  setTimeout(() => { if (voice.get(userId) === v) leaveVoice(userId); }, 8000).unref();
}

const streamId = (x) => (typeof x === 'string' && x.length <= 100 ? x : null);

function joinVoice(ws, d) {
  const ch = view.channelRow(String(d.channelId));
  if (!ch || !['voice', 'dm', 'group'].includes(ch.type) || !(channelPerms(ch, ws.userId) & P.CONNECT)) {
    return send(ws, 'voice.error', { message: "You can't join that channel." });
  }
  if (ch.type === 'dm' && view.dmBlocked(ch.id)) return send(ws, 'voice.error', { message: "You can't call this person." });
  // Never fall back to a direct connection by itself: that would show people's addresses.
  if (settings.hideAddresses && !ownRelay() && !relayUp()) return send(ws, 'voice.error', { message: "Calls don't work right now, because this server's call relay isn't running. Tell whoever runs the server." });
  leaveVoice(ws.userId);
  const starting = !voiceIn(ch.id).length;
  const v = { channelId: ch.id, socket: ws, mute: !!d.mute, deaf: !!d.deaf, cam: null, screen: null, relay: openRelay(ch.id), movable: !!d.movable };
  voice.set(ws.userId, v);
  send(ws, 'voice.joined', { channelId: ch.id, relay: v.relay, peers: voiceIn(ch.id).map((x) => x.userId).filter((u) => u !== ws.userId) });
  toChannel(ch, 'voice.state', voiceView(ws.userId, v));
  if (!ch.guild_id && starting) {
    run('UPDATE recipients SET closed = 0 WHERE channel_id = ?', ch.id);
    syncDm(ch.id);
    toUsers(viewers(ch).filter((u) => u !== ws.userId), 'call.ring', { channelId: ch.id, userId: ws.userId, video: !!d.video });
  }
}

const ops = {
  'to_device.done'(ws, d) {
    if (!Number.isInteger(d.upTo)) return;
    run('DELETE FROM to_device WHERE device_id = ? AND id <= ?', ws.deviceId, d.upTo);
    if (get('SELECT 1 FROM to_device WHERE device_id = ?', ws.deviceId)) deliver(ws.deviceId);
  },
  /** Ask one other person who is online to pass on the keys to a channel's history. Their app decides whether it may. */
  'history.request'(ws, d) {
    const ch = view.channelRow(String(d.channelId));
    if (!ch?.open_history || !(channelPerms(ch, ws.userId) & P.VIEW)) return;
    const helpers = [...conns.keys()].filter((u) => u !== ws.userId && channelPerms(ch, u) & P.VIEW);
    if (helpers.length) toUser(helpers[Math.floor(Math.random() * helpers.length)], 'history.wanted', { channelId: ch.id, userId: ws.userId });
  },
  idle(ws, d) {
    const before = presence(ws.userId);
    ws.idle = !!d.idle;
    if (presence(ws.userId) !== before) userChanged(ws.userId);
  },
  typing(ws, d) {
    const ch = view.channelRow(String(d.channelId));
    if (ch && channelPerms(ch, ws.userId) & P.SEND) toChannel(ch, 'typing', { channelId: ch.id, userId: ws.userId });
  },
  'voice.join': joinVoice,
  'voice.leave'(ws) {
    if (voice.get(ws.userId)?.socket === ws) leaveVoice(ws.userId);
  },
  'voice.update'(ws, d) {
    const v = voice.get(ws.userId);
    if (v?.socket !== ws) return;
    Object.assign(v, { mute: !!d.mute, deaf: !!d.deaf, cam: settings.camera ? streamId(d.cam) : null, screen: settings.screen ? streamId(d.screen) : null });
    toChannel(view.channelRow(v.channelId), 'voice.state', voiceView(ws.userId, v));
  },
  'voice.signal'(ws, d) {
    const from = voice.get(ws.userId), to = voice.get(d.to);
    if (from?.socket === ws && to?.channelId === from.channelId) {
      send(to.socket, 'voice.signal', { from: ws.userId, channelId: from.channelId, sealed: d.sealed });
    }
  },
};

/* ---------- connections ---------- */

function identify(ws, token) {
  const userId = sessionUser(token);
  if (!userId) return ws.close(4001, 'signed out');
  if (get('SELECT standing FROM users WHERE id = ?', userId).standing !== 'active') {
    ws.waiting = userId; // stays connected, so it hears about the answer at once
    return send(ws, 'waiting', { name: settings.name });
  }
  ws.userId = userId;
  ws.token = token;
  ws.deviceId = deviceOf(token);
  const before = presence(userId);
  if (!conns.has(userId)) conns.set(userId, new Set());
  conns.get(userId).add(ws);
  send(ws, 'ready', view.ready(userId, ws.deviceId));
  if (presence(userId) !== before) userChanged(userId);
}

function closed(ws) {
  const set = conns.get(ws.userId);
  if (!set) return;
  const before = presence(ws.userId);
  if (voice.get(ws.userId)?.socket === ws) leaveVoice(ws.userId);
  set.delete(ws);
  if (!set.size) conns.delete(ws.userId);
  if (presence(ws.userId) !== before) userChanged(ws.userId);
}

/** Close a user's sockets, optionally sparing the one session that asked. */
export function disconnect(userId, { onlyToken, exceptToken, code = 4001 } = {}) {
  for (const ws of [...(conns.get(userId) ?? []), ...[...sockets].filter((s) => s.waiting === userId)]) {
    if (onlyToken && ws.token !== onlyToken) continue;
    if (exceptToken && ws.token === exceptToken) continue;
    ws.close(code, code === 4001 ? 'signed out' : 'waiting for approval');
  }
}
/** Someone who was waiting may come in: their app connects again by itself. */
export function admit(userId) { for (const ws of sockets) if (ws.waiting === userId) ws.close(4002, 'approved'); }
export const broadcast = (t, d) => toUsers(conns.keys(), t, d);
export function staffChanged() {
  for (const { id } of all("SELECT id FROM users WHERE rank != ''")) toUser(id, 'staff', view.staffCounts(id));
}

let sockets = new Set();
export function attachGateway(server) {
  const wss = new WebSocketServer({ server, path: '/gateway', maxPayload: 256 * 1024 });
  sockets = wss.clients;
  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.idle = false;
    let budget = 200;
    const refill = setInterval(() => (budget = 200), 5000);
    const deadline = setTimeout(() => ws.userId || ws.waiting || ws.close(4000, 'identify first'), 10_000);
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => {});
    ws.on('close', () => { clearInterval(refill); clearTimeout(deadline); closed(ws); });
    ws.on('message', (raw) => {
      if (ws.readyState !== 1) return;
      if (config.rateLimits && --budget < 0) return ws.close(4008, 'too many messages');
      try {
        const { t, d } = JSON.parse(raw);
        if (!ws.userId) return t === 'identify' ? identify(ws, d?.token) : ws.close(4000, 'identify first');
        if (Object.hasOwn(ops, t)) ops[t](ws, d ?? {});
      } catch (e) {
        if (!(e instanceof SyntaxError)) console.error('gateway:', e);
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 30_000);
  // A timeout or silence that runs out changes what its member may do, so tell clients when it happens.
  let swept = Date.now();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const r of all(`SELECT guild_id FROM members WHERE timeout_until > ?1 AND timeout_until <= ?2 UNION
      SELECT guild_id FROM silences WHERE (voice_until > ?1 AND voice_until <= ?2) OR (text_until > ?1 AND text_until <= ?2)`, swept, now)) syncGuild(r.guild_id);
    swept = now;
  }, 5000);
  return () => { clearInterval(heartbeat); clearInterval(sweep); for (const ws of wss.clients) ws.terminate(); wss.close(); };
}
