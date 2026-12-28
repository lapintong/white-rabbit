// Updates a real server folder from one version to the next, with a stand-in for GitHub.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION as APP } from '../client/js/version.js';
import { keep, newer, readRelease, serverFile, signRelease } from '../server/release.js';
import { system } from '../server/swap.js';
import { VERSION } from '../server/version.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-update-'));
const windows = process.platform === 'win32', program = windows ? 'whiterabbitserver.exe' : 'whiterabbitserver';
const pair = () => { const k = crypto.generateKeyPairSync('ed25519'); return [k.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')]; };
const [secret, key] = pair(), sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const NEXT = '90.0.0', AFTER = '90.0.1', BROKEN = '90.0.2';
let running;
after(async () => {
  if (running?.exitCode === null) { const ended = new Promise((r) => running.on('exit', r)); running.kill('SIGTERM'); await ended; }
  github.close();
  github.closeAllConnections();
  await new Promise((r) => setTimeout(r, windows ? 3000 : 0)); // the servers notice that the program is gone
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* it is a temporary folder */ }
});

/* What stands in for GitHub: releases with files. */
const published = []; // { version, assets: { name: data } }
const github = http.createServer((q, r) => {
  const [, kind, id] = /\/releases\/(assets|tags|latest)\/?(.*)$/.exec(q.url) ?? [];
  if (kind === 'assets') { const [i, name] = id.split(':'); return r.end(published[i].assets[decodeURIComponent(name)]); }
  const i = kind === 'latest' ? published.length - 1 : published.findIndex((p) => `v${p.version}` === id);
  if (i < 0) return r.writeHead(404).end('{}');
  return r.end(JSON.stringify({ tag_name: `v${published[i].version}`, assets: Object.keys(published[i].assets).map((name) => ({ name, id: `${i}:${encodeURIComponent(name)}` })) }));
});
await new Promise((r) => github.listen(0, '127.0.0.1', r));

/** A server download as scripts/package-server.js makes it. */
function folder(version, change = () => {}) {
  const at = path.join(tmp, `build-${version}`, `white-rabbit-server-${system()}`);
  for (const d of ['server', 'client', 'node_modules/ws']) fs.cpSync(path.join(root, d), path.join(at, d), { recursive: true });
  fs.writeFileSync(path.join(at, 'package.json'), fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(`"${VERSION}"`, `"${version}"`));
  fs.copyFileSync(process.execPath, path.join(at, program));
  change(at);
  return at;
}
function publish(version, change) {
  const at = folder(version, change), name = serverFile(version, system()), file = path.join(tmp, name);
  execFileSync(windows ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', [windows ? '-acf' : '-czf', file, '-C', path.dirname(at), path.basename(at)]);
  const data = fs.readFileSync(file), files = { [name]: { size: data.length, sha256: sha(data) } };
  published.push({ version, assets: { [name]: data, 'update.json': signRelease({ server: version, app: APP, files }, secret) } });
}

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
  running = spawn(path.join(home, program), [path.join(home, 'server', 'manage.js'), 'start'], { cwd: home, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, UPDATE_TEST_URL: `http://127.0.0.1:${github.address().port}`, UPDATE_TEST_KEY: key } });
  for (const s of [running.stdout, running.stderr]) s.on('data', (d) => { out += d; if (process.env.SHOW) process.stderr.write(d); });
  const until = async (what, check) => { for (let i = 0; i < 600; i++) { const r = await Promise.resolve().then(check).catch(() => null); if (r) return r; await new Promise((w) => setTimeout(w, 200)); } throw new Error(`${what} never happened:\n${out}`); };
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
  assert.equal(running.exitCode, null); // the program that was started first is still there
  publish(BROKEN, (at) => fs.appendFileSync(path.join(at, 'server', 'index.js'), '\nthrow new Error("broken on purpose");\n'));
  r = await update(BROKEN);
  assert.deepEqual([r.version, r.last.ok], [AFTER, false]);
  assert.match(r.last.error, /old one was put back/);
  assert.ok(!fs.existsSync(path.join(home, 'update', 'before'))); // no copy of the database stays behind
  if (!windows) {
    const ended = new Promise((done) => running.on('exit', done));
    running.kill('SIGTERM');
    await ended;
    await assert.rejects(ask('GET', '/info')); // stopping the first program stops everything
  }
});
