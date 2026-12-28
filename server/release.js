// What a genuine release looks like. The server and the desktop app both use this file, and neither installs anything that fails here.
import crypto from 'node:crypto';
import fs from 'node:fs';

/** Public halves of the keys that sign releases. The private half is only in the repository's secrets, as SIGNING_KEY. */
export const KEYS = ['MCowBQYDK2VwAyEASf/oj8E+uBTwzLMWnKQi9qJAKT00EuzYJXt7yYiZ/20='];

const number = (v) => (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v.split('.').reduce((n, x) => n * 10_000 + Number(x), 0) : NaN);
export const newer = (a, b) => number(a) > number(b);
export const appFile = (version, system) => `white-rabbit-app-${version}-${system}`;
export const serverFile = (version, system) => `white-rabbit-server-${version}-${system}.${system.startsWith('windows') ? 'zip' : 'tar.gz'}`;

/** Reads update.json and returns the versions, and the size and checksum of every file. Throws unless one of the keys signed it. */
export function readRelease(text, keys = KEYS) {
  const wrong = () => new Error("The update isn't signed by White Rabbit, so it was thrown away.");
  let signed, signature;
  try { ({ signed, signature } = JSON.parse(text)); signature = Buffer.from(signature, 'base64'); } catch { throw wrong(); }
  if (typeof signed !== 'string' || !keys.some((k) => crypto.verify(null, Buffer.from(signed), { key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }, signature))) throw wrong();
  const release = JSON.parse(signed);
  if (Number.isNaN(number(release.server)) || Number.isNaN(number(release.app))) throw wrong();
  return release;
}
export function signRelease(release, privateKey) {
  const signed = JSON.stringify(release), key = crypto.createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  return JSON.stringify({ signed, signature: crypto.sign(null, Buffer.from(signed), key).toString('base64') });
}

export async function checksum(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
/** Writes what arrives to a file, and only keeps it if it is exactly the file from the release. */
export async function keep(chunks, file, { size, sha256 }, progress = () => {}) {
  const part = `${file}.part`, hash = crypto.createHash('sha256'), out = await fs.promises.open(part, 'w');
  let got = 0;
  try {
    try {
      for await (const chunk of chunks) {
        if ((got += chunk.length) > size) break;
        hash.update(chunk);
        await out.writeFile(chunk);
        progress(got / size);
      }
    } finally { await out.close(); }
    if (got !== size || hash.digest('hex') !== sha256) throw new Error("The download isn't the file that belongs to this release, so it was thrown away. Try again.");
    fs.renameSync(part, file);
  } catch (e) { fs.rmSync(part, { force: true }); throw e; }
}
