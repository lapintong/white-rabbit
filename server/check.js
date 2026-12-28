// Finds out what this computer and its internet connection can carry, and turns that into advice for the SuperAdmin.
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const PACKET = 1200; // bytes, about what browsers send

/* ---------- the computer ---------- */

/** How many call packets a second the relay could pass on if it had a processor core to itself. */
async function relaySpeed(ms = 1500) {
  const [a, b] = await Promise.all([0, 1].map(() => new Promise((r) => { const s = dgram.createSocket('udp4'); s.bind(0, '127.0.0.1', () => r(s)); })));
  const free = await new Promise((r) => { const s = dgram.createSocket('udp4').bind(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
  const worker = new Worker(new URL('relay-worker.js', import.meta.url), { workerData: { port: free } });
  try {
    await new Promise((done, bad) => { worker.on('message', (m) => (m.ready ? done() : bad(new Error(m.failed)))); worker.on('error', bad); });
    worker.postMessage({ start: { username: 'a', credential: 'check', call: 'check' } });
    const key = crypto.createHash('md5').update('a:white-rabbit:check').digest();
    const attribute = (kind, v) => { const o = Buffer.alloc(4 + v.length + (-v.length & 3)); o.writeUInt16BE(kind, 0); o.writeUInt16BE(v.length, 2); v.copy(o, 4); return o; };
    const read = (m, kind) => { for (let i = 20; i + 4 <= m.length; i += 4 + ((m.readUInt16BE(i + 2) + 3) & ~3)) if (m.readUInt16BE(i) === kind) return Buffer.from(m.subarray(i + 4, i + 4 + m.readUInt16BE(i + 2))); };
    const ask = (socket, type, attributes, nonce) => new Promise((done, bad) => {
      const all = nonce ? [...attributes, attribute(0x06, Buffer.from('a')), attribute(0x14, Buffer.from('white-rabbit')), attribute(0x15, nonce)] : attributes;
      const body = Buffer.concat(all), head = Buffer.alloc(8), timer = setTimeout(() => bad(new Error('The relay did not answer.')), 2000);
      head.writeUInt16BE(type, 0); head.writeUInt16BE(body.length + (nonce ? 24 : 0), 2); head.writeUInt32BE(0x2112a442, 4);
      let m = Buffer.concat([head, crypto.randomBytes(12), body]);
      if (nonce) m = Buffer.concat([m, attribute(0x08, crypto.createHmac('sha1', key).update(m).digest())]);
      socket.once('message', (r) => { clearTimeout(timer); done(r); });
      socket.send(m, free, '127.0.0.1');
    });
    const ends = [];
    for (const socket of [a, b]) {
      const nonce = read(await ask(socket, 0x003, []), 0x15);
      ends.push({ socket, nonce, at: read(await ask(socket, 0x003, [attribute(0x19, Buffer.from([17, 0, 0, 0]))], nonce), 0x16) });
    }
    for (const [i, e] of ends.entries()) await ask(e.socket, 0x009, [attribute(0x0c, Buffer.from([0x40, 0, 0, 0])), attribute(0x12, ends[1 - i].at)], e.nonce);
    const packet = Buffer.alloc(4 + PACKET);
    packet.writeUInt16BE(0x4000, 0);
    packet.writeUInt16BE(PACKET, 2);
    let arrived = 0;
    b.on('message', () => arrived++);
    const before = worker.performance.eventLoopUtilization(), start = performance.now();
    while (performance.now() - start < ms) {
      for (let i = 0; i < 32; i++) a.send(packet, free, '127.0.0.1');
      await new Promise(setImmediate);
    }
    const busy = worker.performance.eventLoopUtilization(before).utilization, seconds = (performance.now() - start) / 1000;
    return arrived / seconds / Math.max(0.05, busy);
  } finally {
    a.close(); b.close();
    await worker.terminate();
  }
}
/** Milliseconds to store one message safely, in the folder where the real ones are kept. */
function storageSpeed(dir) {
  const file = path.join(dir, `check-${crypto.randomBytes(6).toString('hex')}.db`);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; CREATE TABLE t (id INTEGER PRIMARY KEY, text TEXT)');
    const add = db.prepare('INSERT INTO t (text) VALUES (?)'), text = 'x'.repeat(600), start = performance.now();
    let n = 0;
    while (n < 3000 && performance.now() - start < 1000) { add.run(text); n++; }
    return (performance.now() - start) / n;
  } finally {
    db.close();
    for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
  }
}

/* ---------- the internet connection ---------- */

const SPEED = process.env.SPEED_TEST_URL || 'https://speed.cloudflare.com';
/**
 * Several transfers at once, in Mbit/s. Only finished ones count: data waiting in this computer's own buffers would
 * make a slow connection look fast.
 */
async function measure(transfer, ms = 4000) {
  const start = performance.now(), signal = AbortSignal.timeout(ms * 3);
  let bytes = 0, end = start, problem = null;
  await Promise.all([1, 2, 3, 4].map(async () => {
    let size = 100_000;
    while (performance.now() - start < ms) {
      const t = performance.now();
      try { await transfer(size, signal); } catch (e) { problem = e; break; }
      end = performance.now();
      bytes += size;
      if (end - t < 400) size = Math.min(size * 2, 25_000_000);
    }
  }));
  if (!bytes) throw problem ?? new Error('Too little got through to tell.');
  return (bytes * 8) / (end - start) / 1000;
}
const ok = (r) => { if (!r.ok) throw new Error(r.status === 429 ? 'The speed test is busy. Try again in an hour, or enter the speeds yourself.' : `The speed test answered ${r.status}.`); return r; };
export async function bandwidth() {
  const down = await measure(async (size, signal) => { for await (const _ of ok(await fetch(`${SPEED}/__down?bytes=${size}`, { signal })).body); });
  const noise = crypto.randomBytes(25_000_000);
  const up = await measure(async (size, signal) => { await ok(await fetch(`${SPEED}/__up`, { method: 'POST', body: noise.subarray(0, size), signal })).arrayBuffer(); });
  return { up, down };
}

/* ---------- advice ---------- */

const VOICE = 0.14, CAMERA = 2.6; // Mbit/s for one person to another
/** Mbit/s for one viewer. In step with screenBitrate in client/js/voice.js. */
const streamRate = (height, fps) => Math.max(2.5, (height * height * 16 / 9 * fps * 0.075) / 1e6);
const QUALITIES = [[2160, 60], [2160, 30], [1440, 60], [1440, 30], [1080, 60], [1080, 30], [720, 30], [720, 15]];
const CALL = 5, VIEWERS = 5;

/** `speed` is what was measured. `relayed` says whether calls pass through this server. */
export function advise({ up, down, packets, store, cores, memoryMb }, relayed = true) {
  const line = Math.min(up, down) * 0.7; // leaves room for everything else on the connection
  const processor = (packets * PACKET * 8 * 0.6) / 1e6 * (cores > 1 ? 1 : 0.5);
  const calls = Math.min(line, processor), limit = line <= processor ? 'connection' : 'processor';
  const viewers = (h, f) => Math.floor(relayed ? calls / streamRate(h, f) : Infinity);
  // One stream with a few viewers should leave more than half of the capacity to others.
  const [height, fps] = QUALITIES.find(([h, f]) => !relayed || streamRate(h, f) * VIEWERS <= calls * 0.45) ?? QUALITIES.at(-1);
  // Of 10 people online: 3 talk in calls of 5, and 1 watches a stream. Text needs next to nothing.
  const each = relayed ? 0.3 * (CALL - 1) * VOICE + 0.1 * streamRate(Math.min(height, 1080), Math.min(fps, 30)) + 0.01 : 0.02;
  const online = Math.max(1, Math.floor(Math.min(relayed ? calls / each : line / each, 1500 * Math.min(1, 0.5 / store), (memoryMb * 0.5 - 100) * 5)));
  const round = (n) => (n >= 100 ? Math.floor(n / 50) * 50 : n >= 20 ? Math.floor(n / 5) * 5 : n);
  const tight = relayed && calls < 60;
  return {
    limit, tight, relayed, online: round(online), accounts: round(online * 4),
    voice: relayed ? round(Math.floor(calls / ((CALL - 1) * VOICE))) : null,
    cameras: relayed ? round(Math.floor(calls / ((CALL - 1) * CAMERA))) : null,
    viewers: relayed ? Object.fromEntries([[2160, 60], [1440, 60], [1080, 60], [1080, 30], [720, 30]].map(([h, f]) => [`${h}/${f}`, viewers(h, f)])) : null,
    settings: {
      stream4k: height === 2160, streamHeight: Math.min(height, 1440), streamFps: fps,
      // The newer codecs look better at the same speed. VP8 stays for devices that have none of them.
      codecs: tight ? ['AV1', 'H265', 'VP9', 'VP8'] : ['AV1', 'H265', 'VP9', 'H264', 'VP8'],
    },
  };
}

export const computer = async (dataDir) => ({
  packets: Math.round(await relaySpeed()), store: storageSpeed(dataDir), cores: os.availableParallelism(), memoryMb: Math.round(Math.min(os.totalmem(), process.constrainedMemory() || Infinity) / 1048576),
});

/** Runs in a thread, so nobody who is online notices. */
export const runCheck = (dataDir, internet) => new Promise((done, bad) => {
  const worker = new Worker(new URL(import.meta.url), { workerData: { dataDir, internet } });
  worker.on('message', (m) => (m.error ? bad(new Error(m.error)) : done(m)));
  worker.on('error', bad);
});
if (!isMainThread && workerData?.dataDir) {
  try {
    // One after the other, so they don't slow each other down.
    const result = await computer(workerData.dataDir);
    if (workerData.internet) {
      await pause(200);
      try { Object.assign(result, await bandwidth()); } catch (e) { result.problem = e.cause ? "The speed test can't be reached from this server." : e.message; }
    }
    parentPort.postMessage(result);
  } catch (e) { parentPort.postMessage({ error: e.message }); }
}
