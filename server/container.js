// Starts the server in the Docker image, and lets it update itself there. An image can't be changed from inside, so a newer version
// is put into the data folder and runs from there, with the Node.js of the image. Only files that carry White Rabbit's signature are
// used. Nothing outside of the container is touched, and Docker itself isn't needed for it. A newer image wins over an older update.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { KEYS, checksum, newer, readRelease, serverFile } from './release.js';
import { databases, system } from './swap.js';

const exec = promisify(execFile), keys = process.env.UPDATE_TEST_KEY ? [process.env.UPDATE_TEST_KEY] : KEYS;
const image = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dataDir = path.resolve(process.env.DATA_DIR || path.join(image, 'data'));
const store = path.join(dataDir, 'program'), copy = path.join(store, 'before'), currentFile = path.join(store, 'current.json'), journal = path.join(store, 'journal.json'), result = path.join(store, 'result.json');
const PARTS = ['server', 'client', 'node_modules', 'package.json'], FLAGS = ['--disable-warning=ExperimentalWarning'];
process.title = 'whiterabbitserver';

const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
/** A power cut leaves the old file or the new one, never half of one. */
const keep = (file, data) => { fs.writeFileSync(`${file}.part`, JSON.stringify(data), { flush: true }); fs.renameSync(`${file}.part`, file); };
const remove = (file) => fs.rmSync(file, { recursive: true, force: true });
const versionOf = (dir) => json(path.join(dir, 'package.json'))?.version;
const folderOf = (version) => path.join(store, `v${version}`);

/** The version that should run: the newest of the image and the updates. */
function choose() {
  const own = versionOf(image), wanted = json(currentFile)?.version;
  if (wanted && newer(wanted, own) && versionOf(folderOf(wanted)) === wanted) return { dir: folderOf(wanted), version: wanted };
  return { dir: image, version: own };
}
function tidy(running) {
  if (!fs.existsSync(store)) return;
  for (const f of fs.readdirSync(store)) if (f === 'new' || (/^v\d/.test(f) && path.join(store, f) !== running.dir)) remove(path.join(store, f));
  if (running.dir === image) remove(currentFile);
}

/** Checks the signature and the file once more, unpacks it and sees whether it runs here. */
async function prepare({ file, release: text }, running) {
  const release = readRelease(text, keys), name = serverFile(release.server, system()), fresh = path.join(store, 'new');
  if (!newer(release.server, running.version)) throw new Error("That version isn't newer.");
  if (path.basename(file) !== name || await checksum(file) !== release.files[name]?.sha256) throw new Error("The download isn't the file that belongs to this release.");
  remove(fresh);
  fs.mkdirSync(fresh, { recursive: true });
  const folder = `white-rabbit-server-${system()}`;
  await exec('tar', ['-xzf', file, '-C', fresh, ...PARTS.map((p) => `${folder}/${p}`)]);
  const from = path.join(fresh, folder), to = folderOf(release.server);
  try {
    const { stdout } = await exec(process.execPath, [...FLAGS, path.join(from, 'server', 'manage.js'), 'version'], { timeout: 60_000 });
    if (!stdout.includes(release.server)) throw new Error('it is another version');
  } catch (e) { throw new Error(`The new version doesn't run on this computer (${e.message.trim().split('\n').at(-1).slice(0, 200)}). Nothing was changed.`); }
  remove(to);
  fs.renameSync(from, to);
  remove(fresh);
  return release.server;
}
/** With the server stopped: copies the database, and lets the new version be the current one. */
function change(version, before) {
  remove(copy);
  remove(result);
  fs.mkdirSync(copy, { recursive: true });
  for (const f of databases(dataDir)) fs.copyFileSync(path.join(dataDir, f), path.join(copy, f));
  keep(journal, { version, before });
  keep(currentFile, { version });
}
function undo({ before }) {
  for (const f of databases(dataDir)) remove(path.join(dataDir, f));
  for (const f of fs.readdirSync(copy)) fs.copyFileSync(path.join(copy, f), path.join(dataDir, f));
  if (before) keep(currentFile, { version: before }); else remove(currentFile);
}
function finish(version, error = null) {
  keep(result, { version, ok: !error, error, at: Date.now() });
  remove(journal);
  remove(copy);
}

let child = null, stopping = false;
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stopping = true; child?.kill(s); });

/** Runs one version until it ends. Resolves to its exit code, or to the update it was stopped for. */
function run(running, up) {
  return new Promise((done) => {
    let next = null, busy = false;
    const p = child = spawn(process.execPath, [...FLAGS, path.join(running.dir, 'server', 'index.js')], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, DATA_DIR: dataDir, WHITE_RABBIT_CONTAINER: '1', WHITE_RABBIT_PROGRAM: store } });
    p.on('message', async ({ up: isUp, update, id }) => {
      if (isUp) return up();
      if (!update) return undefined;
      const answer = (error) => p.connected && p.send({ id, error }, () => {});
      if (busy) return answer('The update is already being installed.');
      busy = true;
      try { next = await prepare(update, running); } catch (e) { busy = false; return answer(e.message); }
      answer(null);
      console.log(`Installing version ${next}. The server starts again in a moment.`);
      setTimeout(() => p.kill('SIGTERM'), 700); // so that the page still gets the answer
      setTimeout(() => p.kill('SIGKILL'), 15_000).unref();
      return undefined;
    });
    p.on('error', () => done({ code: 1 }));
    p.on('exit', (code) => done(next && !stopping ? { next } : { code: code ?? 1 }));
  });
}

for (;;) {
  const running = choose();
  let fresh = json(journal);
  if (fresh && fresh.version !== running.version) { finish(fresh.version, 'The update was interrupted. The old version is still in place.'); fresh = null; }
  if (!fresh) tidy(running);
  let isUp = false;
  const slow = fresh && setTimeout(() => child.kill('SIGKILL'), 600_000);
  const { code, next } = await run(running, () => {
    if (fresh && !isUp) { clearTimeout(slow); finish(fresh.version); tidy(running); console.log(`White Rabbit was updated to version ${fresh.version}.`); }
    isUp = true;
  });
  clearTimeout(slow);
  if (next) {
    try { change(next, running.dir === image ? null : running.version); } catch (e) {
      console.error(e);
      remove(journal);
      if (running.dir === image) remove(currentFile); else keep(currentFile, { version: running.version });
      finish(next, `The files couldn't be replaced (${e.message}). The old version is still in place.`);
    }
    continue;
  }
  if (fresh && !isUp && !stopping) {
    console.error(`Version ${fresh.version} didn't start. Going back to the version before.`);
    undo(fresh);
    finish(fresh.version, "The new version didn't start, so the old one was put back. The server's window shows the reason.");
    continue;
  }
  process.exit(code); // Docker starts it again, if that is what the compose file says
}
