// The Docker image updates itself from inside, with a stand-in for GitHub. And starting together with the computer.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { VERSION } from '../server/version.js';
import { ways } from '../server/autostart.js';
import { close, folder, github, key, publish, tmp, untilOf, windows } from './fake-github.js';

let running;
const stop = async () => { if (running?.exitCode === null && running.signalCode === null) { const ended = new Promise((r) => running.on('exit', r)); running.kill('SIGTERM'); await ended; } };
after(async () => { await stop(); close(); });

test('the image updates itself, warns first, and goes back when a version does not start', { skip: process.platform !== 'linux', timeout: 120_000 }, async () => {
  const image = folder(VERSION), data = path.join(tmp, 'data'), port = 9331;
  fs.mkdirSync(data);
  fs.rmSync(path.join(image, 'whiterabbitserver'));
  fs.chmodSync(image, 0o555); // an image can't be changed
  let out = '', token;
  const start = () => {
    running = spawn(process.execPath, [path.join(image, 'server', 'container.js')], { cwd: image, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, DATA_DIR: data, NETWORK_LOCKED: '1', TRUST_PROXY: '1', HOST: '127.0.0.1', PORT: String(port), STUN_PORT: '9431', UPDATE_TEST_URL: `http://127.0.0.1:${github.address().port}`, UPDATE_TEST_KEY: key, UPDATE_TEST_WAIT: '60000' } });
    for (const s of [running.stdout, running.stderr]) s.on('data', (d) => { out += d; if (process.env.SHOW) process.stderr.write(d); });
  };
  const until = untilOf(() => out), ask = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { connection: 'close', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) }); return { code: r.status, ...(await r.json()) }; };
  start();
  const owner = await until('the first start', () => /owner\/([\w-]{10,})/.exec(out)?.[1]);
  ({ token } = await ask('POST', '/auth/register', { login: 'a'.repeat(43), owner }));
  publish('91.0.0');
  let r = await ask('POST', '/staff/update/check', { agreed: true });
  assert.deepEqual([r.how, r.docker, r.latest?.server], ['self', true, '91.0.0'], r.problem);

  // Everyone hears about it, it can be called off, and it can be started right away.
  const socket = new WebSocket(`ws://127.0.0.1:${port}/gateway`), heard = [];
  socket.on('message', (m) => { const { t, d } = JSON.parse(m); if (t === 'restart') heard.push(d); });
  socket.on('error', () => {});
  await new Promise((go) => socket.on('open', go));
  socket.send(JSON.stringify({ t: 'identify', d: { token } }));
  const waiting = () => until('the warning', async () => { const x = await ask('GET', '/staff/update/progress'); return x.installing?.step === 'wait' && x; });
  await ask('POST', '/staff/update/install', {});
  assert.ok((await waiting()).installing.in > 50_000);
  await until('the notice', () => heard.at(-1)?.version === '91.0.0');
  assert.equal((await ask('DELETE', '/staff/update/install')).code, 200);
  await until('the end of the notice', () => heard.at(-1) === null);
  assert.equal((await ask('DELETE', '/staff/update/install')).code, 409);
  const update = async (version) => {
    r = await ask('POST', '/staff/update/check', {});
    assert.equal(r.latest?.server, version, r.problem);
    await ask('POST', '/staff/update/install', {});
    await waiting();
    assert.equal((await ask('POST', '/staff/update/install', { now: true })).code, 200);
    return until(`the update to ${version}`, async () => { const x = await ask('GET', '/staff/update/progress'); return x.last?.version === version && x; });
  };
  r = await update('91.0.0');
  assert.deepEqual([r.version, r.last.ok], ['91.0.0', true]);
  assert.ok(heard.some((x) => x && x.in <= 10_000));
  assert.equal((await ask('GET', '/staff/settings')).code, 200); // the account is still there
  assert.deepEqual(fs.readdirSync(path.join(data, 'program')).sort(), ['current.json', 'result.json', 'v91.0.0']);

  // It is still the current one after the container was started again.
  await stop();
  start();
  await until('the second start', async () => (await ask('GET', '/staff/update/progress')).version === '91.0.0');

  publish('91.0.1', (at) => fs.appendFileSync(path.join(at, 'server', 'index.js'), '\nthrow new Error("broken on purpose");\n'));
  r = await update('91.0.1');
  assert.deepEqual([r.version, r.last.ok], ['91.0.0', false]);
  assert.match(r.last.error, /old one was put back/);
  assert.deepEqual(fs.readdirSync(path.join(data, 'program')).sort(), ['current.json', 'result.json', 'v91.0.0']);

  // A newer image wins over an update from before.
  await stop();
  fs.writeFileSync(path.join(image, 'package.json'), JSON.stringify({ type: 'module', version: '92.0.0' }));
  start();
  await until('the new image', async () => (await ask('GET', '/staff/update/progress')).version === '92.0.0');
  assert.deepEqual(fs.readdirSync(path.join(data, 'program')), ['result.json']);
  await stop();
});

test('starting with the computer: what is written can be read back by each system', { skip: windows }, async () => {
  const home = path.join(tmp, 'home'), dir = '/opt/my "chat" & 100% $HOME', of = (platform) => ways(`${dir}/whiterabbitserver`, `${dir}/server/manage.js`, dir, { home, platform, admin: false, config: path.join(home, '.config') });
  const mac = of('darwin');
  assert.equal(await mac.is(), false);
  await mac.on();
  assert.match(fs.readFileSync(mac.file, 'utf8'), /<string>\/opt\/my "chat" &amp; 100% \$HOME\/server\/manage\.js<\/string><string>start<\/string>/);
  assert.equal(await mac.is(), true);
  await mac.off();
  assert.equal(await mac.is(), false);
  if (process.platform === 'linux') {
    const linux = of('linux'), PATH = process.env.PATH;
    process.env.PATH = ''; // as on a system without systemd
    try {
      assert.equal(await linux.on(), 'login');
      assert.match(fs.readFileSync(linux.entry, 'utf8'), /^Exec="\/opt\/my \\\\"chat\\\\" & 100%% \\\\\$HOME\/whiterabbitserver"/m);
      assert.equal(await linux.is(), true);
      await linux.off('login');
      assert.equal(await linux.is(), false);
    } finally { process.env.PATH = PATH; }
  }
  const [one, two] = ['/a', '/b'].map((d) => ways('x', 'y', d, { home, platform: 'win32' }).name);
  assert.notEqual(one, two);
  assert.equal(ways('x', 'y', '/a', { home, platform: 'freebsd' }), null);
});
