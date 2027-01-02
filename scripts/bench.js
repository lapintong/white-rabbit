// Measures the server with many people connected at once: node scripts/bench.js [people] [messages per second] [seconds]
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const [people = 300, rate = 40, seconds = 8] = process.argv.slice(2).map(Number);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'white-rabbit-bench-'));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../server/index.js', import.meta.url))],
  { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_DIR: dir, RATE_LIMITS: 'off', STUN_PORT: '0', REGISTRATION: 'open' }, stdio: ['ignore', 'pipe', 'inherit'] });
// Stop the server too when a step below fails, otherwise it stays running on its own.
process.on('exit', () => server.kill());
const setup = await new Promise((r) => { let out = ''; server.stdout.on('data', (d) => { out += d; const m = /http:\/\/localhost:\d+\/owner\/\S+/.exec(out); if (m) r(m[0]); }); });
const base = new URL(setup).origin.replace('localhost', '127.0.0.1');
const api = async (method, url, token, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }), data = await r.json(); if (!r.ok) throw new Error(`${url}: ${data.error}`); return data; };
/** Processor time of the server so far, in seconds. Linux only. */
const cpu = () => { try { const f = fs.readFileSync(`/proc/${server.pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / 100; } catch { return NaN; } };
const memory = () => { try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${server.pid}/status`, 'utf8'))[1]) / 1024; } catch { return NaN; } };
const p = (list, q) => list.sort((a, b) => a - b)[Math.floor(list.length * q)]?.toFixed(1);

const register = (name, more) => api('POST', '/auth/register', '', { login: crypto.randomBytes(32).toString('base64url'), pseudonym: name, ...more });
const owner = await register('owner', { owner: setup.split('/').pop() });
await api('PATCH', '/staff/settings', owner.token, { newcomerHours: 0 });
const { id: guild } = await api('POST', '/guilds', owner.token, { name: 'Bench' }), users = [owner];
for (let i = 1; i < people; i++) users.push(await register(`p${i}`));
const { code } = await api('POST', `/guilds/${guild}/invites`, owner.token, {});
let t = performance.now();
for (const u of users.slice(1)) await api('POST', `/invites/${code}`, u.token, {});
console.log(`${people} joined one server, ${((performance.now() - t) / people).toFixed(1)} ms each`);

const arrivals = [], sentAt = new Map();
let received = 0, text;
t = performance.now();
let c0 = cpu();
await Promise.all(users.map((u) => new Promise((done) => {
  const ws = (u.ws = new WebSocket(`${base.replace('http', 'ws')}/gateway`, { perMessageDeflate: false }));
  ws.on('open', () => ws.send(JSON.stringify({ t: 'identify', d: { token: u.token } })));
  ws.on('message', (m) => {
    received++;
    const s = m.subarray(0, 400).toString();
    if (s.startsWith('{"t":"ready"')) { text ??= JSON.parse(m).d.guilds.find((g) => g.id === guild).channels.find((c) => c.type === 'text').id; done(); }
    const mark = /mark(\d+)-/.exec(m.toString('latin1', 0, 1200));
    if (mark && s.includes('message.create')) arrivals.push(performance.now() - sentAt.get(mark[1]));
  });
})));
console.log(`all connected in ${((performance.now() - t) / 1000).toFixed(1)} s, using ${(cpu() - c0).toFixed(1)} s of processor time`);
await new Promise((r) => setTimeout(r, 1000));

const posts = [], jobs = [], total = rate * seconds;
received = 0; c0 = cpu(); t = performance.now();
for (let i = 0; i < total; i++) {
  const wait = t + (i * 1000) / rate - performance.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const start = performance.now();
  sentAt.set(String(i), start);
  jobs.push(api('POST', `/channels/${text}/messages`, users[i % people].token, { sealed: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: `mark${i}-${'x'.repeat(300)}`, session_id: 's', sender_key: 'k', device_id: 'd' } }).then(() => posts.push(performance.now() - start)));
}
await Promise.all(jobs);
const took = (performance.now() - t) / 1000, used = cpu() - c0;
await new Promise((r) => setTimeout(r, 500));
console.log(`${total} messages in ${took.toFixed(1)} s (${(total / took).toFixed(0)}/s) to ${people} people: ${arrivals.length} arrived of ${total * people}`);
console.log(`sending took ${p(posts, 0.5)} ms (99%: ${p(posts, 0.99)} ms), arriving ${p(arrivals, 0.5)} ms (99%: ${p(arrivals, 0.99)} ms)`);
console.log(`processor time ${(used / total * 1000).toFixed(2)} ms per message, memory ${memory().toFixed(0)} MB`);
users.forEach((u) => u.ws.terminate());
server.kill();
await new Promise((r) => server.on('exit', r));
fs.rmSync(dir, { recursive: true, force: true });
process.exit();
