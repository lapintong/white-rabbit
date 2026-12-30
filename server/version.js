// The version of the server is the one in package.json. Every release raises it.
import fs from 'node:fs';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
/** The interface between app and server. Raise it together with the one in client/js/version.js. */
export const API = 5;
/** The oldest app that still works with this server. Raise it only when older apps would break. */
export const OLDEST_APP = 1;
