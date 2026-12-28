// Replaces this app with a newer version. The file comes from one of the person's own servers, but a server can't slip in code of
// its own: only a file that White Rabbit signed, and that is newer than this app, is ever installed.
import { app, net, session } from 'electron';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { appFile, keep, newer, readRelease } from './release.js';

const exec = promisify(execFile);
const folder = () => path.join(app.getPath('userData'), 'update');
const image = process.env.APPIMAGE; // set by the AppImage itself
/** Which download this app came from. */
function kind() {
  if (process.platform === 'win32') return 'win-x64.exe';
  if (process.platform === 'darwin') return 'mac-arm64.dmg';
  return image ? 'linux-x86_64.AppImage' : 'linux-amd64.deb';
}
export const canUpdate = () => app.isPackaged && !!kind();
/** Removes what the last update left behind. */
export const tidy = () => fs.rm(folder(), { recursive: true, force: true, maxRetries: 3 }, () => {});

const INSTALL = {
  /** The installer closes this app, replaces it for this person only, and opens the new one. */
  async win32(file) {
    const p = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
    await new Promise((up, bad) => p.on('spawn', up).on('error', bad));
    p.unref();
  },
  async darwin(file) {
    const bundle = path.resolve(process.execPath, '..', '..', '..'), at = path.join(folder(), 'disk'), fresh = `${bundle}.new`, old = `${bundle}.old`;
    if (/^\/Volumes\/|\/AppTranslocation\//.test(bundle)) throw new Error('Move White Rabbit to your Applications folder first, open it from there, and update again.');
    fs.mkdirSync(at, { recursive: true });
    for (const f of [fresh, old]) fs.rmSync(f, { recursive: true, force: true });
    await exec('hdiutil', ['attach', file, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', at]);
    try {
      await exec('ditto', [path.join(at, path.basename(fs.readdirSync(at).find((f) => f.endsWith('.app')))), fresh]);
    } finally { await exec('hdiutil', ['detach', at, '-force']).catch(() => {}); }
    fs.renameSync(bundle, old);
    try { fs.renameSync(fresh, bundle); } catch (e) { fs.renameSync(old, bundle); throw e; }
    fs.rmSync(old, { recursive: true, force: true });
    app.relaunch();
  },
  async linux(file) {
    if (image) {
      const fresh = `${image}.new`;
      fs.copyFileSync(file, fresh);
      fs.chmodSync(fresh, 0o755);
      fs.renameSync(fresh, image);
      // This app's own files disappear when it ends, and Electron's way to open it again is one of them. So the system's shell does it.
      const { APPDIR, APPIMAGE, ARGV0, OWD, ...env } = process.env;
      spawn('/bin/sh', ['-c', 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec "$@"', String(process.pid), image, ...process.argv.slice(1)], { detached: true, stdio: 'ignore', env, cwd: path.dirname(image) }).unref();
      return;
    }
    // Shows the system's own question for the password.
    try { await exec('pkexec', ['dpkg', '-i', file]); } catch (e) {
      throw new Error([126, 127].includes(e.code) ? 'Installing needs the password of an administrator of this computer.' : e.code === 'ENOENT' ? `Your system can't ask for the password. Install it in a terminal: sudo dpkg -i "${file}"` : `The package couldn't be installed (${e.stderr?.trim().split('\n').at(-1) ?? e.message}).`);
    }
    app.relaunch();
  },
};

let busy = false;
/** Does everything from asking the server to opening the new version. `tell` gets each step, for the pages to show. */
export async function updateApp(server, token, tell) {
  if (busy || !canUpdate()) return;
  busy = true;
  const headers = { authorization: `Bearer ${token}` }, url = `${server}/api/update/app/${kind()}`;
  const ask = async (address) => {
    const res = await net.fetch(address, { headers, credentials: 'omit', redirect: 'error', cache: 'no-store' }).catch(() => { throw new Error("The server can't be reached. Try again."); });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `The server answered with an error (${res.status}).`);
    return res;
  };
  try {
    let answer;
    tell({ step: 'fetch', part: 0 });
    while (!(answer = await (await ask(url)).json()).ready) { tell({ step: 'fetch', part: answer.part }); await wait(700); }
    const release = readRelease(answer.release), name = appFile(release.app, kind()), want = release.files[name], file = path.join(folder(), name);
    if (!newer(release.app, app.getVersion()) || !want) throw new Error('The server has no newer version of the app.');
    fs.rmSync(folder(), { recursive: true, force: true });
    fs.mkdirSync(folder(), { recursive: true });
    let last = 0;
    await keep((await ask(`${url}/file`)).body, file, want, (part) => { if (part - last > 0.01) tell({ step: 'download', part: last = part }); });
    tell({ step: 'install', part: 1 });
    session.defaultSession.flushStorageData();
    await INSTALL[process.platform](file);
    app.quit();
    setTimeout(() => app.exit(), 5000);
  } catch (e) {
    console.error('update', e);
    tell({ error: e.message });
    busy = false;
  }
}
