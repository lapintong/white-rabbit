# White Rabbit: guide for Claude

Self-hosted, end-to-end encrypted group chat in the style of Discord: a Node.js server, a web client and an Electron app.
`README.md` explains every feature to users. Read its section on a feature before you change that feature.

## Commands

Node.js 22.13 or newer (CI uses 24).

| Task | Command |
|---|---|
| Install | `npm ci` |
| Run a server on http://localhost:8080 | `npm start` (the first start prints the SuperAdmin setup link) |
| Run on a throwaway folder | `DATA_DIR=/tmp/wr PORT=8090 STUN_PORT=3490 node server/index.js` |
| Server and unit tests, about 1 minute | `npm test` |
| One test file, one test | `node --test test/api.test.js`, add `--test-name-pattern="poll"` |
| Browser tests, several people in Chromium | `npm run test:e2e` |
| One browser test | `node test/polls.js` |
| Desktop tests | `cd desktop && npm ci && npm run prepare-client && cd .. && npm run test:desktop` |
| Load test | `node scripts/bench.js [people] [messages a second] [seconds]` |
| Build server downloads, desktop installers | `npm run package:server`, `npm run dist` in `desktop/` |

- There is no build step, linter, formatter or type checker. Don't add one unasked.
- Browser tests: `CHROMIUM=/path/to/chrome` picks the browser, `SHOTS=folder` (must exist) saves screenshots.
- Desktop tests need a display: put `xvfb-run -a` in front on a Linux machine without one.
- Run `prepare-client` again after every change in `client/`: the desktop app uses a copy.
- A new test file must be added by hand to `test` or `test:e2e` in `package.json`.

## Folders

```
server/            HTTP and WebSocket server
  index.js         start, static files, security headers; imports every routes/ file
  http.js          route(), fail(), limit() and the input checks str(), int(), idList()
  db.js            SQLite schema, migrations, get/all/run/tx
  gateway.js       live events (toUser, toChannel), presence, calls
  views.js         database rows -> what clients receive
  perms.js         who may do what          limits.js, settings.js, ranks.js   limits and server settings
  routes/          the API, one file per area
  manage.js        command line: several servers, ports, firewall, certificates (caddy.js)
  update.js, release.js, swap.js            signed automatic updates
  relay.js, relay-worker.js                 call relay
client/            web client, served as it is
  js/store.js      state, prefs, api(), live connection      js/ui.js    html, dialogs, forms, menus
  js/actions.js    everything keys, the tray icon and the Stream Deck can do      js/deck.js  Stream Deck
  js/crypto.js     encryption and keys                       js/i18n.js, js/lang/fr.js   languages
  js/notes.js      patch notes of the current version        app.css     all styles
  js/manual.js     manual, search box at the top, "Show me"  js/manual/   texts of the manuals: en.js, fr.js, admin.js, places.js
  vendor/          third-party code, never edit by hand
desktop/           Electron app; client/, release.js and deck.streamDeckPlugin in it are generated and not in git
streamdeck/        plugin for the Stream Deck software; build.js packs it with a profile for each model
test/              *.test.js = node:test, other files = browser and desktop scripts
scripts/           release, packaging, load test, camera backgrounds
.github/workflows/ Test, App update, Build downloads, Add the Mac files
```

## Tech stack rules

- Plain JavaScript, ES modules only. No TypeScript, bundler, JSX or CommonJS (`desktop/preload.cjs` is the one exception).
- The server's only npm dependency is `ws`. Use Node's own modules (`node:sqlite`, `node:crypto`, `fetch`). Ask before adding any dependency.
- The client is Preact with `html` templates, imported from `./ui.js` and never straight from `vendor/`. Nothing may load from another site: the content security policy forbids it. Third-party client code goes into `client/vendor/` with its license in `LICENSES.txt`.
- Everything must work on Windows, Linux and macOS, and the client in a browser too. Use `path` and `os.tmpdir()`, no shell-only tricks.
- Colors in `app.css` come from the variables in `:root`, so that templates and light and dark mode keep working. Sizes of text use `calc(N * var(--u))`.

## Privacy and security: never break these

- **Privacy comes first.** If a feature conflicts with it, stop and ask the owner. Don't settle it yourself.
- The server must never receive readable messages, file names, poll texts, event details or account numbers. Encrypt on the device through `crypto.js`. Don't write cryptography of your own.
- If the server learns anything new about people, ask first, then list it in README under "What is protected, and what isn't".
- Don't store or log internet addresses. No analytics or tracking. Contact an outside service only after the person agreed in the app.
- Every route checks permissions on the server (`needChannel(id, userId, P.X)` and the like). Hiding a button is not a check. Server ranks give no power inside communities and never open private channels or direct messages.
- Validate all input with `str`, `int`, `idList` or a strict pattern, and put `limit()` on what can be abused. SQL values always go through `?`.
- Never use `innerHTML`, `eval` or inline handlers. Anything from other people that is shown or applied goes through a cleaner (`md.js`, `clean.js`, `cleanLook`).
- This repository is public: no keys, private email addresses, real server addresses or personal notes in files, commits or pull requests.

## Coding conventions

- Two spaces, single quotes, semicolons, trailing commas in multi-line lists. Long lines are normal here. Follow the file you are in and don't reformat code you aren't changing.
- `const` by default, arrow functions for small helpers, early returns. Related `const`s may share one statement. Plain functions and modules rather than classes.
- Short, plain names. File names are one lowercase word. Database columns are `snake_case`, everything in JavaScript and JSON is `camelCase`; `views.js` translates.
- Start each file with a comment that says what it is for. Use `/** … */` above exports that need explaining. Comments give the reason, in full plain sentences. Divide long files with `/* ---------- name ---------- */`.
- Server errors: `fail(status, 'Sentence for the user.')`. Client actions: `attempt(promise)` shows the error, `Form` does so by itself.
- Client state changes through `set()` or `update()`, saved preferences through `setPrefs()`.
- `tx(fn)` needs a synchronous `fn`. Put several writes that belong together in one.
- Change who can see something only through `run()` from `db.js`, so that the permission cache in `perms.js` is cleared.

### Changes that touch several places

| When you change | Also change |
|---|---|
| A permission | `P` in `server/perms.js` **and** `client/js/perms.js`, and `PERM_GROUPS` |
| The database | The schema in `server/db.js` and a migration there that upgrades old databases and can run on every start |
| A new routes file | Its import in `server/index.js` |
| The interface between app and server | `API` in `server/version.js` **and** `client/js/version.js`; `OLDEST_APP` only if older apps break |
| A new file in `desktop/` | `build.files` in `desktop/package.json` |
| A feature people see | Its section in `README.md`, and its topic in `client/js/manual/` (`en.js` and `fr.js`, or `admin.js` for the server) |
| A page or a button in the settings | `client/js/manual/places.js`, which the search box and "Show me" use |

### Text in the app

- Every text people see is in English and French. The English text is the key: write it in `html` or `tr()`, and add the French to `client/js/lang/fr.js` (`words` for the app, `sent` for texts from the server and desktop). `npm test` fails on missing and on unused translations.
- French uses "vous", neutral wording where possible and « ». salon = channel, fil = thread, diffusion = stream.
- "Server" means the installation, "community" the space inside it. In code a community is a `guild`.
- Short, friendly sentences without jargon. An error says what to do next. Every control has a label and works with the keyboard.

## Testing

- Every change in behavior gets a test: `test/api.test.js` for the server, a browser script for the client. Browser scripts also check that nothing readable reaches the server and that the console stays free of errors.
- Run `npm test` and the browser scripts you affected before pushing. GitHub's Mac and Windows machines are slow: test locally first and push once.
- Never skip or weaken a test to make it pass.

## Git and releases

- Work on a branch and open a pull request to `main`. Commit subjects are plain sentences that say what changes for people, without prefixes such as `feat:`.
- The repository uses SHA-256 objects, which `actions/checkout` can't read. Workflows fetch the code with `git init --object-format=sha256`; copy that step.
- Publish only when the owner asks. Each release needs:
  1. a new server version in `package.json` (and `package-lock.json`),
  2. if `client/` or `desktop/` changed, a new app version in `client/js/version.js`, `desktop/package.json` and its lock file,
  3. new patch notes in `client/js/notes.js`, in English and French, with the app's version,
  4. both manuals in `client/js/manual/` brought up to date, and `node scripts/manual.js <folder>` for the copies on the owner's website,
  5. `node scripts/release.js v<last version>` without errors,
  6. for desktop changes, the "Test" workflow with "desktop" ticked, and then "Build downloads".
- `SIGNING_KEY` is a GitHub secret. Never print it, and never change `KEYS` in `server/release.js` unless asked.
