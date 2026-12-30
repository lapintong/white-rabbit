import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { caddyfile, explain, resolvers } from '../server/caddy.js';
import { explainDns, legoLine, redact } from '../server/dns.js';
import { firewallCommands } from '../server/manage.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-many-'));
const script = fileURLToPath(new URL('../server/manage.js', import.meta.url)), env = { ...process.env, WHITE_RABBIT_HOME: home };
const manage = (...args) => execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const portsOf = (name) => Object.fromEntries(['PORT', 'STUN_PORT'].map((k) => [k, Number(new RegExp(`^${k}=(\\d+)$`, 'm').exec(fs.readFileSync(path.join(home, 'servers', name, 'config.env'), 'utf8'))[1])]));
let running;
after(() => { running?.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('several servers run at once, each with its own ports and data', async () => {
  manage('add', 'friends');
  manage('add', 'club');
  const [friends, club] = [portsOf('friends'), portsOf('club')];
  assert.notEqual(friends.PORT, club.PORT);
  assert.notEqual(friends.STUN_PORT, club.STUN_PORT);
  assert.throws(() => manage('add', 'club'), /already is a server/);
  assert.throws(() => manage('add', '../evil'), /short name/);
  running = spawn(process.execPath, [script, 'start'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  await new Promise((resolve, reject) => { running.stdout.on('data', (d) => { out += d; if ((out.match(/is running at/g) ?? []).length === 2) resolve(); }); running.on('exit', () => reject(new Error(out))); });
  const at = async (port, url, init) => (await fetch(`http://127.0.0.1:${port}/api${url}`, init)).json();
  assert.equal((await at(friends.PORT, '/info')).name, 'friends');
  assert.equal((await at(club.PORT, '/info')).name, 'club');
  const account = (p) => ({ method: 'POST', body: JSON.stringify({ login: 'a'.repeat(43), ...p }) });
  const owner = /owner\/([\w-]+)/.exec(manage('owner', 'friends'))[1]; // a new link works without a restart
  assert.ok((await at(friends.PORT, '/auth/register', account({ owner }))).token);
  assert.match((await at(club.PORT, '/auth/login', account())).error, /no account/);
  for (const n of ['friends', 'club']) assert.ok(fs.existsSync(path.join(home, 'servers', n, 'data', 'white-rabbit.db')));
  running.removeAllListeners('exit');
  const ended = new Promise((r) => running.on('exit', r));
  running.kill();
  await ended;
  if (process.platform !== 'win32') await assert.rejects(at(club.PORT, '/info'));
});

test('two servers on the same port are refused, and the instructions name every port', () => {
  manage('add', 'one', '--domain', 'one.example.com', '--port', '9301', '--call-port', '9401');
  manage('add', 'two', '--domain', 'two.example.com', '--port', '9302', '--call-port', '9402');
  const guide = manage('network', 'one', 'two');
  for (const x of ['TCP        443', 'TCP        80', 'UDP        9401', 'UDP        9402', 'one.example.com', 'STEP 4']) assert.ok(guide.includes(x), x);
  assert.ok(!guide.includes('9301  ') && fs.readFileSync(path.join(home, 'Caddyfile'), 'utf8').match(/two\.example\.com:443 \{[^]*?reverse_proxy 127\.0\.0\.1:9302/));
  manage('add', 'three', '--port', '9301');
  assert.throws(() => manage('start', 'one', 'three'), /both use web port 9301/);
});

test('firewall commands for each system', () => {
  const list = [{ name: 'a', tls: true, port: 8443, callPort: 3478 }], as = (o) => firewallCommands(list, o).map((c) => c.join(' '));
  assert.deepEqual(as({ platform: 'linux', kind: 'ufw' }), ['ufw allow 8443/tcp', 'ufw allow 3478/udp']);
  assert.deepEqual(as({ platform: 'linux', kind: 'firewalld', remove: true }), ['firewall-cmd --permanent --remove-port=8443/tcp', 'firewall-cmd --permanent --remove-port=3478/udp', 'firewall-cmd --reload']);
  assert.equal(as({ platform: 'win32' })[1], 'netsh advfirewall firewall add rule name=White Rabbit UDP 3478 dir=in action=allow protocol=UDP localport=3478');
  assert.match(as({ platform: 'darwin' })[0], /socketfilterfw --add/);
  assert.deepEqual(firewallCommands([{ name: 'local', port: 8080, callPort: 3478 }], { platform: 'win32' }), []);
});

test('Caddy: it is only installed after a yes, and then serves the server with https', { timeout: 100_000 }, async () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-caddy-')), [port, call, plain, secure] = [9311, 9411, 9511, 9611];
  const p = spawn(process.execPath, [script, 'start'], { env: { ...env, WHITE_RABBIT_HOME: at, DATA_DIR: path.join(at, 'data'), PORT: port, STUN_PORT: call, CADDY_TEST: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    let out = '';
    const owner = await new Promise((r) => p.stdout.on('data', (d) => { out += d; const m = /owner\/([\w-]{10,})/.exec(out); if (m) r(m[1]); }));
    let token;
    const ask = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) }); return { code: r.status, ...(await r.json()) }; };
    ({ token } = await ask('POST', '/auth/register', { login: 'a'.repeat(43), owner }));
    assert.equal((await ask('POST', '/staff/caddy', { agreed: true, certificate: 'web' })).code, 400); // no name yet
    let r = await ask('PUT', '/staff/address', { domain: 'chat.example.com', publicPort: 8443, httpsPort: secure, httpPort: 0 });
    assert.deepEqual([r.address, r.caddy.state, r.letsEncrypt], ['https://chat.example.com:8443', 'none', false]);
    assert.equal((await ask('POST', '/staff/caddy', { agreed: true, certificate: 'web' })).code, 400); // Let's Encrypt has no way in
    assert.equal((await ask('PUT', '/staff/address', { domain: 'chat.example.com', publicPort: 8443, httpsPort: port, httpPort: 0 })).code, 400);
    r = await ask('PUT', '/staff/address', { domain: 'chat.example.com', publicPort: 8443, httpsPort: secure, httpPort: plain });
    assert.ok(r.letsEncrypt);
    assert.deepEqual((await ask('GET', '/staff/ports')).ports.map((p) => [p.protocol, p.outside, p.port]), [['TCP', 8443, secure], ['TCP', 80, plain], ['UDP', call, call]]);
    assert.equal((await ask('POST', '/staff/caddy', {})).code, 400);
    assert.ok(!fs.existsSync(path.join(at, 'caddy')));
    r = await ask('POST', '/staff/caddy', { agreed: true, certificate: 'web' });
    assert.deepEqual([r.code, r.caddy?.state, r.caddy?.problem], [200, 'running', null], JSON.stringify(r));
    for (let i = 0; i < 40 && !r.caddy.certificate; i++) { await new Promise((x) => setTimeout(x, 250)); r = await ask('GET', '/staff/address'); }
    assert.ok(r.caddy.certificate);
    assert.match(r.caddy.certificate.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    const away = await fetch(`http://127.0.0.1:${plain}/invite/x`, { redirect: 'manual', headers: { host: 'chat.example.com' } });
    assert.ok([308, 200, 404].includes(away.status));
    fs.rmSync(path.join(at, 'caddy', 'data', 'certificates'), { recursive: true, maxRetries: 20, retryDelay: 200 }); // Caddy is running, and Windows doesn't delete a file while a program has it open. In tests both kinds are kept in the same place
    r = await ask('POST', '/staff/caddy', { agreed: true, certificate: 'self' });
    for (let i = 0; i < 40 && !(r.caddy.certificate?.until > Date.now() + 700 * 86400_000); i++) { await new Promise((x) => setTimeout(x, 250)); r = await ask('GET', '/staff/address'); }
    assert.ok(r.caddy.kind === 'self' && r.caddy.certificate.until > Date.now() + 700 * 86400_000, JSON.stringify(r.caddy));
    const ca = fs.readFileSync(path.join(at, 'caddy', 'data', 'pki', 'authorities', 'local', 'root.crt'));
    const info = await new Promise((done, bad) => https.get({ host: '127.0.0.1', port: secure, path: '/api/info', servername: 'chat.example.com', headers: { host: 'chat.example.com' }, ca }, (x) => { assert.equal(x.socket.getPeerCertificate().fingerprint256, r.caddy.certificate.fingerprint); let t = ''; x.on('data', (d) => (t += d)).on('end', () => done(JSON.parse(t))); }).on('error', bad));
    assert.equal(info.name, 'White Rabbit');
    if (process.env.ACME_TEST_URL) { // needs a certificate authority for tests, such as Pebble
      const program = path.join(at, 'dns.sh');
      fs.writeFileSync(program, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const settle = async () => { do { await new Promise((x) => setTimeout(x, 500)); r = await ask('GET', '/staff/address'); } while (r.caddy.state === 'asking' || r.caddy.progress?.state === 'working'); };
      r = await ask('POST', '/staff/caddy', { agreed: true, certificate: 'dns', provider: 'exec', values: { EXEC_PATH: program } });
      assert.equal(r.code, 200, r.error);
      assert.ok(!JSON.stringify(r).includes(program));
      await settle();
      assert.equal(r.caddy.problem, 'provider');
      assert.deepEqual([r.caddy.progress.state, r.caddy.progress.step], ['failed', 'entry']);
      assert.ok(!JSON.stringify(r).includes(program));
      assert.deepEqual((await ask('GET', '/staff/ports')).ports.map((x) => [x.outside, x.program, x.running]), [[8443, 'Caddy', false], [call, 'White Rabbit', true]]);
      fs.writeFileSync(program, '#!/bin/sh\nexit 0\n');
      r = await ask('POST', '/staff/caddy', { agreed: true, certificate: 'dns', provider: 'exec' });
      await settle();
      assert.deepEqual([r.caddy.state, r.caddy.problem, r.dnsProvider], ['running', null, 'exec'], JSON.stringify(r.caddy));
      assert.deepEqual([r.caddy.progress.state, r.caddy.progress.steps], ['done', ['entry', 'wait', 'check', 'start']]);
      const shown = await new Promise((done, bad) => https.get({ host: '127.0.0.1', port: secure, path: '/api/info', servername: 'chat.example.com', headers: { host: 'chat.example.com' }, rejectUnauthorized: false }, (x) => { x.resume(); done(x.socket.getPeerCertificate().fingerprint256); }).on('error', bad));
      assert.equal(shown, r.caddy.certificate.fingerprint);
    }
    assert.equal((await ask('DELETE', '/staff/caddy')).caddy.state, 'none');
    assert.ok(!fs.existsSync(path.join(at, 'data', 'dns.json')));
    assert.ok(!fs.existsSync(path.join(at, 'caddy')));
  } finally {
    const ended = new Promise((r) => p.on('exit', r));
    p.kill();
    await ended;
    fs.rmSync(at, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
});

test('Caddy: its settings name every server once, and its errors are understood', () => {
  const text = caddyfile([{ proxied: true, domain: 'a.example.com', port: 1 }, { proxied: true, domain: 'a.example.com', port: 2 }, { proxied: true, domain: 'b.example.com', port: 3 }, { proxied: false, domain: 'c.example.com', port: 4 }], '/x');
  assert.deepEqual(text.match(/^[a-z.:0-9]+ \{|127.*$/gm), ['a.example.com:443 {', '127.0.0.1:1', 'b.example.com:443 {', '127.0.0.1:3']);
  const own = caddyfile([{ proxied: true, domain: 'a.example.com', port: 1, web: { publicPort: 8443, httpsPort: 9443, httpPort: 9080 } }], '/x');
  assert.match(own, /^a\.example\.com:9443 \{[^]*disable_tlsalpn_challenge[^]*^http:\/\/a\.example\.com:9080 \{\n\tredir https:\/\/a\.example\.com:8443\{uri\} 308/m);
  assert.match(caddyfile([{ proxied: true, domain: 'a.example.com', port: 1, certificate: 'self' }], '/x'), /issuer internal/);
  assert.match(caddyfile([{ proxied: true, domain: 'a.example.com', port: 1, certificate: 'dns' }], '/x'), /tls "\/x\/dns\/certificates\/a\.example\.com\.crt" /);
  assert.equal(redact('GET https://dns.example/?token=s3cret%2F for s3cret/', { T: 's3cret/' }), 'GET https://dns.example/?token=••• for •••');
  assert.equal(explain('listen tcp :443: bind: permission denied'), 'rights');
  assert.equal(explain('HTTP 400 urn:ietf:params:acme:error:connection - 203.0.113.7: Timeout during connect'), 'unreachable');
  assert.equal(explain('something else'), 'unknown');
  assert.match(caddyfile([{ proxied: true, domain: 'a.example.com', port: 1, certificate: 'dns', web: { publicPort: 8443, httpsPort: 8443, httpPort: 80 } }], '/x'), /^a\.example\.com:8443 \{(?![^]*^http:)/m); // port 80 may belong to someone else
});

test('certificates through DNS: name servers that work without IPv6, and errors that say what to do', { timeout: 30_000 }, async () => {
  const list = await resolvers();
  if (process.platform === 'win32') { assert.ok(list.includes('--dns.resolvers')); console.log(`name servers: ${list.join(' ')}, IPv6: ${Object.values(os.networkInterfaces()).flat().some((a) => a.family === 'IPv6' && /^2/.test(a.address))}`); }
  else assert.deepEqual(list, []);
  assert.equal(explainDns('dns01: time limit exceeded: last error: recursive nameservers: DNS call error: connect: unreachable network'), 'slow');
  assert.equal(explainDns('error presenting token: unexpected status code: [status code: 401] body: Unauthorized'), 'access');
  assert.equal(explainDns('exit status 1'), 'provider');
  assert.deepEqual(legoLine({ msg: 'dns01: waiting for record propagation', timeout: 9e11 }, 'X'), { step: 'wait', limit: 900_000, text: 'Waiting until the entry can be seen in DNS, for up to 15 min.' });
  assert.equal(legoLine({ msg: 'Private key saved.' }, 'X'), null);
});
