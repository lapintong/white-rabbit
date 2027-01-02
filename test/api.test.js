import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { clean, cleanSound } from '../client/js/clean.js';
import { VERSION as APP, tooOld } from '../client/js/version.js';
import { judge } from '../server/judge.js';
import { isPublic } from '../server/lan.js';
import { P, topOrder, viewersOf } from '../client/js/perms.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-'));
let server, base, owner;

function boot(env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
      { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, RATE_LIMITS: 'off', STUN_PORT: '34780', REGISTRATION: 'open', ...env } });
    p.stderr.pipe(process.stderr);
    p.stdout.on('data', (d) => { const m = /localhost:(\d+)/.exec(d); if (m) resolve([p, `http://127.0.0.1:${m[1]}`]); });
    p.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
}

/** The file appears a moment before the code is in it. */
async function ownerCode(data) {
  for (let i = 0; i < 250; i++) {
    const code = fs.existsSync(path.join(data, 'owner-code.txt')) && fs.readFileSync(path.join(data, 'owner-code.txt'), 'utf8').trim();
    if (code) return code;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('no owner code');
}

class User {
  constructor(token) { this.token = token; this.events = []; }
  async call(method, url, body, status = 200) {
    const res = await fetch(base + '/api' + url, {
      method, headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  }
  get = (u, s) => this.call('GET', u, null, s);
  post = (u, b, s) => this.call('POST', u, b ?? {}, s);
  put = (u, b, s) => this.call('PUT', u, b ?? {}, s);
  patch = (u, b, s) => this.call('PATCH', u, b, s);
  del = (u, s) => this.call('DELETE', u, null, s);
  async connect() {
    this.ws = new WebSocket(base.replace('http', 'ws') + '/gateway');
    this.ws.on('message', (m) => this.events.push(JSON.parse(m)));
    await new Promise((r) => this.ws.on('open', r));
    this.send('identify', { token: this.token });
    this.ready = await this.wait('ready');
    this.id = this.ready.me.id;
    return this;
  }
  send(t, d) { this.ws.send(JSON.stringify({ t, d })); }
  async wait(t, match = () => true) {
    for (let i = 0; i < 100; i++) {
      const at = this.events.findIndex((e) => e.t === t && match(e.d));
      if (at >= 0) return this.events.splice(at, 1)[0].d;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`no ${t} event`);
  }
  async quiet(t, match = () => true) {
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(!this.events.some((e) => e.t === t && match(e.d)), `unexpected ${t}`);
  }
}
/** Shaped like an encrypted message. The real encryption is covered by e2e.js. */
const seal = (text) => ({ algorithm: 'm.megolm.v1.aes-sha2', ciphertext: text, session_id: 's', sender_key: 'k', device_id: 'd' });
let n = 0;
const newLogin = () => crypto.randomBytes(32).toString('base64url');
const auth = (p, body) => fetch(`${base}/api/auth/${p}`, { method: 'POST', body: JSON.stringify(body) });
async function user(name = `user${++n}`, extra = {}) {
  const login = newLogin(), res = await auth('register', { login, pseudonym: name, ...extra });
  const { token, deviceId } = await res.json();
  const u = await new User(token).connect();
  u.deviceId = deviceId;
  u.name = name;
  u.login = login;
  return u;
}
/** Only the SuperAdmin can let someone create a community. */
async function create(u, name = 'Test') {
  if (u !== owner) await owner.put(`/staff/people/${u.id}/communities`, { communities: 1 });
  return u.post('/guilds', { name });
}
async function guild(owner, ...others) {
  const { id } = await create(owner);
  for (const o of others) await o.post(`/invites/${(await owner.post(`/guilds/${id}/invites`)).code}`);
  const g = await latest(owner, id);
  return { id, text: g.channels.find((c) => c.type === 'text').id, voice: g.channels.find((c) => c.type === 'voice').id };
}
/** The guild as this user sees it now. */
async function latest(u, id) {
  const probe = await new User(u.token).connect();
  probe.ws.close();
  return probe.ready.guilds.find((g) => g.id === id);
}
async function befriend(a, b) {
  await a.post('/relationships', { username: b.name });
  await b.put(`/relationships/${a.id}`, { type: 'friend' });
}

before(async () => {
  [server, base] = await boot();
  assert.equal((await auth('register', { login: newLogin() })).status, 403); // nobody before the SuperAdmin
  assert.equal((await auth('register', { login: newLogin(), owner: 'guess' })).status, 403);
  owner = await user('boss', { owner: await ownerCode(dir) });
  assert.equal((await owner.get('/staff/settings')).settings.newcomerHours, 24);
  await owner.patch('/staff/settings', { newcomerHours: 0 });
  assert.equal(owner.ready.me.rank, 'superadmin');
  assert.ok(!fs.existsSync(path.join(dir, 'owner-code.txt')));
});
after(async () => {
  server.removeAllListeners('exit');
  const ended = new Promise((r) => server.on('exit', r));
  server.kill();
  await ended; // Windows keeps files locked until then
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('accounts: any or no pseudonym, sign in by secret, new number ends other sessions', async () => {
  const a = await user('alice');
  assert.equal(a.ready.me.username, 'alice');
  const same = await user('Alice'), nameless = await user(''), other = await user('Zoé ★ 月');
  assert.match(same.ready.me.username, /^alice_\d+$/);
  assert.equal(same.ready.me.displayName, 'Alice');
  assert.match(nameless.ready.me.username, /^[a-z]+_[a-z]+_\d{4}$/);
  assert.equal(other.ready.me.displayName, 'Zoé ★ 月');
  assert.equal(other.ready.me.username, 'zoe');
  assert.match((await user('月')).ready.me.username, /^[a-z]+_[a-z]+$/);
  assert.equal((await auth('login', { login: newLogin() })).status, 401);
  assert.equal((await auth('login', { login: 'short' })).status, 400);
  await same.patch('/me', { username: 'alice' }, 409);
  await same.patch('/me', { username: 'no spaces' }, 400);
  await same.patch('/me', { username: 'Alicia' });
  await same.wait('me.update', (m) => m.username === 'alicia');
  const second = new User((await (await auth('login', { login: a.login })).json()).token), next = newLogin();
  await a.post('/me/number', { login: newLogin(), next, sealed: 'x' }, 403);
  await a.post('/me/number', { login: a.login, next, sealed: 'x' });
  await second.post('/guilds', { name: 'xx' }, 401);
  assert.equal((await auth('login', { login: a.login })).status, 401);
  assert.equal((await auth('login', { login: next })).status, 200);
  await a.post('/auth/logout');
  await a.post('/guilds', { name: 'xx' }, 401);
});

test('joining needs an invite and approval, and a ban reaches everything it should', async () => {
  const g = await guild(owner), mod = await user(), admin = await user();
  await owner.put(`/staff/people/${mod.id}/rank`, { rank: 'moderator' });
  await owner.put(`/staff/people/${admin.id}/rank`, { rank: 'admin' });
  await owner.patch('/staff/settings', { registration: 'approval' });
  assert.equal((await auth('register', { login: newLogin() })).status, 403);
  const invite = async (u) => (await u.post(`/guilds/${g.id}/invites`)).code;
  const join = async (code) => {
    const login = newLogin(), { token } = await (await auth('register', { login, invite: code })).json(), u = new User(token);
    u.login = login;
    u.ws = new WebSocket(base.replace('http', 'ws') + '/gateway');
    u.ws.on('message', (m) => u.events.push(JSON.parse(m)));
    await new Promise((r) => u.ws.on('open', r));
    u.send('identify', { token });
    await u.wait('waiting');
    return u;
  };
  const eve = await join(await invite(owner));
  await eve.post('/guilds', { name: 'Mine' }, 403);
  await owner.wait('staff', (s) => s.requests === 1);
  const [asked] = await mod.get('/staff/requests');
  assert.equal(asked.invitedBy.id, owner.id);
  await mod.post(`/staff/people/${asked.user.id}/approve`);
  await eve.connect();
  assert.ok(eve.ready.guilds.some((x) => x.id === g.id)); // the invite's server, without joining again
  await eve.get('/staff/people', 403);
  await mod.get('/staff/people', 403);
  const friend = await join(await invite(eve)), leftover = await invite(eve);
  const friendId = (await mod.get('/staff/requests')).find((r) => r.invitedBy.id === eve.id).user.id;
  await mod.post(`/staff/people/${friendId}/approve`);
  await friend.connect();
  const row = (await admin.get('/staff/people')).find((p) => p.id === friend.id);
  assert.deepEqual([row.invitedBy.id, row.approvedBy.id, row.standing], [eve.id, mod.id, 'active']);

  // Ranks only work downwards.
  await mod.put(`/staff/people/${admin.id}/ban`, {}, 403);
  await mod.put(`/staff/people/${eve.id}/rank`, { rank: 'moderator' }, 403);
  await admin.put(`/staff/people/${owner.id}/ban`, {}, 403);
  await admin.put(`/staff/people/${eve.id}/rank`, { rank: 'superadmin' }, 400);
  await admin.put(`/staff/people/${eve.id}/rank`, { rank: 'admin' });
  await admin.put(`/staff/people/${eve.id}/rank`, { rank: '' }, 403); // admins can't remove other admins
  await owner.put(`/staff/people/${eve.id}/rank`, { rank: '' });

  await mod.put(`/staff/people/${eve.id}/ban`, { reason: 'spam', reviewInvited: true });
  await eve.get('/guilds/x/bans', 401);
  const back = await auth('login', { login: eve.login });
  assert.equal(back.status, 403);
  assert.match((await back.json()).error, /banned.*spam/);
  assert.equal((await fetch(`${base}/api/invites/${leftover}`)).status, 404);
  await friend.post('/guilds', { name: 'Mine' }, 403); // waits for approval again
  assert.ok(!(await latest(owner, g.id)).members.some((m) => m.user.id === eve.id));
  await mod.del(`/staff/people/${eve.id}/ban`);
  assert.equal((await auth('login', { login: eve.login })).status, 200);
  const log = await admin.get('/staff/log');
  assert.ok(log.some((l) => l.action === 'banned' && l.by.id === mod.id && l.target.id === eve.id && l.detail === 'spam'));
  await mod.get('/staff/log', 403);
  await owner.patch('/staff/settings', { registration: 'open' });
});

test('ranks of the server count for nothing inside a community', async () => {
  const [a, admin, mod, b] = [await user(), await user(), await user(), await user()];
  const g = await guild(a, admin, mod, b);
  await owner.put(`/staff/people/${admin.id}/rank`, { rank: 'admin' });
  await owner.put(`/staff/people/${mod.id}/rank`, { rank: 'moderator' });
  await admin.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'news' }, 403);
  await admin.patch(`/guilds/${g.id}`, { name: 'Renamed' }, 403);
  const m = await b.post(`/channels/${g.text}/messages`, { sealed: seal('rude') });
  await mod.del(`/channels/${g.text}/messages/${m.id}`, 403);
  await mod.del(`/guilds/${g.id}/members/${b.id}`, 403);
  await a.patch('/staff/settings', { name: 'Mine' }, 403); // and owning a community counts for nothing on the server
  await a.get('/staff/communities', 403);
  await a.get('/staff/people', 403);
  // What members report still reaches the server's moderators, if they can open that channel.
  const { id: secret } = await a.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'secret', private: true });
  const hidden = await a.post(`/channels/${secret}/messages`, { sealed: seal('x') });
  await b.post('/reports', { messageId: hidden.id, reason: 'spam' }, 404);
  await a.post('/reports', { messageId: m.id, reason: 'spam' });
  const [report] = (await mod.get('/staff/reports')).filter((r) => r.target.id === b.id);
  assert.equal(report.message.sealed.ciphertext, 'rude');
  await b.post(`/staff/reports/${report.id}/delete`, {}, 403);
  await mod.post(`/staff/reports/${report.id}/delete`);
  await b.wait('message.delete', (x) => x.id === m.id);
  await a.patch(`/guilds/${g.id}`, { name: 'Renamed by its owner' });
  assert.ok(!(await owner.get('/staff/log')).some((l) => /Renamed/.test(JSON.stringify(l))), 'what happens inside stays in the log of the community');
});

test('only the SuperAdmin lets people create communities, and they learn nothing about the others', async () => {
  const [a, admin] = [await user(), await user()];
  await owner.put(`/staff/people/${admin.id}/rank`, { rank: 'admin' });
  await a.post('/guilds', { name: 'Mine' }, 403);
  await admin.post('/guilds', { name: 'Mine' }, 403);
  await admin.put(`/staff/people/${a.id}/communities`, { communities: 1 }, 403);
  await admin.post('/staff/creation-invites', {}, 403);
  await owner.put(`/staff/people/${a.id}/communities`, { communities: 1 });
  assert.equal((await a.wait('me.update', (m) => m.mayCreate)).mayCreate, true);
  await a.post('/guilds', { name: 'Mine' });
  await a.wait('me.update', (m) => !m.mayCreate);
  await a.post('/guilds', { name: 'Another' }, 403);
  // A link makes an account right away, even on a server that is closed or wants to approve people.
  await owner.patch('/staff/settings', { registration: 'closed' });
  const { code } = await owner.post('/staff/creation-invites', { note: 'for Zed' }), zed = await user('zed', { invite: code });
  await owner.patch('/staff/settings', { registration: 'open' });
  assert.deepEqual([zed.ready.guilds.length, zed.ready.me.mayCreate], [0, true]);
  assert.equal((await fetch(`${base}/api/invites/${code}`)).status, 404, 'it works once');
  const { id } = await zed.post('/guilds', { name: "Zed's place" });
  await zed.get(`/guilds/${id}/audit`);
  const again = await owner.post('/staff/creation-invites', { communities: 2 });
  assert.deepEqual(await (await fetch(`${base}/api/invites/${again.code}`)).json(), { create: 2 });
  assert.deepEqual(await a.post(`/invites/${again.code}`), { create: 2 });
  await a.post('/guilds', { name: 'Two' });
  const gone = await owner.post('/staff/creation-invites');
  assert.ok((await owner.get('/staff/communities')).invites.some((i) => i.code === gone.code));
  await owner.del(`/staff/creation-invites/${gone.code}`);
  assert.equal((await fetch(`${base}/api/invites/${gone.code}`)).status, 404);
});

test('the SuperAdmin limits communities, and their admins can only go lower', async () => {
  const [a, b, c] = [await user(), await user(), await user()], g = await guild(a, b), url = `/staff/communities/${g.id}`;
  const upload = async (u, bytes) => (await (await fetch(`${base}/api/uploads?name=x.bin`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': 'image/png' }, body: crypto.randomBytes(bytes) })).json()).id;
  const write = async (bytes, status) => a.post(`/channels/${g.text}/messages`, { sealed: seal('f'), attachments: [await upload(a, bytes)] }, status);
  await a.patch(url, { limits: {} }, 403);
  await owner.patch(url, { limits: { height: 999 } }, 400);
  await owner.patch(url, { limits: { members: 2, fileMb: 2, storageMb: 4, height: 1080, fps: 30 } });
  assert.deepEqual((await latest(a, g.id)).limits, { members: 2, storageMb: 4, fileMb: 2, height: 1080, fps: 30 });
  const { code } = await a.post(`/guilds/${g.id}/invites`);
  await c.post(`/invites/${code}`, {}, 403);
  assert.equal((await auth('register', { login: newLogin(), invite: code })).status, 403, 'no account for a full community');
  await a.patch(`/guilds/${g.id}`, { limits: { fileMb: 3 } }, 400);
  await b.patch(`/guilds/${g.id}`, { limits: { fileMb: 1 } }, 403);
  await a.patch(`/guilds/${g.id}`, { limits: { fileMb: 1, height: 720 } });
  assert.deepEqual((await latest(b, g.id)).limits, { members: 2, storageMb: 4, fileMb: 1, height: 720, fps: 30 });
  await write(2.5 * 1048576, 413);
  await a.patch(`/guilds/${g.id}`, { limits: {} });
  await write(2.5 * 1048576); // 2 MB and what sealing adds
  await write(2 * 1048576, 413); // the storage
  const use = await a.get(`/guilds/${g.id}/limits`);
  assert.deepEqual([use.members, use.storage], [2, 2.5 * 1048576]);
  const row = (await owner.get('/staff/communities')).communities.find((x) => x.id === g.id);
  assert.deepEqual(Object.keys(row).sort(), ['icon', 'id', 'joined', 'limits', 'members', 'name', 'owner', 'storage', 'suspended'], 'nothing else about it is shown');
  assert.deepEqual([row.joined, row.members, row.owner.id], [null, 2, a.id]);
  await owner.patch('/staff/settings', { communityLimits: { members: 5 } });
  const next = await guild(a);
  assert.equal((await latest(a, next.id)).limits.members, 5);
  await owner.patch('/staff/settings', { communityLimits: {} });
});

test('the SuperAdmin joins any community only with the switch on, and its admins hear about it', async () => {
  const [a, helper, b] = [await user(), await user(), await user()], g = await guild(a, helper, b), join = (s) => owner.post(`/staff/communities/${g.id}/join`, {}, s);
  const { id: role } = await a.post(`/guilds/${g.id}/roles`, { name: 'Helpers' });
  await a.patch(`/guilds/${g.id}/roles/${role}`, { perms: P.ADMIN });
  await a.patch(`/guilds/${g.id}/members/${helper.id}`, { roles: [role] });
  const { id: secret } = await a.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'secret', private: true });
  await join(403);
  await helper.patch('/staff/settings', { visits: true }, 403);
  await owner.patch('/staff/settings', { visits: true });
  await helper.post(`/staff/communities/${g.id}/join`, {}, 403);
  await a.put(`/guilds/${g.id}/bans/${owner.id}`);
  await join();
  for (const u of [a, helper]) assert.deepEqual((await u.wait('notices', (n) => n.length)).map((n) => [n.kind, n.community]), [['visit', 'Test']]);
  await b.quiet('notices');
  const seen = await latest(owner, g.id), all = seen.members.find((m) => m.user.id === owner.id);
  assert.equal(all.visiting, true, 'everyone sees them in the list');
  assert.ok((await a.get(`/guilds/${g.id}/audit`)).some((l) => l.action.startsWith('joined with the rights of an admin')));
  // The rights of an admin, but no private channel, and no way to open one.
  await owner.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'from-the-superadmin' });
  await owner.patch(`/guilds/${g.id}/members/${b.id}`, { timeoutMinutes: 5 });
  await owner.get(`/channels/${secret}/messages`, 404);
  assert.ok(!seen.channels.some((c) => c.id === secret) && !viewersOf(await latest(a, g.id), (await latest(a, g.id)).channels.find((c) => c.id === secret)).includes(owner.id));
  await owner.patch(`/guilds/${g.id}/members/${owner.id}`, { roles: [role] }, 403);
  await owner.patch(`/guilds/${g.id}/members/${owner.id}`, { allow: P.ADMIN }, 400);
  await owner.patch(`/guilds/${g.id}/roles/${role}`, { perms: P.ADMIN | P.KICK | P.VIEW });
  await owner.patch(`/guilds/${g.id}/roles/${g.id}`, { perms: P.ADMIN }, 403);
  await owner.del(`/guilds/${g.id}`, 403);
  const [notice] = (await new User(a.token).connect()).ready.notices; // kept until it is read
  await a.del(`/me/notices/${notice.id}`);
  assert.equal((await new User(a.token).connect()).ready.notices.length, 0);
  await owner.patch('/staff/settings', { visits: false });
  assert.equal(await latest(owner, g.id), undefined, 'the switch ends the visit');
  // A SuperAdmin who was a member before stays one, without the rights.
  await a.del(`/guilds/${g.id}/bans/${owner.id}`);
  await owner.post(`/invites/${(await a.post(`/guilds/${g.id}/invites`)).code}`);
  await owner.patch('/staff/settings', { visits: true });
  await join();
  await owner.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'two' });
  await owner.patch('/staff/settings', { visits: false });
  await owner.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'three' }, 403);
});

test('the SuperAdmin suspends and deletes a community without seeing inside', async () => {
  const [a, b] = [await user(), await user()], g = await guild(a, b), url = `/staff/communities/${g.id}`;
  await a.patch(url, { suspended: true }, 403);
  await owner.patch(url, { suspended: true });
  assert.equal((await a.wait('notices', (n) => n.length))[0].kind, 'suspended');
  const seen = await latest(a, g.id);
  assert.deepEqual([seen.suspended, seen.channels.length, seen.perms], [true, 0, 0]);
  await a.get(`/channels/${g.text}/messages`, 404);
  await a.patch(`/guilds/${g.id}`, { name: 'Free' }, 403);
  await owner.patch(url, { suspended: false });
  await b.get(`/channels/${g.text}/messages`);
  await owner.call('DELETE', url, { name: 'Wrong' }, 400);
  await owner.call('DELETE', url, { name: 'Test' });
  await b.wait('guild.remove', (x) => x.id === g.id);
  assert.ok((await new User(a.token).connect()).ready.notices.some((n) => n.kind === 'deleted'));
});

test('a permission for one person, without a role', async () => {
  const [a, helper, b] = [await user(), await user(), await user()], g = await guild(a, helper, b), one = (u, by, allow, s) => by.patch(`/guilds/${g.id}/members/${u.id}`, { allow }, s);
  await one(b, helper, P.KICK, 403);
  await one(helper, a, P.MANAGE_ROLES | P.MANAGE_MESSAGES);
  const m = await b.post(`/channels/${g.text}/messages`, { sealed: seal('x') });
  await helper.del(`/channels/${g.text}/messages/${m.id}`);
  await one(b, helper, P.BAN, 403); // only what they have themselves
  await one(helper, helper, P.BAN, 400);
  assert.ok((await a.get(`/guilds/${g.id}/audit`)).some((l) => l.action === 'gave the permission “Delete and pin messages” to' && l.target === helper.name));
  // Message keys go to whoever can see a channel, so both sides have to work that out alike.
  const { id: closed } = await a.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'closed', private: true });
  await one(b, a, P.ADMIN);
  const now = await latest(a, g.id), c = now.channels.find((x) => x.id === closed);
  assert.deepEqual(viewersOf(now, c).sort(), [a.id, b.id].sort());
  await b.get(`/channels/${closed}/messages`);
  await one(b, a, 0);
  await b.get(`/channels/${closed}/messages`, 404);
});

test('the AFK channel: one in each community, and nobody speaks in it', async () => {
  const [a, b] = [await user(), await user()], g = await guild(a, b), { id: quiet } = await a.post(`/guilds/${g.id}/channels`, { type: 'voice', name: 'Away' });
  await b.patch(`/channels/${quiet}`, { afk: true }, 403);
  await a.patch(`/channels/${g.text}`, { afk: true }, 400);
  await a.patch(`/channels/${quiet}`, { afk: true, afkMinutes: 0 }, 400);
  await a.patch(`/channels/${quiet}`, { afk: true, afkMinutes: 5 });
  assert.deepEqual((await latest(b, g.id)).afk, { channelId: quiet, minutes: 5 });
  a.send('voice.join', { channelId: quiet });
  assert.equal((await a.wait('voice.state', (v) => v.channelId === quiet && !v.left)).canSpeak, false, 'the owner included');
  await a.patch(`/channels/${g.voice}`, { afk: true });
  assert.deepEqual((await latest(b, g.id)).afk, { channelId: g.voice, minutes: 5 }, 'it moves');
  await a.patch(`/channels/${quiet}`, { afk: false });
  assert.equal((await latest(b, g.id)).afk.channelId, g.voice);
  await a.del(`/channels/${g.voice}`);
  assert.equal((await latest(b, g.id)).afk, undefined);
});

test('the SuperAdmin can set one language for everyone', async () => {
  const [admin, b] = [await user(), await user()];
  await owner.put(`/staff/people/${admin.id}/rank`, { rank: 'admin' });
  assert.equal((await b.get('/info')).language, 'choice');
  await admin.patch('/staff/settings', { language: 'fr' }, 403);
  await owner.patch('/staff/settings', { language: '../fr' }, 400);
  await owner.patch('/staff/settings', { language: 'fr' });
  await b.wait('config', (v) => v.language === 'fr');
  assert.equal((await b.get('/info')).language, 'fr', 'the sign-in page needs it too');
  assert.equal((await owner.get('/staff/log'))[0].detail, 'language for everyone to French');
  await owner.patch('/staff/settings', { language: 'choice' });
  await b.wait('config', (v) => v.language === 'choice');
});
test('only the SuperAdmin changes settings, and they take effect', async () => {
  const [admin, b, c] = [await user(), await user(), await user()], g = await guild(b, c);
  await owner.put(`/staff/people/${admin.id}/rank`, { rank: 'admin' });
  await admin.get('/staff/settings', 403);
  await admin.patch('/staff/settings', { name: 'Mine' }, 403);
  await admin.put('/staff/network', { port: 1, stunPort: 1 }, 403);
  await owner.patch('/staff/settings', { codecs: ['AV1'] }, 400);
  await owner.patch('/staff/settings', { iceServers: [{ urls: 'javascript:x' }] }, 400);
  await owner.patch('/staff/settings', { codecs: ['VP9', 'VP8'], streamHeight: 1080, streamFps: 30, screen: false, newcomerHours: 2 });
  assert.deepEqual((await b.wait('config', (v) => v.streamHeight === 1080)).codecs, ['VP9', 'VP8']);
  await c.post(`/guilds/${g.id}/invites`, {}, 403);
  await owner.put(`/staff/people/${c.id}/trusted`, { trusted: true });
  await c.post(`/guilds/${g.id}/invites`);
  b.send('voice.join', { channelId: g.voice });
  await b.wait('voice.joined');
  b.send('voice.update', { screen: 'x', cam: 'y' });
  assert.equal((await b.wait('voice.state', (v) => v.cam === 'y')).screen, null);
  await owner.patch('/staff/settings', { screen: true, newcomerHours: 0 });
  await admin.post('/staff/check', { up: 100, down: 100 }, 403);
  await owner.post('/staff/check', { up: -1, down: 1 }, 400);
  const { advice } = await owner.post('/staff/check', { up: 20, down: 100 });
  assert.ok(advice.online > 5 && advice.online < 100 && !advice.settings.stream4k, JSON.stringify(advice));
  const fast = (await owner.post('/staff/check', { up: 2000, down: 2000 })).advice;
  assert.ok(fast.online > advice.online);
  const texts = (await admin.get('/staff/log')).map((l) => l.detail);
  assert.ok(texts.some((x) => x.includes('highest resolution to 1080') && x.includes('screen streaming to off')), texts.join('\n'));
  await owner.put('/staff/network', { port: 9555, stunPort: 9556 });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'network.json'), 'utf8')), { port: 9555, stunPort: 9556 });
  fs.rmSync(path.join(dir, 'network.json'));
});

test('deleting an account erases who it was', async () => {
  const [a, b] = [await user(), await user('traceable')];
  const g = await guild(a, b);
  await befriend(a, b);
  await b.patch('/me', { bio: 'traceable bio' });
  await b.post(`/channels/${g.text}/messages`, { sealed: seal('bye') });
  const own = await create(b, 'Mine');
  await b.post('/me/delete', { login: b.login }, 400);
  await b.del(`/guilds/${own.id}`);
  await b.post('/me/delete', { login: a.login }, 403);
  await b.post('/me/delete', { login: b.login });
  await b.get(`/channels/${g.text}/messages`, 401);
  assert.equal((await auth('login', { login: b.login })).status, 401);
  assert.ok(!(await latest(a, g.id)).members.some((m) => m.user.id === b.id));
  const { messages } = await a.get(`/channels/${g.text}/messages`);
  assert.equal(messages.find((m) => m.sealed?.ciphertext === 'bye').author.displayName, 'Deleted account');
  assert.ok(!JSON.stringify([messages, (await new User(a.token).connect()).ready]).includes('traceable'));
});

test('hidden details are cut out of pictures and videos, and the rest is untouched', async () => {
  const bytes = (...p) => Buffer.concat(p.map((x) => (typeof x === 'string' ? Buffer.from(x, 'latin1') : Buffer.from(x))));
  const u16 = (n) => [n >> 8, n & 255], u32 = (n) => [...u16(n >>> 16), ...u16(n & 65535)];
  const run = async (data, type) => { const r = await clean(new File([data], 'f', { type })); return r && Buffer.from(await r.arrayBuffer()); };
  const seg = (m, data) => bytes([0xff, m], u16(data.length + 2), data);
  const exif = (o) => seg(0xe1, bytes('Exif\0\0MM', [0, 42], u32(8), u16(2), [1, 0x12, 0, 3], u32(1), u16(o), u16(0), [0x88, 0x25, 0, 4], u32(1), u32(50), u32(0), 'GPS-SECRET'));
  const start = [0xff, 0xd8], jfif = seg(0xe0, bytes('JFIF\0')), icc = seg(0xe2, bytes('ICC_PROFILE\0abc')), end = [0xff, 0xd9];
  const scan = bytes(seg(0xda, bytes('hdr')), [1, 0xff, 0, 2, 0xff, 0xd0, 3]);
  const jpg = (o) => bytes(start, jfif, exif(o), icc, seg(0xe2, bytes('MPF\0SECRET')), seg(0xfe, bytes('SECRET')), scan, scan, end, 'SECRET');
  assert.deepEqual(await run(jpg(1), 'image/jpeg'), bytes(start, jfif, icc, scan, scan, end));
  const turned = await run(jpg(6), 'image/jpeg');
  assert.ok(!turned.includes('SECRET'));
  assert.deepEqual(await run(turned, 'image/jpeg'), turned); // still says it is turned
  assert.equal(await run(bytes(start, jfif, scan), 'image/jpeg'), null);
  const chunk = (t, d) => bytes(u32(d.length), t, d, 'crc!');
  const sig = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10], [ihdr, idat, iend] = ['IHDR', 'IDAT', 'IEND'].map((t) => chunk(t, bytes('x')));
  assert.deepEqual(await run(bytes(sig, ihdr, chunk('eXIf', bytes('SECRET')), chunk('tEXt', bytes('SECRET')), idat, iend, 'SECRET'), 'image/png'), bytes(sig, ihdr, idat, iend));
  const le = (n) => u32(n).reverse(), part = (t, d) => bytes(t, le(d.length), d, d.length % 2 ? [0] : []);
  const riff = (...p) => { const body = bytes('WEBP', ...p); return bytes('RIFF', le(body.length), body); };
  assert.deepEqual(await run(riff(part('VP8X', bytes([0x0c | 0x10, 0, 0, 0])), part('VP8 ', bytes('img')), part('EXIF', bytes('SECRET')), part('XMP ', bytes('SECRET'))), 'image/webp'), riff(part('VP8X', bytes([0x10, 0, 0, 0])), part('VP8 ', bytes('img'))));
  const atom = (t, ...d) => { const body = bytes(...d); return bytes(u32(body.length + 8), t, body); };
  const film = bytes(atom('ftyp', 'qt  '), atom('moov', atom('mvhd', 'time'), atom('udta', '+48.85SECRET'), atom('trak', atom('meta', 'SECRET'), atom('tkhd', 'x'))), atom('mdat', 'pixels'));
  const cut = await run(film, 'video/quicktime');
  assert.equal(cut.length, film.length);
  assert.ok(!cut.includes('SECRET') && cut.includes('pixels') && cut.includes('mvhd') && cut.includes('tkhd'));
  assert.equal(await run(bytes('??'), 'image/heic'), null);
  assert.deepEqual(await run(bytes('hello'), 'text/plain'), bytes('hello'));
});

test('messages: live delivery, mentions, unread, edit, reactions, pins, delete', async () => {
  const [a, b, outsider] = [await user(), await user(), await user()];
  const g = await guild(a, b);
  const url = `/channels/${g.text}/messages`;
  const m = await a.post(url, { sealed: seal('hello'), mentions: { users: [b.id] } });
  assert.deepEqual((await b.wait('message.create', (x) => x.id === m.id)).mentions, [b.id]);
  let c = (await latest(b, g.id)).channels.find((x) => x.id === g.text);
  assert.equal(c.mentions, 1);
  await b.post(`/channels/${g.text}/read`, { messageId: m.id });
  c = (await latest(b, g.id)).channels.find((x) => x.id === g.text);
  assert.equal(c.mentions, 0);
  assert.equal(c.lastRead, m.id);

  await b.patch(`${url}/${m.id}`, { sealed: seal('hacked') }, 403);
  await a.patch(`${url}/${m.id}`, { sealed: seal('edited') });
  await b.put(`${url}/${m.id}/reactions/${encodeURIComponent('👍🏽')}`);
  await b.put(`${url}/${m.id}/reactions/notemoji`, {}, 400);
  await b.put(`${url}/${m.id}/pin`, {}, 403);
  await a.put(`${url}/${m.id}/pin`);
  const [pin] = await b.get(`/channels/${g.text}/pins`);
  assert.equal(pin.sealed.ciphertext, 'edited');
  assert.deepEqual(pin.reactions, [{ emoji: '👍🏽', users: [b.id] }]);
  const reply = await b.post(url, { sealed: seal('yo'), replyTo: m.id });
  assert.deepEqual(reply.mentions, [a.id]);
  assert.equal(reply.replyTo.sealed.ciphertext, 'edited');

  await outsider.get(url, 404);
  await outsider.post(url, { sealed: seal('x') }, 404);
  await outsider.quiet('message.create');
  await b.del(`${url}/${m.id}`, 403);
  await a.del(`${url}/${m.id}`);
  await b.wait('message.delete', (x) => x.id === m.id);
});

test('history pages in both directions and around a message', async () => {
  const a = await user();
  const g = await guild(a);
  const url = `/channels/${g.text}/messages`;
  const ids = [];
  for (let i = 0; i < 12; i++) ids.push((await a.post(url, { sealed: seal(`m${i}`) })).id);
  const list = async (q) => (await a.get(`${url}?${q}`)).messages.map((m) => m.sealed.ciphertext).join();
  assert.equal(await list('limit=3'), 'm9,m10,m11');
  assert.equal(await list(`limit=3&before=${ids[9]}`), 'm6,m7,m8');
  assert.equal(await list(`limit=3&after=${ids[3]}`), 'm4,m5,m6');
  assert.equal(await list(`limit=4&around=${ids[5]}`), 'm3,m4,m5,m6');
});

test('permissions: private channels stay hidden from people and events', async () => {
  const [a, b] = [await user(), await user()];
  const g = await guild(a, b);
  const { id: secret } = await a.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'Secret Plans', private: true });
  assert.ok(!(await latest(b, g.id)).channels.some((c) => c.id === secret));
  await a.post(`/channels/${secret}/messages`, { sealed: seal('classified pineapple') });
  await b.quiet('message.create', (m) => m.channelId === secret);
  await b.get(`/channels/${secret}/messages`, 404);

  const { id: role } = await a.post(`/guilds/${g.id}/roles`, { name: 'Insiders' });
  await a.put(`/channels/${secret}/overwrites/${role}`, { allow: 1, deny: 0 });
  await a.patch(`/guilds/${g.id}/members/${b.id}`, { roles: [role] });
  await b.wait('guild.sync', (s) => s.channels.some((c) => c.id === secret));
  assert.equal((await b.get(`/channels/${secret}/messages`)).messages.length, 1);
  // Remembered answers must not outlive a change of access.
  const url = `/channels/${g.text}/messages`;
  await b.get(url);
  await a.put(`/channels/${g.text}/overwrites/${g.id}`, { allow: 0, deny: 1 });
  await b.get(url, 404);
  await a.del(`/channels/${g.text}/overwrites/${g.id}`).catch(() => a.put(`/channels/${g.text}/overwrites/${g.id}`, { allow: 0, deny: 0 }));
  await b.get(url);
  await a.del(`/guilds/${g.id}/members/${b.id}`);
  await b.get(url, 404);
  await a.post(url, { sealed: seal('after the kick') });
  await b.quiet('message.create', (m) => m.sealed?.ciphertext === 'after the kick');
});

test('roles: nobody can climb above their own', async () => {
  const [a, mod, b] = [await user(), await user(), await user()];
  const g = await guild(a, mod, b);
  const roles = `/guilds/${g.id}/roles`;
  const { id: low } = await a.post(roles, { name: 'Low' });
  const { id: modRole } = await a.post(roles, { name: 'Mod' });
  await a.put(`/guilds/${g.id}/role-order`, { ids: [modRole, low] });
  await a.patch(`${roles}/${modRole}`, { perms: 4096 | 32768 | 65536 | 131072 }); // roles, kick, ban, timeout
  await a.patch(`/guilds/${g.id}/members/${mod.id}`, { roles: [modRole] });

  await mod.patch(`${roles}/${low}`, { perms: 262144 }, 403); // administrator
  await mod.patch(`${roles}/${modRole}`, { name: 'Boss' }, 403);
  await mod.patch(`/guilds/${g.id}/members/${b.id}`, { roles: [modRole] }, 403);
  await mod.patch(`/guilds/${g.id}/members/${b.id}`, { roles: [low] });
  await mod.put(`/guilds/${g.id}/role-order`, { ids: [low, modRole] }, 403);
  await mod.del(`/guilds/${g.id}/members/${a.id}`, 403);
  await b.del(`/guilds/${g.id}/members/${mod.id}`, 403);
  await b.patch(`/guilds/${g.id}`, { name: 'Mine' }, 403);

  await mod.patch(`/guilds/${g.id}/members/${b.id}`, { timeoutMinutes: 5 });
  await b.post(`/channels/${g.text}/messages`, { sealed: seal('x') }, 403);
  await mod.patch(`/guilds/${g.id}/members/${b.id}`, { timeoutMinutes: 0 });
  await b.post(`/channels/${g.text}/messages`, { sealed: seal('x') });

  const { code } = await a.post(`/guilds/${g.id}/invites`);
  await mod.put(`/guilds/${g.id}/bans/${b.id}`, { reason: 'spam' });
  await b.wait('guild.remove');
  await b.post(`/invites/${code}`, {}, 403);
  await mod.del(`/guilds/${g.id}/bans/${b.id}`);
  await b.post(`/invites/${code}`);
});

test('everyone mentions need permission, invites run out, slow mode holds', async () => {
  const [a, b, c] = [await user(), await user(), await user()];
  const g = await guild(a, b);
  assert.equal((await b.post(`/channels/${g.text}/messages`, { sealed: seal('hi'), mentions: { everyone: 'everyone' } })).everyone, false);
  assert.deepEqual((await a.post(`/channels/${g.text}/messages`, { sealed: seal('hi'), mentions: { everyone: 'everyone' } })).mentions, [b.id]);
  const { code } = await a.post(`/guilds/${g.id}/invites`, { maxUses: 1 });
  await c.post(`/invites/${code}`);
  await (await user()).post(`/invites/${code}`, {}, 404);
  await a.patch(`/channels/${g.text}`, { slowmode: 60 });
  await c.post(`/channels/${g.text}/messages`, { sealed: seal('1') }, 429); // joining just posted as them
  await a.post(`/channels/${g.text}/messages`, { sealed: seal('1') });
  await a.post(`/channels/${g.text}/messages`, { sealed: seal('2') });
});

test('threads follow their parent channel', async () => {
  const [a, b] = [await user(), await user()];
  const g = await guild(a, b);
  const m = await a.post(`/channels/${g.text}/messages`, { sealed: seal('topic') });
  const { id } = await b.post(`/channels/${g.text}/threads`, { name: 'Side talk', messageId: m.id });
  assert.equal((await a.wait('message.update', (x) => x.id === m.id)).thread.id, id);
  await a.post(`/channels/${id}/messages`, { sealed: seal('in thread') });
  await b.wait('message.create', (x) => x.channelId === id);
  await a.put(`/channels/${g.text}/overwrites/${g.id}`, { allow: 0, deny: 1 });
  await b.get(`/channels/${id}/messages`, 404);
  await a.del(`/channels/${g.text}`);
  await a.get(`/channels/${id}/messages`, 404);
});

test('names and logos: the SuperAdmin sets those of the server, whoever manages a community those of their own', async () => {
  const [admin, maker, member] = [await user(), await user(), await user()], g = await guild(maker, admin, member), other = await guild(maker);
  await owner.put(`/staff/people/${admin.id}/rank`, { rank: 'admin' });
  const up = async (u, type = 'image/png', size = 10) => (await (await fetch(`${base}/api/uploads?name=logo`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': type }, body: Buffer.alloc(size, 1) })).json()).id;
  await admin.put('/staff/logo', { icon: await up(admin) }, 403);
  await owner.put('/staff/logo', { icon: await up(owner, 'image/svg+xml') }, 400);
  await owner.put('/staff/logo', { icon: await up(owner, 'image/png', 1048577) }, 400);
  await owner.put('/staff/logo', { icon: await up(member) }, 400);
  await owner.put('/staff/logo', {}, 400);
  const first = await up(owner), second = await up(owner);
  await owner.put('/staff/logo', { icon: first });
  await member.wait('config', (c) => c.icon === first);
  await owner.patch('/staff/settings', { icon: 'x' }); // only the way above can change it
  assert.equal((await (await fetch(`${base}/api/info`)).json()).icon, first, 'the sign-in page needs it too');
  await owner.put('/staff/logo', { icon: second });
  assert.equal((await fetch(`${base}/files/${first}`)).status, 404, 'the old one is gone');
  await owner.put('/staff/logo', { icon: null });
  await member.wait('config', (c) => c.icon === null);

  await member.patch(`/guilds/${g.id}`, { name: 'Mine' }, 403);
  await admin.patch(`/guilds/${g.id}`, { name: 'Night Garden' }, 403);
  await maker.patch(`/guilds/${g.id}`, { name: 'Night Garden', icon: await up(maker) });
  await member.wait('guild.sync', (x) => x.name === 'Night Garden' && x.icon);
  await admin.patch(`/guilds/${other.id}`, { name: 'Mine' }, 404);
  await admin.get(`/guilds/${g.id}/audit`, 403);
});
test('friends, DMs, groups and blocking', async () => {
  const [a, b, c] = [await user(), await user(), await user()];
  await a.post('/dms', { userIds: [b.id] }, 403);
  await befriend(a, b);
  await befriend(a, c);
  const { id } = await a.post('/dms', { userIds: [b.id] });
  assert.equal((await b.post('/dms', { userIds: [a.id] })).id, id);
  await b.del(`/dms/${id}`);
  await a.post(`/channels/${id}/messages`, { sealed: seal('hey') });
  assert.equal((await b.wait('dm.sync')).id, id);
  await c.get(`/channels/${id}/messages`, 404);

  const { id: group } = await a.post('/dms', { userIds: [b.id, c.id] });
  await b.del(`/dms/${group}/recipients/${c.id}`, 403);
  await a.del(`/dms/${group}/recipients/${c.id}`);
  await c.get(`/channels/${group}/messages`, 404);
  await a.del(`/dms/${group}`);
  await b.post(`/channels/${group}/messages`, { sealed: seal('alone') });

  await b.put(`/relationships/${a.id}`, { type: 'blocked' });
  await a.post(`/channels/${id}/messages`, { sealed: seal('hey?') }, 403);
  await a.post('/relationships', { username: b.name }, 403);
});

test('uploads: attach once, unsafe types download, others cannot claim them', async () => {
  const [a, b] = [await user(), await user()];
  const g = await guild(a, b);
  const up = async (u, name, type, data) => (await fetch(`${base}/api/uploads?name=${name}`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': type }, body: data })).json();
  const html = await up(a, 'x.html', 'text/html', '<script>alert(1)</script>');
  const url = `/channels/${g.text}/messages`;
  await b.post(url, { sealed: seal(''), attachments: [html.id] }, 400);
  const m = await a.post(url, { sealed: seal(''), attachments: [html.id] });
  assert.equal(m.attachments[0].id, html.id);
  await a.post(url, { sealed: seal(''), attachments: [html.id] }, 400);
  const res = await fetch(`${base}/files/${html.id}`);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  const part = await fetch(`${base}/files/${html.id}`, { headers: { range: 'bytes=1-6' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'script');
  await a.del(`${url}/${m.id}`);
  assert.equal((await fetch(`${base}/files/${html.id}`)).status, 404);
  assert.equal((await fetch(`${base}/files/..%2Fwhite-rabbit.db`)).status, 404);
  assert.equal((await fetch(`${base}/..%2Fserver%2Fdb.js`)).status, 404);
  await a.patch('/me', { avatar: (await up(a, 'a.svg', 'image/svg+xml', '<svg/>')).id }, 400);
  await a.patch('/me', { avatar: (await up(a, 'a.png', 'image/png', 'fake')).id });
});

test('uploads: large files come in parts, and the limit depends on the rank', async () => {
  const a = await user();
  const put = async (u, url, body, headers = {}) => { const r = await fetch(`${base}/api/uploads${url}`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, ...headers }, body }); return [r.status, await r.json()]; };
  await owner.patch('/staff/settings', { maxUploadMb: 1 });
  const [status, { id }] = await put(a, '?name=x', 'first,');
  assert.equal(status, 200);
  assert.equal((await put(a, `/${id}?at=0`, 'wrong'))[0], 409);
  assert.deepEqual(await put(a, `/${id}?at=6`, 'second'), [200, { size: 12 }]);
  assert.equal(await (await fetch(`${base}/files/${id}`)).text(), 'first,second');
  assert.equal((await put(await user(), `/${id}?at=12`, 'not mine'))[0], 404);
  const big = Buffer.alloc(2.5 * 1048576);
  assert.equal((await put(a, `/${id}?at=12`, big))[0], 413);
  assert.deepEqual(await put(a, `/${id}?at=12`, '!'), [200, { size: 13 }]); // what was there is unharmed
  assert.equal((await put(owner, '?name=x', big))[0], 200);
  await owner.put(`/staff/people/${a.id}/rank`, { rank: 'admin' });
  assert.equal((await put(a, '?name=x', big))[0], 200);
  await owner.patch('/staff/settings', { maxUploadMb: 501 }, 400);
  await owner.patch('/staff/settings', { maxUploadMb: 500 });
});

test('address: the test needs approval, finds what is wrong, and a visitor from outside settles it', async () => {
  const asked = [], site = http.createServer((q, r) => { asked.push(q.url); r.end(JSON.stringify({ ip: '203.0.113.7', port: 443, reachable: false })); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const [port] = [site.address().port], data = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-')), old = base;
  const [p, url] = await boot({ DATA_DIR: data, STUN_PORT: '0', REACH_TEST_URL: `http://127.0.0.1:${port}` });
  base = url;
  try {
    const boss = await user('Boss', { owner: await ownerCode(data) }), other = await user();
    assert.equal(boss.ready.guilds.length, 1); // a community to start with
    assert.deepEqual(boss.ready.guilds[0].channels.filter((c) => c.type !== 'category').map((c) => [c.type, c.name]), [['text', 'Welcome'], ['voice', 'Welcome']]);
    assert.equal((await boss.get('/staff/address')).address, null);
    await other.get('/staff/address', 403);
    await boss.post('/staff/address/test', {}, 400);
    assert.deepEqual(asked, []); // nobody outside is asked before the SuperAdmin agrees
    let a = await boss.post('/staff/address/test', { agreed: true });
    assert.deepEqual([a.reach.state, a.reach.problem, a.ip, asked], ['failed', 'address', '203.0.113.7', ['/port/443', '/port/80']]);
    assert.equal((await boss.wait('staff', (s) => s.reach)).reach.state, 'failed');
    for (const bad of ['203.0.113.7', 'no spaces.com', 'localhost']) await boss.put('/staff/address', { domain: bad }, 400);
    a = await boss.put('/staff/address', { domain: 'https://Chat.Nowhere.invalid/' });
    assert.deepEqual([a.address, a.reach], ['https://chat.nowhere.invalid', null]);
    assert.equal((await other.wait('config')).address, 'https://chat.nowhere.invalid');
    assert.equal((await boss.post('/staff/address/test', { agreed: true })).reach.problem, 'dns');
    const visit = (from) => new Promise((r) => http.get(`${url}/api/info`, { headers: { host: 'chat.nowhere.invalid', 'x-forwarded-for': from } }, (x) => x.resume().on('end', r)));
    boss.events.length = 0;
    await visit('192.168.0.9');
    await boss.quiet('staff');
    await visit('198.51.100.20');
    assert.equal((await boss.wait('staff')).reach.state, 'ok');
    assert.ok(!fs.readFileSync(path.join(data, 'network.json'), 'utf8').includes('203.0.113'));
  } finally { base = old; p.removeAllListeners('exit'); p.kill(); await new Promise((r) => p.on('exit', r)); site.close(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
  const good = { domain: 'a.example', resolved: ['203.0.113.7'], ip: '203.0.113.7', local: 'us', reachable: true };
  for (const [change, problem] of [[{}, null], [{ local: null }, null], [{ domain: null }, 'address'], [{ resolved: [] }, 'dns'], [{ resolved: ['198.51.100.1'] }, 'elsewhere'], [{ local: 'nothing' }, 'https'], [{ reachable: false, local: 'certificate' }, 'port'], [{ reachable: false, routerIp: '203.0.113.7' }, 'port'], [{ other: true, local: 'certificate' }, 'taken'], [{ reachable: false, routerIp: '100.70.1.2' }, 'shared'], [{ local: 'certificate' }, 'certificate'], [{ local: 'other' }, 'other']]) assert.equal(judge({ ...good, ...change }), problem);
  for (const ip of ['10.0.0.1', '172.20.1.1', '192.168.1.1', '100.100.1.1', '127.0.0.1', '::1']) assert.equal(isPublic(ip), false);
  assert.ok(isPublic('172.32.0.1') && isPublic('8.8.8.8'));
});

test('pictures above the channels: the server\'s by its managers, a community\'s by those who manage it', async () => {
  const [a, b] = [await user(), await user()], g = await guild(a, b), put = async (u, type = 'image/png', size = 90) => (await (await fetch(`${base}/api/uploads?name=picture`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': type }, body: Buffer.alloc(size, 1) })).json()).id;
  const there = async (id) => (await fetch(`${base}/files/${id}`)).status, url = `/guilds/${g.id}`;
  await b.patch(url, { banner: { file: await put(b), at: null } }, 403);
  const first = await put(a);
  await a.patch(url, { banner: { file: first, at: null } });
  assert.deepEqual((await latest(b, g.id)).banner, { id: first, at: null });
  await a.patch(url, { name: 'Same picture' });
  assert.equal((await latest(a, g.id)).banner.id, first);
  const second = await put(a, 'image/gif');
  for (const at of [[0, 0, 9], [0, 0], [-1, 0, 1], ['0', 0, 1], 'x']) await a.patch(url, { banner: { file: second, at } }, 400);
  await a.patch(url, { banner: { file: await put(a, 'image/svg+xml'), at: null } }, 400);
  await a.patch(url, { banner: { file: await put(a, 'image/png', 5 * 1048576 + 1), at: null } }, 400);
  await a.patch(url, { banner: { file: second, at: [10, 20.5, 2] } });
  assert.deepEqual([(await latest(b, g.id)).banner, await there(first), await there(second)], [{ id: second, at: [10, 20.5, 2] }, 404, 200]);
  assert.ok((await a.get(`/guilds/${g.id}/audit`)).some((l) => l.action === 'changed the picture above the channels'));
  await a.patch(url, { banner: null });
  assert.deepEqual([(await latest(b, g.id)).banner, await there(second)], [undefined, 404]);

  const third = await put(a, 'image/gif');
  await a.put('/staff/banner', { banner: { file: third, at: null } }, 403);
  await owner.put(`/staff/people/${a.id}/rank`, { rank: 'moderator' });
  await a.put('/staff/banner', { banner: { file: third, at: null } }, 403);
  await owner.put(`/staff/people/${a.id}/rank`, { rank: 'admin' });
  await a.put('/staff/banner', { banner: { file: third, at: [50, 50, 1] } });
  await b.wait('config', (c) => c.banner?.id === third);
  await a.put('/staff/banner', { banner: null });
  assert.equal(await there(third), 404);
  const last = await put(a);
  await a.patch(url, { banner: { file: last, at: null } });
  await a.del(url);
  assert.equal(await there(last), 404, 'it goes with its community');
});

test('shared templates: known settings only, limits of the SuperAdmin, removed by whoever added them or the staff', async () => {
  const [a, b] = [await user(), await user()], look = { name: 'Night pier', light: { ground: '#112233', panel: '#ffffff', accent: '#ff0000' }, dark: {}, round: 9, evil: 'url(x)', picture: { id: 'above-x' } };
  const put = async (u) => (await (await fetch(`${base}/api/uploads?name=picture`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': 'image/gif' }, body: Buffer.alloc(90, 1) })).json()).id;
  const { id } = await a.post('/looks', { look });
  await b.wait('looks');
  const seen = (await b.get('/looks')).looks.find((l) => l.id === id);
  assert.deepEqual([seen.look.name, seen.look.light.ground, seen.look.round, seen.look.evil, seen.look.picture, seen.mine, seen.by, seen.picture], ['Night pier', '#112233', 9, undefined, undefined, false, undefined, undefined]);
  assert.equal((await owner.get('/looks')).looks.find((l) => l.id === id).by, a.name);
  for (const bad of [null, 'x', [], {}]) await a.post('/looks', { look: bad }, 400);
  await b.put(`/looks/${id}`, { look }, 403);
  await b.del(`/looks/${id}`, 403);
  const file = await put(a);
  await a.put(`/looks/${id}`, { look: { ...look, name: 'Day pier' }, picture: { file, at: [1, 2, 3] } });
  const now = (await a.get('/looks')).looks.find((l) => l.id === id);
  assert.deepEqual([now.look.name, now.picture, now.mine], ['Day pier', { id: file, at: [1, 2, 3] }, true]);
  await owner.patch('/staff/settings', { looksEach: 1 });
  assert.equal((await a.get('/looks')).each, 1);
  await a.post('/looks', { look }, 400);
  await owner.patch('/staff/settings', { looksEach: 10, looksTotal: 1 });
  await b.post('/looks', { look }, 400);
  await owner.patch('/staff/settings', { looksTotal: 200 });
  await owner.patch('/staff/settings', { looksEach: -1 }, 400);
  await owner.del(`/looks/${id}`);
  assert.equal((await fetch(`${base}/files/${file}`)).status, 404);
  assert.ok((await owner.get('/staff/log')).some((l) => l.action === 'removed a template of' && l.detail === 'Day pier'));
  const mine = await put(b);
  await b.post('/looks', { look, picture: { file: mine, at: null } });
  await b.post('/me/delete', { login: b.login });
  assert.deepEqual([(await a.get('/looks')).looks.length, (await fetch(`${base}/files/${mine}`)).status], [0, 404]);
});

test('soundboard: one for the whole server, up to 2 MB, deleted by whoever added it or a moderator', async () => {
  const [a, b, c] = [await user(), await user(), await user()]; // they share no community
  const upload = async (u, size, type = 'audio/mpeg') => (await (await fetch(`${base}/api/uploads?name=sound`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': type }, body: Buffer.alloc(size, 1) })).json()).id;
  const add = async (u, name, size = 100) => (await u.post('/sounds', { file: await upload(u, size), name, emoji: '🎉' })).id;
  const id = await add(a, 'Party', 2 * 1048576);
  await b.wait('sounds');
  const [seen] = await b.get('/sounds');
  assert.deepEqual({ ...seen, file: null }, { id, file: null, name: 'Party', emoji: '🎉', mine: false }); // not who added it
  assert.equal((await fetch(`${base}/files/${seen.file}`)).headers.get('content-type'), 'audio/mpeg');
  assert.equal((await a.get('/sounds'))[0].mine, true);
  assert.equal((await owner.get('/sounds'))[0].by, a.name);

  await a.post('/sounds', { file: await upload(a, 2 * 1048576 + 1), name: 'Big', emoji: '🎉' }, 400);
  await a.post('/sounds', { file: await upload(a, 10, 'text/html'), name: 'Page', emoji: '🎉' }, 400);
  await a.post('/sounds', { file: await upload(a, 10), name: 'Text', emoji: 'ha' }, 400);
  await b.post('/sounds', { file: await upload(a, 10), name: 'Not mine', emoji: '🎉' }, 400);
  await b.post('/sounds', { file: seen.file, name: 'Again', emoji: '🎉' }, 400);
  assert.equal((await fetch(`${base}/api/sounds`)).status, 401);

  await b.del(`/sounds/${id}`, 403);
  await a.del(`/sounds/${id}`);
  assert.equal((await fetch(`${base}/files/${seen.file}`)).status, 404);
  await owner.del(`/sounds/${await add(b, 'Rude')}`);
  await add(c, 'Leaving');
  const { file } = (await a.get('/sounds'))[0];
  await c.post('/me/delete', { login: c.login });
  assert.deepEqual(await a.get('/sounds'), []);
  assert.equal((await fetch(`${base}/files/${file}`)).status, 404);
});

test('soundboard files lose their titles and pictures', async () => {
  const run = async (...parts) => { const { sound, hidden } = await cleanSound(new File(parts, 'f')); return [Buffer.from(await sound.arrayBuffer()), sound.type, hidden]; };
  const music = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0]), Buffer.alloc(300, 5)]), tag = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\x01\x02', 'latin1'), Buffer.alloc(130, 'Ada')]);
  const ape = Buffer.alloc(32); ape.write('APETAGEX'); ape.writeUInt32LE(32 + 20, 12);
  const old = Buffer.alloc(128); old.write('TAGAda');
  assert.deepEqual(await run(tag, music, Buffer.alloc(20, 'Ada'), ape, old), [music, 'audio/mpeg', false]);
  assert.deepEqual(await run(music), [music, 'audio/mpeg', false]);
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.write(type); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, data]); };
  const riff = (...c) => { const body = Buffer.concat([Buffer.from('WAVE'), ...c]); return chunk('RIFF', body); };
  const [fmt, data] = [chunk('fmt ', Buffer.alloc(16)), chunk('data', Buffer.alloc(40, 7))];
  assert.deepEqual(await run(riff(fmt, chunk('LIST', Buffer.from('Ada ')), data)), [riff(fmt, data), 'audio/wav', false]);
  assert.deepEqual((await run('OggS and more')).slice(1), ['audio/ogg', true]);
  for (const bad of ['<html>', '', 'ID3']) await assert.rejects(run(bad), /can't be used/);
});

test('an address nobody can look up gets an answer, and the server carries on', async () => {
  const ask = (url, method = 'GET') => new Promise((done, bad) => http.request(base + url, { method, agent: false }, (res) => { res.resume().on('end', () => done(res.statusCode)); }).on('error', bad).end());
  const long = 'a'.repeat(300), accents = '%C3%A9'.repeat(200); // 200 characters, but 400 bytes, which is more than a file name can have
  for (const method of ['GET', 'HEAD']) {
    assert.equal(await ask(`/${long}`, method), 200, 'like any other address of the app');
    assert.equal(await ask(`/${long}.php`, method), 404);
    assert.equal(await ask(`/${accents}`, method), 200);
    assert.equal(await ask(`/${accents}.php`, method), 404);
    assert.equal(await ask(`/files/${long}`, method), 404);
    for (const start of ['/', '/files/', '/api/', '/?q=']) assert.equal(await ask(start + 'abc/'.repeat(1500), method), 414);
  }
  assert.equal(await ask(`/api/${long}`), 404);
  assert.equal(await ask('/%'), 400);
  for (const path of ['/', '/invite/abcDEF123', `/owner/${'x'.repeat(64)}`, '/api/info']) assert.equal(await ask(path), 200, 'normal addresses still work');
  assert.equal(server.exitCode, null);
});
test('versions: strangers only learn whether their app fits, the team sees the number', async () => {
  const info = await (await fetch(`${base}/api/info`)).json(), { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(tooOld(info), null);
  assert.ok(!JSON.stringify(info).includes(version));
  assert.equal(tooOld({}), null); // servers from before the numbers existed
  assert.equal(tooOld({ api: 99, oldestApp: 99 }), 'app');
  assert.equal(tooOld({ api: 0, oldestApp: 0 }), 'server');
  assert.equal(APP, JSON.parse(fs.readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8')).version);
});

test('ports: the router is only asked after approval, and never takes a port from another computer', async () => {
  const entries = new Map([['TCP 80', '192.168.1.50']]), calls = [];
  const router = http.createServer((q, r) => {
    let body = '';
    q.on('data', (d) => (body += d)).on('end', () => {
      if (q.method === 'GET') return r.end('<root><device><friendlyName>Test Box</friendlyName><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl</controlURL></service></serviceList></device></root>');
      const action = /#(\w+)/.exec(q.headers.soapaction)[1], field = (n) => new RegExp(`<${n}>([^<]*)<`).exec(body)?.[1], key = `${field('NewProtocol')} ${field('NewExternalPort')}`;
      calls.push(action);
      const refuse = (code) => { r.statusCode = 500; r.end(`<e><errorCode>${code}</errorCode><errorDescription>No</errorDescription></e>`); };
      if (action === 'GetExternalIPAddress') return r.end('<a><NewExternalIPAddress>203.0.113.7</NewExternalIPAddress></a>');
      if (action === 'GetSpecificPortMappingEntry') return entries.has(key) ? r.end(`<a><NewInternalClient>${entries.get(key)}</NewInternalClient><NewInternalPort>${key.split(' ')[1]}</NewInternalPort></a>`) : refuse(714);
      if (action === 'AddPortMapping') { if (field('NewLeaseDuration') !== '0') return refuse(725); entries.set(key, field('NewInternalClient')); return r.end('<a/>'); }
      entries.delete(key);
      r.end('<a/>');
    });
  });
  await new Promise((r) => router.listen(0, '127.0.0.1', r));
  const ssdp = dgram.createSocket('udp4');
  ssdp.on('message', (m, from) => ssdp.send(`HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:${router.address().port}/d.xml\r\n\r\n`, from.port, from.address));
  await new Promise((r) => ssdp.bind(0, '127.0.0.1', r));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-')), old = base, [p, url] = await boot({ DATA_DIR: data, STUN_PORT: '34790', UPNP_TEST: `127.0.0.1:${ssdp.address().port}` });
  base = url;
  try {
    const boss = await user('Boss', { owner: await ownerCode(data) }), other = await user();
    await other.get('/staff/ports', 403);
    let r = await boss.get('/staff/ports');
    assert.deepEqual(r.ports.map((x) => [x.protocol, x.port, x.router]), [['TCP', 443, 'closed'], ['TCP', 80, 'other'], ['UDP', 34790, 'closed']]);
    assert.deepEqual([r.router, r.ports[2].running], [{ name: 'Test Box', ip: '203.0.113.7', shared: false }, true]);
    await boss.post('/staff/ports/router', { agreed: true }, 400); // no name yet
    await boss.put('/staff/address', { domain: 'chat.example.com' });
    await boss.post('/staff/ports/router', {}, 400);
    await boss.post('/staff/ports/firewall', {}, 400);
    assert.ok(!calls.includes('AddPortMapping'));
    assert.match((await boss.post('/staff/ports/router', { agreed: true }, 502)).error, /TCP 80: .*another computer/);
    assert.equal(entries.get('TCP 80'), '192.168.1.50');
    entries.delete('TCP 80');
    r = await boss.post('/staff/ports/router', { agreed: true });
    assert.deepEqual(r.ports.map((x) => x.router), ['open', 'open', 'open']);
    r = await boss.del('/staff/ports/router');
    assert.deepEqual([r.ports.map((x) => x.router), entries.size], [['closed', 'closed', 'closed'], 0]);
  } finally { base = old; p.removeAllListeners('exit'); p.kill(); await new Promise((r) => p.on('exit', r)); router.close(); ssdp.close(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
});

test('voice: join, signalling only within the call, removal on losing access', async () => {
  const [a, b, c] = [await user(), await user(), await user()];
  const g = await guild(a, b, c);
  a.send('voice.join', { channelId: g.voice });
  assert.deepEqual((await a.wait('voice.joined')).peers, []);
  b.send('voice.join', { channelId: g.voice });
  assert.deepEqual((await b.wait('voice.joined')).peers, [a.id]);
  c.send('voice.signal', { to: a.id, sealed: 'spoof' });
  b.send('voice.signal', { to: a.id, sealed: 'offer' });
  assert.deepEqual(await a.wait('voice.signal'), { from: b.id, channelId: g.voice, sealed: 'offer' });
  await a.put(`/channels/${g.voice}/overwrites/${g.id}`, { allow: 0, deny: 32 });
  await b.wait('voice.left');
  await a.wait('voice.state', (v) => v.userId === b.id && v.left);
  a.ws.close();
  await c.wait('voice.state', (v) => v.userId === a.id && v.left);
});

test('the built-in STUN service tells callers their address', async () => {
  const socket = dgram.createSocket('udp4');
  const id = Buffer.from('0123456789ab');
  const answer = new Promise((r) => socket.on('message', r));
  socket.send(Buffer.concat([Buffer.from([0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]), id]), 34780, '127.0.0.1');
  const reply = await answer;
  const { port } = socket.address();
  socket.close();
  assert.equal(reply.readUInt16BE(0), 0x0101);
  assert.deepEqual(reply.subarray(8, 20), id);
  assert.equal(reply.readUInt16BE(26) ^ 0x2112, port);
  assert.equal((reply.readUInt32BE(28) ^ 0x2112a442) >>> 0, 0x7f000001);
});

test('the call relay only serves people in a call, and only among themselves', async () => {
  const people = [await user(), await user(), await user()], [a, b, c] = people;
  const g = await guild(...people), { id: other } = await a.post(`/guilds/${g.id}/channels`, { type: 'voice', name: 'Other' });
  const join = async (u, channelId) => { u.send('voice.join', { channelId }); return (await u.wait('voice.joined', (v) => v.channelId === channelId)).relay; };
  const attr = (kind, v) => { const o = Buffer.alloc(4 + v.length + (-v.length & 3)); o.writeUInt16BE(kind, 0); o.writeUInt16BE(v.length, 2); v.copy(o, 4); return o; };
  const sockets = [];
  /** The smallest TURN client that will do. */
  const turn = ({ username, credential }) => {
    const socket = dgram.createSocket('udp4'), got = [];
    sockets.push(socket);
    socket.on('message', (m) => got.push(m));
    const next = async (test, ms = 2000) => { for (const end = Date.now() + ms; Date.now() < end;) { const i = got.findIndex(test); if (i >= 0) return got.splice(i, 1)[0]; await new Promise((r) => setTimeout(r, 5)); } return null; };
    const read = (m, kind) => { for (let i = 20; i < m.length; i += 4 + ((m.readUInt16BE(i + 2) + 3) & ~3)) if (m.readUInt16BE(i) === kind) return m.subarray(i + 4, i + 4 + m.readUInt16BE(i + 2)); };
    const send = (type, attributes, key) => {
      const id = crypto.randomBytes(12), body = Buffer.concat(attributes), head = Buffer.alloc(8);
      head.writeUInt16BE(type, 0); head.writeUInt16BE(body.length + (key ? 24 : 0), 2); head.writeUInt32BE(0x2112a442, 4);
      let m = Buffer.concat([head, id, body]);
      if (key) m = Buffer.concat([m, attr(8, crypto.createHmac('sha1', key).update(m).digest())]);
      socket.send(m, 34780, '127.0.0.1');
      return next((x) => x.subarray(8, 20).equals(id), type === 0x16 ? 0 : 2000);
    };
    let nonce;
    const ask = (type, ...attributes) => send(type, [...attributes, attr(6, Buffer.from(username)), attr(0x14, Buffer.from('white-rabbit')), attr(0x15, nonce)], crypto.createHash('md5').update(`${username}:white-rabbit:${credential}`).digest());
    const allocate = async () => { nonce = read(await send(3, []), 0x15); return ask(3, attr(0x19, Buffer.from([17, 0, 0, 0]))); };
    return { allocate, ask, read, send, next };
  };
  const ok = (m) => m.readUInt16BE(0) & 0x100 && !(m.readUInt16BE(0) & 0x10);
  const [ra, rb, rc] = [await join(a, g.voice), await join(b, g.voice), await join(c, other)];
  assert.ok(!ok(await turn({ ...ra, credential: 'guess' }).allocate()));
  assert.ok(!ok(await turn({ username: 'nobody', credential: 'x' }).allocate()));
  const [ta, tb, tc] = [turn(ra), turn(rb), turn(rc)], at = [];
  for (const t of [ta, tb, tc]) { const r = await t.allocate(); assert.ok(ok(r)); at.push(Buffer.from(t.read(r, 0x16))); }
  for (const [t, peers] of [[ta, [1, 2]], [tb, [0, 2]], [tc, [0, 1]]]) for (const p of peers) assert.ok(ok(await t.ask(8, attr(0x12, at[p]))));
  const isData = (m) => m.readUInt16BE(0) === 0x17;
  await ta.send(0x16, [attr(0x12, at[1]), attr(0x13, Buffer.from('hello'))]);
  const heard = await tb.next(isData);
  assert.equal(tb.read(heard, 0x13).toString(), 'hello');
  assert.deepEqual(tb.read(heard, 0x12), at[0]); // the relay's address, not the sender's
  await tc.send(0x16, [attr(0x12, at[1]), attr(0x13, Buffer.from('from another call'))]);
  assert.equal(await tb.next(isData, 200), null);
  // Channels, which carry nearly everything.
  assert.ok(ok(await ta.ask(9, attr(0x0c, Buffer.from([0x40, 1, 0, 0])), attr(0x12, at[1]))));
  assert.ok(!ok(await ta.ask(9, attr(0x0c, Buffer.from([0x40, 1, 0, 0])), attr(0x12, at[2]))));
  // Leaving ends the access at once.
  b.send('voice.leave');
  await b.wait('voice.left');
  assert.ok(!ok(await tb.ask(4)));
  assert.ok(!ok(await turn(rb).allocate()));
  sockets.forEach((s) => s.close());
});

test('presence: invisible looks offline to others', async () => {
  const [a, b] = [await user(), await user()];
  await befriend(a, b);
  await a.patch('/me', { status: 'invisible' });
  await b.wait('user.update', (u) => u.id === a.id && u.status === 'offline');
  assert.equal((await a.wait('me.update', (u) => u.chosenStatus === 'invisible')).status, 'offline');
});

test('only encrypted messages are accepted, and nothing listens unencrypted on a network', async () => {
  const a = await user();
  const g = await guild(a);
  const url = `/channels/${g.text}/messages`;
  await a.post(url, { content: 'plain' }, 400);
  await a.post(url, { sealed: { body: 'plain' } }, 400);
  await a.post(url, { sealed: { ...seal('x'), body: 'plain' } }, 400);
  const p = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], { env: { ...process.env, PORT: '0', HOST: '0.0.0.0', DATA_DIR: dir } });
  assert.equal(await new Promise((r) => p.on('exit', r)), 1);
});

test('the client works out the same readers for a channel as the server', async () => {
  const people = [await user(), await user(), await user(), await user()];
  const [a, b, c, d] = people;
  const g = await guild(...people);
  const role = async (name, who, perms) => { const { id } = await a.post(`/guilds/${g.id}/roles`, { name }); if (perms) await a.patch(`/guilds/${g.id}/roles/${id}`, { perms }); await a.patch(`/guilds/${g.id}/members/${who.id}`, { roles: [id] }); return id; };
  const [rb, rc] = [await role('b', b), await role('c', c)];
  await role('admin', d, 262144);
  const { id: category } = await a.post(`/guilds/${g.id}/channels`, { type: 'category', name: 'Hidden', private: true });
  const { id: inherits } = await a.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'inherits', parentId: category });
  const { id: own } = await a.post(`/guilds/${g.id}/channels`, { type: 'text', name: 'own', parentId: category });
  await a.put(`/channels/${category}/overwrites/${rb}`, { allow: 1, deny: 0 });
  await a.put(`/channels/${own}/overwrites/${rc}`, { allow: 0, deny: 1 });
  await a.post(`/channels/${inherits}/threads`, { name: 't' });
  const seen = await latest(a, g.id);
  for (const channel of seen.channels) {
    if (channel.type === 'category') continue;
    const server = [];
    for (const p of people) if ((await latest(p, g.id)).channels.some((x) => x.id === channel.id)) server.push(p.id);
    assert.deepEqual(viewersOf(seen, channel).sort(), server.sort(), channel.name);
  }
});

test('speed test: for people with an account, sizes are limited, and bytes arrive whole', async () => {
  const u = await user(), headers = { authorization: `Bearer ${u.token}` }, url = `${base}/api/speed`;
  assert.equal((await fetch(`${url}?bytes=10`)).status, 401);
  assert.equal((await (await fetch(`${url}?bytes=70000`, { headers })).arrayBuffer()).byteLength, 70000);
  for (const bytes of ['0', '-1', '99999999', 'x', '1.5']) assert.equal((await fetch(`${url}?bytes=${bytes}`, { headers })).status, 400);
  assert.deepEqual(await (await fetch(url, { method: 'POST', headers, body: new Uint8Array(70000) })).json(), { bytes: 70000 });
  assert.equal((await fetch(url, { method: 'POST', headers, body: new Uint8Array((16 << 20) + 1) })).status, 413);
});
test('keys: identity changes need the login secret, strangers get nothing', async () => {
  const [a, b, stranger] = [await user(), await user(), await user()];
  await guild(a, b);
  const id = (u) => `@${u.id}:wr`;
  const key = (u, k) => ({ user_id: id(u), usage: ['x'], keys: { [`ed25519:${k}`]: k } });
  const keys = (u, k) => ({ master_key: key(u, k), self_signing_key: key(u, k), user_signing_key: key(u, k) });
  await a.post('/keys/identity', { keys: keys(a, 'one'), login: a.login });
  await a.post('/keys/identity', { keys: keys(a, 'two') }, 403);
  await a.post('/keys/identity', { keys: keys(b, 'two'), login: a.login }, 400);
  await a.put('/keys/vault', { sealed: 'x' }, 403);
  const device = { user_id: id(a), device_id: a.deviceId, algorithms: [], keys: { k: '1' } };
  await b.post('/keys/upload', { device_keys: device }, 403);
  await a.post('/keys/upload', { device_keys: device, one_time_keys: { 'signed_curve25519:A': { key: 'A' } }, fallback_keys: { 'signed_curve25519:F': { key: 'F' } } });
  await a.post('/keys/upload', { device_keys: { ...device, keys: { k: '2' } } }, 409);
  const ask = (u) => u.post('/keys/query', { device_keys: { [id(a)]: [] } });
  assert.deepEqual(Object.keys((await ask(b)).device_keys[id(a)]), [a.deviceId]);
  assert.deepEqual((await ask(b)).user_signing_keys, {});
  assert.deepEqual((await ask(stranger)).device_keys, {});
  const claim = async (u) => Object.keys((await u.post('/keys/claim', { one_time_keys: { [id(a)]: { [a.deviceId]: 'signed_curve25519' } } })).one_time_keys[id(a)]?.[a.deviceId] ?? {})[0];
  assert.equal(await claim(stranger), undefined);
  assert.equal(await claim(b), 'signed_curve25519:A');
  assert.equal(await claim(b), 'signed_curve25519:F');
  const mail = { [id(a)]: { [a.deviceId]: { ciphertext: 'c' } } };
  await stranger.post('/keys/send', { type: 'm.room.encrypted', messages: mail });
  await a.quiet('to_device');
  await b.post('/keys/send', { type: 'm.room.encrypted', messages: mail });
  const got = await a.wait('to_device');
  assert.equal(got.events[0].sender, id(b));
  a.send('to_device.done', { upTo: got.upTo });
});

test('forum: boards, topics and replies, each read by itself, and moderation', async () => {
  const boss = await user('forumboss'), ann = await user('forumann'), bob = await user('forumbob'), g = await guild(boss, ann, bob);
  const { id: f } = await boss.post(`/guilds/${g.id}/channels`, { type: 'forum', name: 'Town Square', openHistory: true });
  const seen = (await latest(ann, g.id)).channels.find((c) => c.id === f);
  assert.deepEqual([seen.type, seen.name, seen.openHistory, seen.rules.topics], ['forum', 'Town Square', true, 0]);
  const look = async (u) => (await u.get(`/channels/${f}/forum`)).boards;
  const [top, general] = await look(ann);
  assert.deepEqual([top.name, top.topicsHere, top.parent, general.name, general.topicsHere, general.parent], ['General', false, null, 'Discussion', true, top.id]);
  await ann.post(`/channels/${f}/topics`, { board: top.id, sealed: seal('x') }, 400);
  await ann.post(`/channels/${f}/boards`, { name: 'Mine' }, 403);
  const { id: news } = await boss.post(`/channels/${f}/boards`, { name: 'News', about: 'From the team', staffOnly: true });
  await boss.patch(`/channels/${f}/boards/${news}`, { place: 0 });
  assert.deepEqual((await look(ann)).map((b) => b.name), ['Discussion', 'News', 'General']);

  await ann.post(`/channels/${f}/topics`, { board: news, sealed: seal('x') }, 403);
  await ann.post(`/channels/${f}/topics`, { board: general.id, sealed: 'plain' }, 400);
  const t = await ann.post(`/channels/${f}/topics`, { board: general.id, sealed: seal('first') });
  assert.equal(t.topicId, t.id);
  assert.equal((await bob.wait('message.create', (m) => m.id === t.id)).topicId, t.id);
  await bob.post(`/channels/${f}/messages`, { sealed: seal('no topic') }, 400);
  const r = await bob.post(`/channels/${f}/messages`, { topic: t.id, sealed: seal('reply') });
  assert.deepEqual((await ann.wait('message.create', (m) => m.id === r.id)).mentions, [ann.id], 'who started a topic hears about replies');
  const list = async (u, board = general.id) => (await u.get(`/channels/${f}/topics?board=${board}`)).topics;
  let [row] = await list(ann);
  assert.deepEqual([row.id, row.sealed.ciphertext, row.topic.replies, row.topic.fresh, row.topic.mentions, row.topic.last.by.id], [t.id, 'first', 1, true, 1, bob.id]);
  assert.equal((await list(bob))[0].topic.fresh, false);
  assert.equal((await list(boss))[0].topic.fresh, true);
  let page = await ann.get(`/channels/${f}/topics/${t.id}?fresh`);
  assert.deepEqual([page.goTo, page.posts.length, page.first.id, page.written[bob.id]], [r.id, 2, t.id, 1]);
  await ann.post(`/channels/${f}/forum/read`, { topic: t.id, post: r.id });
  assert.equal((await list(ann))[0].topic.fresh, false);
  await boss.post(`/channels/${f}/forum/read`);
  assert.deepEqual((await look(boss)).map((b) => b.fresh), [false, false, false]);

  for (let i = 0; i < 22; i++) await bob.post(`/channels/${f}/messages`, { topic: t.id, sealed: seal(`r${i}`) });
  page = await ann.get(`/channels/${f}/topics/${t.id}?page=9`);
  assert.deepEqual([page.page, page.pages, page.posts.length, page.start], [2, 2, 4, 20]);
  assert.equal((await ann.get(`/channels/${f}/topics/${t.id}?post=${r.id}`)).page, 1);

  // Moderating. The server never needs to read anything for it.
  await ann.patch(`/channels/${f}/topics/${t.id}`, { pinned: true }, 403);
  await boss.patch(`/channels/${f}/topics/${t.id}`, { pinned: true, locked: true });
  await bob.wait('forum', (d) => d.channelId === f);
  await bob.post(`/channels/${f}/messages`, { topic: t.id, sealed: seal('late') }, 403);
  await bob.patch(`/channels/${f}/messages/${r.id}`, { sealed: seal('edit') }, 403);
  await boss.post(`/channels/${f}/messages`, { topic: t.id, sealed: seal('closing words') });
  await boss.patch(`/channels/${f}/topics/${t.id}`, { board: news, locked: false });
  assert.equal((await list(ann)).length, 0);
  [row] = await list(ann, news);
  assert.deepEqual([row.topic.pinned, row.topic.locked, row.topic.board], [true, false, news]);
  await boss.post(`/channels/${f}/boards/${news}/remove`, {}, 400);
  await boss.post(`/channels/${f}/boards/${news}/remove`, { to: general.id });
  await boss.post(`/channels/${f}/boards/${general.id}/remove`, { to: top.id }, 400);
  await boss.post(`/channels/${f}/boards/${top.id}/remove`);
  assert.deepEqual((await look(ann)).map((b) => [b.name, b.parent]), [['Discussion', null]], 'what was inside moves up');
  await boss.post(`/channels/${f}/boards/${general.id}/remove`, {}, 400);
  await ann.del(`/channels/${f}/messages/${t.id}`, 400);
  await ann.del(`/channels/${f}/topics/${t.id}`, 403); // others have replied
  const last = (await ann.get(`/channels/${f}/topics/${t.id}?page=2`)).posts.at(-1);
  await boss.del(`/channels/${f}/messages/${last.id}`);
  assert.equal((await list(ann))[0].topic.last.by.id, bob.id);
  await boss.del(`/channels/${f}/topics/${t.id}`);
  assert.equal((await bob.wait('message.delete', (d) => d.id === t.id)).topicId, t.id);
  assert.deepEqual(await list(ann), []);
  await bob.get(`/channels/${f}/topics/${t.id}`, 404);
  const own = await ann.post(`/channels/${f}/topics`, { board: general.id, sealed: seal('mine') });
  await ann.del(`/channels/${f}/topics/${own.id}`);
  assert.ok((await boss.get(`/guilds/${g.id}/audit`)).some((a) => a.action === 'pinned a topic of'));

  // Someone new starts with everything read, and a private forum stays closed.
  await ann.post(`/channels/${f}/topics`, { board: general.id, sealed: seal('before') });
  const cat = await user('forumcat');
  await cat.post(`/invites/${(await boss.post(`/guilds/${g.id}/invites`)).code}`);
  assert.equal((await list(cat))[0].topic.fresh, false);
  const { id: secret } = await boss.post(`/guilds/${g.id}/channels`, { type: 'forum', name: 'Staff', private: true });
  await cat.get(`/channels/${secret}/forum`, 404);
  await boss.del(`/channels/${f}`);
  await ann.get(`/channels/${f}/forum`, 404);
});

test('forum: levels, banner and titles that admins choose', async () => {
  const boss = await user('levelboss'), ann = await user('levelann'), g = await guild(boss, ann), { id: f } = await boss.post(`/guilds/${g.id}/channels`, { type: 'forum', name: 'Deep' });
  const url = `/channels/${f}`, look = () => ann.get(`${url}/forum`), add = async (name, parent, code) => (await boss.post(`${url}/boards`, { name, parent, topicsHere: true }, code))?.id;
  let now = await look();
  assert.deepEqual([now.banner, now.levels, now.words, now.styles], [null, [null, null], {}, {}]);
  const [general, talk] = now.boards.map((b) => b.id);
  await add('Too deep', talk, 400);
  const setup = { levels: [{ one: 'World', many: 'Worlds' }, null, { one: 'Room' }], words: { topic: { one: 'Quest', many: 'Quests' } }, styles: { forum: { font: 'Oxanium', size: 40, color: '#FF0000', bold: true, evil: 'url(x)' }, 1: {}, 9: { size: 20 } } };
  await ann.patch(`${url}/forum`, setup, 403);
  await boss.patch(`${url}/forum`, setup);
  await ann.wait('forum', (d) => d.channelId === f);
  now = await look();
  assert.deepEqual([now.levels, now.words, now.styles], [[{ one: 'World', many: 'Worlds' }, null, { one: 'Room', many: 'Room' }], { topic: { one: 'Quest', many: 'Quests' }, post: null }, { forum: { font: 'Oxanium', size: 40, color: '#ff0000', bold: true } }], 'only what is known is kept');
  for (const bad of [{ levels: [] }, { levels: Array(6).fill(null) }, { levels: 'x' }, { words: null, levels: [{ one: '' }] }, { styles: { forum: { font: 'x; background: url(//evil)' } } }, { styles: { forum: { color: 'red' } } }, { styles: { topic: { size: 900 } } }, { styles: { topic: { align: 'x' } } }, { banner: { id: 'nope', width: 6, height: 1 } }]) await boss.patch(`${url}/forum`, bad, 400);

  const room = await add('Room 1', talk);
  await add('Room 2', room, 400);
  await boss.patch(`${url}/forum`, { levels: [null, null] }, 400);
  await boss.patch(`${url}/boards/${general}`, { parent: room }, 400);
  await boss.patch(`${url}/boards/${general}`, { parent: general }, 400);
  const other = await add('Other', null);
  await boss.patch(`${url}/boards/${general}`, { parent: other }, 400); // it brings two more levels along
  await boss.patch(`${url}/boards/${talk}`, { parent: other, place: 0, style: { italic: true } });
  const b = (await look()).boards.find((x) => x.id === talk);
  assert.deepEqual([b.parent, b.style, b.name], [other, { italic: true }, 'Discussion']);
  await boss.patch(`${url}/boards/${talk}`, { style: null });
  assert.equal((await look()).boards.find((x) => x.id === talk).style, null);
  await boss.post(`${url}/boards/${talk}/remove`);
  assert.equal((await look()).boards.find((x) => x.id === room).parent, other);
  await boss.patch(`${url}/forum`, { levels: [null, null] });

  const picture = async () => (await (await fetch(`${base}/api/uploads?name=banner`, { method: 'POST', headers: { authorization: `Bearer ${boss.token}`, 'content-type': 'image/png' }, body: Buffer.alloc(9, 1) })).json()).id, one = await picture(), exists = async (id) => (await fetch(`${base}/files/${id}`)).status;
  await boss.patch(`${url}/forum`, { banner: { id: one, width: 1200, height: 300 } });
  await boss.patch(`${url}/forum`, { styles: {} });
  assert.deepEqual((await look()).banner, { id: one, width: 1200, height: 300 }, 'it stays when something else changes');
  const two = await picture();
  await boss.patch(`${url}/forum`, { banner: { id: two, width: 1200, height: 200 } });
  assert.deepEqual([await exists(one), await exists(two)], [404, 200]);
  await boss.del(url);
  assert.equal(await exists(two), 404, 'the banner goes with the forum');
});

test('forum: whoever manages the community decides how high someone has to stand for each thing', async () => {
  const boss = await user('rulesboss'), ann = await user('rulesann'), g = await guild(boss, ann);
  const make = async (name) => (await boss.post(`/guilds/${g.id}/channels`, { type: 'forum', name })).id;
  const [one, two] = [await make('One'), await make('Two')], rules = (o) => ({ topics: 0, replies: 0, files: 0, moderate: 0, boards: 0, ...o }), set = (u, forumRules, s) => u.patch(`/guilds/${g.id}`, { forumRules }, s);
  await set(ann, { all: rules(), own: {} }, 403);
  await set(boss, { all: rules({ topics: 9 }), own: {} }, 400);
  await set(boss, { all: rules({ topics: 1 }), own: { [two]: rules({ replies: 2 }), nowhere: rules() } });
  const rule = async (id) => (await latest(ann, g.id)).channels.find((c) => c.id === id).rules;
  assert.deepEqual([(await rule(one)).topics, (await rule(two)).topics, (await rule(two)).replies], [1, 0, 2]);
  const board = async (f) => (await ann.get(`/channels/${f}/forum`)).boards.find((b) => b.topicsHere).id, [b1, b2] = [await board(one), await board(two)];
  await ann.post(`/channels/${one}/topics`, { board: b1, sealed: seal('x') }, 403);
  const t = await ann.post(`/channels/${two}/topics`, { board: b2, sealed: seal('x') });
  await ann.post(`/channels/${two}/messages`, { topic: t.id, sealed: seal('x') }, 403);
  await owner.put(`/staff/people/${ann.id}/rank`, { rank: 'admin' }); // a rank of the server changes nothing in here
  await ann.post(`/channels/${two}/messages`, { topic: t.id, sealed: seal('x') }, 403);
  await boss.patch(`/guilds/${g.id}/members/${ann.id}`, { allow: P.MANAGE_GUILD });
  await ann.post(`/channels/${two}/messages`, { topic: t.id, sealed: seal('x') });
  await ann.post(`/channels/${one}/topics`, { board: b1, sealed: seal('x') });
});

test('a Watch2Gether channel holds no messages', async () => {
  const boss = await user('watchboss'), g = await guild(boss), { id } = await boss.post(`/guilds/${g.id}/channels`, { type: 'watch', name: 'Watch2Gether' });
  await boss.get(`/channels/${id}/messages`, 400);
  await boss.post(`/channels/${id}/messages`, { sealed: seal('x') }, 400);
  await boss.post(`/guilds/${g.id}/channels`, { type: 'web', name: 'x' }, 400);
});

test('data from 0.7.3 opens in this version with everything in it', async () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-old-')), { DatabaseSync } = await import('node:sqlite');
  const start = async () => { const [p, at] = await boot({ DATA_DIR: old, STUN_PORT: '34789' }); p.removeAllListeners('exit'); return [p, at]; };
  const stop = (p) => new Promise((r) => { p.on('exit', r); p.kill(); });
  let [p] = await start();
  await stop(p);
  // Put the tables back to how 0.7.3 made them, with something in each.
  const db = new DatabaseSync(path.join(old, 'white-rabbit.db'));
  db.exec('PRAGMA foreign_keys = OFF; DROP TABLE topics; DROP TABLE boards; DROP TABLE topic_reads; DROP INDEX messages_topic; ALTER TABLE messages DROP COLUMN topic_id;');
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'channels'").get();
  db.exec('DROP TABLE channels'); db.exec(sql.replace(",'forum','watch','separator','calendar'", ''));
  db.exec(`INSERT INTO users (id, username, display_name, login_hash) VALUES ('1', 'a', 'A', 'x'); INSERT INTO guilds (id, name, owner_id) VALUES ('2', 'G', '1');
    INSERT INTO channels (id, guild_id, type, name, position) VALUES ('3', '2', 'category', 'Cat', 0); INSERT INTO channels (id, guild_id, type, name, parent_id, position, open_history) VALUES ('4', '2', 'text', 'talk', '3', 1, 1);
    INSERT INTO messages (id, channel_id, author_id, content, created) VALUES ('5', '4', '1', '{}', 1);`);
  assert.throws(() => db.exec("INSERT INTO channels (id, type) VALUES ('9', 'forum')"));
  db.close();
  [p] = await start();
  await stop(p);
  const now = new DatabaseSync(path.join(old, 'white-rabbit.db'));
  assert.equal(now.prepare("SELECT name FROM channels WHERE id = '4' AND parent_id = '3' AND open_history = 1").get().name, 'talk');
  assert.equal(now.prepare('SELECT COUNT(*) AS n FROM messages WHERE topic_id IS NULL').get().n, 1);
  assert.deepEqual(now.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(now.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND tbl_name = 'channels' AND name LIKE 'channels_%'").get().n, 3);
  now.exec("PRAGMA foreign_keys = ON; INSERT INTO channels (id, guild_id, type, name) VALUES ('9', '2', 'forum', 'F'); DELETE FROM channels WHERE id = '4'");
  assert.equal(now.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 0, 'messages still belong to their channel');
  // A forum the way 0.8.0 kept it.
  now.exec(`PRAGMA foreign_keys = OFF; DROP TABLE forums; DROP TABLE boards; CREATE TABLE boards (id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels ON DELETE CASCADE, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, staff_only INTEGER NOT NULL DEFAULT 0);
    INSERT INTO boards VALUES ('10', '9', 'News', 'All of it', 0, 1), ('11', '9', 'General', '', 1, 0); INSERT INTO messages (id, channel_id, author_id, content, created, topic_id) VALUES ('12', '9', '1', '{}', 1, '12'); INSERT INTO topics VALUES ('12', '9', '11', 1, 0, '12');`);
  now.close();
  [p] = await start();
  await stop(p);
  const next = new DatabaseSync(path.join(old, 'white-rabbit.db'));
  assert.deepEqual(next.prepare('SELECT name, about, staff_only, parent_id, holds_topics, style FROM boards ORDER BY position').all().map((r) => Object.values(r)), [['News', 'All of it', 1, null, 1, ''], ['General', '', 0, null, 1, '']]);
  assert.equal(next.prepare("SELECT t.pinned FROM topics t JOIN boards b ON b.id = t.board_id JOIN messages m ON m.id = t.id WHERE b.name = 'General'").get().pinned, 1);
  assert.deepEqual(next.prepare('PRAGMA foreign_key_check').all(), []);
  next.exec("PRAGMA foreign_keys = ON; DELETE FROM channels WHERE id = '9'");
  assert.equal(next.prepare('SELECT COUNT(*) AS n FROM boards').get().n, 0);
  next.close();
  fs.rmSync(old, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('data from 1.0.0: the staff of the server keeps its powers as roles, and the rules of forums move into the communities', async () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-old-')), { DatabaseSync } = await import('node:sqlite'), file = path.join(old, 'white-rabbit.db');
  const once = async () => { const [p] = await boot({ DATA_DIR: old, STUN_PORT: '34789' }); p.removeAllListeners('exit'); await new Promise((r) => { p.on('exit', r); p.kill(); }); };
  await once();
  const db = new DatabaseSync(file), rules = { topics: 1, replies: 0, files: 0, moderate: 0, boards: 0 };
  for (const column of ['limits', 'own_limits', 'suspended', 'forum_rules', 'afk_channel', 'afk_minutes', 'copied_roles', 'copied_decided', 'banner', 'banner_at']) db.exec(`ALTER TABLE guilds DROP COLUMN ${column}`);
  db.exec(`ALTER TABLE members DROP COLUMN allow; ALTER TABLE members DROP COLUMN visiting; ALTER TABLE users DROP COLUMN may_create; DROP TABLE notices; DROP TABLE creation_invites;
    INSERT INTO users (id, username, display_name, login_hash, rank) VALUES ('1', 'a', 'A', 'a', 'superadmin'), ('2', 'b', 'B', 'b', 'admin'), ('3', 'c', 'C', 'c', 'moderator'), ('4', 'd', 'D', 'd', '');
    INSERT INTO guilds VALUES ('10', 'One', NULL, '1'), ('11', 'Two', NULL, '4'); INSERT INTO roles (id, guild_id, name, perms) VALUES ('10', '10', 'everyone', 1), ('11', '11', 'everyone', 1);
    INSERT INTO members (guild_id, user_id, joined) VALUES ('10', '1', 1), ('10', '2', 1), ('10', '3', 1), ('11', '4', 1), ('11', '1', 1);
    INSERT INTO channels (id, guild_id, type, name) VALUES ('20', '10', 'forum', 'F');`);
  db.prepare("INSERT OR REPLACE INTO settings VALUES ('settings', ?)").run(JSON.stringify({ name: 'Old', createServers: 'everyone', forum: { all: rules, own: { 20: { ...rules, topics: 2 } } } }));
  db.close();
  await once();
  await once(); // and only the first time
  // 1.1.1 forgot the roles of a community that kept them. They are found again, without asking again.
  const between = new DatabaseSync(file);
  between.exec("ALTER TABLE guilds DROP COLUMN copied_decided; UPDATE guilds SET copied_roles = '[]' WHERE id = '11'"); between.close();
  await once();
  const now = new DatabaseSync(file), roles = now.prepare("SELECT r.guild_id AS g, r.name, r.perms, r.position, m.user_id AS u FROM roles r JOIN member_roles m ON m.role_id = r.id ORDER BY g, u").all().map((x) => ({ ...x }));
  assert.deepEqual(roles.map((x) => [x.g, x.u, x.name]), [['10', '2', 'Admin'], ['10', '3', 'Moderator'], ['11', '1', 'Admin']]);
  assert.ok(roles[0].perms & P.MANAGE_CHANNELS && roles[0].perms & P.MANAGE_GUILD && !(roles[0].perms & (P.ADMIN | P.VIEW)) && roles[1].perms & P.KICK && roles[0].position > roles[1].position);
  const copied = (g) => JSON.parse(now.prepare('SELECT copied_roles FROM guilds WHERE id = ?').get(g).copied_roles).map((id) => now.prepare('SELECT name FROM roles WHERE id = ?').get(id).name).sort();
  assert.deepEqual([copied('10'), copied('11')], [['Admin', 'Moderator'], ['Admin']], 'and the community is asked what becomes of them');
  assert.deepEqual(now.prepare('SELECT copied_decided AS d FROM guilds ORDER BY id').all().map((x) => x.d), [0, 1]);
  assert.deepEqual(JSON.parse(now.prepare("SELECT forum_rules FROM guilds WHERE id = '10'").get().forum_rules), { all: rules, own: { 20: { ...rules, topics: 2 } } });
  assert.deepEqual(now.prepare('PRAGMA foreign_key_check').all(), []);
  now.close();
  fs.rmSync(old, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('roles copied by an earlier update: only the community decides, and a merge keeps its people', async () => {
  const [a, b, c] = [await user(), await user(), await user()], g = await guild(a, b, c), role = async (name) => (await a.post(`/guilds/${g.id}/roles`, { name })).id;
  const [fish, old, odd] = [await role('Fish'), await role('Moderator'), await role('Admin')], view = async (u) => (await latest(u, g.id));
  await a.patch(`/guilds/${g.id}/members/${b.id}`, { roles: [old] });
  assert.equal((await view(a)).copiedRoles, undefined);
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(path.join(dir, 'white-rabbit.db'));
  db.prepare('UPDATE guilds SET copied_roles = ? WHERE id = ?').run(JSON.stringify([old, odd]), g.id); db.close();
  await a.patch(`/guilds/${g.id}`, { name: 'Renamed' });
  assert.deepEqual((await view(a)).copiedRoles, [old, odd]);
  assert.equal((await view(b)).copiedRoles, undefined, 'only who may manage roles is asked');
  const url = `/guilds/${g.id}/copied-roles`;
  await a.put(url, { choices: { [old]: 'keep' } });
  assert.deepEqual([(await view(a)).copiedRoles, (await view(a)).copied, (await view(b)).copied], [undefined, [old, odd], undefined], 'a kept role stays marked, and nobody is asked again');
  await b.put(url, { choices: {} }, 403);
  await a.put(url, { choices: { [old]: odd, [odd]: 'keep' } }, 400);
  await a.put(url, { choices: { [old]: g.id, [odd]: 'keep' } }, 403);
  await a.put(url, { choices: { [old]: fish, [odd]: 'remove' } });
  const now = await view(a);
  assert.deepEqual([now.copied, now.roles.some((r) => [old, odd].includes(r.id)), now.members.find((m) => m.id === b.id || m.user?.id === b.id).roles], [undefined, false, [fish]]);
});

test('changing a post in a forum: other files come with it, and those left out are deleted', async () => {
  const [a, b] = [await user(), await user()], g = await guild(a, b), f = (await a.post(`/guilds/${g.id}/channels`, { type: 'forum', name: 'F' })).id, board = (await a.get(`/channels/${f}/forum`)).boards.find((x) => x.topicsHere).id;
  const up = async (u) => (await (await fetch(`${base}/api/uploads?name=sealed`, { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'content-type': 'application/octet-stream' }, body: Buffer.alloc(9, 1) })).json()).id;
  const there = async (id) => (await fetch(`${base}/files/${id}`, { headers: { authorization: `Bearer ${b.token}` } })).status === 200 || (await fetch(`${base}/api/files/${id}`, { headers: { authorization: `Bearer ${b.token}` } })).status === 200;
  const [one, two, three, other] = [await up(a), await up(a), await up(a), await up(b)], t = await a.post(`/channels/${f}/topics`, { board, sealed: seal('x'), attachments: [one, two] }), url = `/channels/${f}/messages/${t.id}`;
  assert.deepEqual([await there(one), await there(two)], [true, true]);
  await a.patch(url, { sealed: seal('y'), attachments: [two, other] }, 400);
  assert.equal(await there(one), true, 'nothing is lost when a change fails');
  await a.patch(url, { sealed: seal('y'), attachments: [two, three] });
  assert.deepEqual([await there(one), await there(two), await there(three)], [false, true, true]);
  await a.patch(url, { sealed: seal('z') });
  assert.equal(await there(three), true, 'older apps say nothing about files, so nothing changes');
});

test('channel list: separators and categories keep their place, and loose channels stay on top', async () => {
  const [a, b] = [await user(), await user()], g = await guild(a, b), add = async (type, name, more = {}) => (await a.post(`/guilds/${g.id}/channels`, { type, name, ...more })).id;
  const top = async (u = a) => topOrder((await latest(u, g.id)).channels).map((c) => c.name || '-');
  assert.deepEqual(await top(), ['Text channels', 'Voice channels']);
  const line = await add('separator', '');
  await add('category', 'Games');
  const rules = await add('text', 'rules');
  assert.deepEqual(await top(), ['rules', 'Text channels', 'Voice channels', '-', 'Games'], 'a new channel does not lift the line above the categories');
  await add('separator', 'Play', { after: rules });
  assert.deepEqual(await top(b), ['rules', 'Play', 'Text channels', 'Voice channels', '-', 'Games'], 'everyone sees the same');
  const text = (await latest(a, g.id)).channels.find((c) => c.name === 'Text channels').id;
  await add('separator', 'inside', { parentId: text, after: g.text });
  assert.deepEqual((await latest(b, g.id)).channels.filter((c) => c.parentId === text).map((c) => c.type), ['text', 'separator']);
  await a.del(`/channels/${text}`);
  assert.deepEqual(await top(), ['rules', 'Welcome', 'inside', 'Play', 'Voice channels', '-', 'Games']);
  await a.patch(`/channels/${line}`, { name: 'More' });
  await a.patch(`/channels/${rules}`, { name: '' }, 400);
  await b.post(`/guilds/${g.id}/channels`, { type: 'separator' }, 403);
  await b.patch(`/channels/${line}`, { name: 'x' }, 403);
  await a.post(`/channels/${line}/messages`, { sealed: seal('x') }, 400);
  await a.get(`/channels/${line}/messages`, 400);
});

test('polls: only with permission, one vote each, totals for everyone and nothing about who', async () => {
  const [a, b, c, d] = [await user(), await user(), await user(), await user()], g = await guild(a, b, c), url = `/channels/${g.text}/messages`, options = ['answer-00', 'answer-01', 'answer-02'];
  const receipt = () => crypto.randomBytes(32).toString('base64url'), send = (u, poll, status) => u.post(url, { sealed: seal('q'), poll }, status);
  await send(b, { options }, 403);
  for (const bad of [{}, { options: ['answer-00'] }, { options: ['answer-00', 'answer-00'] }, { options: ['answer-00', 'x y'] }, { options, hours: -1 }, 'x']) await send(a, bad, 400);
  const m = await send(a, { options });
  assert.deepEqual(m.poll, { multiple: false, ends: null, closed: false, totals: { 'answer-00': 0, 'answer-01': 0, 'answer-02': 0 }, people: 0 });
  const vote = (u, choices, r, status) => u.put(`${url}/${m.id}/vote`, { choices, receipt: r }, status), mine = receipt(), hers = receipt();
  await vote(b, ['answer-01'], mine);
  const seen = await c.wait('poll');
  assert.deepEqual(seen, { channelId: g.text, messageId: m.id, poll: { multiple: false, ends: null, closed: false, totals: { 'answer-00': 0, 'answer-01': 1, 'answer-02': 0 }, people: 1 } }, 'others learn the totals and nothing else');
  await vote(b, ['answer-02'], receipt(), 409);
  await vote(c, ['answer-02'], mine, 409);
  await vote(c, ['answer-00', 'answer-01'], hers, 400);
  await vote(c, ['answer-09'], hers, 400);
  await vote(c, ['answer-01'], 'short', 400);
  await vote(d, ['answer-01'], receipt(), 404);
  await vote(c, ['answer-01'], hers);
  await vote(b, ['answer-02'], mine);
  const now = async (u) => (await u.get(url)).messages.find((x) => x.id === m.id);
  assert.deepEqual((await now(a)).poll.totals, { 'answer-00': 0, 'answer-01': 1, 'answer-02': 1 });
  assert.ok(!JSON.stringify((await now(a)).poll).includes(b.id));
  assert.deepEqual([await b.get(`${url}/${m.id}/poll`), await a.get(`${url}/${m.id}/poll`)], [{ voted: true }, { voted: false }]);
  await vote(b, [], mine);
  assert.equal((await now(a)).poll.people, 1);
  assert.deepEqual(await b.get(`${url}/${m.id}/poll`), { voted: false });
  // What is stored: who voted, and the votes, with nothing that joins the two.
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(path.join(dir, 'white-rabbit.db'), { readOnly: true });
  assert.deepEqual(db.prepare('SELECT * FROM poll_voters WHERE message_id = ?').all(m.id).map((r) => ({ ...r })), [{ message_id: m.id, user_id: c.id }]);
  const ballot = db.prepare('SELECT * FROM ballots WHERE message_id = ?').get(m.id);
  assert.deepEqual(Object.keys(ballot), ['message_id', 'receipt_hash', 'choices']);
  assert.ok(!JSON.stringify(ballot).includes(c.id) && !JSON.stringify(ballot).includes(hers));
  db.close();
  // Closing: the author or a moderator.
  await b.post(`${url}/${m.id}/poll/close`, {}, 403);
  await a.post(`${url}/${m.id}/poll/close`);
  await vote(b, ['answer-00'], mine, 403);
  // Several answers, and a role that may create polls.
  await a.patch(`/guilds/${g.id}/roles/${g.id}`, { perms: P.VIEW | P.SEND | P.POLLS });
  const many = await send(b, { options, multiple: true, hours: 1 });
  assert.ok(many.poll.ends > Date.now() + 3500_000 && many.poll.multiple);
  await c.put(`${url}/${many.id}/vote`, { choices: ['answer-00', 'answer-02'], receipt: receipt() });
  assert.deepEqual((await a.get(url)).messages.at(-1).poll, { ...many.poll, totals: { 'answer-00': 1, 'answer-01': 0, 'answer-02': 1 }, people: 1 });
  await a.put(`/channels/${g.text}/overwrites/${g.id}`, { allow: 0, deny: P.POLLS });
  await send(b, { options }, 403);
  // In a forum, and never in a direct message.
  const { id: forum } = await a.post(`/guilds/${g.id}/channels`, { type: 'forum', name: 'F' }), board = (await a.get(`/channels/${forum}/forum`)).boards.find((x) => x.topicsHere).id;
  const topic = await b.post(`/channels/${forum}/topics`, { board, sealed: seal('t'), poll: { options } }, 403).then(() => a.post(`/channels/${forum}/topics`, { board, sealed: seal('t'), poll: { options } }));
  await b.put(`/channels/${forum}/messages/${topic.id}/vote`, { choices: ['answer-00'], receipt: receipt() });
  assert.equal((await a.get(`/channels/${forum}/topics/${topic.id}?page=1`)).posts[0].poll.people, 1);
  await befriend(a, b);
  const { id: dm } = await a.post('/dms', { userIds: [b.id] });
  await a.post(`/channels/${dm}/messages`, { sealed: seal('x'), poll: { options } }, 403);
  await a.del(`${url}/${m.id}`);
  await a.get(`${url}/${m.id}/poll`, 404);
});

test('silence: voice and messages by themselves, for a time or until lifted, and leaving does not lift it', async () => {
  const [boss, mod, target] = [await user(), await user(), await user()], g = await guild(boss, mod, target), member = `/guilds/${g.id}/members/${target.id}`, url = `/channels/${g.text}/messages`;
  const { id: role } = await boss.post(`/guilds/${g.id}/roles`, { name: 'mods' });
  await boss.patch(`/guilds/${g.id}/roles/${role}`, { perms: P.TIMEOUT });
  await boss.patch(`/guilds/${g.id}/members/${mod.id}`, { roles: [role] });
  const seen = async (u = boss) => { const m = (await latest(u, g.id)).members.find((x) => x.user.id === target.id); return [!!(m.noVoice > Date.now()), !!(m.noText > Date.now())]; };
  await target.patch(`/guilds/${g.id}/members/${mod.id}`, { silence: { text: 10 } }, 403);
  await mod.patch(`/guilds/${g.id}/members/${boss.id}`, { silence: { text: 10 } }, 403);
  await mod.patch(member, { silence: { text: -2 } }, 400);
  const sent = await target.post(url, { sealed: seal('before') });

  // Written messages only.
  await mod.patch(member, { silence: { text: -1 } });
  assert.deepEqual(await seen(target), [false, true]);
  await target.post(url, { sealed: seal('x') }, 403);
  await target.patch(`${url}/${sent.id}`, { sealed: seal('x') }, 403);
  await target.put(`${url}/${sent.id}/reactions/${encodeURIComponent('👍')}`, {}, 403);
  await target.get(url);
  const state = async (u) => { const p = await new User(u.token).connect(); p.ws.close(); return p.ready.guilds.find((x) => x.id === g.id).voice.find((v) => v.userId === target.id); };
  target.send('voice.join', { channelId: g.voice });
  await target.wait('voice.joined');
  assert.deepEqual([(await state(boss)).canSpeak, (await state(boss)).silenced], [true, undefined]);

  // Voice as well, then voice only. The call goes on, and everyone's app hears about it at once.
  await mod.patch(member, { silence: { voice: 60 } });
  assert.deepEqual([await seen(), (await state(boss)).canSpeak, (await state(boss)).silenced], [[true, true], false, true]);
  await mod.patch(member, { silence: { text: 0 } });
  assert.deepEqual(await seen(), [true, false]);
  await target.post(url, { sealed: seal('x') });
  target.send('voice.leave', {});

  await target.post(`/guilds/${g.id}/leave`);
  await target.post(`/invites/${(await boss.post(`/guilds/${g.id}/invites`)).code}`);
  assert.deepEqual(await seen(), [true, false], 'coming back does not lift it');
  // A role of the channel that allows speaking doesn't lift it either.
  await boss.put(`/channels/${g.voice}/overwrites/${g.id}`, { allow: P.SPEAK, deny: 0 });
  assert.equal((await latest(target, g.id)).channels.find((c) => c.id === g.voice).perms & P.SPEAK, 0);
  await mod.patch(member, { silence: { voice: 0 } });
  assert.deepEqual(await seen(), [false, false]);
  assert.ok((await latest(target, g.id)).channels.find((c) => c.id === g.voice).perms & P.SPEAK);
  const lines = (await boss.get(`/guilds/${g.id}/audit`)).map((l) => l.action);
  assert.ok(lines.includes('silenced (messages)') && lines.includes('silenced (voice) for 60 min') && lines.includes('ended the silence (voice)'), lines.join());
});

test('profile tags: short, few, each once, and gone with the profile', async () => {
  const u = await user();
  await u.patch('/me', { tags: ['  Diablo   IV ', 'chess', 'Chess'] });
  assert.deepEqual((await u.wait('me.update', (d) => d.tags.length)).tags, ['Diablo IV', 'chess']);
  for (const bad of ['x', [''], ['x'.repeat(25)], Array(13).fill('a'), [1]]) await u.patch('/me', { tags: bad }, 400);
  await owner.post(`/staff/people/${u.id}/reset-profile`);
  assert.deepEqual((await u.wait('me.update', (d) => !d.tags.length)).tags, []);
});

test('calendar: sealed events, invitations and answers', async () => {
  const [boss, a, b, far] = [await user(), await user(), await user(), await user()], g = await guild(boss, a, b);
  const { id } = await boss.post(`/guilds/${g.id}/channels`, { type: 'calendar', name: 'Events', openHistory: true }), url = `/channels/${id}/messages`;
  assert.equal((await latest(a, g.id)).channels.find((c) => c.id === id).openHistory, true);
  await a.post(url, { sealed: seal('x') }, 400);
  await a.post(url, { event: true, sealed: { text: 'readable' } }, 400);
  await far.post(url, { event: true, sealed: seal('x') }, 404);
  await a.post(`/channels/${g.text}/messages`, { event: true, sealed: 'x' }, 400);
  const e = await a.post(url, { event: true, sealed: seal('party'), mentions: { users: [b.id, far.id] } });
  assert.deepEqual((await b.wait('message.create', (m) => m.id === e.id)).mentions, [b.id]);
  const answer = (u, sealed, status) => u.put(`${url}/${e.id}/answer`, { sealed }, status), text = 'A'.repeat(60);
  await answer(b, text);
  assert.deepEqual(await boss.wait('answers'), { channelId: id, messageId: e.id, answers: [{ userId: b.id, sealed: text }] });
  for (const bad of ['yes', 5, 'x'.repeat(7000), 'ü'.repeat(40)]) await answer(b, bad, 400);
  await answer(far, text, 404);
  await answer(b, 'B'.repeat(60));
  assert.deepEqual((await a.get(url)).messages[0].answers, [{ userId: b.id, sealed: 'B'.repeat(60) }]);
  await b.patch(`${url}/${e.id}`, { sealed: seal('x') }, 403);
  await a.patch(`${url}/${e.id}`, { sealed: seal('later'), mentions: { users: [b.id, boss.id] } });
  assert.deepEqual(new Set((await a.get(url)).messages[0].mentions), new Set([b.id, boss.id]));
  await answer(b, null);
  assert.equal((await a.get(url)).messages[0].answers, undefined);
  await answer(b, text);
  await b.del(`${url}/${e.id}`, 403);
  await boss.del(`${url}/${e.id}`);
  await answer(b, text, 404);
  // Who may add events is the channel's permission to write.
  await boss.put(`/channels/${id}/overwrites/${g.id}`, { allow: 0, deny: P.SEND });
  await a.post(url, { event: true, sealed: seal('x') }, 403);
});

test('server updates: admins only with the permission, automatic ones only after the yes', async () => {
  const admin = await user();
  await owner.put(`/staff/people/${admin.id}/rank`, { rank: 'admin' });
  await admin.get('/staff/update', 403);
  await admin.patch('/staff/settings', { adminUpdates: true }, 403);
  await owner.patch('/staff/settings', { adminUpdates: true });
  assert.equal((await admin.wait('staff', (s) => s.canUpdate)).canUpdate, true);
  assert.equal((await admin.get('/staff/update')).agreed, false);
  await admin.post('/staff/update/check', { agreed: true }, 403); // only the SuperAdmin lets the server contact GitHub
  await admin.get('/staff/autostart', 403);
  await owner.patch('/staff/settings', { autoUpdate: true }, 400);
  assert.deepEqual(await owner.get('/staff/autostart'), { how: null, on: false });
  await owner.patch('/staff/settings', { adminUpdates: false });
  await admin.post('/staff/update/install', {}, 403);
});
