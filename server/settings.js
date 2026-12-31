// What the SuperAdmin can change while the server runs. Saved in the database, on top of config.env.
import fs from 'node:fs';
import path from 'node:path';
import { config, publicAddress, useDomain } from './config.js';
import { PROVIDERS } from './dns.js';
import { allowsLetsEncrypt, webPorts } from './ports.js';
import { get, run } from './db.js';
import { fail, int, str } from './http.js';
import { P } from './perms.js';

/** How much power each rank has. */
export const LEVEL = { '': 0, moderator: 1, admin: 2, superadmin: 3 };

export const REGISTRATION = ['approval', 'invite', 'open', 'closed'];
/** 'choice' lets each person choose in their own settings. */
export const LANGUAGES = { choice: "each person's choice", en: 'English', fr: 'French' };
export const CODECS = ['AV1', 'H265', 'VP9', 'H264', 'VP8'];
const flag = (name) => (v) => (typeof v === 'boolean' ? v : fail(400, `${name} must be on or off.`));
const oneOf = (list, name) => (v) => (list.includes(v) ? v : fail(400, `Unknown choice for ${name}.`));

function relays(v) {
  if (v === null || (Array.isArray(v) && !v.length)) return null;
  if (!Array.isArray(v) || v.length > 5) fail(400, 'Use at most 5 relays.');
  return v.map((x) => {
    const urls = str(x?.urls, 'Relay address', { max: 200 });
    if (!/^(stun|turns?):[\w.[\]:-]+(\?transport=(udp|tcp))?$/.test(urls)) fail(400, 'A relay address looks like turn:turn.example.com:3478.');
    return { urls, ...(x.username && { username: str(x.username, 'Relay user', { max: 200 }) }), ...(x.credential && { credential: str(x.credential, 'Relay password', { max: 200 }) }) };
  });
}
const checks = {
  name: (v) => str(v, 'Name', { min: 1, max: 60 }),
  registration: oneOf(REGISTRATION, 'new accounts'), language: oneOf(Object.keys(LANGUAGES), 'language for everyone'),
  createServers: oneOf(['everyone', 'staff'], 'who can create communities'),
  newcomerHours: (v) => int(v, 'Newcomer time', 0, 24 * 365),
  maxUploadMb: (v) => int(v, 'File size', 1, 500),
  adminUpdates: flag('Server updates by admins'), autoUpdate: flag('Automatic server updates'),
  camera: flag('Cameras'), screen: flag('Screen streaming'),
  stream4k: flag('4K streaming'), streamHeight: oneOf([1440, 1080, 720], 'streaming resolution'),
  streamFps: oneOf([0, 60, 30, 15], 'streaming frames'),
  codecs: (v) => {
    if (!Array.isArray(v) || v.some((c) => !CODECS.includes(c))) fail(400, 'Unknown codec.');
    if (!v.includes('VP8') && !v.includes('H264')) fail(400, 'Keep VP8 or H.264 on. They are the only ones every browser has.');
    return CODECS.filter((c) => v.includes(c));
  },
  iceServers: relays, hideAddresses: flag('Hiding addresses'),
  forum: (v) => ({
    all: forumRules(v?.all),
    own: Object.fromEntries(Object.entries(v?.own ?? {}).filter(([id]) => get("SELECT 1 FROM channels WHERE id = ? AND type = 'forum'", id)).map(([id, r]) => [id, forumRules(r)])),
  }),
};
/** The lowest rank for each thing people do in forums. 0 leaves it to the roles of the community. */
const FORUM = { topics: P.SEND | P.THREADS, replies: P.SEND, files: P.SEND | P.ATTACH, moderate: P.MANAGE_MESSAGES, boards: P.MANAGE_CHANNELS };
const forumRules = (v) => Object.fromEntries(Object.keys(FORUM).map((k) => [k, int(v?.[k], 'Rank', 0, 3)]));
export const settings = {
  name: config.name, icon: null, registration: config.registration, language: 'choice', createServers: 'everyone', newcomerHours: 24, maxUploadMb: config.maxUploadMb,
  forum: { all: { topics: 0, replies: 0, files: 0, moderate: 0, boards: 0 }, own: {} },
  adminUpdates: false, autoUpdate: false,
  camera: true, screen: true, stream4k: false, streamHeight: 1440, streamFps: 0, codecs: CODECS, iceServers: config.iceServers, hideAddresses: true,
  ...JSON.parse(get("SELECT value FROM settings WHERE key = 'settings'")?.value ?? '{}'),
};

/** Applies the changes that are valid and returns the names of what changed. */
export function changeSettings(patch) {
  const next = {};
  for (const [key, value] of Object.entries(patch)) if (checks[key]) next[key] = checks[key](value);
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(settings[k]));
  Object.assign(settings, next);
  run("INSERT OR REPLACE INTO settings VALUES ('settings', ?)", JSON.stringify(settings));
  return changed;
}
/** The picture on the server's button. Returns the one it replaces. */
export function setLogo(icon) {
  const before = settings.icon;
  settings.icon = icon;
  run("INSERT OR REPLACE INTO settings VALUES ('settings', ?)", JSON.stringify(settings));
  return before;
}
/** Whether the community's roles and the SuperAdmin's rules both let someone do this. Keep in step with client/js/perms.js. */
export function forumAllows(c, userId, action, perms) {
  if ((perms & FORUM[action]) !== FORUM[action]) return false;
  return LEVEL[get('SELECT rank FROM users WHERE id = ?', userId).rank] >= (settings.forum.own[c.id] ?? settings.forum.all)[action];
}
export const ownRelay = () => !!settings.iceServers?.some((x) => /^turns?:/.test(x.urls));
/** For the audit log: what a setting was changed to. Relay passwords stay out of it. */
const LABELS = { name: 'name', registration: 'new accounts', language: 'language for everyone', createServers: 'who can create communities', newcomerHours: 'newcomer hours', maxUploadMb: 'largest file in MB', adminUpdates: 'server updates by admins', autoUpdate: 'automatic server updates', camera: 'cameras', screen: 'screen streaming', stream4k: '4K streaming', streamHeight: 'highest resolution', streamFps: 'highest frame rate', codecs: 'video codecs', iceServers: 'call relay', hideAddresses: 'hiding internet addresses in calls' };
export function describe(key) {
  if (key === 'forum') return 'forum permissions';
  const v = settings[key];
  const text = key === 'iceServers' ? v?.map((x) => x.urls).join(' ') || 'none' : Array.isArray(v) ? v.join(' ') : typeof v === 'boolean' ? (v ? 'on' : 'off') : key === 'streamFps' && !v ? 'no limit' : key === 'language' ? LANGUAGES[v] : v;
  return `${LABELS[key]} to ${text}`;
}
/** What every signed-in person's app needs to know. */
export const publicSettings = () => ({
  name: settings.name, icon: settings.icon, address: publicAddress(), maxUpload: settings.maxUploadMb * 1048576, iceServers: settings.iceServers, stunPort: config.stunPort, hideAddresses: settings.hideAddresses, language: settings.language,
  createServers: settings.createServers, camera: settings.camera, screen: settings.screen, streamHeight: settings.stream4k ? 2160 : Math.min(settings.streamHeight, 1440), streamFps: settings.streamFps, codecs: settings.codecs,
});

/* ---------- ports, which only change at the next start ---------- */

export const network = () => ({ port: config.port, stunPort: config.stunPort, locked: config.networkLocked, ...(!config.networkLocked && saved()) });
function saved() { try { return JSON.parse(fs.readFileSync(config.networkFile, 'utf8')); } catch { return {}; } }
export function changeNetwork({ port, stunPort }) {
  if (config.networkLocked) fail(400, 'These ports are fixed by the Docker setup. Change them in the compose file.');
  const next = { port: int(port, 'Web port', 1, 65535), stunPort: int(stunPort, 'Call port', 0, 65535) }, before = network();
  fs.writeFileSync(config.networkFile, JSON.stringify({ ...saved(), ...next }));
  return next.port !== before.port || next.stunPort !== before.stunPort;
}
/** Where Caddy's certificate comes from: Let's Encrypt over the 'web' or through 'dns', or this computer itself ('self'). */
export const certificateKind = () => (config.networkLocked ? 'web' : saved().certificate ?? 'web');
const dnsFile = path.join(config.dataDir, 'dns.json');
/** The company whose access data is stored. The data itself never leaves this computer again. */
export function dnsProvider() { try { return JSON.parse(fs.readFileSync(dnsFile, 'utf8')).provider; } catch { return null; } }
export const forgetDns = () => fs.rmSync(dnsFile, { force: true });
export function chooseCertificate({ certificate, provider, values }) {
  if (!['web', 'dns', 'self'].includes(certificate)) fail(400, 'Choose what kind of certificate to use.');
  if (certificate === 'web' && !allowsLetsEncrypt(config.web)) fail(400, "Let's Encrypt can't check your name over the web with these ports. Use the check through DNS or a self-signed certificate.");
  if (certificate === 'dns') {
    if (!Object.hasOwn(PROVIDERS, provider ?? '')) fail(400, 'Choose the company that manages your DNS.');
    const names = Object.keys(PROVIDERS[provider].fields), given = names.filter((n) => values?.[n]);
    if (given.length || dnsProvider() !== provider) {
      const next = Object.fromEntries(names.map((n) => [n, str(values?.[n] ?? '', PROVIDERS[provider].fields[n], { min: 1, max: 500 })]));
      if (Object.values(next).some((v) => /[\0-\x1f]/.test(v))) fail(400, 'The access data contains characters that can\'t be right.');
      forgetDns();
      fs.writeFileSync(dnsFile, JSON.stringify({ provider, values: next }), { mode: 0o600 });
    }
  } else forgetDns();
  fs.writeFileSync(config.networkFile, JSON.stringify({ ...saved(), certificate }));
}
/** The name counts right away. Returns whether it is a new one. */
export function changeDomain(text) {
  if (config.networkLocked) fail(400, 'The name is fixed by the Docker setup. Change DOMAIN there.');
  const domain = str(text ?? '', 'Domain name', { max: 253 }).toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
  if (domain && (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$/.test(domain))) fail(400, 'A domain name looks like chat.example.com. An internet address made of numbers doesn\'t work, because encryption needs a name.');
  if (domain === (config.domain ?? '')) return false;
  fs.writeFileSync(config.networkFile, JSON.stringify({ ...saved(), domain }));
  useDomain(domain || undefined);
  return true;
}
/** The https ports count right away too, because only Caddy uses them. */
export function changeWebPorts(body) {
  if (config.networkLocked || config.tls || body.publicPort === undefined) return false;
  const next = { publicPort: int(body.publicPort, 'Port in the address', 1, 65535), httpsPort: int(body.httpsPort, 'https port on this computer', 1, 65535), httpPort: int(body.httpPort, 'Port for the certificate check', 0, 65535) };
  if (next.httpsPort === next.httpPort) fail(400, 'The https port and the port for the certificate check have to be different.');
  if ([next.httpsPort, next.httpPort].includes(config.port)) fail(400, `Port ${config.port} is the one that White Rabbit itself uses on this computer. Choose another.`);
  if (next.publicPort === 80) fail(400, 'Port 80 is reserved for the certificate check. Choose another port for the address.');
  if (JSON.stringify(next) === JSON.stringify(webPorts(config.web))) return false;
  fs.writeFileSync(config.networkFile, JSON.stringify({ ...saved(), ...next }));
  config.web = next;
  return true;
}
