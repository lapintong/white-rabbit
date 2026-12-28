// Caddy, the web server that adds https. It is only downloaded after a yes, and then runs as long as the servers do.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { promises as dns } from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { explainDns, legoLine, PROVIDERS, redact } from './dns.js';
import { allowsLetsEncrypt, answers, asAdministrator, sitePorts, webPorts, whoUses } from './ports.js';

const exec = promisify(execFile);
export const CADDY = '2.11.9';
// From the checksums that the Caddy project published with this version. A file that differs is never run.
const FILES = {
  'linux-x64': ['linux_amd64.tar.gz', '0e85544340290a16ce4bfb76fe7d65e9de1bf3a6e67f5ccfff30b30d27ea4c73e078077b7bf3e58ae60b6b12e44327705287059c775bca5782e8ee85ea7edd75'],
  'linux-arm64': ['linux_arm64.tar.gz', '9e5e76d7888542924de2c25353ae87c5f77e2a22c5b1198633cae13688922282e05383d142599205c88d8d80eee5e967d291214d7abce4835329a191b20dd6e0'],
  'darwin-x64': ['mac_amd64.tar.gz', 'c36155058098d916a2f3049be3ade6ccb0a1cb0cf3cb50ee8806ea67d5249e567cf053024a5a4d2d50df5ec338c84c52aae1dfb147dfc62cabe1574a36d39282'],
  'darwin-arm64': ['mac_arm64.tar.gz', '166a8fdd183dc597ebe3a12d71e2e8eb313ab673ae8d3e286cb92bb0078d04233c23347543f7d7e8285b44136416e6718b0d106afe973de8ede4d81b6809c6bb'],
  'win32-x64': ['windows_amd64.zip', '98753d5d42650383d00619ac70917a217141f9e92314185bf6c1b8b439cfcfdf8393da0ebb4675c8cb3b23d29a19aabe99dc5aca64fa1bfc3a1ba22509b06871'],
  'win32-arm64': ['windows_arm64.zip', 'db5993910787c83ddb4b42b39c01d987b929f25bbf3b9a497090f2722ec96d140203c17ae8bbaceef2528195c31ebe8a52e043d25448e453b8e98153670eb9c8'],
};
// lego gets certificates through DNS, which Caddy can't do for these companies. From its published checksums as well.
export const LEGO = '5.10.3';
const LEGO_FILES = {
  'linux-x64': ['linux_amd64.tar.gz', '7cc659e72831edb002a772269b8c23eddb258f620ab2b3406bda52ea3223aa24'],
  'linux-arm64': ['linux_arm64.tar.gz', '0332bfe7917da3799c1d0e0cba9e4720bdcb757cd7bd2d25495580079be42999'],
  'darwin-x64': ['darwin_amd64.tar.gz', 'e308ec9e59ca14badeef3929e37f3d44bf374df5e516f329a53731cce68700cd'],
  'darwin-arm64': ['darwin_arm64.tar.gz', 'ab75372b0ad6d44b1311e85b923e28732267ddd42643a4d7c796dcc799d54cc1'],
  'win32-x64': ['windows_amd64.zip', '05a5433f6d64b1d8998e9cea2a18c78cbae1741a08ff3e2be4c34d33d88883d3'],
  'win32-arm64': ['windows_arm64.zip', '63a5eb47f8bbfe17ac8fb7c7f4ffb799898b736c89476f5e881eab7880abec62'],
};
const windows = process.platform === 'win32';
// Tests use certificates that Caddy makes itself.
const test = process.env.CADDY_TEST === '1';

/** The servers that need Caddy: those with a name and without a certificate of their own. */
export const sites = (list) => list.filter((s, i) => s.proxied && s.domain && s.domain !== 'localhost' && list.findIndex((x) => x.domain === s.domain) === i);
const block = (depth, head, lines) => { const tab = '\t'.repeat(depth); return `${tab}${head} {\n${lines.map((l) => (l.includes('\n') ? l : `${tab}\t${l}\n`)).join('')}${tab}}\n`; };
const quoted = (file) => JSON.stringify(file.replaceAll('\\', '/'));
function certificateBlock({ certificate, web, domain }, dir) {
  // The self-signed one lasts long, because people compare its fingerprint by hand.
  if (certificate === 'dns') { const file = path.join(dir, 'dns', 'certificates', domain); return `\ttls ${quoted(`${file}.crt`)} ${quoted(`${file}.key`)}\n`; }
  if (certificate === 'self') return block(1, 'tls', [block(2, 'issuer internal', ['lifetime 19200h', 'sign_with_root'])]);
  if (test) return '';
  const { publicPort, httpPort } = webPorts(web);
  return block(1, 'tls', [block(2, 'issuer acme', ['dir https://acme-v02.api.letsencrypt.org/directory', ...(httpPort ? [] : ['disable_http_challenge']), ...(publicPort === 443 ? [] : ['disable_tlsalpn_challenge'])])]);
}
/** One Caddy serves every server. They share its port for the certificate check, which the first one decides. */
export function caddyfile(list, dir) {
  const all = sites(list), shared = sitePorts(all[0]);
  return [block(0, '', ['admin off', 'persist_config off', 'grace_period 3s', 'skip_install_trust', 'auto_https disable_redirects', `http_port ${shared.httpPort || 80}`, `https_port ${shared.httpsPort}`,
    `storage file_system ${quoted(path.join(dir, 'data'))}`, ...(test ? ['local_certs'] : []), block(1, 'log', ['output stderr', 'format json']), block(1, 'log knocks', ['output stderr', 'format json', 'level DEBUG', 'include http.stdlib']), block(1, 'servers', ['protocols h1 h2'])]).trimStart(),
  ...all.flatMap((s) => {
    const { publicPort, httpsPort } = sitePorts(s);
    return [block(0, `${s.domain}:${httpsPort}`, [certificateBlock(s, dir), `reverse_proxy ${s.env?.HOST === '::1' ? '[::1]' : '127.0.0.1'}:${s.port}`].filter(Boolean)),
      ...(shared.httpPort ? [block(0, `http://${s.domain}:${shared.httpPort}`, [`redir https://${s.domain}${publicPort === 443 ? '' : `:${publicPort}`}{uri} 308`])] : [])];
  })].join('\n');
}
/** What Caddy's own error message means for the owner. */
export function explain(text) {
  if (/bind: permission denied/.test(text)) return 'rights';
  if (/address already in use|Only one usage of each socket|forbidden by its access permissions/.test(text)) return 'busy';
  return { connection: 'unreachable', dns: 'dns', unauthorized: 'elsewhere', rateLimited: 'later', caa: 'caa' }[/acme:error:(\w+)/.exec(text)?.[1]] ?? 'unknown';
}

/** Name servers for lego. On Windows it can't read the system's, and its own list only works with IPv6. */
export async function resolvers() {
  if (!windows || process.env.LEGO_DNS_RESOLVERS) return [];
  const works = await Promise.all(['1.1.1.1', '1.0.0.1', '[2606:4700:4700::1111]', '[2606:4700:4700::1001]'].map(async (ip) => {
    const r = new dns.Resolver({ timeout: 3000, tries: 2 });
    r.setServers([`${ip}:53`]);
    return r.resolve4('acme-v02.api.letsencrypt.org').then(() => `${ip}:53`, () => null);
  }));
  return (works.some(Boolean) ? works.filter(Boolean).slice(0, 2) : ['1.1.1.1:53', '1.0.0.1:53']).flatMap((r) => ['--dns.resolvers', r]);
}

/** Looks after one Caddy for all servers in a folder. `servers` gives the current list of them. */
export function caddyKeeper(root, servers) {
  const dir = path.join(root, 'caddy'), program = path.join(dir, windows ? 'caddy.exe' : 'caddy'), mark = path.join(dir, 'version');
  let child = null, problem = null, detail = '', blocker = null, wanted = false, retry, asking = false, knocked = 0, line = Promise.resolve(), progress = null, stopAsking = null, asked = Promise.resolve();
  /** One change at a time. */
  const serial = (fn) => (...args) => { const job = line.then(() => fn(...args)); line = job.catch(() => {}); return job; };
  const supported = !!FILES[`${process.platform}-${process.arch}`] && process.env.NETWORK_LOCKED !== '1';
  const version = () => { try { return fs.existsSync(program) ? fs.readFileSync(mark, 'utf8') : null; } catch { return null; } };
  const ports = () => { const all = sites(servers()); return [...new Set([sitePorts(all[0]).httpPort, ...all.map((s) => sitePorts(s).httpsPort)])].filter(Boolean); };
  // Only administrators may use ports below 1024 on Linux, unless a program was given that right.
  const needsRight = () => { if (process.platform !== 'linux' || process.getuid() === 0) return false; try { return Number(fs.readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8')) > Math.min(...ports()); } catch { return true; } };
  const right = ['setcap', 'cap_net_bind_service=+ep', program];

  /* What the owner sees while a certificate is made. It is only kept in memory. */
  const say = (text, again) => {
    if (!progress) return;
    const last = progress.log.at(-1);
    if (again && last?.text === text) { last.times = (last.times ?? 1) + 1; last.at = Date.now(); return; }
    progress.log.push({ at: Date.now(), text });
    if (progress.log.length > 200) progress.log.shift();
    console.log(`[certificate] ${text}`);
  };
  const step = (id, limit = 0) => { if (progress && (progress.step !== id || limit)) Object.assign(progress, { state: 'working', step: id, since: Date.now(), limit, part: 0, ended: null }); };
  function begin(server) {
    const kind = server.certificate ?? 'web';
    progress = { domain: server.domain, state: 'working', began: Date.now(), ended: null, step: null, since: Date.now(), limit: 0, part: 0, log: [],
      steps: [version() !== CADDY && 'caddy', ...(kind === 'dns' ? [!legoReady() && 'lego', 'entry', 'wait', 'check', 'start'] : kind === 'self' ? ['start'] : ['start', 'check'])].filter(Boolean) };
    progress.step = progress.steps[0];
  }
  const end = (state, text) => { if (!progress || progress.state === state) return; Object.assign(progress, { state, ended: Date.now() }); say(text); };
  const legoMark = path.join(dir, 'lego-version'), lego = path.join(dir, windows ? 'lego.exe' : 'lego');
  const legoReady = () => { try { return fs.existsSync(lego) && fs.readFileSync(legoMark, 'utf8') === LEGO; } catch { return false; } };

  /** The certificate that a server has now, if it is valid. */
  function certificate({ domain, certificate: kind }) {
    const issuer = kind === 'self' || test ? 'local' : 'acme-v02.api.letsencrypt.org-directory';
    try {
      const c = new crypto.X509Certificate(fs.readFileSync(kind === 'dns' ? path.join(dir, 'dns', 'certificates', `${domain}.crt`) : path.join(dir, 'data', 'certificates', issuer, domain, `${domain}.crt`)));
      const [from, until] = [Date.parse(c.validFrom), Date.parse(c.validTo)];
      return until > Date.now() ? { fingerprint: c.fingerprint256, until, due: until - Date.now() < (until - from) / 3 } : null;
    } catch { return null; }
  }
  const status = (server = {}) => {
    if (!supported) return null;
    if (progress && progress.state !== 'done' && child && !asking && !problem && server.domain === progress.domain && certificate(server)) end('done', 'Caddy is running with the certificate. Done.');
    return {
    state: asking ? 'asking' : child ? 'running' : version() ? 'stopped' : 'none', version: version() ?? CADDY, problem, detail, blocker, knocked, kind: server.certificate ?? 'web', certificate: server.domain ? certificate(server) : null,
    ...(problem === 'rights' && { command: `sudo setcap cap_net_bind_service=+ep "${program}"` }),
    progress: progress && server.domain === progress.domain ? { ...progress, now: Date.now() } : null,
    };
  };
  /** What to trust when this computer checks a self-signed server. */
  const authority = () => { try { return fs.readFileSync(path.join(dir, 'data', 'pki', 'authorities', 'local', 'root.crt'), 'utf8'); } catch { return null; } };
  /** Whether the ports are free. A Caddy of ours that outlived a crash is stopped, anything else is left alone and named. */
  async function free() {
    for (const port of ports()) {
      if (!(await answers(port))) continue;
      const user = await whoUses(port), same = (a, b) => { try { return fs.realpathSync(a).toLowerCase() === fs.realpathSync(b).toLowerCase(); } catch { return false; } };
      if (user?.file && same(user.file, program)) {
        try { process.kill(user.pid); } catch { /* gone already */ }
        for (let i = 0; i < 30 && await answers(port); i++) await new Promise((r) => setTimeout(r, 200));
        if (!(await answers(port))) continue;
      }
      blocker = { port, name: user?.name ?? null };
      return false;
    }
    return true;
  }

  /** Downloads a program from GitHub, and only keeps it if it is exactly the expected one. */
  async function fetchProgram(name, url, sum, signal) {
    const fresh = path.join(dir, 'new'), file = path.join(dir, windows ? `${name}.exe` : name), archive = path.join(fresh, path.basename(url));
    let data;
    step(name);
    say(`Downloading ${name} from github.com.`);
    try {
      const res = await fetch(`https://github.com/${url}`, { headers: { 'user-agent': 'White Rabbit' }, signal: AbortSignal.any([AbortSignal.timeout(300_000), ...(signal ? [signal] : [])]) });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const size = Number(res.headers.get('content-length')), parts = [];
      let got = 0;
      for await (const d of res.body) { parts.push(d); got += d.length; if (progress && size) progress.part = got / size; }
      data = Buffer.concat(parts);
    } catch (e) { throw new Error(`${name} couldn't be downloaded from github.com (${e.cause?.code ?? e.message}).`); }
    if (crypto.createHash(sum.length === 128 ? 'sha512' : 'sha256').update(data).digest('hex') !== sum) throw new Error(`The download isn't the ${name} that was expected, so it was thrown away.`);
    say(`${name} is the expected file (${(data.length / 1e6).toFixed(0)} MB). Unpacking it.`);
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.mkdirSync(fresh, { recursive: true });
    fs.writeFileSync(archive, data);
    // Windows has its own tar, which also opens zip files. Another one in the path might not.
    await exec(windows ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xf', archive, '-C', fresh], { windowsHide: true });
    if (name === 'caddy') await halt();
    fs.renameSync(path.join(fresh, path.basename(file)), file);
    fs.renameSync(path.join(fresh, 'LICENSE'), path.join(dir, `LICENSE-${name}`));
    fs.rmSync(fresh, { recursive: true, force: true });
  }
  async function download() {
    if (!supported) throw new Error('There is no Caddy for this kind of computer.');
    const [file, sum] = FILES[`${process.platform}-${process.arch}`];
    await fetchProgram('caddy', `caddyserver/caddy/releases/download/v${CADDY}/caddy_${CADDY}_${file}`, sum);
    fs.writeFileSync(mark, CADDY);
  }
  /** Runs lego and passes on what it says while it works. */
  function runLego(args, env, name, values, signal) {
    return new Promise((done, bad) => {
      const p = spawn(lego, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal, timeout: 25 * 60_000 });
      let last = null;
      for (const from of [p.stdout, p.stderr]) {
        let rest = '';
        from.setEncoding('utf8').on('data', (d) => {
          const lines = (rest + d).split('\n');
          rest = lines.pop();
          for (const l of lines) {
            let e;
            try { e = JSON.parse(l); } catch { continue; }
            if (e.level === 'ERROR') { last = String(e.error ?? e.msg); continue; }
            const known = legoLine(e, name);
            if (known?.step) step(known.step, known.limit);
            if (known) say(redact(known.text, values), known.again);
          }
        });
      }
      p.on('error', bad);
      p.on('close', (code, by) => (code === 0 ? done() : bad(new Error(last ?? (by ? 'It took too long.' : `lego ended with code ${code}.`)))));
    });
  }
  /** Gets or renews one certificate by putting an entry into the domain's DNS for a moment. */
  async function obtain(server, signal) {
    if (progress?.state !== 'working' || progress.domain !== server.domain) begin(server);
    let values = {};
    try {
      const { provider, values: own } = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'dns.json'), 'utf8')), company = PROVIDERS[provider];
      values = own;
      if (!company) throw new Error('Unknown DNS provider.');
      if (!legoReady()) {
        const [file, sum] = LEGO_FILES[`${process.platform}-${process.arch}`];
        await fetchProgram('lego', `go-acme/lego/releases/download/v${LEGO}/lego_v${LEGO}_${file}`, sum, signal);
        fs.writeFileSync(legoMark, LEGO);
      }
      step('entry');
      say(`Asking Let's Encrypt for a certificate for ${server.domain}.`);
      const args = ['--log.format', 'json', 'run', '--accept-tos', '--domains', server.domain, '--dns', provider, '--path', path.join(dir, 'dns'), '--key-type', 'EC256', '--no-random-sleep', ...(await resolvers()),
        ...(test ? ['--server', process.env.ACME_TEST_URL, '--dns.propagation.wait', '1s'] : [])], env = { ...process.env, ...company.env, ...values };
      for (let first = true; ; first = false) {
        try { await runLego(args, env, company.name, values, signal); break; } catch (e) {
          const pause = Number(/minimum (\d+) seconds/i.exec(e.message)?.[1]); // ZoneEdit wants time between two changes
          if (!first || !(pause <= 900) || signal.aborted) throw e;
          step('entry', pause * 1000);
          say(`${company.name} wants a pause of ${pause} seconds between two changes. Trying again after that.`);
          await wait((pause + 5) * 1000, undefined, { signal });
        }
      }
      if (!certificate(server)) throw new Error("The certificate that arrived can't be used. Check that this computer's date is right.");
      return true;
    } catch (e) {
      if (signal.aborted) { say('Stopped, because the settings changed.'); return false; }
      detail = redact(e.message.split('\n')[0], values).slice(0, 600);
      problem = explainDns(detail);
      end('failed', `Stopped: ${detail}`);
      return false;
    }
  }
  /** Looks after the certificates that come through DNS. Caddy renews the others. */
  async function tend() {
    if (asking || !version()) return;
    const due = sites(servers()).filter((s) => s.certificate === 'dns' && (certificate(s)?.due ?? true));
    if (!due.length) return;
    const stop = stopAsking = new AbortController();
    let fresh = false;
    asking = true;
    asked = (async () => { try { for (const s of due) if (!stop.signal.aborted) fresh = (await obtain(s, stop.signal)) || fresh; } finally { asking = false; } })();
    await asked;
    if (fresh && wanted && !stop.signal.aborted) await serial(start)();
  }
  async function halt() {
    clearTimeout(retry);
    const p = child;
    child = null;
    if (p && p.exitCode === null && p.signalCode === null) await new Promise((r) => { p.on('exit', r); p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 6000).unref(); });
  }
  function note(line) {
    let e;
    try { e = JSON.parse(line); } catch { e = { level: /^Error:/.test(line) ? 'error' : 'info', msg: line }; }
    // Someone connected and said nothing, as the test from the internet does. Only the time is kept, not who it was.
    const knock = e.logger === 'http.stdlib' && /TLS handshake error from \[?([\w.:]+?)\]?:\d+:/.exec(e.msg)?.[1];
    if (knock && !/^(127\.|::1$)/.test(knock)) knocked = Date.now();
    if (/certificate obtained successfully/.test(e.msg)) { problem = null; detail = ''; say('The certificate is here.'); }
    if (/^trying to solve challenge/.test(e.msg)) { step('check'); say("Let's Encrypt checks the name over the web."); }
    // Errors about single requests name the visitor's address, so they are neither shown nor kept.
    if (e.level !== 'error' || (e.logger && !e.logger.startsWith('tls'))) return e.msg ?? '';
    const text = `${e.msg ?? ''} ${typeof e.error === 'string' ? e.error : ''}`.trim(), found = explain(text);
    if (found !== 'unknown' || !problem) { problem = found; detail = text.slice(0, 300); console.error(`[caddy] ${text}`); end('failed', `Stopped: ${detail}`); }
    return '';
  }
  /** Starts Caddy, or starts it again with the current list of servers. */
  async function start() {
    stopAsking?.abort(); // it may use old settings
    await asked;
    await halt();
    problem = null; detail = ''; blocker = null;
    const list = servers();
    if (!version() || !sites(list).length) return;
    wanted = true;
    if (progress && !sites(list).some((s) => s.domain === progress.domain)) progress = null;
    if (list.some((s) => s.certificate === 'dns')) setTimeout(() => tend().catch((e) => { problem = 'provider'; detail = e.message; end('failed', `Stopped: ${e.message}`); }), 0);
    const possible = (s) => test || s.certificate === 'self' || allowsLetsEncrypt(webPorts(s.web));
    if (sites(list).some((s) => s.certificate !== 'dns' && !possible(s))) problem = 'ports';
    const ready = sites(list).filter((s) => (s.certificate === 'dns' ? certificate(s) : possible(s)));
    if (!ready.length) return;
    const bare = ready.find((s) => s.certificate !== 'dns' && !certificate(s));
    if (!progress && bare) begin(bare);
    if (progress?.state === 'working' && !ready.some((s) => s.domain === progress.domain)) { /* its certificate comes first */ } else { step('start'); say(`Starting Caddy on port ${ready.map((s) => sitePorts(s).httpsPort).filter((p, i, l) => l.indexOf(p) === i).join(', ')}.`); }
    if (!(await free())) { problem = 'busy'; end('failed', `Stopped: another program uses port ${blocker.port}${blocker.name ? ` (${blocker.name})` : ''}.`); return; }
    const file = path.join(dir, 'Caddyfile');
    fs.writeFileSync(file, caddyfile(ready, dir));
    const p = child = spawn(program, ['run', '--config', file, '--adapter', 'caddyfile'], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] }), began = Date.now();
    await new Promise((up) => {
      setTimeout(up, 15_000).unref();
      let rest = '';
      p.stderr.setEncoding('utf8').on('data', (d) => { const lines = (rest + d).split('\n'); rest = lines.pop(); for (const l of lines) if (l && /serving initial configuration/.test(note(l))) up(); });
      p.on('error', (e) => { problem = 'unknown'; detail = e.message; if (child === p) child = null; up(); });
      p.on('close', () => {
        if (child === p) {
          child = null;
          problem ??= 'unknown';
          end('failed', `Stopped: Caddy ended. ${detail}`);
          if (Date.now() - began > 10_000) { console.error('[caddy] stopped unexpectedly, starting it again'); retry = setTimeout(() => wanted && serial(start)().catch(() => {}), 3000); }
        }
        up();
      });
    });
  }
  setInterval(() => wanted && tend().catch(() => {}), 6 * 3600_000).unref();
  return {
    supported, version, status, authority, start: serial(start),
    /** Downloads Caddy if it isn't there yet, and gives it the right to use the web ports where that is needed. */
    install: serial(async (server) => {
      stopAsking?.abort();
      await asked;
      problem = null; detail = '';
      if (server?.domain) begin(server);
      if (version() !== CADDY) try { await download(); } catch (e) { end('failed', `Stopped: ${e.message}`); throw e; }
      if (needsRight()) await asAdministrator([right]).catch(() => {}); // starting it shows whether it has the right
    }),
    /** Follows the version that was tested with this server. Needs no new yes, because the first one covers it. */
    async update() {
      if (!version() || version() === CADDY) return;
      if (needsRight()) return console.log(`Caddy ${CADDY} is available. Run the caddy command to install it.`);
      await download().catch((e) => console.error(`[caddy] keeps version ${version()}. ${e.message}`));
    },
    async stop() { wanted = false; stopAsking?.abort(); await halt(); },
    remove: serial(async () => { wanted = false; stopAsking?.abort(); await asked; await halt(); problem = null; progress = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }),
  };
}
