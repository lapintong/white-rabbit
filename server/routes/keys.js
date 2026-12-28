// Passes encryption keys between devices, in the formats the Matrix crypto library speaks.
// The server stores public keys and sealed data only. It never sees a private key or a readable message.
import { all, get, randomToken, run, tx } from '../db.js';
import { deviceOf, endOtherSessions, needLogin } from '../auth.js';
import { audience, deliver, devicesChanged, disconnect } from '../gateway.js';
import { fail, limit, route } from '../http.js';

const DOMAIN = ':wr';
const full = (id) => `@${id}${DOMAIN}`;
const bare = (id) => (typeof id === 'string' && /^@\d{16}:wr$/.test(id) ? id.slice(1, -DOMAIN.length) : null);
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const object = (v, what) => (isObject(v) ? v : fail(400, `Bad ${what}.`));
const small = (v, max = 4096) => { const s = JSON.stringify(v); return s.length <= max ? s : fail(413, 'Key data is too large.'); };
/** Keys are only handed out between people who share a server, a conversation or a friendship. */
const reachable = (userId) => new Set(audience(userId));

const counts = (deviceId) => ({ one_time_key_counts: { signed_curve25519: get('SELECT COUNT(*) AS n FROM one_time_keys WHERE device_id = ? AND fallback = 0', deviceId).n } });

route('POST /api/keys/upload', ({ userId, token, body }) => {
  const deviceId = deviceOf(token);
  let changed = false;
  tx(() => {
    if (body.device_keys) {
      const k = object(body.device_keys, 'device keys');
      if (k.user_id !== full(userId) || k.device_id !== deviceId || !isObject(k.keys)) fail(403, 'These keys belong to another device.');
      const old = get('SELECT json FROM device_keys WHERE device_id = ?', deviceId);
      if (old && small(JSON.parse(old.json).keys) !== small(k.keys)) fail(409, "A device can't change its keys. Sign in again.");
      run('INSERT OR REPLACE INTO device_keys VALUES (?, ?, ?)', deviceId, userId, small(k));
      changed = true;
    }
    for (const [list, fallback] of [[body.one_time_keys, 0], [body.fallback_keys, 1]]) {
      if (!list) continue;
      const entries = Object.entries(object(list, 'keys'));
      if (entries.length > 200) fail(413, 'Too many keys.');
      if (fallback && entries.length) run('DELETE FROM one_time_keys WHERE device_id = ? AND fallback = 1', deviceId);
      for (const [id, key] of entries) run('INSERT OR IGNORE INTO one_time_keys (device_id, key_id, json, fallback) VALUES (?, ?, ?, ?)', deviceId, id.slice(0, 100), small(key), fallback);
    }
  });
  if (changed) devicesChanged(userId);
  return counts(deviceId);
});

function withSignatures(json, ownerId, target, viewerId) {
  const key = JSON.parse(json);
  // Your own signatures on other people's keys are yours alone to see.
  for (const s of all('SELECT signer_id, key_id, signature FROM key_signatures WHERE user_id = ? AND target = ? AND signer_id IN (?, ?)', ownerId, target, ownerId, viewerId)) {
    ((key.signatures ??= {})[full(s.signer_id)] ??= {})[s.key_id] = s.signature;
  }
  return key;
}
const masterId = (key) => Object.values(key.keys)[0];

route('POST /api/keys/query', ({ userId, body }) => {
  const out = { device_keys: {}, master_keys: {}, self_signing_keys: {}, user_signing_keys: {}, failures: {} };
  const known = reachable(userId);
  for (const id of Object.keys(object(body.device_keys, 'query')).slice(0, 5000)) {
    const u = bare(id);
    if (!u || !known.has(u)) continue;
    out.device_keys[id] = Object.fromEntries(all('SELECT device_id, json FROM device_keys WHERE user_id = ?', u)
      .map((d) => [d.device_id, withSignatures(d.json, u, d.device_id, userId)]));
    for (const { usage, json } of all('SELECT usage, json FROM identity_keys WHERE user_id = ?', u)) {
      if (usage === 'user_signing' && u !== userId) continue;
      out[`${usage}_keys`][id] = withSignatures(json, u, masterId(JSON.parse(json)), userId);
    }
  }
  return out;
});

route('POST /api/keys/claim', ({ userId, body }) => {
  limit(`claim:${userId}`, 200, 60_000);
  const known = reachable(userId), out = {};
  tx(() => {
    for (const [id, devices] of Object.entries(object(body.one_time_keys, 'claim'))) {
      const u = bare(id);
      if (!u || !known.has(u)) continue;
      for (const deviceId of Object.keys(object(devices, 'claim'))) {
        if (!get('SELECT 1 FROM device_keys WHERE device_id = ? AND user_id = ?', deviceId, u)) continue;
        const key = get('SELECT key_id, json, fallback FROM one_time_keys WHERE device_id = ? ORDER BY fallback, rowid LIMIT 1', deviceId);
        if (!key) continue;
        if (key.fallback) run('UPDATE one_time_keys SET used = 1 WHERE device_id = ? AND key_id = ?', deviceId, key.key_id);
        else run('DELETE FROM one_time_keys WHERE device_id = ? AND key_id = ?', deviceId, key.key_id);
        (out[id] ??= {})[deviceId] = { [key.key_id]: JSON.parse(key.json) };
      }
    }
  });
  return { one_time_keys: out, failures: {} };
});

/** Publish the keys that vouch for a person's devices. It needs the login secret, so a stolen session can't. */
route('POST /api/keys/identity', ({ userId, token, body }) => {
  needLogin(userId, body.login);
  if (get("SELECT 1 FROM identity_keys WHERE user_id = ?", userId)) { // the old keys may be in someone else's hands
    endOtherSessions(userId, token);
    disconnect(userId, { exceptToken: token });
  }
  tx(() => {
    run('DELETE FROM key_signatures WHERE user_id = ? OR signer_id = ?', userId, userId);
    for (const usage of ['master', 'self_signing', 'user_signing']) {
      const key = object(body.keys?.[`${usage}_key`], 'identity');
      if (key.user_id !== full(userId) || !isObject(key.keys)) fail(400, 'Bad identity.');
      run('INSERT OR REPLACE INTO identity_keys VALUES (?, ?, ?)', userId, usage, small(key));
    }
  });
  devicesChanged(userId);
});

route('POST /api/keys/signatures', ({ userId, body }) => {
  const known = reachable(userId), touched = new Set();
  tx(() => {
    for (const [id, targets] of Object.entries(body)) {
      const u = bare(id);
      if (!u || !known.has(u)) continue;
      for (const [target, signed] of Object.entries(object(targets, 'signatures')).slice(0, 50)) {
        for (const [keyId, signature] of Object.entries(signed?.signatures?.[full(userId)] ?? {}).slice(0, 10)) {
          if (typeof signature !== 'string') fail(400, 'Bad signatures.');
          run('INSERT OR REPLACE INTO key_signatures VALUES (?, ?, ?, ?, ?)', userId, u, target.slice(0, 100), keyId.slice(0, 100), signature.slice(0, 200));
          touched.add(u);
        }
      }
    }
  });
  if (touched.has(userId)) devicesChanged(userId);
  return { failures: {} };
});

route('POST /api/keys/send', ({ userId, body }) => {
  limit(`todevice:${userId}`, 300, 60_000);
  if (body.type !== 'm.room.encrypted') return {}; // everything else would be readable here
  const known = reachable(userId), devices = new Set();
  tx(() => {
    for (const [id, list] of Object.entries(object(body.messages, 'messages'))) {
      const u = bare(id);
      if (!u || !known.has(u)) continue;
      for (const [deviceId, content] of Object.entries(object(list, 'messages'))) {
        if (!get('SELECT 1 FROM device_keys WHERE device_id = ? AND user_id = ?', deviceId, u)) continue;
        run('INSERT INTO to_device (device_id, json) VALUES (?, ?)', deviceId, small({ type: body.type, sender: full(userId), content }, 65536));
        devices.add(deviceId);
      }
    }
  });
  devices.forEach(deliver);
}, { max: 8 * 1048576 });

/* ---------- vault and backup: sealed with keys that only the person has ---------- */

route('GET /api/keys/vault', ({ userId }) => {
  const v = get('SELECT sealed, version FROM key_vaults WHERE user_id = ?', userId) ?? fail(404, 'No keys are stored yet.');
  return { ...v };
});
/** Called before publishing a new identity. It clears old backups, which the new key can't open. */
route('PUT /api/keys/vault', ({ userId, body }) => {
  if (typeof body.sealed !== 'string' || body.sealed.length > 8192) fail(400, 'Bad key data.');
  needLogin(userId, body.login);
  const version = randomToken(9);
  tx(() => {
    run('DELETE FROM key_backups WHERE user_id = ?', userId);
    run('INSERT OR REPLACE INTO key_vaults VALUES (?, ?, ?)', userId, body.sealed, version);
  });
  return { version };
});

const backupState = (userId) => {
  const { n, s } = get('SELECT COUNT(*) AS n, COALESCE(SUM(first_index), 0) AS s FROM key_backups WHERE user_id = ?', userId);
  return { count: n, etag: `${n}-${s}` };
};
route('PUT /api/keys/backup', ({ userId, body, query }) => {
  if (get('SELECT version FROM key_vaults WHERE user_id = ?', userId)?.version !== query.get('version')) fail(409, 'This backup was replaced.');
  tx(() => {
    for (const [room, { sessions }] of Object.entries(object(body.rooms, 'backup'))) {
      for (const [session, data] of Object.entries(object(sessions, 'backup'))) {
        // Keep whichever copy opens the most history.
        run(`INSERT INTO key_backups VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET first_index = excluded.first_index, json = excluded.json
             WHERE excluded.first_index < first_index`, userId, room.slice(0, 60), session.slice(0, 100), Number(data.first_message_index) || 0, small(data, 8192));
      }
    }
  });
  return backupState(userId);
}, { max: 8 * 1048576 });
route('GET /api/keys/backup', ({ userId, query }) => all(
  'SELECT rowid AS at, room_id AS room, session_id AS session, json FROM key_backups WHERE user_id = ? AND rowid > ? ORDER BY rowid LIMIT 500', userId, Number(query.get('after')) || 0,
).map((r) => ({ ...r, json: JSON.parse(r.json) })));
