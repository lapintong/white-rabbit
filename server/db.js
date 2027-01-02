import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.join(config.dataDir, 'files'), { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, 'white-rabbit.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -32000;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
  login_hash TEXT NOT NULL UNIQUE, avatar TEXT, bio TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'online', custom_status TEXT NOT NULL DEFAULT '',
  -- standing: pending, active, banned or deleted. rank: '', moderator, admin or superadmin.
  standing TEXT NOT NULL DEFAULT 'active', rank TEXT NOT NULL DEFAULT '', trusted INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0,
  invited_by TEXT, invite_guild TEXT, approved_by TEXT, approved_at INTEGER, banned_by TEXT, ban_reason TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS staff_log (
  id TEXT PRIMARY KEY, by_id TEXT NOT NULL, action TEXT NOT NULL, target_id TEXT, detail TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL, target_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
  reason TEXT NOT NULL, created INTEGER NOT NULL, handled_by TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, device_id TEXT NOT NULL UNIQUE,
  last_used INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS guilds (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, owner_id TEXT NOT NULL REFERENCES users
);
CREATE TABLE IF NOT EXISTS members (
  guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  nick TEXT, joined INTEGER NOT NULL, timeout_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS members_user ON members (user_id);
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '', perms INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0,
  hoist INTEGER NOT NULL DEFAULT 0, mentionable INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS roles_guild ON roles (guild_id);
CREATE TABLE IF NOT EXISTS member_roles (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles ON DELETE CASCADE,
  PRIMARY KEY (guild_id, user_id, role_id),
  FOREIGN KEY (guild_id, user_id) REFERENCES members ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS member_roles_role ON member_roles (role_id);
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY, guild_id TEXT REFERENCES guilds ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('text','voice','category','thread','dm','group','forum','watch','separator','calendar')),
  name TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT '',
  parent_id TEXT REFERENCES channels ON DELETE SET NULL, position INTEGER NOT NULL DEFAULT 0,
  slowmode INTEGER NOT NULL DEFAULT 0, open_history INTEGER NOT NULL DEFAULT 0, owner_id TEXT, source_message_id TEXT
);
CREATE INDEX IF NOT EXISTS channels_guild ON channels (guild_id);
CREATE INDEX IF NOT EXISTS channels_parent ON channels (parent_id);
CREATE INDEX IF NOT EXISTS channels_source ON channels (source_message_id);
CREATE TABLE IF NOT EXISTS overwrites (
  channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE, role_id TEXT NOT NULL REFERENCES roles ON DELETE CASCADE,
  allow INTEGER NOT NULL, deny INTEGER NOT NULL, PRIMARY KEY (channel_id, role_id)
);
CREATE TABLE IF NOT EXISTS recipients (
  channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  closed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX IF NOT EXISTS recipients_user ON recipients (user_id);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users, type TEXT NOT NULL DEFAULT 'default', content TEXT NOT NULL,
  reply_to TEXT, created INTEGER NOT NULL, edited INTEGER, pinned INTEGER NOT NULL DEFAULT 0, everyone INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS messages_channel ON messages (channel_id, id);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  width INTEGER, height INTEGER, created INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  message_id TEXT REFERENCES messages (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS files_message ON files (message_id);
CREATE TABLE IF NOT EXISTS reactions (
  message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  emoji TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (message_id, emoji, user_id)
);
CREATE TABLE IF NOT EXISTS mentions (
  user_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, channel_id, message_id)
);
CREATE INDEX IF NOT EXISTS mentions_message ON mentions (message_id);
CREATE TABLE IF NOT EXISTS reads (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE,
  last_read TEXT NOT NULL, PRIMARY KEY (user_id, channel_id)
);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, creator_id TEXT NOT NULL,
  expires INTEGER NOT NULL DEFAULT 0, max_uses INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bans (
  guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '', PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS relationships (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, other_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('friend','incoming','outgoing','blocked')), PRIMARY KEY (user_id, other_id)
);
CREATE TABLE IF NOT EXISTS emojis (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sounds (
  id TEXT PRIMARY KEY, file TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, name TEXT NOT NULL, emoji TEXT NOT NULL
);
-- Templates for the look of the app, each with the file of its picture above the channels, if that came along, and the part of it that is seen.
CREATE TABLE IF NOT EXISTS looks (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, look TEXT NOT NULL, file TEXT, at TEXT NOT NULL DEFAULT 'null'
);
-- End-to-end encryption. Everything here is either public keys or sealed with keys the server never has.
CREATE TABLE IF NOT EXISTS device_keys (
  device_id TEXT PRIMARY KEY REFERENCES sessions (device_id) ON DELETE CASCADE, user_id TEXT NOT NULL, json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS device_keys_user ON device_keys (user_id);
CREATE TABLE IF NOT EXISTS one_time_keys (
  device_id TEXT NOT NULL REFERENCES sessions (device_id) ON DELETE CASCADE, key_id TEXT NOT NULL, json TEXT NOT NULL,
  fallback INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (device_id, key_id)
);
CREATE TABLE IF NOT EXISTS identity_keys (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, usage TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (user_id, usage)
);
CREATE TABLE IF NOT EXISTS key_signatures (
  signer_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  target TEXT NOT NULL, key_id TEXT NOT NULL, signature TEXT NOT NULL, PRIMARY KEY (signer_id, user_id, target, key_id)
);
CREATE TABLE IF NOT EXISTS to_device (
  id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL REFERENCES sessions (device_id) ON DELETE CASCADE, json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS to_device_device ON to_device (device_id, id);
CREATE TABLE IF NOT EXISTS key_vaults (
  user_id TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE, sealed TEXT NOT NULL, version TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS key_backups (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, room_id TEXT NOT NULL, session_id TEXT NOT NULL,
  first_index INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (user_id, room_id, session_id)
);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, user_id TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_guild ON audit (guild_id, id);
`);

/* Data from older versions: before 0.8.0 there were no forums and messages had no topic, before 0.9.1 there were no
   separators, before 1.0.0 there were no calendars. */
const channelsTable = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'channels'").get().sql;
if (!channelsTable.includes("'calendar'")) {
  db.exec('PRAGMA foreign_keys = OFF'); // the table is replaced by one that holds the same rows
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(channelsTable.replace(/^CREATE TABLE (IF NOT EXISTS )?"?channels"?/i, 'CREATE TABLE channels_new').replace(/CHECK \(type IN \([^)]*\)\)/, "CHECK (type IN ('text','voice','category','thread','dm','group','forum','watch','separator','calendar'))"));
    db.exec('INSERT INTO channels_new SELECT * FROM channels; DROP TABLE channels; ALTER TABLE channels_new RENAME TO channels;');
    db.exec('CREATE INDEX channels_guild ON channels (guild_id); CREATE INDEX channels_parent ON channels (parent_id); CREATE INDEX channels_source ON channels (source_message_id);');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  db.exec('PRAGMA foreign_keys = ON');
}
if (!db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'topic_id'").get()) db.exec('ALTER TABLE messages ADD COLUMN topic_id TEXT REFERENCES messages (id) ON DELETE CASCADE');
db.exec(`
CREATE INDEX IF NOT EXISTS messages_topic ON messages (topic_id, id) WHERE topic_id IS NOT NULL;
-- A forum is a channel. Its boards have readable names, like channels. A topic is its first post, and the title is sealed inside that.
CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0, staff_only INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS boards_channel ON boards (channel_id);
CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE, channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES boards, pinned INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, last_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS topics_board ON topics (board_id, pinned, last_id);
-- How far someone has read. An empty topic stands for the whole forum.
CREATE TABLE IF NOT EXISTS topic_reads (
  user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE,
  topic_id TEXT NOT NULL, last_read TEXT NOT NULL, PRIMARY KEY (user_id, channel_id, topic_id)
);
-- What admins chose for a forum: its banner, and as JSON the names of its levels and the style of its titles.
CREATE TABLE IF NOT EXISTS forums (
  channel_id TEXT PRIMARY KEY REFERENCES channels ON DELETE CASCADE, banner TEXT, setup TEXT NOT NULL DEFAULT '{}'
);
-- Polls. The question and the answers are sealed inside the message, so an answer is only a random code here. Who has voted and what was
-- voted for are kept apart on purpose, without times, and in an order that says nothing: nothing in here connects a person with an answer.
-- Only the device that voted knows the receipt of its ballot. With it, that device can change its vote.
CREATE TABLE IF NOT EXISTS polls (
  message_id TEXT PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE, options TEXT NOT NULL, multiple INTEGER NOT NULL, ends INTEGER
);
CREATE TABLE IF NOT EXISTS poll_voters (
  message_id TEXT NOT NULL REFERENCES polls ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, PRIMARY KEY (message_id, user_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ballots (
  message_id TEXT NOT NULL REFERENCES polls ON DELETE CASCADE, receipt_hash TEXT NOT NULL, choices TEXT NOT NULL, PRIMARY KEY (message_id, receipt_hash)
) WITHOUT ROWID;
`);
// Since 0.9.0 boards can stand inside each other. The ones from before stay where they are, at the top, with their topics.
if (!db.prepare("SELECT 1 FROM pragma_table_info('boards') WHERE name = 'parent_id'").get()) {
  db.exec(`BEGIN IMMEDIATE; ALTER TABLE boards ADD COLUMN parent_id TEXT REFERENCES boards; ALTER TABLE boards ADD COLUMN holds_topics INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE boards ADD COLUMN style TEXT NOT NULL DEFAULT ''; COMMIT;`);
}
db.exec('CREATE INDEX IF NOT EXISTS boards_parent ON boards (parent_id)');
if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'tags'").get()) db.exec("ALTER TABLE users ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
db.exec(`
-- Who may not speak or not write in a community, and until when. It stays when someone leaves, so that coming back doesn't lift it.
-- By whom a SuperAdmin lets themselves be moved between the voice channels of a community: lists of role and account ids. Nobody, without a row.
CREATE TABLE IF NOT EXISTS movers (
  guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, roles TEXT NOT NULL, users TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS silences (
  guild_id TEXT NOT NULL REFERENCES guilds ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  voice_until INTEGER NOT NULL DEFAULT 0, text_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id)
);
-- Calendars. An event is a message, and everything about it is sealed inside: its title, its time, its place and who is invited.
-- An answer is sealed as well. The server only knows who has answered, not what.
CREATE TABLE IF NOT EXISTS event_replies (
  message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
  sealed TEXT NOT NULL, PRIMARY KEY (message_id, user_id)
) WITHOUT ROWID;
`);
// Ids are time-ordered and padded, so comparing them as strings compares them by age.
const EPOCH = Date.UTC(2024, 0, 1);
let last = 0;
export function newId() {
  // 'roles' is in the list because moving to 1.1 makes some.
  last ||= Math.max(...['messages', 'users', 'staff_log', 'audit', 'reports', 'sounds', 'looks', 'roles'].map((t) => Number(db.prepare(`SELECT MAX(id) AS m FROM ${t}`).get().m ?? 0)));
  last = Math.max(last + 1, (Date.now() - EPOCH) * 4096);
  return String(last).padStart(16, '0');
}

/** What the two roles may do that moving to 1.1 made out of the ranks of the server. */
const MODERATOR = 1024 | 32768 | 65536 | 131072, ADMIN = MODERATOR | 16 | 2048 | 16384 | 524288;
// Since 1.1 communities stand apart from the server that hosts them: with limits set by the SuperAdmin and lower ones of their own, an
// AFK channel, permissions for single people, and ranks of the server that no longer count inside them.
if (!db.prepare("SELECT 1 FROM pragma_table_info('guilds') WHERE name = 'limits'").get()) {
  db.exec(`BEGIN IMMEDIATE;
    ALTER TABLE guilds ADD COLUMN limits TEXT NOT NULL DEFAULT '{}'; ALTER TABLE guilds ADD COLUMN own_limits TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE guilds ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0; ALTER TABLE guilds ADD COLUMN forum_rules TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE guilds ADD COLUMN afk_channel TEXT REFERENCES channels ON DELETE SET NULL; ALTER TABLE guilds ADD COLUMN afk_minutes INTEGER NOT NULL DEFAULT 15;
    ALTER TABLE members ADD COLUMN allow INTEGER NOT NULL DEFAULT 0; ALTER TABLE members ADD COLUMN visiting INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN may_create INTEGER NOT NULL DEFAULT 0;`);
  // The server's staff keeps what it could do in the communities it is in, as an ordinary role that each community can change or delete.
  for (const [ranks, name, perms] of [["'moderator'", 'Moderator', MODERATOR], ["'admin','superadmin'", 'Admin', ADMIN]]) {
    for (const { id } of db.prepare(`SELECT DISTINCT g.id FROM guilds g JOIN members m ON m.guild_id = g.id AND m.user_id != g.owner_id JOIN users u ON u.id = m.user_id WHERE u.rank IN (${ranks})`).all()) {
      const role = newId();
      db.prepare('INSERT INTO roles (id, guild_id, name, perms, position) SELECT ?1, ?2, ?3, ?4, MAX(position) + 1 FROM roles WHERE guild_id = ?2').run(role, id, name, perms);
      db.prepare(`INSERT INTO member_roles SELECT m.guild_id, m.user_id, ? FROM members m JOIN guilds g ON g.id = m.guild_id AND m.user_id != g.owner_id JOIN users u ON u.id = m.user_id WHERE m.guild_id = ? AND u.rank IN (${ranks})`).run(role, id);
    }
  }
  // The same for the rules of forums, which were the SuperAdmin's.
  const old = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'settings'").get()?.value ?? '{}').forum;
  if (old) {
    for (const { id } of db.prepare('SELECT id FROM guilds').all()) {
      const own = Object.fromEntries(Object.entries(old.own).filter(([c]) => db.prepare('SELECT 1 FROM channels WHERE id = ? AND guild_id = ?').get(c, id)));
      db.prepare('UPDATE guilds SET forum_rules = ? WHERE id = ?').run(JSON.stringify({ all: old.all, own }), id);
    }
  }
  db.exec('COMMIT');
}
// Those two roles stand beside the ones that a community already had. Since 1.1.1 its admins are asked what should become of them.
if (!db.prepare("SELECT 1 FROM pragma_table_info('guilds') WHERE name = 'copied_roles'").get()) {
  db.exec("ALTER TABLE guilds ADD COLUMN copied_roles TEXT NOT NULL DEFAULT '[]'");
  for (const { g, ids } of db.prepare('SELECT guild_id AS g, json_group_array(id) AS ids FROM roles WHERE (name = ? AND perms = ?) OR (name = ? AND perms = ?) GROUP BY guild_id').all('Moderator', MODERATOR, 'Admin', ADMIN)) db.prepare('UPDATE guilds SET copied_roles = ? WHERE id = ?').run(ids, g);
}
// Since 1.1.2 they stay marked after the question was answered with "keep". 1.1.1 forgot them then, so they are looked up once more.
if (!db.prepare("SELECT 1 FROM pragma_table_info('guilds') WHERE name = 'copied_decided'").get()) {
  db.exec('BEGIN IMMEDIATE; ALTER TABLE guilds ADD COLUMN copied_decided INTEGER NOT NULL DEFAULT 0');
  for (const { g, ids } of db.prepare("SELECT guild_id AS g, json_group_array(r.id) AS ids FROM roles r JOIN guilds g ON g.id = r.guild_id WHERE g.copied_roles = '[]' AND ((r.name = ? AND r.perms = ?) OR (r.name = ? AND r.perms = ?)) GROUP BY guild_id").all('Moderator', MODERATOR, 'Admin', ADMIN)) db.prepare('UPDATE guilds SET copied_roles = ?, copied_decided = 1 WHERE id = ?').run(ids, g);
  db.exec('COMMIT');
}
// The picture above the channels, and the part of it that is seen.
if (!db.prepare("SELECT 1 FROM pragma_table_info('guilds') WHERE name = 'banner'").get()) db.exec("BEGIN IMMEDIATE; ALTER TABLE guilds ADD COLUMN banner TEXT; ALTER TABLE guilds ADD COLUMN banner_at TEXT NOT NULL DEFAULT 'null'; COMMIT");
db.exec(`
-- Links with which the SuperAdmin lets one person create communities.
CREATE TABLE IF NOT EXISTS creation_invites (
  code TEXT PRIMARY KEY, creator_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, communities INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', expires INTEGER NOT NULL DEFAULT 0
);
-- What someone has to hear even if they were offline, until they have read it.
CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, kind TEXT NOT NULL, community TEXT NOT NULL, by_name TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS notices_user ON notices (user_id);
`);

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    cache.set(sql, (s = db.prepare(sql)));
    s.access = ACCESS.test(sql);
    s.adds = /^\s*INSERT( OR IGNORE)? INTO (users|members|recipients)\b/i.test(sql);
  }
  return s;
}
// Who may see what is asked for every message and rarely changes, so perms.js remembers the answers until one of these
// statements runs. Deleting a user, server or channel also deletes rows in the other tables.
const TABLES = '(guilds|silences|members|roles|member_roles|channels|overwrites|recipients)';
const ACCESS = new RegExp(`^\\s*((INSERT( OR \\w+)?|REPLACE) INTO|DELETE FROM) (users|${TABLES.slice(1)}\\b|^\\s*UPDATE ${TABLES}\\b|^\\s*UPDATE users SET\\b.*\\brank\\b`, 'is');
const forget = new Set();
export const onAccessChange = (fn) => forget.add(fn);
/** `added` means that somebody new came in, which changes nothing for anyone else. */
const accessChanged = (added = false) => { for (const fn of forget) fn(added); };
const bind = (args) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a));

export const get = (sql, ...args) => stmt(sql).get(...bind(args));
export const all = (sql, ...args) => stmt(sql).all(...bind(args));
export function run(sql, ...args) {
  const s = stmt(sql), result = s.run(...bind(args));
  if (s.access) accessChanged(s.adds);
  return result;
}

/** Run fn in one transaction. fn must be synchronous. */
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    accessChanged();
    throw e;
  }
}

export const closeDb = () => db.close();

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const filePath = (id) => path.join(config.dataDir, 'files', id);
