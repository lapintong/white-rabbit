// Updates a real server folder from one version to the next, with a stand-in for GitHub.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { keep, newer, readRelease, serverFile, signRelease } from '../server/release.js';
import { system } from '../server/swap.js';
import { VERSION } from '../server/version.js';
import { close, folder, github, key, pair, program, publish, published, secret, sha, tmp, untilOf, windows } from './fake-github.js';

const NEXT = '90.0.0', AFTER = '90.0.1', ALONE = '90.0.2', BROKEN = '92.0.0', EARLY = '91.0.0', EARLIER = '91.0.1';
let running;
after(async () => {
  if (running?.exitCode === null) { const ended = new Promise((r) => running.on('exit', r)); running.kill('SIGTERM'); await ended; }
  await new Promise((r) => setTimeout(r, windows ? 3000 : 0)); // the servers notice that the program is gone
  close();
});

test('a release counts only with the right signature, and a file only if it is on its list', async () => {
  const release = { server: '1.2.3', app: '1.2.3', files: {} }, text = signRelease(release, secret);
  assert.deepEqual(readRelease(text, [key]), release);
  assert.throws(() => readRelease(text, [pair()[1]]), /isn't signed/);
  assert.throws(() => readRelease(text, []), /isn't signed/);
  assert.throws(() => readRelease(text.replace('1.2.3', '1.2.4'), [key]), /isn't signed/);
  assert.throws(() => readRelease('{}', [key]), /isn't signed/);
  assert.ok(newer('0.10.0', '0.9.9') && !newer('0.9.9', '0.9.9') && !newer('0.9.8', '0.9.9') && !newer('x', '0.1.0'));
  const file = path.join(tmp, 'file'), data = Buffer.from('hello'), want = { size: 5, sha256: sha(data) };
  for (const wrong of ['hellO', 'hell', 'hello!']) await assert.rejects(keep([Buffer.from(wrong)], file, want), /isn't the file/);
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('file')), []);
  await keep([data], file, want);
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello');
});

test('a server updates itself twice, and goes back when a version does not start', { timeout: 300_000 }, async () => {
  const real = folder(VERSION), home = path.join(tmp, 'link'), port = 9321;
  fs.symlinkSync(real, home, 'junction'); // people may keep it behind a link
  fs.writeFileSync(path.join(home, 'config.env'), `PORT=${port}\nSTUN_PORT=9421\nINSTANCE_NAME=Mine\n`);
  let out = '';
  running = spawn(path.join(home, program), [path.join(home, 'server', 'manage.js'), 'start'], { cwd: home, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, UPDATE_TEST_URL: `http://127.0.0.1:${github.address().port}`, UPDATE_TEST_KEY: key, UPDATE_TEST_WAIT: '1500', UPDATE_TEST_EVERY: '1000', XDG_CONFIG_HOME: path.join(tmp, 'config') } });
  for (const s of [running.stdout, running.stderr]) s.on('data', (d) => { out += d; if (process.env.SHOW) process.stderr.write(d); });
  const until = untilOf(() => out);
  const owner = await until('the first start', () => /owner\/([\w-]{10,})/.exec(out)?.[1]);
  let token;
  const ask = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { connection: 'close', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) }); return { code: r.status, ...(await r.json()) }; };
  ({ token } = await ask('POST', '/auth/register', { login: 'a'.repeat(43), owner }));

  let r = await ask('GET', '/staff/update');
  assert.deepEqual([r.version, r.agreed, r.how, r.checked], [VERSION, false, 'self', null]);
  assert.equal((await ask('POST', '/staff/update/check', {})).code, 400); // no yes yet
  publish(NEXT);
  r = await ask('POST', '/staff/update/check', { agreed: true });
  assert.deepEqual([r.problem, r.latest?.server], [null, NEXT]);

  const update = async (version) => {
    r = await ask('POST', '/staff/update/check', {});
    assert.equal(r.latest?.server, version, r.problem);
    assert.equal((await ask('POST', '/staff/update/install')).code, 200);
    return until(`the update to ${version}`, async () => { const x = await ask('GET', '/staff/update/progress'); assert.ok(!x.installing?.error, x.installing?.error); return x.last?.version === version && x; });
  };
  const file = published[0].assets, name = serverFile(NEXT, system()), good = file[name];
  file[name] = Buffer.concat([good.subarray(1), Buffer.from('x')]); // changed on the way
  await ask('POST', '/staff/update/install');
  assert.match((await until('the refusal', async () => { const x = await ask('GET', '/staff/update/progress'); return x.installing?.error && x; })).installing.error, /isn't the file/);
  file[name] = good;

  r = await update(NEXT);
  assert.deepEqual([r.version, r.last.ok], [NEXT, true]);
  assert.match(fs.readFileSync(path.join(home, 'config.env'), 'utf8'), /INSTANCE_NAME=Mine/);
  assert.equal((await ask('GET', '/info')).name, 'Mine');
  publish(AFTER);
  r = await update(AFTER);
  assert.deepEqual([r.version, r.last.ok], [AFTER, true]);
  // By itself, as soon as it is out, with a warning for everyone who is connected.
  await ask('PATCH', '/staff/settings', { autoUpdate: true });
  const socket = new WebSocket(`ws://127.0.0.1:${port}/gateway`), heard = [];
  socket.on('message', (m) => { const { t, d } = JSON.parse(m); if (t === 'restart') heard.push(d); });
  socket.on('error', () => {});
  socket.on('open', () => socket.send(JSON.stringify({ t: 'identify', d: { token } })));
  publish(ALONE);
  r = await until('the automatic update', async () => { const x = await ask('GET', '/staff/update/progress'); return x.version === ALONE && x; });
  assert.deepEqual([r.last.ok, r.auto], [true, true]);
  assert.ok(heard[0]?.version === ALONE && heard[0].in > 0 && heard[0].in <= 1500, JSON.stringify(heard));
  await ask('PATCH', '/staff/settings', { autoUpdate: false });
  assert.equal(running.exitCode, null); // the program that was started first is still there
  if (process.platform === 'linux') {
    assert.equal((await ask('GET', '/staff/autostart')).on, false);
    assert.equal((await ask('PUT', '/staff/autostart', { on: true })).on, true);
    assert.ok(fs.readdirSync(path.join(tmp, 'config'), { recursive: true }).some((f) => /white-rabbit-server-\w{8}\.(desktop|service)$/.test(f)));
    assert.equal((await ask('PUT', '/staff/autostart', { on: false })).on, false);
  }
  // Pre-releases are only offered to those who want them, and never install themselves.
  publish(EARLY, undefined, true);
  r = await ask('POST', '/staff/update/check', {});
  assert.deepEqual([r.latest, r.pre, r.preReleases, r.problem], [null, false, false, null]);
  await ask('PATCH', '/staff/settings', { preReleases: true, autoUpdate: true });
  r = await ask('POST', '/staff/update/check', {});
  assert.deepEqual([r.latest?.server, r.latest?.pre], [EARLY, true], r.problem);
  await new Promise((w) => setTimeout(w, 3000));
  r = await ask('GET', '/staff/update/progress');
  assert.deepEqual([r.version, r.installing], [ALONE, null], 'nothing happened by itself');
  await ask('PATCH', '/staff/settings', { autoUpdate: false });
  r = await update(EARLY);
  assert.deepEqual([r.version, r.pre], [EARLY, true]);
  assert.equal((await ask('GET', '/update')).pre, true, 'everyone can see it');
  publish(EARLIER, undefined, true);
  await ask('POST', '/staff/update/check', {});
  await ask('POST', '/staff/update/install');
  await until('the countdown', async () => (await ask('GET', '/staff/update/progress')).installing?.step === 'wait');
  await ask('PATCH', '/staff/settings', { preReleases: false });
  r = await ask('POST', '/staff/update/check', {});
  assert.deepEqual([r.installing, r.latest, r.version, r.pre], [null, null, EARLY, true], 'it is called off, and the server stays what it is');
  published.find((p) => p.version === EARLY).pre = false;
  assert.equal((await ask('POST', '/staff/update/check', {})).pre, false, 'a pre-release can become a release');
  published.splice(published.findIndex((p) => p.version === EARLIER), 1);
  publish(BROKEN, (at) => fs.appendFileSync(path.join(at, 'server', 'index.js'), '\nthrow new Error("broken on purpose");\n'));
  r = await update(BROKEN);
  assert.deepEqual([r.version, r.last.ok], [EARLY, false]);
  assert.match(r.last.error, /old one was put back/);
  assert.ok(!fs.existsSync(path.join(home, 'update', 'before'))); // no copy of the database stays behind
  if (!windows) {
    const ended = new Promise((done) => running.on('exit', done));
    running.kill('SIGTERM');
    await ended;
    await assert.rejects(ask('GET', '/info')); // stopping the first program stops everything
  }
});
