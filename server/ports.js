// The ports a server needs, and this computer's firewall.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** Where https is offered: the port in the address, and the two that Caddy uses on this computer. Port 80 is always called 80 outside, and 0 means that it isn't used. */
export const webPorts = ({ publicPort = 443, httpsPort = 443, httpPort = 80 } = {}) => ({ publicPort, httpsPort, httpPort });
/** The ports that one server really uses. Outside port 80 is only of use for the web check, or to send people on to port 443. */
export const sitePorts = ({ web, certificate = 'web' } = {}) => { const p = webPorts(web); return certificate !== 'web' && p.publicPort !== 443 ? { ...p, httpPort: 0 } : p; };
/** Let's Encrypt only looks at a domain through outside port 80 or 443. */
export const allowsLetsEncrypt = ({ publicPort, httpPort }) => publicPort === 443 || httpPort > 0;

/** What has to be reachable from the internet. Behind Caddy, the web ports are shared by every server. */
export function openings(list) {
  const out = [];
  const add = (entry) => { if (!out.some((x) => x.protocol === entry.protocol && x.outside === entry.outside)) out.push(entry); };
  for (const s of list) {
    if (!s.proxied) continue;
    const { publicPort, httpsPort, httpPort } = sitePorts(s);
    add({ port: httpsPort, outside: publicPort, protocol: 'TCP', why: 'the app and messages, encrypted (shared by all servers behind Caddy)' });
    if (httpPort) add({ port: httpPort, outside: 80, protocol: 'TCP', why: 'getting the security certificate (shared)' });
  }
  for (const s of list) {
    if (s.tls) out.push({ port: s.port, outside: s.port, protocol: 'TCP', why: `the app and messages of “${s.name}”, encrypted` });
    if ((s.tls || s.proxied || s.external) && s.callPort) out.push({ port: s.callPort, outside: s.callPort, protocol: 'UDP', why: `calls on “${s.name}”` });
  }
  return out;
}

/* ---------- firewall ---------- */

const MAC = '/usr/libexec/ApplicationFirewall/socketfilterfw';
const has = (program, ...args) => { try { return execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
const linuxKind = () => (has('sh', '-c', 'command -v firewall-cmd && firewall-cmd --state') ? 'firewalld' : has('sh', '-c', 'command -v ufw') ? 'ufw' : 'none');
/** This program, and Caddy where White Rabbit installed it. */
const macPrograms = () => [process.execPath, path.join(process.env.WHITE_RABBIT_HOME || fileURLToPath(new URL('..', import.meta.url)), 'caddy', 'caddy')].filter((p, i) => !i || fs.existsSync(p));
const rule = ({ protocol, port }) => `White Rabbit ${protocol} ${port}`;
/** The commands for this system's firewall, as [program, ...arguments]. */
export function commandsFor(ports, { platform = process.platform, remove = false, kind } = {}) {
  if (!ports.length) return [];
  if (platform === 'win32') {
    return ports.map((p) => ['netsh', 'advfirewall', 'firewall', remove ? 'delete' : 'add', 'rule', `name=${rule(p)}`, ...(remove ? [] : ['dir=in', 'action=allow', `protocol=${p.protocol}`, `localport=${p.port}`])]);
  }
  if (platform === 'darwin') return macPrograms().flatMap((p) => (remove ? [[MAC, '--remove', p]] : [[MAC, '--add', p], [MAC, '--unblockapp', p]])); // it allows programs, not ports
  kind ??= linuxKind();
  if (kind === 'firewalld') return [...ports.map(({ port, protocol }) => ['firewall-cmd', '--permanent', `--${remove ? 'remove' : 'add'}-port=${port}/${protocol.toLowerCase()}`]), ['firewall-cmd', '--reload']];
  if (kind === 'ufw') return ports.map(({ port, protocol }) => ['ufw', ...(remove ? ['delete'] : []), 'allow', `${port}/${protocol.toLowerCase()}`]);
  return [];
}
export const firewallCommands = (list, options) => commandsFor(openings(list), options);
export const shown = (c) => c.map((x) => (/[\s=]/.test(x) && /\s/.test(x) ? `"${x}"` : x)).join(' ');

const works = (program, args) => exec(program, args, { timeout: 10_000, windowsHide: true }).then(({ stdout }) => stdout, () => null);
/** For each port: 'open', 'closed', 'off' if there is no active firewall, or 'unknown' if it only tells administrators. */
export async function firewallStatus(ports) {
  const all = (state) => ports.map(() => state);
  if (process.platform === 'win32') {
    const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\';
    const profiles = await Promise.all(['StandardProfile', 'PublicProfile', 'DomainProfile'].map((p) => works('reg', ['query', key + p, '/v', 'EnableFirewall'])));
    if (profiles.every((p) => p && /0x0\b/.test(p))) return all('off');
    return Promise.all(ports.map(async (p) => ((await works('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${rule(p)}`])) === null ? 'closed' : 'open')));
  }
  if (process.platform === 'darwin') {
    const state = await works(MAC, ['--getglobalstate']);
    if (state === null) return all('unknown');
    if (/State = 0|disabled/i.test(state)) return all('off');
    const each = await Promise.all(macPrograms().map((p) => works(MAC, ['--getappblocked', p])));
    return all(each.every((x) => /permitted/i.test(x ?? '')) ? 'open' : each.some((x) => /block/i.test(x ?? '')) ? 'closed' : 'unknown');
  }
  const kind = linuxKind();
  if (kind === 'none') return all('off');
  if (kind === 'firewalld') return Promise.all(ports.map(({ port, protocol }) => exec('firewall-cmd', [`--query-port=${port}/${protocol.toLowerCase()}`], { timeout: 10_000 }).then(() => 'open', (e) => (e.stdout?.trim() === 'no' ? 'closed' : 'unknown'))));
  let active = null;
  try { active = /^ENABLED=yes/m.test(fs.readFileSync('/etc/ufw/ufw.conf', 'utf8')); } catch { /* ask it below */ }
  if (active === false) return all('off');
  const status = await works('ufw', ['status']);
  if (status === null) return all('unknown');
  return /inactive/.test(status) ? all('off') : ports.map(({ port, protocol }) => (new RegExp(`^${port}(/${protocol.toLowerCase()})?\\s+ALLOW`, 'm').test(status) ? 'open' : 'closed'));
}
/** Runs the commands with administrator rights. The system itself asks for them, on this computer's screen. */
export const changeFirewall = (ports, options) => asAdministrator(commandsFor(ports, options));
export async function asAdministrator(list) {
  if (!list.length) return;
  const quoted = (c) => c.map((x) => `'${x.replaceAll("'", "'\\''")}'`).join(' ');
  if (process.platform === 'win32') {
    const line = `/d /c "${list.map(shown).join(' && ')}"`;
    await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$p = Start-Process cmd.exe -ArgumentList $env:WHITE_RABBIT_FIREWALL -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop; exit $p.ExitCode"], { env: { ...process.env, WHITE_RABBIT_FIREWALL: line }, timeout: 180_000, windowsHide: true });
  } else if (process.getuid() === 0) {
    for (const [program, ...args] of list) await exec(program, args, { timeout: 60_000 });
  } else if (process.platform === 'darwin') {
    await exec('osascript', ['-e', `do shell script ${JSON.stringify(list.map(quoted).join(' && '))} with administrator privileges`], { timeout: 180_000 });
  } else {
    await exec('pkexec', ['sh', '-c', list.map(quoted).join(' && ')], { timeout: 180_000 });
  }
}
/** Whether a program on this computer answers at a TCP port. */
export const answers = (port) => new Promise((resolve) => {
  const s = net.connect({ port, host: '127.0.0.1', timeout: 2000 });
  s.on('connect', () => { s.destroy(); resolve(true); }).on('error', () => resolve(false)).on('timeout', () => { s.destroy(); resolve(false); });
});
/** The program that listens on a TCP port of this computer, as { pid, name, file }, or null if the system doesn't tell. */
export async function whoUses(port) {
  if (process.platform === 'win32') {
    const text = await works('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$c = Get-NetTCPConnection -State Listen -LocalPort ${Number(port)} -ErrorAction Stop | Select-Object -First 1; $p = Get-Process -Id $c.OwningProcess; "$($p.Id)|$($p.ProcessName)|$($p.Path)"`]);
    const [pid, name, file] = (text ?? '').trim().split('|');
    return name ? { pid: Number(pid), name, file } : null;
  }
  if (process.platform === 'darwin') {
    const text = await works('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc']), pid = /^p(\d+)/m.exec(text ?? '')?.[1], name = /^c(.+)/m.exec(text ?? '')?.[1];
    return pid ? { pid: Number(pid), name, file: (await works('ps', ['-o', 'comm=', '-p', pid]))?.trim() } : null;
  }
  const [, name, pid] = /users:\(\("([^"]+)",pid=(\d+)/.exec((await works('ss', ['-ltnpH', `sport = :${port}`])) ?? '') ?? [];
  if (!pid) return null;
  let file;
  try { file = fs.readlinkSync(`/proc/${pid}/exe`); } catch { /* it belongs to someone else */ }
  return { pid: Number(pid), name, file };
}
