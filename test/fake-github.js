// Stands in for GitHub in the tests of updates: releases with files, signed with a key of their own.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION as APP } from '../client/js/version.js';
import { serverFile, signRelease } from '../server/release.js';
import { system } from '../server/swap.js';
import { VERSION } from '../server/version.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-update-'));
export const windows = process.platform === 'win32', program = windows ? 'whiterabbitserver.exe' : 'whiterabbitserver';
export const pair = () => { const k = crypto.generateKeyPairSync('ed25519'); return [k.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')]; };
export const [secret, key] = pair(), sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

export const published = []; // { version, pre, assets: { name: data } }
export const github = http.createServer((q, r) => {
  const [, kind, id] = /\/releases\/(assets|tags|latest)\/?(.*)$/.exec(q.url) ?? [];
  if (kind === 'assets') { const [i, name] = id.split(':'); return r.end(published[i].assets[decodeURIComponent(name)]); }
  const say = (i) => ({ tag_name: `v${published[i].version}`, draft: false, prerelease: !!published[i].pre, assets: Object.keys(published[i].assets).map((name) => ({ name, id: `${i}:${encodeURIComponent(name)}` })) });
  if (/\/releases\?/.test(q.url)) return r.end(JSON.stringify(published.map((_, i) => say(i)).reverse()));
  const i = kind === 'latest' ? published.findLastIndex((p) => !p.pre) : published.findIndex((p) => `v${p.version}` === id);
  if (i < 0) return r.writeHead(404).end('{}');
  return r.end(JSON.stringify(say(i)));
});
await new Promise((r) => github.listen(0, '127.0.0.1', r));

/** A server download as scripts/package-server.js makes it. */
export function folder(version, change = () => {}) {
  const at = path.join(tmp, `build-${version}`, `white-rabbit-server-${system()}`);
  for (const d of ['server', 'client', 'node_modules/ws']) fs.cpSync(path.join(root, d), path.join(at, d), { recursive: true });
  fs.writeFileSync(path.join(at, 'package.json'), fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(`"${VERSION}"`, `"${version}"`));
  fs.copyFileSync(process.execPath, path.join(at, program));
  change(at);
  return at;
}
export function publish(version, change, pre = false) {
  const at = folder(version, change), name = serverFile(version, system()), file = path.join(tmp, name);
  execFileSync(windows ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', [windows ? '-acf' : '-czf', file, '-C', path.dirname(at), path.basename(at)]);
  const data = fs.readFileSync(file), files = { [name]: { size: data.length, sha256: sha(data) } };
  published.push({ version, pre, assets: { [name]: data, 'update.json': signRelease({ server: version, app: APP, files }, secret) } });
}
export function close() {
  github.close();
  github.closeAllConnections();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* it is a temporary folder */ }
}
/** Waits for something and shows what the server said if it never comes. */
export const untilOf = (out) => async (what, check) => { for (let i = 0; i < 600; i++) { const r = await Promise.resolve().then(check).catch(() => null); if (r) return r; await new Promise((w) => setTimeout(w, 200)); } throw new Error(`${what} never happened:\n${out()}`); };
