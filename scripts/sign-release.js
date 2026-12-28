// Writes update.json, the signed list of a release's files. Servers and apps install nothing that isn't in it.
// The key comes from the repository's secret SIGNING_KEY. With --check, it only looks whether that key is the right one.
import fs from 'node:fs';
import path from 'node:path';
import { VERSION as app } from '../client/js/version.js';
import { KEYS, checksum, readRelease, signRelease } from '../server/release.js';
import { VERSION as server } from '../server/version.js';

const key = process.env.SIGNING_KEY, trusted = process.env.UPDATE_TEST_KEY ? [process.env.UPDATE_TEST_KEY] : KEYS, folder = process.argv[2];
if (!key) { console.error('The repository has no secret called SIGNING_KEY. The README says how to make one, under “Publish a release”.'); process.exit(1); }
const files = {};
if (folder !== '--check') for (const name of fs.readdirSync(folder)) if (name.startsWith('white-rabbit-')) files[name] = { size: fs.statSync(path.join(folder, name)).size, sha256: await checksum(path.join(folder, name)) };
const text = signRelease({ server, app, files }, key);
try { readRelease(text, trusted); } catch { console.error("SIGNING_KEY doesn't belong to the key in server/release.js, so no installed copy would accept this release."); process.exit(1); }
if (folder !== '--check') fs.writeFileSync(path.join(folder, 'update.json'), text);
console.log(folder === '--check' ? 'The signing key is the right one.' : `Signed ${Object.keys(files).length} files.`);
