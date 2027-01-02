// Builds the desktop app twice, installs the older one, and lets it update itself through a server. Takes minutes, and needs a display.
// It installs White Rabbit on Windows, so it only runs there on a test machine.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { _electron } from 'playwright-core';
import { VERSION as APP } from '../client/js/version.js';
import { appFile, checksum, signRelease } from '../server/release.js';
import { VERSION } from '../server/version.js';

const { platform } = process, root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), NEXT = '90.0.0';
if (platform === 'win32' && !process.env.CI) throw new Error('This would replace the White Rabbit that is installed here.');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-app-update-')));
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'), der = (k, type) => k.export({ type, format: 'der' }).toString('base64');
const key = der(publicKey, 'spki'), secret = der(privateKey, 'pkcs8');
const kind = { win32: 'win-x64.exe', darwin: 'mac-arm64.dmg', linux: 'linux-x86_64.AppImage' }[platform], target = { win32: ['--win', 'nsis'], darwin: ['--mac', 'dmg'], linux: ['--linux', 'AppImage'] }[platform];
const edit = (file, change) => { const before = fs.readFileSync(file, 'utf8'), after = change(before); assert.notEqual(after, before, file); fs.writeFileSync(file, after); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, check, tries = 240) => { for (let i = 0; i < tries; i++) { const r = await Promise.resolve().then(check).catch(() => null); if (r) return r; await wait(500); } throw new Error(`${what} never happened`); };

/** The app as it is built for a release, but it trusts the key of this test. */
async function build(version) {
  const at = path.join(tmp, `source-${version}`), desktop = path.join(at, 'desktop'), out = path.join(tmp, version);
  for (const d of ['client', 'server', 'streamdeck']) fs.cpSync(path.join(root, d), path.join(at, d), { recursive: true });
  fs.cpSync(path.join(root, 'desktop'), desktop, { recursive: true, verbatimSymlinks: true });
  execFileSync(process.execPath, ['prepare.js'], { cwd: desktop, stdio: 'inherit' });
  edit(path.join(desktop, 'release.js'), (s) => s.replace(/KEYS = \[.*\]/, `KEYS = ['${key}']`));
  if (version !== APP) {
    edit(path.join(desktop, 'package.json'), (s) => s.replace(`"version": "${APP}"`, `"version": "${version}"`));
    edit(path.join(desktop, 'client', 'js', 'version.js'), (s) => s.replace(`'${APP}'`, `'${version}'`));
  }
  await promisify(execFile)(process.execPath, [path.join(desktop, 'node_modules', 'electron-builder', 'cli.js'), ...target, '--publish', 'never', `-c.directories.output=${out}`, '-c.compression=store', '-c.publish.provider=generic', '-c.publish.url=https://example.com'], { cwd: desktop, maxBuffer: 1e8 });
  return path.join(out, appFile(version, kind));
}
const [older, fresh] = await Promise.all([build(APP), build(NEXT)]);
console.log('built both versions');

/* A server that belongs to the next app version, and what stands in for GitHub. */
const release = signRelease({ server: VERSION, app: NEXT, files: { [path.basename(fresh)]: { size: fs.statSync(fresh).size, sha256: await checksum(fresh) } } }, secret);
const github = http.createServer((q, r) => {
  if (q.url.endsWith('/assets/1')) return r.end(release);
  if (q.url.endsWith('/assets/2')) return fs.createReadStream(fresh).pipe(r);
  return r.end(JSON.stringify({ tag_name: `v${VERSION}`, assets: [{ name: 'update.json', id: 1 }, { name: path.basename(fresh), id: 2 }] }));
});
await new Promise((r) => github.listen(0, '127.0.0.1', r));
const home = path.join(tmp, 'server');
for (const d of ['server', 'client', 'node_modules/ws', 'package.json']) fs.cpSync(path.join(root, d), path.join(home, d), { recursive: true });
edit(path.join(home, 'client', 'js', 'version.js'), (s) => s.replace(`'${APP}'`, `'${NEXT}'`));
const server = spawn(process.execPath, [path.join(home, 'server', 'index.js')], { env: { ...process.env, PORT: '0', STUN_PORT: '34799', DATA_DIR: path.join(tmp, 'data'), UPDATE_TEST_URL: `http://127.0.0.1:${github.address().port}`, UPDATE_TEST_KEY: key }, stdio: ['ignore', 'pipe', 'inherit'] });
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /https?:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });

/* Install the older one the way people do. */
let program;
if (platform === 'win32') {
  execFileSync(older, ['/S']);
  program = path.join(process.env.LOCALAPPDATA, 'Programs', 'white-rabbit-desktop', 'White Rabbit.exe');
  if (!fs.existsSync(program)) program = path.join(process.env.LOCALAPPDATA, 'Programs', 'White Rabbit', 'White Rabbit.exe');
} else if (platform === 'darwin') {
  const disk = path.join(tmp, 'disk'), bundle = path.join(tmp, 'Applications', 'White Rabbit.app');
  fs.mkdirSync(disk);
  execFileSync('hdiutil', ['attach', older, '-nobrowse', '-readonly', '-mountpoint', disk]);
  execFileSync('ditto', [path.join(disk, 'White Rabbit.app'), bundle]);
  execFileSync('hdiutil', ['detach', disk, '-force']);
  program = path.join(bundle, 'Contents', 'MacOS', 'White Rabbit');
} else {
  program = path.join(tmp, 'White Rabbit.AppImage');
  fs.copyFileSync(older, program);
  fs.chmodSync(program, 0o755);
}
const launch = () => _electron.launch({ executablePath: program, args: platform === 'linux' ? ['--no-sandbox'] : [], env: { ...process.env, WHITE_RABBIT_DATA: path.join(tmp, 'profile') }, timeout: 90_000 });
/** The programs that run from the installed place, without the ones of the update itself. */
const running = () => (platform === 'win32' ? execFileSync('powershell', ['-NoProfile', '-Command', "(Get-Process 'White Rabbit' -ErrorAction SilentlyContinue).Id"], { encoding: 'utf8' }).split(/\s+/)
  : execFileSync('ps', ['-A', '-o', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter((l) => (platform === 'linux' ? /white-rabbit-desktop/.test(l) && !l.includes('--type=') && !l.includes('crashpad') : l.includes(program) && !l.includes('--type='))).map((l) => l.trim().split(' ')[0])).filter(Boolean).map(Number);
const began = Date.now(), log = (text) => console.log(`${((Date.now() - began) / 1000).toFixed(0)} s: ${text}`);
let app;
try {
  app = await launch();
  assert.equal(await app.evaluate(({ app: a }) => a.getVersion()), APP);
  const page = async (prefix) => until(`a page at ${prefix}`, () => app.windows().find((w) => w.url().startsWith(prefix)));
  const first = await page('app://setup');
  await first.getByLabel('Server address').fill(setup);
  await first.getByRole('button', { name: 'Connect' }).click();
  const main = await page('app://localhost--');
  await main.getByRole('button', { name: 'Create account' }).click();
  await main.getByRole('dialog', { name: 'Save your account number' }).getByRole('button', { name: 'Copy' }).click();
  await main.getByRole('button', { name: "I've saved it" }).click();
  // The SuperAdmin allows updates, and at the next start the app offers its own.
  await main.getByRole('tab', { name: 'Updates' }).click();
  await main.getByRole('button', { name: 'Allow and check' }).click();
  await main.getByText('This is the newest version.').waitFor();
  await main.reload();
  const offer = main.getByRole('dialog', { name: `Update White Rabbit to version ${NEXT}?` });
  await offer.waitFor();
  if (process.env.SHOTS) await main.screenshot({ path: path.join(process.env.SHOTS, 'offer.png') });
  const before = new Set(running()), problem = main.locator('.offline[role=alert]').waitFor({ timeout: 180_000 }).then(async () => { throw new Error(await main.locator('.offline').textContent()); }, () => new Promise(() => {}));
  await offer.getByRole('button', { name: 'Update' }).click();
  await Promise.race([until('the end of the old version', () => !running().some((id) => before.has(id))), problem]);
  log('the old version has closed');
  const again = await until('the new start', () => { const now = running(); return !now.some((id) => before.has(id)) && now[0]; }, 120);
  log('the new version has opened by itself');
  await wait(4000);
  assert.ok(running().includes(again), 'it keeps running');
  if (platform === 'win32') execFileSync('taskkill', ['/F', '/IM', 'White Rabbit.exe']); else for (const id of running()) try { process.kill(id); } catch { /* it has ended */ }
  log('told it to close');
  await until('the end', () => !running().length);
  app = await launch();
  assert.equal(await app.evaluate(({ app: a }) => a.getVersion()), NEXT);
  log('opened again');
  const same = await page('app://localhost--');
  await same.locator('.me').waitFor(); // still signed in
  assert.equal(await same.getByRole('dialog').count(), 0);
  log('desktop update: all steps passed');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await Promise.race([app?.close().catch(() => {}), wait(5000)]);
  server.kill();
  github.close();
  github.closeAllConnections();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* a temporary folder */ }
}
process.exit();
