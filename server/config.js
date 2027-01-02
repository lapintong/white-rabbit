import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webPorts } from './ports.js';

const env = process.env;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function iceServers() {
  if (!env.ICE_SERVERS) return null; // clients then use the STUN service built into this server
  try {
    return JSON.parse(env.ICE_SERVERS);
  } catch {
    throw new Error('ICE_SERVERS must be a JSON array, for example [{"urls":"stun:stun.example.com:3478"}]');
  }
}

const tls = !!(env.TLS_CERT && env.TLS_KEY);
const trustProxy = env.TRUST_PROXY === '1';
const host = env.HOST || (tls ? '0.0.0.0' : '127.0.0.1');

// Account secrets and session tokens must never cross a network in the clear, so there is no switch to allow it.
if (!tls && !trustProxy && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`Refusing to listen on ${host} without encryption.
Set TLS_CERT and TLS_KEY, or put an HTTPS proxy in front and set TRUST_PROXY=1. The README shows both.`);
  process.exit(1);
}

const dataDir = path.resolve(env.DATA_DIR || path.join(root, 'data')), networkFile = path.join(dataDir, 'network.json');
// Ports that the SuperAdmin chose in the app win over config.env, except where the Docker setup fixes them.
const networkLocked = env.NETWORK_LOCKED === '1';
let chosen = {};
if (!networkLocked) try { chosen = JSON.parse(fs.readFileSync(networkFile, 'utf8')); } catch { /* none were chosen */ }

const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
// A name chosen in the app means that a web server on this computer passes the visitors on.
const behindProxy = (domain) => trustProxy || (!!domain && !tls && loopback);

export const config = {
  name: env.INSTANCE_NAME || 'White Rabbit',
  host, tls, trustProxy: behindProxy(chosen.domain),
  networkLocked, networkFile,
  port: chosen.port ?? Number(env.PORT ?? 8080),
  web: webPorts(chosen),
  // A web server on another computer passes the visitors on, and has the certificate.
  external: trustProxy && !tls && !loopback && !networkLocked,
  dataDir,
  clientDir: path.join(root, 'client'),
  domain: chosen.domain !== undefined ? chosen.domain || undefined : (env.DOMAIN === 'localhost' ? undefined : env.DOMAIN),
  // The SuperAdmin changes these three in the app. config.env only gives their first values.
  registration: ['approval', 'invite', 'open', 'closed'].includes(env.REGISTRATION) ? env.REGISTRATION : 'approval',
  maxUploadMb: Math.min(500, Number(env.MAX_UPLOAD_MB || 500)),
  tlsCert: env.TLS_CERT,
  tlsKey: env.TLS_KEY,
  iceServers: iceServers(),
  stunPort: chosen.stunPort ?? Number(env.STUN_PORT ?? 3478),
  rateLimits: env.RATE_LIMITS !== 'off',
  previewTest: env.PREVIEW_TEST_HOST, // for the tests: one host on this computer that link previews may reach
};
export function useDomain(domain) { config.domain = domain; config.trustProxy = behindProxy(domain); }
/** The https port in that address. */
export const webPort = () => (config.tls ? config.port : config.networkLocked ? 443 : config.web.publicPort);
/** What people type to get here, or null while only this computer can. */
export const publicAddress = () => (config.domain ? `https://${config.domain}${webPort() === 443 ? '' : `:${webPort()}`}` : null);
