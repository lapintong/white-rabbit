// How large a community may get. The SuperAdmin sets the most, and whoever manages the community can only go lower.
import { all, get } from './db.js';
import { fail, int } from './http.js';
import { settings } from './settings.js';

const MB = 1048576, NAMES = { members: 'Members', storageMb: 'Storage', fileMb: 'File size', height: 'Streaming resolution', fps: 'Streaming frames' };
const HEIGHTS = [720, 1080, 1440, 2160], RATES = [15, 30, 60];
const MOST = { members: 1_000_000, storageMb: 100_000_000, fileMb: 100_000 };

/** Only what is set is kept. null, or leaving it out, means no limit of its own. */
export function cleanLimits(v, most = {}) {
  const out = {};
  for (const [key, name] of Object.entries(NAMES)) {
    const n = v?.[key];
    if (n === undefined || n === null || n === 0) continue;
    if (key === 'height' ? !HEIGHTS.includes(n) : key === 'fps' && !RATES.includes(n)) fail(400, `Unknown choice for ${name}.`);
    out[key] = key in MOST ? int(n, name, 1, MOST[key]) : n;
    if (most[key] && out[key] > most[key]) fail(400, "That is more than the server's SuperAdmin allows for this community.");
  }
  return out;
}
/** `most` is the SuperAdmin's, `own` the community's, and `limits` what counts. */
export function limitsOf(guildId) {
  const g = get('SELECT limits, own_limits FROM guilds WHERE id = ?', guildId), most = JSON.parse(g.limits), own = JSON.parse(g.own_limits);
  const limits = {};
  for (const key of Object.keys(NAMES)) { const set = [most[key], own[key]].filter(Boolean); if (set.length) limits[key] = Math.min(...set); }
  return { most, own, limits };
}
export const memberCount = (guildId) => get('SELECT COUNT(*) AS n FROM members WHERE guild_id = ?', guildId).n;
/** The bytes of everything that was sent or added in a community. */
export const storageOf = (guildId) => get(`SELECT
  (SELECT COALESCE(SUM(f.size), 0) FROM channels c JOIN messages m ON m.channel_id = c.id JOIN files f ON f.message_id = m.id WHERE c.guild_id = ?1)
  + (SELECT COALESCE(SUM(size), 0) FROM files WHERE id IN (SELECT icon FROM guilds WHERE id = ?1 UNION SELECT banner FROM guilds WHERE id = ?1 UNION SELECT id FROM emojis WHERE guild_id = ?1
      UNION SELECT b.banner FROM forums b JOIN channels c ON c.id = b.channel_id WHERE c.guild_id = ?1)) AS n`, guildId).n;

/** Fails when these uploads don't fit in the community any more. */
export function needRoom(guildId, files) {
  if (!guildId || !files.length) return;
  const { limits } = limitsOf(guildId);
  if (!limits.fileMb && !limits.storageMb) return;
  const sizes = all('SELECT size FROM files WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(files)).map((f) => f.size);
  if (limits.fileMb && sizes.some((s) => s > limits.fileMb * MB * 1.002 + MB)) fail(413, `Files can be at most ${limits.fileMb} MB in this community.`); // sealing adds a little
  if (limits.storageMb && storageOf(guildId) + sizes.reduce((a, b) => a + b, 0) > limits.storageMb * MB) fail(413, "This community's storage is full. Whoever manages it can delete files or ask the server's SuperAdmin for more.");
}
export const isFull = (guildId) => { const { members } = limitsOf(guildId).limits; return !!members && memberCount(guildId) >= members; };
export const newLimits = () => JSON.stringify(settings.communityLimits);
