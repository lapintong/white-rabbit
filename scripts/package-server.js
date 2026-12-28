// Builds ready-to-run server downloads with Node.js included, so people have nothing else to install.
// Run on Linux or macOS. The Node.js files are checked against the checksums published with them.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const NODE = 'v26.15.1';
const PROGRAM = 'whiterabbitserver'; // Node.js under the name the process should have. Only the file name changes, so its signature stays valid.
const TARGETS = { 'windows-x64': 'win-x64', 'windows-arm64': 'win-arm64', 'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64', 'mac-arm64': 'darwin-arm64', 'mac-x64': 'darwin-x64' };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dist = path.join(root, 'dist');
const wanted = process.argv.slice(2);

const download = async (file) => {
  const res = await fetch(`https://nodejs.org/dist/${NODE}/${file}`);
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};
const sums = new Map((await download('SHASUMS256.txt')).toString().trim().split('\n').map((l) => l.split(/\s+/).reverse()));
const verified = async (file) => {
  const data = await download(file);
  if (crypto.createHash('sha256').update(data).digest('hex') !== sums.get(file)) throw new Error(`${file} doesn't match its checksum`);
  return data;
};
const license = await (await fetch(`https://raw.githubusercontent.com/nodejs/node/${NODE}/LICENSE`)).text();

for (const [target, node] of Object.entries(TARGETS)) {
  if (wanted.length && !wanted.includes(target)) continue;
  const name = `white-rabbit-server-${target}`, file = `white-rabbit-server-${version}-${target}`, out = path.join(dist, name), windows = target.startsWith('windows');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'node_modules'), { recursive: true });
  for (const dir of ['server', 'client', 'node_modules/ws']) fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
  for (const file of ['package.json', 'README.md']) fs.copyFileSync(path.join(root, file), path.join(out, file));
  fs.copyFileSync(path.join(root, 'config.example.env'), path.join(out, 'config.example.env')); // not as config.env, so that unpacking an update keeps the owner's settings
  fs.writeFileSync(path.join(out, 'NODE-LICENSE.txt'), license);
  if (windows) {
    fs.writeFileSync(path.join(out, `${PROGRAM}.exe`), await verified(`${node}/node.exe`));
    fs.writeFileSync(path.join(out, 'white-rabbit.cmd'), '@echo off\r\nset WHITE_RABBIT_COMMAND=white-rabbit.cmd\r\n"%~dp0whiterabbitserver.exe" "%~dp0server\\manage.js" %*\r\n');
    fs.writeFileSync(path.join(out, 'start-server.cmd'), '@echo off\r\ncd /d "%~dp0"\r\ncall white-rabbit.cmd start\r\npause\r\n');
    fs.rmSync(path.join(dist, `${file}.zip`), { force: true });
    execFileSync('zip', ['-qr', `${file}.zip`, name], { cwd: dist });
  } else {
    const archive = path.join(dist, `${node}.tar.gz`);
    fs.writeFileSync(archive, await verified(`node-${NODE}-${node}.tar.gz`));
    execFileSync('tar', ['-xzf', archive, '-C', out, '--strip-components=2', `node-${NODE}-${node}/bin/node`]);
    fs.renameSync(path.join(out, 'node'), path.join(out, PROGRAM));
    fs.rmSync(archive);
    fs.writeFileSync(path.join(out, 'white-rabbit'), '#!/bin/sh\nhere="$(cd "$(dirname "$0")" && pwd)"\nWHITE_RABBIT_COMMAND=./white-rabbit exec "$here/whiterabbitserver" "$here/server/manage.js" "$@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(out, 'start-server.sh'), '#!/bin/sh\nexec "$(dirname "$0")/white-rabbit" start\n', { mode: 0o755 });
    execFileSync('tar', ['-czf', `${file}.tar.gz`, name], { cwd: dist });
  }
  fs.rmSync(out, { recursive: true });
  console.log('built', file);
}
