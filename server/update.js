// Updates. The server fetches releases from GitHub, once the SuperAdmin allowed it, and passes the desktop app on to its users.
// So people's apps only ever ask their own server, and GitHub never learns who uses it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION as APP } from '../client/js/version.js';
import { config } from './config.js';
import { get } from './db.js';
import { fail } from './http.js';
import { log } from './ranks.js';
import { cancelRestart, planRestart } from './restart.js';
import { changeSettings, settings } from './settings.js';
import { KEYS, appFile, checksum, keep, newer, readRelease, serverFile } from './release.js';
import { askManager, contained, managed } from './reach.js';
import { packaged, system } from './swap.js';
import { VERSION } from './version.js';

const HOME = 'lapintong/white-rabbit';
// Tests sign releases with a key of their own.
const api = process.env.UPDATE_TEST_URL ?? 'https://api.github.com', keys = process.env.UPDATE_TEST_KEY ? [process.env.UPDATE_TEST_KEY] : KEYS;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const chosenFile = path.join(config.dataDir, 'update.json'), dir = path.join(config.dataDir, 'updates');

/* ---------- what the SuperAdmin allowed ---------- */

const chosen = () => { try { return JSON.parse(fs.readFileSync(chosenFile, 'utf8')); } catch { return {}; } };
/** `pre` is the version that GitHub calls a pre-release, if this server has one or is about to. */
const saveYes = (pre = chosen().pre) => fs.writeFileSync(chosenFile, JSON.stringify({ agreed: true, pre }), { mode: 0o600 });
// The downloads used to be private, and this file held a key for them.
if (chosen().key) saveYes();
export function allowUpdates() {
  saveYes();
  latest = steady = null; problem = null;
}
export function forbidUpdates() {
  fs.rmSync(chosenFile, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  changeSettings({ autoUpdate: false });
  latest = steady = null; problem = null;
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
  if (known && known.list === asset?.id) return Object.assign(known, { at: Date.now(), pre: !!found.prerelease });
  if (!asset) fail(502, `Version ${version} was published without a signature, so it has to be installed by hand.`);
  const text = await (await ask(`${api}/repos/${HOME}/releases/assets/${asset.id}`, 'application/octet-stream')).text();
  let checked;
  try { checked = readRelease(text, keys); } catch (e) { fail(502, e.message); }
  if (checked.server !== version) fail(502, "The update isn't the version it claims to be, so it was thrown away.");
  const result = { ...checked, text, list: asset.id, at: Date.now(), pre: !!found.prerelease, assets: Object.fromEntries(found.assets.map((a) => [a.name, a.id])) };
  releases.set(version, result);
  return result;
}
/** The newest versions above this one: any at all, and any that isn't a pre-release. GitHub's own "latest" release is never a pre-release. */
async function newest() {
  if (!settings.preReleases) { const r = await release('latest'); return [r, r]; }
  const list = (await (await ask(`${api}/repos/${HOME}/releases?per_page=50`)).json()).filter((x) => !x.draft).map((x) => ({ version: String(x.tag_name).replace(/^v/, ''), pre: !!x.prerelease })).filter((x) => newer(x.version, VERSION));
  const top = (l) => l.reduce((a, b) => (a && newer(a.version, b.version) ? a : b), null), fetched = (x) => (x ? release(`tags/v${x.version}`) : null), any = top(list), finished = top(list.filter((x) => !x.pre));
  const first = await fetched(any);
  return [first, finished === any ? first : await fetched(finished)];
}
/** Whether the version that runs here is a pre-release. It can become a normal release later. */
async function checkOwn() {
  const { prerelease } = await (await ask(`${api}/repos/${HOME}/releases/tags/v${VERSION}`)).json();
  if (!!prerelease !== isPre()) saveYes(prerelease ? VERSION : null);
}
const isPre = () => chosen().pre === VERSION;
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
export const appUpdate = () => ({ app: APP, ready: !!chosen().agreed, pre: isPre() });
const own = () => release(`tags/v${VERSION}`);
/** Starts to fetch the app for one kind of computer, or tells how far that is. */
export async function appDownload(kind) {
  if (!/^[\w.-]{3,40}$/.test(kind)) fail(404, 'Not found.');
  const r = await own(), name = appFile(r.app, kind), job = fetchFile(r, name);
  const file = await settled(name, Promise.race([job.done, new Promise((next) => setTimeout(next, 300))]));
  return file ? { ready: true, release: r.text, file } : { ready: false, part: job.part };
}

/* ---------- this server ---------- */

let latest = null, steady = null, checked = null, problem = null, installing = null;
const how = () => (contained ? 'self' : config.networkLocked ? 'docker' : !managed || !packaged(root) ? 'source' : 'self');
function lastResult() { try { return JSON.parse(fs.readFileSync(path.join(process.env.WHITE_RABBIT_PROGRAM ?? path.join(root, 'update'), 'result.json'), 'utf8')); } catch { return null; } }
export const updateReport = () => ({
  version: VERSION, app: APP, agreed: !!chosen().agreed, how: how(), pre: isPre(), latest: latest && { server: latest.server, app: latest.app, pre: latest.pre }, checked, problem, last: lastResult(),
  docker: config.networkLocked, auto: settings.autoUpdate, admins: settings.adminUpdates, preReleases: settings.preReleases,
  installing: installing && { version: installing.version, step: installing.step, error: installing.error, part: installing.job?.part ?? 0, ...(installing.at && { in: Math.max(0, installing.at - Date.now()) }) },
});
/** Looks for a newer version. Unless `now` is set, what was found in the last hour counts. */
export async function lookForUpdate(now) {
  if (!chosen().agreed || (!now && checked > Date.now() - 3600_000)) return;
  problem = null;
  try { [latest, steady] = await newest(); } catch (e) { latest = steady = null; problem = e.message; }
  if (!problem) await checkOwn().catch(() => {}); // a version that was never published is none
  checked = Date.now();
}
/** SuperAdmins always may. They decide whether admins may as well. */
export const mayUpdate = (rank) => rank === 'superadmin' || (rank === 'admin' && settings.adminUpdates);

// How long people are warned before the restart.
const WAIT = Number(process.env.UPDATE_TEST_WAIT ?? 300_000), SHORT = Math.min(WAIT, 10_000), EVERY = Number(process.env.UPDATE_TEST_EVERY ?? 600_000);
/** Fetches the new version, warns everyone, and then hands it to the program that started this server. That one makes the copy to go
 *  back to, replaces the files and starts everything again. */
export function installUpdate({ now = false, r = latest } = {}) {
  if (how() !== 'self') fail(400, 'This server has to be updated by hand.');
  if (installing && !installing.error) fail(409, 'The update is already being installed.');
  if (!r) fail(409, 'There is no newer version.');
  const name = serverFile(r.server, system()), job = installing = { version: r.server, pre: r.pre, step: 'fetch', error: null, job: null, at: null };
  (async () => {
    job.job = fetchFile(r, name);
    const file = await settled(name, job.job.done);
    if (installing !== job) return; // called off
    await new Promise((go) => { const ms = now ? SHORT : WAIT; Object.assign(job, { step: 'wait', at: Date.now() + ms, go }); planRestart(r.server, ms, go); });
    Object.assign(job, { step: 'install', at: null });
    const before = chosen().pre;
    saveYes(r.pre ? r.server : null); // the new version knows what it is without asking again
    const { error } = await askManager({ update: { file, release: r.text } });
    if (error) { saveYes(before ?? null); refused.add(r.server); throw new Error(error); }
  })().catch((e) => { job.error = e.message; cancelRestart(); console.error(`The update to ${r.server} failed: ${e.message}`); });
}
/** Until the last moment, an update can be called off, or started without waiting for the full five minutes. */
export function hurryUpdate() {
  if (installing?.step !== 'wait') fail(409, 'No update is waiting.');
  const job = installing;
  if (job.at - Date.now() <= SHORT) return;
  job.at = Date.now() + SHORT;
  planRestart(job.version, SHORT, job.go);
}
export function callOffUpdate() {
  if (!installing || installing.error || installing.step === 'install') fail(409, 'No update is waiting.');
  const { version } = installing;
  installing = null;
  refused.add(version); // automatic updates leave it alone until the next start or the next version
  cancelRestart();
  return version;
}

/** After a change of which versions are wanted, what was found doesn't count any more. A pre-release that waits for its restart is called off when they aren't wanted. */
export function versionsChanged() {
  latest = steady = checked = problem = null;
  return !settings.preReleases && installing?.pre && !installing.error && installing.step !== 'install' ? callOffUpdate() : null;
}

/* ---------- by itself ---------- */

const refused = new Set();
/** With automatic updates on, a new version is installed as soon as it is out, but never a pre-release. One that didn't work isn't tried again. */
async function updateAlone() {
  if (!settings.autoUpdate || !chosen().agreed || how() !== 'self' || (installing && !installing.error)) return;
  await lookForUpdate(true);
  const last = lastResult(), r = steady;
  if (!r || !settings.autoUpdate || (installing && !installing.error) || refused.has(r.server) || (last && !last.ok && last.version === r.server)) return;
  const owner = get("SELECT id FROM users WHERE rank = 'superadmin'")?.id;
  if (owner) log(owner, 'started an automatic update of the server', null, `to ${r.server}`);
  installUpdate({ r });
}
const alone = () => updateAlone().catch((e) => console.error(`Automatic update: ${e.message}`));
/** Called when the server is up. */
export function keepUpdated() {
  const first = setTimeout(alone, Math.min(EVERY, 60_000)), again = setInterval(alone, EVERY);
  return () => { clearTimeout(first); clearInterval(again); };
}
export const autoUpdateNow = () => { setTimeout(alone, 1000).unref(); };
