// Puts a copy of the web client next to the desktop app, so the app never runs code sent by a server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
fs.rmSync(path.join(here, 'client'), { recursive: true, force: true });
fs.copyFileSync(path.join(here, '..', 'server', 'release.js'), path.join(here, 'release.js')); // how both recognize a genuine update
fs.cpSync(path.join(here, '..', 'client'), path.join(here, 'client'), { recursive: true });
