// Checks before a release: the numbers are new, they agree, and the app in it works with the server in it.
// Give it the tag of the last release to compare with. Writes the numbers for the workflow to use.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { NOTES } from '../client/js/notes.js';
import { VERSION as app, tooOld } from '../client/js/version.js';
import { API, OLDEST_APP, VERSION as server } from '../server/version.js';

const last = process.argv[2], problems = [];
const git = (...args) => { try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
const number = (v) => v.split('.').reduce((n, x) => n * 10_000 + Number(x), 0);

if (JSON.parse(fs.readFileSync('desktop/package.json', 'utf8')).version !== app) problems.push('client/js/version.js and desktop/package.json have different app versions.');
if (NOTES.version !== app) problems.push(`The patch notes in client/js/notes.js are for ${NOTES.version}.`);
if (tooOld({ api: API, oldestApp: OLDEST_APP })) problems.push(`The app and the server don't work together: the ${tooOld({ api: API, oldestApp: OLDEST_APP })} is too old for the other.`);
if (last) {
  const before = git('show', `${last}:package.json`);
  if (!before) problems.push(`The last release, ${last}, isn't here to compare with.`);
  else if (number(server) <= number(JSON.parse(before).version)) problems.push(`Server ${server} isn't newer than the last release. Raise the version in package.json.`);
  const appBefore = /VERSION = '([\d.]+)'/.exec(git('show', `${last}:client/js/version.js`) ?? '')?.[1];
  if (appBefore && git('diff', '--quiet', last, 'HEAD', '--', 'client', 'desktop') === null && number(app) <= number(appBefore)) problems.push(`The app changed since ${last}, but it is still ${app}. Raise it in client/js/version.js and desktop/package.json.`);
}
if (last && git('diff', '--quiet', last, 'HEAD', '--', 'client/js') === null && git('diff', '--quiet', last, 'HEAD', '--', 'client/js/manual') !== null) console.warn(`The app changed since ${last}, but the manuals in client/js/manual did not. Update them if people see something new.`);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`Server ${server} and app ${app} fit together.`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `server=${server}\napp=${app}\n`);
