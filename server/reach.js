// Whether people on the internet can open this server, and if not, why.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { config, publicAddress, webPort } from './config.js';
import { get, run } from './db.js';
import { clientIp, fail } from './http.js';
import { judge } from './judge.js';
import { isPublic, near } from './lan.js';
import { allowsLetsEncrypt, answers, changeFirewall, firewallStatus, openings, sitePorts } from './ports.js';
import { relayUp } from './relay.js';
import { PROVIDERS } from './dns.js';
import { certificateKind, dnsProvider } from './settings.js';
import { closeInRouter, findRouter, mapping, openInRouter } from './upnp.js';

/** A new one at every start, so the server recognizes itself behind an address. */
export const bootId = crypto.randomBytes(12).toString('base64url');
// This site connects back to whoever asks, and says whether that worked. It is only contacted after the SuperAdmin agreed.
const SERVICE = process.env.REACH_TEST_URL || 'https://ifconfig.co';

/** { state: 'ok' | 'failed' | 'private', problem, at }. Internet addresses are shown but never stored. */
export let reach = JSON.parse(get("SELECT value FROM settings WHERE key = 'reach'")?.value ?? 'null');
let details = {}, changed = () => {};
export const onReach = (fn) => (changed = fn);
export function setReach(state, problem = null) {
  reach = state && { state, problem, at: Date.now() };
  run("INSERT OR REPLACE INTO settings VALUES ('reach', ?)", JSON.stringify(reach));
  changed();
}
/* The program that started this server also looks after Caddy. Without it, or in Docker, there is nothing to ask. */
const waiting = new Map();
export const managed = !!process.send && !config.networkLocked;
/** The Docker image has a small program of its own that starts this server, for updates only. See container.js. */
export const contained = !!process.send && process.env.WHITE_RABBIT_CONTAINER === '1';
export const launched = managed || contained;
const heardOf = new Map();
/** What the program that started this server says by itself. */
export const onManager = (what, fn) => heardOf.set(what, fn);
if (launched) {
  process.on('message', ({ id, ...answer }) => {
    if (id) { waiting.get(id)?.(answer); waiting.delete(id); } else for (const [k, v] of Object.entries(answer)) heardOf.get(k)?.(v);
  });
  process.channel.unref();
}
export const tellManager = (message) => process.send(message, () => {});
export const askManager = (message) => new Promise((done) => { const id = crypto.randomUUID(); waiting.set(id, done); process.send({ ...message, id }); });
const manager = (job) => (managed ? askManager({ caddy: job }) : { status: null });
export async function changeCaddy(job) {
  const { error, status } = await manager(job);
  if (error) fail(502, error);
  if (job === 'install' && status?.state === 'running' && ['https', 'certificate'].includes(reach?.problem)) setReach(null); // what the last test found is fixed, and the next one shows what is left
}

/** Reads or changes whether the servers start with the computer. Docker does that by itself. */
export async function autostart(on) {
  if (config.networkLocked) return { how: 'docker', on: true };
  if (!managed) return { how: null, on: false };
  const { error, ...r } = await askManager({ autostart: on === undefined ? 'status' : on ? 'on' : 'off' });
  if (error) fail(502, error);
  return r;
}

export const addressReport = async () => ({
  external: config.external, dnsProvider: dnsProvider(), providers: Object.entries(PROVIDERS).map(([id, { name, fields, help, free }]) => ({ id, name, fields, help, free })),
  caddy: config.tls || config.external ? null : (await manager('status')).status,
  address: publicAddress(), domain: config.domain, port: config.port, webPort: webPort(), web: config.web, letsEncrypt: allowsLetsEncrypt(config.web), callPort: config.stunPort, ownCertificate: config.tls, docker: config.networkLocked,
  near: near() ?? null, windows: process.platform === 'win32', mac: process.platform === 'darwin', reach, ...details,
});

function request(url, options = {}) {
  return new Promise((done, bad) => {
    const req = (url.startsWith('https:') ? https : http).get(url, { family: 4, timeout: 12_000, headers: { accept: 'application/json', 'user-agent': 'White Rabbit' }, ...options }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => { if ((text += d).length > 100_000) req.destroy(new Error('too long')); }).on('error', bad)
        .on('end', () => { try { done(JSON.parse(text)); } catch { bad(new Error(`answered ${res.statusCode}`)); } });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('no answer'), { code: 'ETIMEDOUT' }))).on('error', bad);
  });
}
/** What answers on this computer under the public name: 'us', 'nothing', 'certificate', 'other' or, where that can't be seen, null. */
async function answering() {
  const { ca } = certificateKind() === 'self' ? await manager('status') : {}, far = config.networkLocked || config.external;
  // Inside Docker, the web server is a neighbour and not on this machine. Only the public name leads to it, if the router allows that from inside.
  const options = { servername: config.domain, ...(ca && { ca }), ...(!far && { port: config.tls ? config.port : config.web.httpsPort, lookup: (_, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) }) };
  try {
    return (await request(`${publicAddress()}/api/info`, options)).id === bootId ? 'us' : 'other';
  } catch (e) {
    if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN'].includes(e.code)) return far ? null : 'nothing';
    return /CERT|SSL|TLS|ALTNAME/i.test(`${e.code} ${e.message}`) ? 'certificate' : 'other';
  }
}
const resolve = (domain) => dns.lookup(domain, { all: true, family: 4 }).then((l) => l.map((x) => x.address), () => []);
/** Asks the outside site about one port. It can only try TCP. */
async function outside(port) {
  let answer;
  try { answer = await request(`${SERVICE}/port/${port}`); } catch { fail(502, `The test couldn't run, because ${new URL(SERVICE).host} doesn't answer this server right now. That says nothing about your server.`); }
  if (typeof answer?.ip !== 'string' || typeof answer.reachable !== 'boolean') fail(502, "The test site didn't give a usable answer. Try again in a few minutes.");
  return answer;
}
export async function testReach() {
  const began = Date.now();
  const { domain } = config, [answer, router] = await Promise.all([outside(webPort()), config.networkLocked ? null : findRouter()]);
  // The site only sees that something answers. Whether that was this computer shows in Caddy.
  let other = false;
  if (answer.reachable && !config.tls) {
    let { status } = await manager('status');
    for (let i = 0; i < 6 && status?.state === 'running' && status.knocked < began; i++) { await new Promise((r) => setTimeout(r, 500)); ({ status } = await manager('status')); }
    other = status?.state === 'running' && status.knocked < began;
  }
  const others = config.tls || (!config.networkLocked && !sitePorts({ web: config.web, certificate: certificateKind() }).httpPort) ? [] : [(await outside(80))];
  const resolved = domain ? await resolve(domain) : [], local = domain && resolved.length ? await answering() : null;
  details = { ip: answer.ip, resolved, outside: { [webPort()]: other ? 'other' : answer.reachable, ...(others[0] && { 80: others[0].reachable && 'something' }) } };
  const problem = judge({ domain, resolved, ip: answer.ip, local, reachable: answer.reachable, other, routerIp: router?.external });
  setReach(problem ? 'failed' : 'ok', problem);
}

/* ---------- opening the ports ---------- */

const needed = () => openings([{ name: 'this server', proxied: !config.tls && !config.external, external: config.external, tls: config.tls, port: config.port, web: config.networkLocked ? undefined : config.web, certificate: certificateKind(), callPort: config.stunPort }]).map((p) => ({ ...p, program: p.protocol === 'UDP' || config.tls || config.external ? 'White Rabbit' : 'Caddy', why: p.protocol === 'UDP' ? 'calls' : p.outside === 80 && !config.tls ? 'the security certificate' : 'the app and messages' }));
/** Every port with what is known about it on this computer, in its firewall, in the router and from the internet. */
export async function portReport() {
  const ports = needed(), docker = config.networkLocked;
  const [running, firewall, router] = await Promise.all([
    Promise.all(ports.map((p) => (p.protocol === 'UDP' ? relayUp() : docker ? null : answers(p.port)))),
    docker ? ports.map(() => 'docker') : firewallStatus(ports), docker ? null : findRouter(),
  ]);
  const mapped = await Promise.all(ports.map((p) => (router ? mapping(router, p) : 'unknown')));
  return {
    ports: ports.map((p, i) => ({ ...p, running: running[i], firewall: firewall[i], router: mapped[i], reached: p.protocol === 'TCP' ? details.outside?.[p.outside] ?? null : null })),
    router: router && { name: router.name, ip: router.external, shared: !isPublic(router.external) }, near: router?.local ?? near() ?? null, docker,
  };
}
export async function openFirewall() {
  if (config.networkLocked) fail(400, 'Docker opens its ports by itself.');
  const ports = needed(), before = await firewallStatus(ports), shut = ports.filter((_, i) => before[i] === 'closed' || before[i] === 'unknown');
  if (!shut.length) return;
  try { await changeFirewall(shut); } catch (e) {
    console.error('firewall:', e.message);
    fail(500, `The firewall wasn't changed. ${process.platform === 'win32' ? 'Windows asks for permission on the screen of the computer that runs the server, and someone has to accept there. You can also run the command from the steps below.' : 'The system needs an administrator password on the computer that runs the server. Run the command from the steps below there.'}`);
  }
}
const remembered = () => get("SELECT value FROM settings WHERE key = 'router'")?.value === 'open';
const remember = (open) => run("INSERT OR REPLACE INTO settings VALUES ('router', ?)", open ? 'open' : 'closed');
export async function openRouter() {
  const router = config.networkLocked ? null : await findRouter();
  if (!router) fail(502, "No router on this network accepts UPnP. Forward the ports by hand, as shown below, or turn UPnP on in the router.");
  const failed = [];
  for (const p of needed()) try { await openInRouter(router, p); } catch (e) { failed.push(`${p.protocol} ${p.outside}: ${e.message}`); }
  if (failed.length < needed().length) remember(true);
  if (failed.length) fail(502, `The router didn't open everything. ${failed.join(' ')} Forward what is missing by hand.`);
}
export async function closeRouter() {
  remember(false);
  const router = await findRouter();
  if (router) for (const p of needed()) await closeInRouter(router, p).catch(() => {});
}
/** What was opened in the router ends after a day, unless the server is still running. */
export function keepRouterOpen() {
  const renew = async () => {
    if (!remembered() || config.networkLocked) return;
    const router = await findRouter();
    if (router) for (const p of needed()) await openInRouter(router, p).catch((e) => console.warn(`Router, ${p.protocol} ${p.outside}: ${e.message}`));
  };
  renew().catch(() => {});
  const timer = setInterval(() => renew().catch(() => {}), 6 * 3600_000);
  return () => clearInterval(timer);
}

/** Someone who opens the server from elsewhere proves that it works. The address is looked at, not kept. */
export async function seen(req) {
  if (!config.domain || reach?.state === 'ok' || req.headers.host?.split(':')[0] !== config.domain) return;
  const ip = clientIp(req)?.replace(/^::ffff:/, '') ?? '';
  if (!isPublic(ip) || (await resolve(config.domain)).includes(ip)) return; // the second is someone at home whose router sends them round
  if (reach?.state !== 'ok') setReach('ok');
}
