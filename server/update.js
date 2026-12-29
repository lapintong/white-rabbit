// Updates. The server fetches releases from GitHub, once the SuperAdmin allowed it, and passes the desktop app on to its users.
// So people's apps only ever ask their own server, and GitHub never learns who uses it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION as APP } from '../client/js/version.js';
import { config } from './config.js';
import { fail } from './http.js';
import { KEYS, appFile, checksum, keep, newer, readRelease, serverFile } from './release.js';
import { askManager, managed } from './reach.js';
import { packaged, system } from './swap.js';
import { VERSION } from './version.js';

const HOME = 'lapintong/white-rabbit';
// Tests sign releases with a key of their own.
const api = process.env.UPDATE_TEST_URL ?? 'https://api.github.com', keys = process.env.UPDATE_TEST_KEY ? [process.env.UPDATE_TEST_KEY] : KEYS;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const chosenFile = path.join(config.dataDir, 'update.json'), dir = path.join(config.dataDir, 'updates');

/* ---------- what the SuperAdmin allowed ---------- */

const chosen = () => { try { return JSON.parse(fs.readFileSync(chosenFile, 'utf8')); } catch { return {}; } };
const saveYes = () => fs.writeFileSync(chosenFile, JSON.stringify({ agreed: true }), { mode: 0o600 });
// The downloads used to be private, and this file held a key for them.
if (chosen().key) saveYes();
export function allowUpdates() {
  saveYes();
  latest = null; problem = null;
}
export function forbidUpdates() {
  fs.rmSync(chosenFile, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  latest = null; problem = null;
}

/* ---------- GitHub ---------- */

async function ask(url, accept = 'application/vnd.github+json') {
  if (!chosen().agreed) fail(409, "This server isn't allowed to fetch updates yet.");
  let res;
  try {
    res = await fetch(url, { headers: { accept, 'user-agent': 'White Rabbit' }, signal: AbortSignal.timeout(accept === 'application/octet-stream' ? 1800_000 : 20_000) });
  } catch (e) { fail(502, `GitHub can't be reached (${e.cause?.code ?? e.message}).`); }
  if (res.ok) return res;
  if (res.status === 403 || res.status === 429) fail(502, 'GitHub was asked too often. Try again in an hour.');
  return fail(502, `GitHub answered with an error (${res.status}).`);
}
const releases = new Map(); // tag → a release that was checked
async function release(which) {
  const own = releases.get(which.replace(/^tags\/v/, ''));
  if (own?.at > Date.now() - 600_000) return own; // apps ask every second while their file is on its way
  const found = await (await ask(`${api}/repos/${HOME}/releases/${which}`)).json(), version = String(found.tag_name).replace(/^v/, '');
  if (which === 'latest' && !newer(version, VERSION)) return null;
  const asset = found.assets.find((a) => a.name === 'update.json'), known = releases.get(version);
  // The files for a kind of computer can join a release later. Its list is then a new one.
  if (known && known.list === asset?.id) return Object.assign(known, { at: Date.now() });
  if (!asset) fail(502, `Version ${version} was published without a signature, so it has to be installed by hand.`);
  const text = await (await ask(`${api}/repos/${HOME}/releases/assets/${asset.id}`, 'application/octet-stream')).text();
  let checked;
  try { checked = readRelease(text, keys); } catch (e) { fail(502, e.message); }
  if (checked.server !== version) fail(502, "The update isn't the version it claims to be, so it was thrown away.");
  const result = { ...checked, text, list: asset.id, at: Date.now(), assets: Object.fromEntries(found.assets.map((a) => [a.name, a.id])) };
  releases.set(version, result);
  return result;
}
const jobs = new Map(); // file → { part, done }
/** After a failure, the next attempt starts anew. */
const settled = async (name, promise) => { try { return await promise; } catch (e) { jobs.delete(name); throw e; } };
/** Fetches one file of a release, unless it is here already. People who ask at the same time share one download. */
function fetchFile(r, name) {
  const want = r.files[name], file = path.join(dir, name);
  if (!want || !r.assets[name]) fail(404, 'This release has nothing for that kind of computer.');
  if (!jobs.has(name)) {
    const job = { part: 0 };
    job.done = (async () => {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.statSync(file, { throwIfNoEntry: false })?.size === want.size && await checksum(file) === want.sha256) return file;
      const disk = fs.statfsSync(dir);
      if (want.size + 500e6 > disk.bavail * disk.bsize) fail(507, "The server's disk is almost full, so there is no room for the update.");
      const wanted = [`-app-${APP}-`, `-app-${r.app}-`, `-server-${r.server}-`];
      for (const old of fs.readdirSync(dir)) if (!wanted.some((w) => old.includes(w))) fs.rmSync(path.join(dir, old), { recursive: true, force: true });
      const res = await ask(`${api}/repos/${HOME}/releases/assets/${r.assets[name]}`, 'application/octet-stream');
      try { await keep(res.body, file, want, (part) => { job.part = part; }); } catch (e) { fail(502, e.message === 'terminated' ? 'The download was cut off. Try again.' : e.message); }
      return file;
    })();
    jobs.set(name, job);
    job.done.catch(() => {}); // told to the next person who asks
  }
  return jobs.get(name);
}

/* ---------- the desktop app ---------- */

/** The app that was tested with this server, and whether people can get it here. */
export const appUpdate = () => ({ app: APP, ready: !!chosen().agreed });
const own = () => release(`tags/v${VERSION}`);
/** Starts to fetch the app for one kind of computer, or tells how far that is. */
export async function appDownload(kind) {
  if (!/^[\w.-]{3,40}$/.test(kind)) fail(404, 'Not found.');
  const r = await own(), name = appFile(r.app, kind), job = fetchFile(r, name);
  const file = await settled(name, Promise.race([job.done, new Promise((next) => setTimeout(next, 300))]));
  return file ? { ready: true, release: r.text, file } : { ready: false, part: job.part };
}

/* ---------- this server ---------- */

let latest = null, checked = null, problem = null, installing = null;
const how = () => (config.networkLocked ? 'docker' : !managed || !packaged(root) ? 'source' : 'self');
function lastResult() { try { return JSON.parse(fs.readFileSync(path.join(root, 'update', 'result.json'), 'utf8')); } catch { return null; } }
export const updateReport = () => ({
  version: VERSION, app: APP, agreed: !!chosen().agreed, how: how(), latest: latest && { server: latest.server, app: latest.app }, checked, problem, last: lastResult(),
  installing: installing && { ...installing, part: installing.job?.part ?? 0, job: undefined },
});
/** Looks for a newer version. Unless `now` is set, what was found in the last hour counts. */
export async function lookForUpdate(now) {
  if (!chosen().agreed || (!now && checked > Date.now() - 3600_000)) return;
  problem = null;
  try { latest = await release('latest'); } catch (e) { latest = null; problem = e.message; }
  checked = Date.now();
}
/** Fetches the new version and hands it to the program that started this server, which installs it and starts everything again. */
export function installUpdate() {
  if (how() !== 'self') fail(400, 'This server has to be updated by hand.');
  if (installing && !installing.error) fail(409, 'The update is already being installed.');
  const r = latest ?? fail(409, 'There is no newer version.');
  const name = serverFile(r.server, system()), now = installing = { version: r.server, step: 'fetch', error: null, job: null };
  (async () => {
    now.job = fetchFile(r, name);
    const file = await settled(name, now.job.done);
    now.step = 'install';
    const { error } = await askManager({ update: { file, release: r.text } });
    if (error) throw new Error(error);
  })().catch((e) => { now.error = e.message; console.error(`The update to ${r.server} failed: ${e.message}`); });
}
