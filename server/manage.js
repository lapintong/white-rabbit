// Runs one or several servers on this computer, and explains which ports each of them needs.
// Every server is a folder with its own settings, ports, accounts and data, so they have nothing in common.
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv, parseArgs } from 'node:util';
import { startup } from './autostart.js';
import { CADDY, caddyKeeper, caddyfile, sites } from './caddy.js';
import { isPublic, near } from './lan.js';
import { allowsLetsEncrypt, answers, changeFirewall, firewallCommands, firewallStatus, openings, shown, webPorts } from './ports.js';
import { RESTART, follow, prepare, swap, undo } from './swap.js';
import { findRouter, mapping, openInRouter } from './upnp.js';
import { VERSION } from './version.js';

export { firewallCommands };

const root = process.env.WHITE_RABBIT_HOME || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'); // where the program is
const folder = path.join(root, 'servers'), entry = fileURLToPath(new URL('index.js', import.meta.url));
const { positionals: [command = 'start', ...names], values: options } = parseArgs({
  allowPositionals: true, options: { domain: { type: 'string' }, port: { type: 'string' }, 'call-port': { type: 'string' }, apply: { type: 'boolean' }, remove: { type: 'boolean' }, 'no-internet': { type: 'boolean' } },
});
const self = process.env.WHITE_RABBIT_COMMAND || 'npm run servers --';
const stop = (message) => { console.error(message); process.exit(1); };

/* ---------- the servers on this computer ---------- */

function read(name, dir) {
  const file = path.join(dir, 'config.env');
  const own = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {};
  const env = name === 'main' ? { ...own, ...process.env } : { ...process.env, DATA_DIR: 'data', ...own };
  const dataDir = path.resolve(dir, env.DATA_DIR || 'data');
  let ports = {}; // chosen by the SuperAdmin in the app
  if (env.NETWORK_LOCKED !== '1') try { ports = JSON.parse(fs.readFileSync(path.join(dataDir, 'network.json'), 'utf8')); } catch { /* none */ }
  return {
    name, dir, env, dataDir, title: env.INSTANCE_NAME || 'White Rabbit', domain: ports.domain ?? env.DOMAIN, certificate: ports.certificate ?? 'web', web: webPorts(ports), proxied: env.TRUST_PROXY === '1' || (!!ports.domain && !(env.TLS_CERT && env.TLS_KEY)), tls: !!(env.TLS_CERT && env.TLS_KEY),
    port: ports.port ?? Number(env.PORT || 8080), callPort: ports.stunPort ?? Number(env.STUN_PORT ?? 3478),
  };
}
/** “main” lives in the program's own folder. It is there from the start, or as soon as it has settings or data. */
function servers() {
  const more = fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(folder, d.name, 'config.env'))).map((d) => read(d.name, path.join(folder, d.name))) : [];
  return !more.length || fs.existsSync(path.join(root, 'data')) ? [read('main', root), ...more] : more;
}
function chosen() {
  const all = servers();
  for (const n of names) if (!all.some((s) => s.name === n)) stop(`There is no server called ${n}. You have: ${all.map((s) => s.name).join(', ')}.`);
  return names.length ? all.filter((s) => names.includes(s.name)) : all;
}

/* ---------- ports ---------- */

const free = (port, udp) => new Promise((resolve) => {
  const socket = udp ? dgram.createSocket('udp4') : net.createServer();
  socket.once('error', () => resolve(false));
  const done = () => socket.close(() => resolve(true));
  udp ? socket.bind(port, done) : socket.listen(port, done);
});
async function pick(first, taken, udp) {
  for (let port = first; port < 65536; port++) if (!taken.includes(port) && await free(port, udp)) return port;
  return stop('No free port was found.');
}
const asPort = (text) => { const n = Number(text); return Number.isInteger(n) && n > 0 && n < 65536 ? n : stop(`${text} isn't a port. Use a number from 1 to 65535.`); };

/* ---------- instructions ---------- */

const localAddress = near;
const address = (s) => (s.proxied ? `https://${s.domain ?? 'your-domain'}${s.web.publicPort === 443 ? '' : `:${s.web.publicPort}`}` : s.tls ? `https://${s.domain ?? 'your-domain'}${s.port === 443 ? '' : `:${s.port}`}` : `http://localhost:${s.port} (this computer only)`);
function network(list) {
  const ports = openings(list), here = localAddress() ?? "this computer's local address";
  const local = list.filter((s) => !s.proxied && !s.tls);
  if (local.length) console.log(`\nOnly this computer can reach: ${local.map((s) => s.name).join(', ')}.\nTo let others in, open the server as SuperAdmin and follow the steps under Address.`);
  if (!ports.length) return;
  const behind = list.filter((s) => s.proxied);
  if (behind.length) {
    const file = path.join(root, 'Caddyfile');
    if (behind.every((s) => s.domain)) {
      fs.writeFileSync(file, `# Written by White Rabbit from the settings of each server.\n${caddyfile(behind, path.join(root, 'caddy'))}`);
      console.log(`\nCADDY   One Caddy serves all of them. Keep this running:\n\n    caddy run --config "${file}"`);
    } else console.log(`\nCADDY   Add DOMAIN=chat.example.com to the config.env of: ${behind.filter((s) => !s.domain).map((s) => s.name).join(', ')}.`);
  }
  const commands = firewallCommands(list);
  console.log(`
STEP 1  Give this computer a fixed local address
    In your router's DHCP settings, reserve ${here} for this computer. Otherwise the forwarding breaks when it changes.

STEP 2  Forward these ports in your router (often called NAT, port forwarding or virtual servers)

    Protocol   Outside port   To address        To port   For`);
  for (const p of ports) console.log(`    ${p.protocol.padEnd(10)} ${String(p.outside).padEnd(14)} ${here.padEnd(17)} ${String(p.port).padEnd(9)} ${p.why}`);
  console.log(`
    Use exactly these numbers. Forward nothing else: every call
    goes through its server's one call port. On a rented server there is no router. Open the ports in the provider's firewall.

STEP 3  Allow them in this computer's firewall
${commands.length ? `
${commands.map((c) => `    ${shown(c)}`).join('\n')}

    Or let White Rabbit do it, ${process.platform === 'win32' ? 'from a terminal opened with “Run as administrator”' : 'with administrator rights'}:

    ${process.platform === 'win32' ? '' : 'sudo '}${self} firewall --apply` : '    No firewall that White Rabbit knows was found. If you use one, allow the ports above.'}

STEP 4  Point each domain name at your public address
    Your router shows it as WAN or internet address. Create an A record for: ${[...new Set(list.filter((s) => s.proxied || s.tls).map((s) => s.domain ?? `(${s.name})`))].join(', ')}.
    If that address starts with 10., 192.168., 172.16 to 172.31, or 100.64 to 100.127, your provider shares it between
    customers and forwarding can't work. Ask them for a public address, or run White Rabbit on a rented server.

CHECK   Turn off Wi-Fi on a phone and open: ${list.filter((s) => s.proxied || s.tls).map(address).join('  ')}
`);
}

const caddy = caddyKeeper(root, () => servers());
const CADDY_ASK = `Browsers need https for calls and keys. Caddy, a free open source web server, adds it. If you agree:
  - Caddy ${CADDY} is downloaded from github.com, which sees this computer's internet address. The file is checked before it runs.
  - It runs on the web ports (80 and 443, unless you chose others in the app) as long as your servers do. Later server versions update it the same way.
  - It gets a free certificate from Let's Encrypt, which learns your domain name and address. All certificates are listed in
    public logs, so anyone can find out that your domain name exists.`;
async function ask(question) {
  const line = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await line.question(`\n${question} [y/N] `)).trim()); } finally { line.close(); }
}
const CADDY_TROUBLE = { rights: 'Linux only lets administrators use ports below 1024. Run this once, then start again:', busy: 'Another program already uses one of the web ports on this computer. Stop it, then start again.', unknown: 'Caddy stopped with an error:' };
function caddyTrouble() {
  const { problem, command, detail, blocker } = caddy.status() ?? {};
  if (CADDY_TROUBLE[problem]) console.error(`${CADDY_TROUBLE[problem]}${command ? `\n    ${command}` : problem === 'unknown' ? ` ${detail}` : blocker?.name ? ` It is ${blocker.name}, on port ${blocker.port}.` : ''}`);
}
/** Offers Caddy once for each set of names. */
async function offerCaddy(list) {
  const file = path.join(root, '.caddy-asked'), key = sites(list).map((s) => s.domain).join();
  if (!key || !caddy.supported || caddy.version() || !process.stdin.isTTY || (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === key) || !sites(list).every((s) => s.certificate !== 'web' || allowsLetsEncrypt(s.web)) || await answers(sites(list)[0].web.httpsPort)) return;
  await commands.caddy();
  try { fs.writeFileSync(file, key); } catch { /* it asks again next time */ }
}

/** Asks about closed ports once for each set of ports, and only a person who is there to answer. */
async function firstTime(list) {
  const file = path.join(root, '.ports-asked'), key = openings(list).map((p) => `${p.protocol}${p.outside}:${p.port}`).join();
  if (!key || !process.stdin.isTTY || process.env.NETWORK_LOCKED === '1' || (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === key)) return;
  await commands.ports();
  try { fs.writeFileSync(file, key); } catch { /* it asks again next time */ }
}

/* ---------- commands ---------- */

const commands = {
  async add() {
    const [name] = names, all = servers();
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(name ?? '') || name === 'main') stop(`Give the new server a short name in small letters, digits and dashes:\n  ${self} add friends --domain friends.example.com`);
    const dir = path.join(folder, name);
    if (fs.existsSync(dir)) stop(`There already is a server called ${name}.`);
    if (options.domain && !/^[a-z0-9.-]+\.[a-z0-9-]+$/i.test(options.domain)) stop(`${options.domain} isn't a domain name.`);
    const known = [read('main', root), ...all], port = options.port ? asPort(options.port) : await pick(8080, known.map((s) => s.port)), callPort = options['call-port'] ? asPort(options['call-port']) : await pick(3478, known.map((s) => s.callPort), true);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.env'), `# Settings of the server “${name}”. config.example.env explains all of them.\nINSTANCE_NAME=${name}\nPORT=${port}\nSTUN_PORT=${callPort}\n${options.domain ? `DOMAIN=${options.domain}\nTRUST_PROXY=1\n` : '#DOMAIN=chat.example.com\n#TRUST_PROXY=1\n'}`);
    console.log(`Created “${name}”: web port ${port}, call port ${callPort}.\nSettings: ${path.join(dir, 'config.env')}\n\nTest what it can carry:   ${self} check ${name}\nStart every server:       ${self} start\nPorts to open:            ${self} network`);
  },
  list() {
    for (const s of servers()) console.log(`${s.name.padEnd(16)} web ${String(s.port).padEnd(6)} calls ${String(s.callPort).padEnd(6)} ${address(s)}`);
  },
  network: () => network(chosen()),
  /** The full picture. With questions, it also offers to open what is closed. */
  async ports(ask = true) {
    const ports = openings(chosen());
    if (!ports.length) return console.log(ask ? 'Only this computer can reach your servers, so no port has to be open. Open the server as SuperAdmin and enter a domain name under Address to let others in.' : '');
    const [firewall, router] = await Promise.all([firewallStatus(ports), findRouter()]), forwarded = await Promise.all(ports.map((p) => (router ? mapping(router, p) : 'unknown')));
    const words = { open: 'open', closed: 'CLOSED', off: 'no firewall', unknown: '?', other: 'IN USE' };
    console.log(`\nPort        Firewall      Router        For\n${ports.map((p, i) => `${`${p.protocol} ${p.outside}`.padEnd(12)}${words[firewall[i]].padEnd(14)}${words[forwarded[i]].padEnd(14)}${p.why}`).join('\n')}`);
    if (firewall.includes('unknown')) console.log('\n“?” under Firewall: only an administrator can see it.');
    if (!router) console.log('\n“?” under Router: it doesn\'t accept UPnP, so check there by hand.');
    else if (!isPublic(router.external)) console.log(`\nYour router's own internet address is ${router.external}, which your provider shares between customers. Forwarding can't work. Ask them for a public address, or use a rented server.`);
    if (!ask || !process.stdin.isTTY) return;
    const line = readline.createInterface({ input: process.stdin, output: process.stdout }), yes = async (q) => /^y(es)?$/i.test((await line.question(`\n${q} [y/N] `)).trim());
    const shut = ports.filter((_, i) => firewall[i] === 'closed'), missing = ports.filter((_, i) => forwarded[i] === 'closed'), names = (l, side = 'port') => l.map((p) => `${p.protocol} ${p[side]}`).join(', ');
    let left = forwarded.some((x) => x !== 'open');
    if (shut.length && await yes(`Allow ${names(shut)} through this computer's firewall? Your system asks for administrator rights.`)) {
      try { await changeFirewall(shut); console.log('Done. The firewall lets them through.'); } catch { console.log(`That didn't work. Run it as administrator:  ${self} firewall --apply`); }
    }
    if (router && isPublic(router.external) && missing.length && await yes(`Open ${names(missing, 'outside')} in your router (${router.name}) through UPnP? The internet can then reach this computer on these ports. They close a day after the last start, unless you do it in the app.`)) {
      left = false;
      for (const p of missing) try { await openInRouter(router, p); console.log(`${p.protocol} ${p.outside} is open in the router.`); } catch (e) { left = true; console.log(`${p.protocol} ${p.outside}: ${e.message}`); }
    }
    line.close();
    if (left) console.log(`\nStill to do in the router, by hand:   ${self} network`);
    console.log("Whether the internet gets through can be tested in the app, under Address.");
  },
  firewall() {
    const list = firewallCommands(chosen(), { remove: options.remove });
    if (!list.length) return console.log('There is nothing to change in the firewall.');
    if (!options.apply) return console.log(`These commands ${options.remove ? 'close' : 'open'} the ports. Add --apply to run them.\n\n${list.map((c) => `  ${shown(c)}`).join('\n')}`);
    for (const [program, ...args] of list) {
      console.log(shown([program, ...args]));
      try { execFileSync(program, args, { stdio: 'inherit' }); } catch { stop(`That didn't work. Run it with administrator rights${process.platform === 'win32' ? '' : ' (sudo)'}.`); }
    }
  },
  async start() {
    process.title = 'whiterabbitserver';
    const list = chosen(), seen = new Map();
    for (const s of list) for (const key of [`web port ${s.port}`, s.callPort && `call port ${s.callPort}`]) {
      if (!key) continue;
      if (seen.has(key)) stop(`“${seen.get(key)}” and “${s.name}” both use ${key}. Change one of them in ${path.join(s.dir, 'config.env')}.`);
      seen.set(key, s.name);
    }
    const launched = process.env.WHITE_RABBIT_LAUNCHED === '1', expected = new Set((process.env.WHITE_RABBIT_EXPECT ?? '').split(',').filter(Boolean)); // set after an update
    if (!launched) { await firstTime(list); await offerCaddy(list); }
    await caddy.update();
    const running = new Map();
    let stopping = false, updating = false, queue = Promise.resolve(); // one change to Caddy at a time
    const run = (s) => {
      const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', entry], { cwd: s.dir, env: s.env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }), began = Date.now();
      running.set(s.name, p);
      for (const [from, to] of [[p.stdout, process.stdout], [p.stderr, process.stderr]]) {
        let rest = '';
        from.setEncoding('utf8').on('data', (d) => { const lines = (rest + d).split('\n'); rest = lines.pop(); for (const l of lines) to.write(list.length > 1 ? `[${s.name}] ${l}\n` : `${l}\n`); });
      }
      // The SuperAdmin of a server can ask for Caddy in the app. One Caddy serves all servers on this computer.
      const tell = (id, error = null) => p.connected && p.send({ id, error, status: caddy.status(read(s.name, s.dir)), ca: caddy.authority() }, () => {});
      p.on('message', ({ up, update: fresh, caddy: job, id, restart, autostart: wish }) => (up ? cameUp(s.name) : restart !== undefined ? others(p, { restart })
        : wish ? startup(home, root, wish).then((r) => p.send({ id, ...r }), (e) => p.send({ id, error: e.message })) : fresh ? update(s, fresh, (error) => tell(id, error)) : job === 'status' ? tell(id) : queue = queue.then(async () => {
        let error = null;
        try {
          if (job === 'install') { await caddy.install(read(s.name, s.dir)); await caddy.start(); }
          else if (job === 'restart' && caddy.version()) await caddy.start();
          else if (job === 'remove') await caddy.remove();
        } catch (e) { error = e.message; }
        tell(id, error);
      })));
      p.on('exit', (code) => {
        running.delete(s.name);
        if (!running.size) caddy.stop();
        if (expected.has(s.name) && !stopping) { process.exitCode = 1; console.error(`[${s.name}] couldn't start with this version.`); return end(); } // the old version is put back
        // One that ran for a while is started again. One that fails at once has a problem that needs a person.
        if (!stopping && code !== 0 && Date.now() - began > 10_000) { console.error(`[${s.name}] stopped unexpectedly, starting it again`); setTimeout(run, 2000, s); }
        else if (!stopping && code !== 0) { console.error(`[${s.name}] couldn't start. The other servers keep running.`); if (!running.size) process.exitCode = 1; }
      });
    };
    const end = () => { stopping = true; for (const p of running.values()) p.kill('SIGTERM'); };
    /** All servers here restart together for an update, so each of them warns its own people. */
    const others = (from, message) => { for (const p of running.values()) if (p !== from && p.connected) p.send(message, () => {}); };
    /** Tells the program that installed an update when all servers that ran before it answer again. */
    const cameUp = (name) => { if (expected.delete(name) && !expected.size) process.send?.({ up: true }); };
    if (launched && process.send) { process.on('message', (m) => { if (m.stop) { process.exitCode = 1; end(); } }); process.channel.unref(); }
    /** Installs a version that a SuperAdmin chose in the app. All servers in this folder use the same files, so all of them start again. */
    async function update(s, fresh, answer) {
      if (updating || stopping) return answer('The update is already being installed.');
      updating = true;
      let ready, failed = null;
      try { ready = await prepare(home, fresh, VERSION); } catch (e) { updating = false; return answer(e.message); }
      answer(null);
      console.log(`Installing version ${ready.version}. The servers start again in a moment.`);
      const were = list.map((x) => x.name).filter((n) => running.has(n)), ended = [...running.values()].map((p) => new Promise((r) => { p.on('exit', r); setTimeout(() => p.kill('SIGKILL'), 15_000).unref(); }));
      setTimeout(end, 700); // so that the page still gets the answer
      await Promise.all(ended);
      await caddy.stop();
      try { await swap(home, ready, list.filter((x) => were.includes(x.name))); } catch (e) {
        console.error(e);
        await undo(home).catch(() => {}); // it may have failed before anything moved
        failed = { version: ready.version, message: `The files couldn't be replaced (${e.message}). The old version is still in place.` };
      }
      if (launched && !failed) { process.send({ expect: were }, () => process.exit(RESTART)); return undefined; }
      return follow(home, names, were, failed);
    }
    process.on('SIGINT', end);
    process.on('SIGTERM', end);
    list.forEach(run);
    if (caddy.version()) queue = caddy.start().then(caddyTrouble, (e) => console.error(`[caddy] ${e.message}`));
    if (openings(list).length) console.log(`Ports to forward and open: ${openings(list).map((p) => `${p.protocol} ${p.outside}${p.outside === p.port ? '' : ` to ${p.port}`}`).join(', ')}. Step by step: ${self} network`);
  },
  owner() {
    const [s] = chosen();
    if (!s || (chosen().length > 1 && !names.length)) stop(`Say which server: ${self} owner ${s.name}`);
    const code = crypto.randomBytes(18).toString('base64url');
    fs.mkdirSync(s.dataDir, { recursive: true });
    fs.writeFileSync(path.join(s.dataDir, 'owner-code.txt'), code, { mode: 0o600 });
    console.log(`Open this link once, signed in or not. That account becomes the SuperAdmin of “${s.name}”:\n\n    ${address(s).split(' ')[0]}/owner/${code}\n`);
  },
  async check() {
    const [s] = chosen();
    if (!s) stop(`There is no server yet. Make one with ${self} add <name>.`);
    fs.mkdirSync(s.dataDir, { recursive: true });
    console.log(options['no-internet'] ? 'Checking this computer…' : 'Checking this computer and its connection for about 15 seconds. The speed test contacts Cloudflare, which sees this computer\'s internet address. Use --no-internet to leave it out.');
    const { advise, runCheck } = await import('./check.js');
    const r = await runCheck(s.dataDir, !options['no-internet']);
    console.log(`\nProcessor    ${r.cores} cores, about ${Math.round(r.packets * 9600 / 1e6)} Mbit/s of calls\nMemory       ${(r.memoryMb / 1024).toFixed(1)} GB\nStorage      ${r.store.toFixed(2)} ms per message`);
    if (!r.up) { console.log(`Connection   ${r.problem ?? 'not tested'}`); process.exit(r.problem ? 1 : 0); }
    const a = advise(r), v = a.viewers;
    console.log(`Connection   ${Math.round(r.up)} Mbit/s up, ${Math.round(r.down)} Mbit/s down

Recommended for this server
  People online at once        ${a.online}, so about ${a.accounts} accounts
  In voice calls at once       ${a.voice}
  Watching streams at once     ${v['1080/30']} in 1080p at 30 frames, or ${v['2160/60']} in 4K at 60
  Highest stream quality       ${a.settings.stream4k ? '4K' : `${a.settings.streamHeight}p`} at ${a.settings.streamFps} frames
  Video codecs                 ${a.settings.codecs.join(', ')}

Servers that share this computer or connection share these numbers too. The SuperAdmin can apply the settings in the app under “Server check”.`);
    process.exit();
  },
  async caddy() {
    if (options.remove) { await caddy.remove(); return console.log('Caddy and its certificates are gone from this folder.'); }
    if (!caddy.supported) stop('White Rabbit can\'t install Caddy here. See caddyserver.com.');
    if (!process.stdin.isTTY) stop('This needs your answer to a question, so run it in a terminal.');
    console.log(`\n${CADDY_ASK}`);
    if (!(await ask('Install Caddy?'))) return;
    console.log('Downloading Caddy…');
    try { await caddy.install(); console.log(`Caddy is installed. It starts together with the servers:  ${self} start`); } catch (e) { console.error(e.message); }
  },
  async autostart() {
    const { how, on } = await startup(home, root, options.remove ? 'off' : 'on');
    if (!how) stop('White Rabbit doesn\'t know how to start with this system. Add it to the programs that your system starts by hand.');
    console.log(on ? `Your servers start by themselves from now on, ${how === 'boot' ? 'as soon as this computer runs' : 'when you sign in to this computer'}. To undo it:  ${self} autostart --remove` : 'Your servers no longer start by themselves.');
  },
  version() { console.log(`White Rabbit server ${VERSION}`); },
  help() {
    console.log(`${self} <command>

  start [name…]                     run every server, or the ones you name
  add <name> [--domain <domain>]    make another server with its own ports and data
  list                              show the servers and their ports
  network [name…]                   ports to forward in the router, step by step
  ports [name…]                     every port with its status, and an offer to open what is closed
  check [name] [--no-internet]      test this computer and its connection, with a recommended number of users
  caddy [--remove]                  install Caddy, which adds https, and let it run with the servers
  autostart [--remove]              start every server together with this computer
  version                           the version of this server
  owner [name]                      a new link to become SuperAdmin, if the account number was lost
  firewall [name…] [--apply] [--remove]   show, open or close the ports in this computer's firewall`);
  },
};
// The folder may be reached through a link, as temporary folders are on a Mac.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) await (Object.hasOwn(commands, command) ? commands[command] : commands.help)();
