// Running the server: approving people, ranks, bans, reports, the audit log and the settings.
import { all, get, newId, randomToken, run, tx } from '../db.js';
import { needLogin } from '../auth.js';
import { claimAbove, claimImage, deleteFile } from '../files.js';
import { FileReply, fail, int, limit, route, str } from '../http.js';
import { admit, broadcast, devicesChanged, disconnect, leaveVoice, staffChanged, syncGuild, toUser, userChanged } from '../gateway.js';
import { LEVEL, levelOf, log, makeOwner, needLevel, needOver, needOwnerCode } from '../ranks.js';
import { changeDomain, changeNetwork, changeSettings, describe, network, ownRelay, publicSettings, changeWebPorts, chooseCertificate, forgetDns, setBanner, setLogo, settings } from '../settings.js';
import { addressReport, changeCaddy, closeRouter, onReach, openFirewall, openRouter, portReport, reach, setReach, testReach } from '../reach.js';
import { P, channelPerms } from '../perms.js';
import { audit, deleteGuild, joinGuild, removeMember, tellAdmins } from './guilds.js';
import { eraseAccount, resetProfile } from './users.js';
import { removeMessage } from './messages.js';
import { cleanLimits, limitsOf, memberCount, storageOf } from '../limits.js';
import * as view from '../views.js';
import { allowUpdates, appDownload, appUpdate, autoUpdateNow, callOffUpdate, forbidUpdates, hurryUpdate, installUpdate, lookForUpdate, mayUpdate, updateReport, versionsChanged } from '../update.js';
import { autostart } from '../reach.js';
import { config, publicAddress } from '../config.js';
import { advise, runCheck } from '../check.js';

const [MODERATOR, ADMIN, SUPERADMIN] = [1, 2, 3];
const person = (id) => { const u = id && get('SELECT id, username, display_name AS displayName FROM users WHERE id = ?', id); return u ? { ...u } : null; };

/* ---------- people asking to join ---------- */

route('GET /api/staff/requests', ({ userId }) => {
  needLevel(userId, MODERATOR);
  return all("SELECT id, created, invited_by, invite_guild, approved_at FROM users WHERE standing = 'pending' ORDER BY created").map((u) => ({
    user: view.user(u.id), created: u.created, invitedBy: person(u.invited_by), server: get('SELECT name FROM guilds WHERE id = ?', u.invite_guild)?.name ?? null,
    returning: !!u.approved_at,
  }));
});
const pending = (id) => get("SELECT * FROM users WHERE id = ? AND standing = 'pending'", id) ?? fail(404, 'This request was already answered.');
route('POST /api/staff/people/:u/approve', ({ userId, params: { u } }) => {
  needLevel(userId, MODERATOR);
  const { invite_guild: g } = pending(u);
  run("UPDATE users SET standing = 'active', approved_by = ?, approved_at = ? WHERE id = ?", userId, Date.now(), u);
  log(userId, 'approved', u);
  if (g) joinGuild(g, u);
  admit(u);
  staffChanged();
});
route('POST /api/staff/people/:u/refuse', ({ userId, params: { u } }) => {
  needLevel(userId, MODERATOR);
  const row = pending(u);
  if (row.approved_at) fail(400, 'They were a member before. Ban them instead.');
  log(userId, 'refused', null, row.username);
  eraseAccount(u);
  staffChanged();
});

/* ---------- everyone ---------- */

/** Who is here, who invited them and who let them in. */
route('GET /api/staff/people', ({ userId }) => {
  needLevel(userId, ADMIN);
  return all(`SELECT u.*, (SELECT COUNT(*) FROM members WHERE user_id = u.id) AS servers, (SELECT COUNT(*) FROM users i WHERE i.invited_by = u.id AND i.standing != 'deleted') AS invited
    FROM users u WHERE standing != 'deleted' ORDER BY u.id`).map((u) => ({
    id: u.id, username: u.username, displayName: u.display_name, avatar: u.avatar, rank: u.rank, standing: u.standing, ...(levelOf(userId) === SUPERADMIN && { mayCreate: u.may_create }), trusted: !!u.trusted, reason: u.ban_reason,
    created: u.created, approvedAt: u.approved_at, invitedBy: person(u.invited_by), approvedBy: person(u.approved_by), servers: u.servers, invited: u.invited,
  }));
});
route('PUT /api/staff/people/:u/rank', ({ userId, params: { u }, body }) => {
  const row = needOver(userId, u, ADMIN), { rank } = body;
  if (!['', 'moderator', 'admin'].includes(rank)) fail(400, 'Unknown rank.');
  if (row.standing !== 'active') fail(400, 'Only active members can have a rank.');
  run('UPDATE users SET rank = ? WHERE id = ?', rank, u);
  log(userId, LEVEL[rank] > LEVEL[row.rank] ? 'promoted' : 'demoted', u, rank ? `to ${rank}` : 'to member');
  userChanged(u);
  staffChanged();
});
route('PUT /api/staff/people/:u/trusted', ({ userId, params: { u }, body }) => {
  needOver(userId, u, MODERATOR);
  run('UPDATE users SET trusted = ? WHERE id = ?', !!body.trusted, u);
  log(userId, body.trusted ? 'trusted' : 'stopped trusting', u);
});
/** For offensive names, pictures and profile texts. */
route('POST /api/staff/people/:u/reset-profile', ({ userId, params: { u } }) => {
  const row = needOver(userId, u, MODERATOR);
  resetProfile(u);
  log(userId, 'reset the profile of', u, `was @${row.username}`);
});

/* ---------- bans ---------- */

route('GET /api/staff/bans', ({ userId }) => {
  needLevel(userId, MODERATOR);
  return all("SELECT id, ban_reason, banned_by FROM users WHERE standing = 'banned' ORDER BY id DESC").map((u) => ({ user: view.user(u.id), reason: u.ban_reason, by: person(u.banned_by) }));
});
/** Ends every session, cancels their invites, and can send the people they invited back for approval. */
route('PUT /api/staff/people/:u/ban', ({ userId, params: { u }, body }) => {
  needOver(userId, u, MODERATOR);
  const reason = str(body.reason ?? '', 'Reason', { max: 300 });
  const guilds = all('SELECT guild_id FROM members WHERE user_id = ?', u).map((m) => m.guild_id);
  const owned = get('SELECT name FROM guilds WHERE owner_id = ?', u);
  const review = body.reviewInvited ? all("SELECT id FROM users WHERE invited_by = ? AND standing = 'active' AND rank = ''", u).map((x) => x.id) : [];
  leaveVoice(u);
  tx(() => {
    run("UPDATE users SET standing = 'banned', ban_reason = ?, banned_by = ?, rank = '' WHERE id = ?", reason, userId, u);
    run('DELETE FROM sessions WHERE user_id = ?', u);
    run('DELETE FROM invites WHERE creator_id = ?', u);
    for (const id of review) run("UPDATE users SET standing = 'pending' WHERE id = ?", id);
  });
  disconnect(u);
  for (const g of guilds) if (get('SELECT owner_id FROM guilds WHERE id = ?', g).owner_id !== u) removeMember(g, u);
  for (const id of review) { leaveVoice(id); disconnect(id, { code: 4003 }); log(userId, 'sent back for approval', id); }
  devicesChanged(u);
  log(userId, 'banned', u, reason);
  staffChanged();
  return { owned: owned?.name ?? null, reviewed: review.length };
});
route('DELETE /api/staff/people/:u/ban', ({ userId, params: { u } }) => {
  needLevel(userId, MODERATOR);
  if (!run("UPDATE users SET standing = 'active', ban_reason = '', banned_by = NULL WHERE id = ? AND standing = 'banned'", u).changes) fail(404, "They aren't banned.");
  log(userId, 'unbanned', u);
});

/* ---------- reports ---------- */

const REASONS = ['spam', 'harassment', 'violence', 'sexual', 'illegal', 'other'];
/** The server can't read messages, so a report only says which one it is. Moderators see it if they can open that channel. */
route('POST /api/reports', ({ userId, body }) => {
  limit(`report:${userId}`, 10, 600_000);
  if (!REASONS.includes(body.reason)) fail(400, 'Choose a reason.');
  const m = get('SELECT * FROM messages WHERE id = ?', String(body.messageId));
  if (!m || !(channelPerms(view.channelRow(m.channel_id), userId) & P.VIEW)) fail(404, 'No such message.');
  if (m.author_id === userId) fail(400, "That's your own message.");
  if (!get('SELECT 1 FROM reports WHERE message_id = ? AND reporter_id = ? AND handled_by IS NULL', m.id, userId)) {
    run('INSERT INTO reports (id, reporter_id, target_id, channel_id, message_id, reason, created) VALUES (?, ?, ?, ?, ?, ?, ?)', newId(), userId, m.author_id, m.channel_id, m.id, body.reason, Date.now());
  }
  staffChanged();
});
const openReport = (id) => get('SELECT * FROM reports WHERE id = ? AND handled_by IS NULL', id) ?? fail(404, 'This report was already handled.');
route('GET /api/staff/reports', ({ userId }) => {
  needLevel(userId, MODERATOR);
  return all('SELECT * FROM reports WHERE handled_by IS NULL ORDER BY id LIMIT 200').map((r) => {
    const c = view.channelRow(r.channel_id), row = get('SELECT * FROM messages WHERE id = ?', r.message_id), visible = !!c && !!(channelPerms(c, userId) & P.VIEW);
    return {
      id: r.id, reason: r.reason, created: r.created, reporter: person(r.reporter_id), target: view.user(r.target_id), deleted: !row,
      where: !c ? 'a deleted channel' : c.guild_id ? `${get('SELECT name FROM guilds WHERE id = ?', c.guild_id).name}, ${visible ? `#${c.name}` : 'a private channel'}` : 'a private conversation',
      message: visible && row ? view.message(row.id) : null,
    };
  });
});
route('POST /api/staff/reports/:r/:action', ({ userId, params: { r, action } }) => {
  needLevel(userId, MODERATOR);
  const report = openReport(r);
  if (!['close', 'delete'].includes(action)) fail(404, 'Not found.');
  if (action === 'delete') {
    if (levelOf(report.target_id) >= levelOf(userId) && report.target_id !== userId) fail(403, 'Their rank is not below yours.');
    if (get('SELECT 1 FROM messages WHERE id = ?', report.message_id)) removeMessage(report.message_id);
    run('UPDATE reports SET handled_by = ? WHERE message_id = ? AND handled_by IS NULL', userId, report.message_id);
  }
  run('UPDATE reports SET handled_by = ? WHERE id = ?', userId, r);
  log(userId, action === 'delete' ? 'deleted a reported message of' : 'closed a report about', report.target_id, report.reason);
  staffChanged();
});

/* ---------- communities ---------- */

// One server hosts many communities, which don't know about each other. The SuperAdmin decides who may create one and how large it may
// get, and sees no more of it than this: its name, who runs it, and how much it uses. No channels, no messages, no list of members.
const community = (id) => get('SELECT * FROM guilds WHERE id = ?', id) ?? fail(404, 'No such community.');
route('GET /api/staff/communities', ({ userId }) => {
  needLevel(userId, SUPERADMIN);
  return {
    communities: all('SELECT * FROM guilds ORDER BY id').map((g) => ({
      id: g.id, name: g.name, icon: g.icon, owner: person(g.owner_id), members: memberCount(g.id), storage: storageOf(g.id), limits: limitsOf(g.id).most, suspended: !!g.suspended,
      joined: get('SELECT visiting FROM members WHERE guild_id = ? AND user_id = ?', g.id, userId)?.visiting ?? null, // null: not in it, 0: as a member, more: with admin rights
    })),
    invites: all('SELECT code, communities, note, expires FROM creation_invites WHERE expires = 0 OR expires > ? ORDER BY rowid', Date.now()).map((i) => ({ ...i })),
  };
});
route('PATCH /api/staff/communities/:g', ({ userId, params: { g }, body }) => {
  needLevel(userId, SUPERADMIN);
  const c = community(g);
  if (body.limits !== undefined) {
    const limits = cleanLimits(body.limits);
    run('UPDATE guilds SET limits = ? WHERE id = ?', JSON.stringify(limits), g);
    log(userId, 'set the limits of the community', null, c.name);
    audit(g, userId, 'set the limits of this community, as the SuperAdmin');
  }
  if (body.suspended !== undefined && !!body.suspended !== !!c.suspended) {
    if (body.suspended) tellAdmins(g, 'suspended', userId); // while the server still knows them as admins
    run('UPDATE guilds SET suspended = ? WHERE id = ?', body.suspended === true, g);
    if (!body.suspended) tellAdmins(g, 'reopened', userId);
    log(userId, body.suspended ? 'suspended the community' : 'reopened the community', null, c.name);
    audit(g, userId, body.suspended ? 'suspended this community, as the SuperAdmin' : 'reopened this community, as the SuperAdmin');
  }
  syncGuild(g);
});
route('DELETE /api/staff/communities/:g', ({ userId, params: { g }, body }) => {
  needLevel(userId, SUPERADMIN);
  const c = community(g);
  if (body?.name !== c.name) fail(400, 'Type the name of the community to delete it.');
  tellAdmins(g, 'deleted', userId);
  deleteGuild(g);
  log(userId, 'deleted the community', null, c.name);
});
/** Only while the switch for it is on. Whoever runs the community hears about it each time. */
route('POST /api/staff/communities/:g/join', ({ userId, params: { g } }) => {
  needLevel(userId, SUPERADMIN);
  const c = community(g);
  if (!settings.visits) fail(403, 'Turn on “Let me join any community” first.');
  const inside = get('SELECT visiting FROM members WHERE guild_id = ? AND user_id = ?', g, userId);
  if (inside?.visiting || c.owner_id === userId) return { id: g };
  if (inside) run('UPDATE members SET visiting = 2 WHERE guild_id = ? AND user_id = ?', g, userId); // stays a member afterwards
  else joinGuild(g, userId, true);
  audit(g, userId, 'joined with the rights of an admin, as the SuperAdmin');
  log(userId, 'joined the community', null, c.name);
  tellAdmins(g, 'visit', userId);
  syncGuild(g);
  return { id: g };
});
/** When the switch goes off or the server changes hands, whoever came in through it leaves again, and members are only members. */
function endVisits() {
  for (const m of all('SELECT guild_id, user_id, visiting FROM members WHERE visiting > 0')) {
    audit(m.guild_id, m.user_id, 'gave up the rights of an admin, as the SuperAdmin');
    if (m.visiting === 1 && get('SELECT owner_id FROM guilds WHERE id = ?', m.guild_id).owner_id !== m.user_id) removeMember(m.guild_id, m.user_id);
    else { run('UPDATE members SET visiting = 0 WHERE guild_id = ? AND user_id = ?', m.guild_id, m.user_id); syncGuild(m.guild_id); }
  }
}
/** A link for one person. With it they can make an account, without seeing that there are other communities. */
route('POST /api/staff/creation-invites', ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  const days = int(body.days ?? 7, 'Expiry', 0, 365), communities = int(body.communities ?? 1, 'Communities', 1, 100), code = randomToken(12);
  run('INSERT INTO creation_invites VALUES (?, ?, ?, ?, ?)', code, userId, communities, str(body.note ?? '', 'Note', { max: 60 }), days ? Date.now() + days * 86_400_000 : 0);
  log(userId, 'made an invite to create a community', null, body.note ?? '');
  return { code };
});
route('DELETE /api/staff/creation-invites/:code', ({ userId, params }) => { needLevel(userId, SUPERADMIN); run('DELETE FROM creation_invites WHERE code = ?', params.code); });
/** The same for someone who has an account already. 0 takes it back. */
route('PUT /api/staff/people/:u/communities', ({ userId, params: { u }, body }) => {
  const row = needOver(userId, u, SUPERADMIN), n = int(body.communities, 'Communities', 0, 100);
  if (row.standing !== 'active') fail(400, 'Only active members can create communities.');
  run('UPDATE users SET may_create = ? WHERE id = ?', n, u);
  log(userId, n ? 'let someone create a community:' : 'stopped someone from creating communities:', u);
  toUser(u, 'me.update', view.me(u));
});

/* ---------- audit log ---------- */

route('GET /api/staff/log', ({ userId, query }) => {
  needLevel(userId, ADMIN);
  const before = query.get('before') || '~';
  // What happens inside communities is in their own logs, for whoever manages them.
  return all('SELECT * FROM staff_log WHERE id < ? ORDER BY id DESC LIMIT 200', before)
    .map((l) => ({ id: l.id, by: person(l.by_id), action: l.action, target: person(l.target_id), detail: l.detail, created: l.created }));
});

/* ---------- the SuperAdmin's settings ---------- */

const current = () => ({ settings, network: network() });
route('GET /api/staff/settings', ({ userId }) => { needLevel(userId, SUPERADMIN); return current(); });
route('PATCH /api/staff/settings', ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  if (body.autoUpdate === true && !updateReport().agreed) fail(400, 'Looking for updates needs your approval first.');
  const changed = changeSettings(body);
  if (changed.length) { log(userId, 'set', null, changed.map(describe).join(', ')); broadcast('config', publicSettings()); }
  if (changed.includes('adminUpdates')) staffChanged();
  if (changed.includes('autoUpdate') && settings.autoUpdate) autoUpdateNow();
  if (changed.includes('preReleases')) { const off = versionsChanged(); if (off) log(userId, 'called off the update of the server', null, `to ${off}`); }
  if (changed.includes('visits') && !settings.visits) endVisits();
  return current();
});
/** Everyone sees the logo, also before they sign in. */
route('PUT /api/staff/logo', ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  const icon = body.icon === null ? null : claimImage(body.icon, userId, 1048576);
  deleteFile(setLogo(icon));
  log(userId, icon ? 'changed the logo of the server' : 'removed the logo of the server');
  broadcast('config', publicSettings());
  return current();
});
/** The picture above the channels, where a community has none of its own. Server managers may change it too. */
route('PUT /api/staff/banner', ({ userId, body }) => {
  needLevel(userId, ADMIN);
  const banner = body.banner === null ? null : claimAbove(body.banner, userId);
  deleteFile(setBanner(banner)?.id);
  log(userId, banner ? 'changed the picture above the channels' : 'removed the picture above the channels');
  broadcast('config', publicSettings());
});

/* What the server can carry. Kept, so the SuperAdmin can look at it again. */
const saved = () => JSON.parse(get("SELECT value FROM settings WHERE key = 'check'")?.value ?? 'null');
const report = (result) => ({ result, advice: result?.up ? advise(result, settings.hideAddresses && !ownRelay()) : null });
let checking = null;
route('GET /api/staff/check', ({ userId }) => { needLevel(userId, SUPERADMIN); return report(saved()); });
/** `internet` allows the speed test, which is the only time this server contacts another company. */
route('POST /api/staff/check', async ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  const speed = (v, name) => (typeof v === 'number' && v > 0 && v <= 100_000 ? v : fail(400, `${name} must be a number of Mbit/s.`));
  const own = body.internet ? {} : { up: speed(body.up, 'Upload'), down: speed(body.down, 'Download') };
  try { checking ??= runCheck(config.dataDir, !!body.internet); Object.assign(own, { ...(await checking), ...own }); } catch (e) { fail(500, `The check failed: ${e.message}`); } finally { checking = null; }
  const result = { ...own, at: Date.now(), measured: !!body.internet };
  if (!result.up) fail(502, result.problem ?? 'The speed test failed.');
  run("INSERT OR REPLACE INTO settings VALUES ('check', ?)", JSON.stringify(result));
  log(userId, 'checked the server', null, `${Math.round(result.up)} Mbit/s up, ${Math.round(result.down)} Mbit/s down`);
  return report(result);
});
route('PUT /api/staff/network', ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  if (changeNetwork(body)) log(userId, 'changed the ports', null, `web ${body.port}, calls ${body.stunPort}`);
  return current();
});
/* The address that people type, and whether it works from the internet. */
onReach(staffChanged);
route('GET /api/staff/address', ({ userId }) => { needLevel(userId, SUPERADMIN); return addressReport(); });
route('PUT /api/staff/address', ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  const moved = changeWebPorts(body);
  if (changeDomain(body.domain) || moved) { setReach(null); log(userId, 'set', null, `address to ${publicAddress() ?? 'none'}`); broadcast('config', publicSettings()); setTimeout(() => changeCaddy('restart').catch(() => {}), 300); } // the answer may still have to go through Caddy
  return addressReport();
});
/** `agreed` says that the SuperAdmin was told which outside site takes part. Without it, nothing leaves this server. */
route('POST /api/staff/address/test', async ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  if (body.agreed !== true) fail(400, 'The test needs your approval first.');
  limit(`reach:${userId}`, 6, 60_000);
  await testReach();
  log(userId, 'tested the address', null, reach.state === 'ok' ? 'reachable' : `not reachable: ${reach.problem}`);
  return addressReport();
});
/* Caddy adds https. Installing it needs a yes, because it tells GitHub and Let's Encrypt about this server. */
route('POST /api/staff/caddy', async ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  if (body.agreed !== true) fail(400, 'Setting up the certificate needs your approval first.');
  if (!config.domain) fail(400, 'Enter a domain name first. The certificate is made for it.');
  limit(`caddy:${userId}`, 5, 60_000);
  if (config.external || config.tls) fail(400, 'Another web server has the certificate for this server.');
  chooseCertificate(body);
  await changeCaddy('install');
  log(userId, 'set up the certificate', null, { web: "Let's Encrypt", dns: `Let's Encrypt through ${body.provider}`, self: 'self-signed' }[body.certificate]);
  return addressReport();
});
route('DELETE /api/staff/caddy', async ({ userId }) => { needLevel(userId, SUPERADMIN); await changeCaddy('remove'); forgetDns(); log(userId, 'removed Caddy'); return addressReport(); });

/* The ports. Both changes need a yes, because they let the internet reach this computer. */
route('GET /api/staff/ports', ({ userId }) => { needLevel(userId, SUPERADMIN); limit(`ports:${userId}`, 20, 60_000); return portReport(); });
for (const [where, open] of [['firewall', openFirewall], ['router', openRouter]]) {
  route(`POST /api/staff/ports/${where}`, async ({ userId, body }) => {
    needLevel(userId, SUPERADMIN);
    if (body.agreed !== true) fail(400, 'Opening ports needs your approval first.');
    if (!config.domain) fail(400, 'Enter a domain name first. Without one, open ports are of no use.');
    limit(`ports-open:${userId}`, 5, 60_000);
    await open();
    log(userId, `opened the ports in the ${where}`);
    return portReport();
  });
}
route('DELETE /api/staff/ports/router', async ({ userId }) => { needLevel(userId, SUPERADMIN); await closeRouter(); log(userId, 'closed the ports in the router'); return portReport(); });
route('POST /api/staff/address/private', ({ userId }) => { needLevel(userId, SUPERADMIN); setReach('private'); return addressReport(); });
/* Updates. Looking for them needs a yes once, because GitHub then sees this server's internet address. */
const needUpdater = (userId) => { if (!mayUpdate(get('SELECT rank FROM users WHERE id = ?', userId).rank)) fail(403, "You don't have permission to do that."); };
route('GET /api/staff/update', async ({ userId }) => { needUpdater(userId); await lookForUpdate(); return updateReport(); });
route('POST /api/staff/update/check', async ({ userId, body }) => {
  needUpdater(userId);
  limit(`update:${userId}`, 10, 60_000);
  if (body.agreed === true) {
    needLevel(userId, SUPERADMIN);
    const before = updateReport().agreed; allowUpdates(); if (!before) log(userId, 'allowed updates from GitHub');
  }
  if (!updateReport().agreed) fail(400, 'Looking for updates needs your approval first.');
  await lookForUpdate(true);
  return updateReport();
});
/** Everyone is warned for five minutes first, or for ten seconds with `now`. */
route('POST /api/staff/update/install', ({ userId, body }) => {
  needUpdater(userId);
  if (body.now === true && updateReport().installing?.step === 'wait') hurryUpdate();
  else { installUpdate({ now: body.now === true }); log(userId, 'updated the server', null, `to ${updateReport().latest.server}`); }
  return updateReport();
});
route('DELETE /api/staff/update/install', ({ userId }) => { needUpdater(userId); log(userId, 'called off the update of the server', null, `to ${callOffUpdate()}`); return updateReport(); });
/* Whether this server starts together with the computer it runs on. */
route('GET /api/staff/autostart', ({ userId }) => { needLevel(userId, SUPERADMIN); return autostart(); });
route('PUT /api/staff/autostart', async ({ userId, body }) => {
  needLevel(userId, SUPERADMIN);
  const r = await autostart(body.on === true);
  log(userId, body.on === true ? 'let the server start with the computer' : 'stopped the server from starting with the computer');
  return r;
});
route('GET /api/staff/update/progress', ({ userId }) => { needUpdater(userId); return updateReport(); });
route('DELETE /api/staff/update', ({ userId }) => { needLevel(userId, SUPERADMIN); forbidUpdates(); log(userId, 'stopped updates from GitHub'); return updateReport(); });
/* The desktop app that belongs to this server, for people who are signed in. The app checks the signature itself. */
route('GET /api/update', () => appUpdate());
route('GET /api/update/app/:kind', async ({ params: { kind } }) => { const { file, ...rest } = await appDownload(kind); return rest; });
route('GET /api/update/app/:kind/file', async ({ userId, params: { kind } }) => {
  limit(`update-file:${userId}`, 10, 600_000);
  return new FileReply((await appDownload(kind)).file ?? fail(409, 'The file is still on its way.'));
});
route('POST /api/staff/hand-over', ({ userId, body }) => {
  needOver(userId, String(body.to), SUPERADMIN);
  needLogin(userId, body.login);
  endVisits();
  makeOwner(body.to);
  for (const id of [userId, body.to]) userChanged(id);
  staffChanged();
});
/** Someone with access to the computer can also make an existing account the SuperAdmin. */
route('POST /api/owner', ({ userId, body }) => {
  limit(`owner:${userId}`, 10, 600_000);
  needOwnerCode(body.code);
  endVisits();
  makeOwner(userId);
  admit(userId);
  userChanged(userId);
  staffChanged();
}, { anyStanding: true });
