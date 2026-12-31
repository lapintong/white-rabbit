// Replaces the program's own files with a newer version, and puts the old ones back if the new version doesn't start.
// The program that is running stays until the end: it starts the new one and passes signals on, so the window and any service keep working.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { KEYS, checksum, newer, readRelease, serverFile } from './release.js';

const exec = promisify(execFile), windows = process.platform === 'win32';
const PROGRAM = windows ? 'whiterabbitserver.exe' : 'whiterabbitserver';
const OWN = ['data', 'servers', 'caddy', 'config.env', 'update']; // never touched
export const RESTART = 75; // how a program that was started after an update asks for the next one
const keys = process.env.UPDATE_TEST_KEY ? [process.env.UPDATE_TEST_KEY] : KEYS;

export const system = () => `${{ win32: 'windows', darwin: 'mac' }[process.platform] ?? process.platform}-${process.arch}`;
/** Whether this is a server download in a folder that can be changed. Docker and a copy of the repository are updated in other ways. */
export function packaged(root) {
  try {
    fs.accessSync(root, fs.constants.W_OK);
    return fs.realpathSync(process.execPath) === fs.realpathSync(path.join(root, PROGRAM));
  } catch { return false; }
}
const paths = (root) => { const dir = path.join(root, 'update'); return { dir, fresh: path.join(dir, 'new'), before: path.join(dir, 'before'), journal: path.join(dir, 'journal.json'), result: path.join(dir, 'result.json') }; };
const remove = (file) => { try { fs.rmSync(file, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows keeps a program that is still running */ } };
/** Virus scanners on Windows hold new files for a moment. */
async function move(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (e) { if (i >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; }
    await wait(250);
  }
}

/** Checks the signature and the file once more, unpacks it and sees whether it runs here. Nothing is replaced yet. */
export async function prepare(root, { file, release: text }, version) {
  const release = readRelease(text, keys), name = serverFile(release.server, system()), { dir, fresh } = paths(root);
  if (!newer(release.server, version)) throw new Error("That version isn't newer.");
  if (path.basename(file) !== name || await checksum(file) !== release.files[name]?.sha256) throw new Error("The download isn't the file that belongs to this release.");
  remove(fresh);
  fs.mkdirSync(fresh, { recursive: true });
  for (const old of fs.readdirSync(dir)) if (old.startsWith('old-')) remove(path.join(dir, old));
  await exec(windows ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xf', file, '-C', fresh], { windowsHide: true });
  const [folder, ...more] = fs.readdirSync(fresh);
  if (!folder || more.length) throw new Error("The download doesn't look like a White Rabbit server.");
  const from = path.join(fresh, folder);
  try {
    const { stdout } = await exec(path.join(from, PROGRAM), [path.join(from, 'server', 'manage.js'), 'version'], { windowsHide: true, timeout: 60_000 });
    if (!stdout.includes(release.server)) throw new Error('it is another version');
  } catch (e) { throw new Error(`The new version doesn't run on this computer (${e.message.trim().split('\n').at(-1).slice(0, 200)}). Nothing was changed.`); }
  return { from, version: release.server };
}

/** Moves the new files in. The servers have to be stopped. `list` names their data folders, whose databases are copied first. */
export async function swap(root, { from, version }, list) {
  const { dir, before, journal, result } = paths(root), old = path.join(dir, `old-${Date.now()}`);
  const same = (a, b) => { try { return fs.statSync(a).isFile() && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; } };
  // A script that is running right now must not change under it, so identical files stay.
  const names = fs.readdirSync(from).filter((n) => !OWN.includes(n) && !same(path.join(from, n), path.join(root, n)));
  remove(before);
  remove(result);
  const data = list.map((s, i) => ({ dataDir: s.dataDir, copy: path.join(before, String(i)) }));
  for (const { dataDir, copy } of data) {
    fs.mkdirSync(copy, { recursive: true });
    for (const f of databases(dataDir)) fs.copyFileSync(path.join(dataDir, f), path.join(copy, f));
  }
  fs.mkdirSync(old);
  fs.writeFileSync(journal, JSON.stringify({ version, old, data, names: names.map((name) => ({ name, had: fs.existsSync(path.join(root, name)) })) }));
  for (const name of names) {
    if (fs.existsSync(path.join(root, name))) await move(path.join(root, name), path.join(old, name));
    await move(path.join(from, name), path.join(root, name));
  }
}
export const databases = (dataDir) => fs.readdirSync(dataDir).filter((f) => /^white-rabbit\.db(-wal|-shm)?$/.test(f));
/** Puts the old version and its databases back. */
export async function undo(root) {
  const { journal } = paths(root), { old, data, names } = JSON.parse(fs.readFileSync(journal, 'utf8'));
  for (const { name, had } of names) {
    const kept = path.join(old, name), now = path.join(root, name);
    if (fs.existsSync(kept)) {
      if (fs.existsSync(now)) await move(now, path.join(old, `failed-${name}`));
      await move(kept, now);
    } else if (!had) remove(now);
  }
  for (const { dataDir, copy } of data) {
    for (const f of databases(dataDir)) fs.rmSync(path.join(dataDir, f), { force: true });
    for (const f of fs.readdirSync(copy)) fs.copyFileSync(path.join(copy, f), path.join(dataDir, f));
  }
}
export function finish(root, version, error = null) {
  const { fresh, before, journal, result, dir } = paths(root);
  fs.writeFileSync(result, JSON.stringify({ version, ok: !error, error, at: Date.now() }));
  for (const f of [fresh, before, journal]) remove(f);
  for (const f of fs.readdirSync(dir)) if (f.startsWith('old-')) remove(path.join(dir, f));
}

/** Runs the version that is in the folder now, for as long as this program lives. Puts the old one back if the new one doesn't come up. */
export async function follow(root, args, names, error = null) {
  const { journal } = paths(root);
  let child = null, stopping = false;
  const pass = (signal) => () => { stopping = true; if (!windows) child?.kill(signal); }; // Windows tells every program in the window itself
  for (const s of ['SIGINT', 'SIGTERM']) { process.removeAllListeners(s); process.on(s, pass(s)); }
  /** Resolves to the exit code. `up` is called when all servers answer. */
  const run = (up) => new Promise((done) => {
    child = spawn(path.join(root, PROGRAM), [path.join(root, 'server', 'manage.js'), 'start', ...args], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, WHITE_RABBIT_LAUNCHED: '1', WHITE_RABBIT_EXPECT: names.join() } });
    child.on('message', (m) => { if (m.up) up(); if (m.expect) names = m.expect; });
    child.on('error', () => done(1));
    child.on('exit', (code) => done(code ?? 1));
  });
  if (error) finish(root, error.version, error.message);
  for (;;) {
    let fresh = null;
    try { fresh = JSON.parse(fs.readFileSync(journal, 'utf8')); } catch { /* not after an update */ }
    let up = false;
    const slow = fresh && setTimeout(() => { if (child.connected) child.send({ stop: true }); setTimeout(() => child.kill('SIGKILL'), 20_000).unref(); }, 600_000);
    const code = await run(() => { if (fresh && !up) { clearTimeout(slow); finish(root, fresh.version); console.log(`White Rabbit was updated to version ${fresh.version}.`); } up = true; });
    clearTimeout(slow);
    if (fresh && !up && !stopping) {
      console.error(`Version ${fresh.version} didn't start. Going back to the version before.`);
      await undo(root);
      finish(root, fresh.version, "The new version didn't start, so the old one was put back. The server's window shows the reason.");
      continue;
    }
    if (code !== RESTART || stopping) process.exit(code);
  }
}
