// Carries calls, so the people in them only ever see this server's address. It speaks TURN over UDP (RFC 8656) and
// answers STUN on the same port (RFC 8489). Everything it passes on is already encrypted between the participants.
//
// Unlike a general TURN server, it never sends to an outside address. Relayed addresses are made up, and packets only
// travel between people who are in the same call, so nobody can use it to reach other computers and one port is enough.
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';

const COOKIE = 0x2112a442, REALM = 'white-rabbit', MAX_PER_PERSON = 64;
const BINDING = 0x001, ALLOCATE = 0x003, REFRESH = 0x004, SEND = 0x006, DATA = 0x007, PERMISSION = 0x008, BIND = 0x009;
const REQUEST = 0x000, INDICATION = 0x010, SUCCESS = 0x100, ERROR = 0x110;
const A = { username: 0x06, integrity: 0x08, error: 0x09, channel: 0x0c, lifetime: 0x0d, peer: 0x12, data: 0x13, realm: 0x14, nonce: 0x15, relayed: 0x16, family: 0x17, transport: 0x19, mapped: 0x20 };
const LIFETIME = 600_000, PERMISSION_TIME = 300_000, CHANNEL_TIME = 600_000;

const sessions = new Map(); // username -> { call, key, allocations }: people who are in a call right now
const allocations = new Map(); // the caller's address -> allocation
const relayed = new Map(); // made-up address -> allocation
const secret = crypto.randomBytes(32);

/* ---------- reading and writing messages ---------- */

function parse(m) {
  if (m.length < 20 || m.readUInt32BE(4) !== COOKIE || m.readUInt16BE(2) !== m.length - 20) return null;
  const type = m.readUInt16BE(0), attributes = new Map();
  let end = null; // where the signature starts; anything after it isn't covered by it
  for (let at = 20; at + 4 <= m.length;) {
    const kind = m.readUInt16BE(at), size = m.readUInt16BE(at + 2);
    if (at + 4 + size > m.length) return null;
    if (end === null && !attributes.has(kind)) attributes.set(kind, m.subarray(at + 4, at + 4 + size));
    if (kind === A.integrity && end === null) end = at;
    at += 4 + size + (-size & 3);
  }
  return { method: type & 0x3eef, kind: type & 0x110, id: m.subarray(4, 20), attributes, end, raw: m };
}
const attribute = (kind, value) => {
  const out = Buffer.alloc(4 + value.length + (-value.length & 3));
  out.writeUInt16BE(kind, 0);
  out.writeUInt16BE(value.length, 2);
  value.copy(out, 4);
  return out;
};
const uint32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const sign = (key, data) => crypto.createHmac('sha1', key).update(data).digest();
function message(type, id, attributes, key) {
  const body = Buffer.concat(attributes), header = Buffer.alloc(20);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(body.length + (key ? 24 : 0), 2);
  id.copy(header, 4);
  const all = Buffer.concat([header, body]);
  return key ? Buffer.concat([all, attribute(A.integrity, sign(key, all))]) : all;
}

function addressBytes(address) {
  if (address.startsWith('::ffff:')) address = address.slice(7);
  if (net.isIPv4(address)) return Buffer.from(address.split('.').map(Number));
  const [head, rest = ''] = address.split('%')[0].split('::'), a = head ? head.split(':') : [], b = rest ? rest.split(':') : [];
  const groups = address.includes('::') ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a;
  return Buffer.from(groups.map((g) => g.padStart(4, '0')).join(''), 'hex');
}
function maskedAddress(kind, address, port, id) {
  const bytes = addressBytes(address), value = Buffer.alloc(4 + bytes.length);
  value[1] = bytes.length === 4 ? 1 : 2;
  value.writeUInt16BE(port ^ (COOKIE >>> 16), 2);
  bytes.forEach((x, i) => (value[4 + i] = x ^ id[i]));
  return attribute(kind, value);
}
/** Relayed addresses are always IPv4, so other peers can't be reached and are ignored. */
function readPeer(value) {
  if (value?.length !== 8 || value[1] !== 1) return null;
  const n = (value.readUInt32BE(4) ^ COOKIE) >>> 0;
  return { address: [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), port: value.readUInt16BE(2) ^ (COOKIE >>> 16) };
}

/* ---------- allocations ---------- */

function allocate(session, socket, from, id) {
  let address, port, key;
  // 198.18.0.0/15 is reserved for testing, so these can never be anybody's real address.
  do {
    address = `198.${18 + crypto.randomInt(2)}.${crypto.randomInt(256)}.${1 + crypto.randomInt(254)}`;
    port = 1024 + crypto.randomInt(64_000);
    key = `${address}:${port}`;
  } while (relayed.has(key));
  const a = { session, socket, from, address, port, key, id: Buffer.from(id), expires: 0, permissions: new Map(), channels: new Map(), numbers: new Map() };
  relayed.set(key, a);
  session.allocations.add(a);
  return a;
}
function release(a) {
  relayed.delete(a.key);
  allocations.delete(a.place);
  a.session.allocations.delete(a);
}

/** Hands a packet to the other side of the call, if that side expects it. */
function deliver(from, peerKey, data) {
  const to = relayed.get(peerKey), now = Date.now();
  if (!to || to.session.call !== from.session.call || !(to.permissions.get(from.address) > now)) return;
  const channel = to.numbers.get(from.key);
  let out;
  if (channel && to.channels.get(channel).expires > now) {
    out = Buffer.allocUnsafe(4 + data.length);
    out.writeUInt16BE(channel, 0);
    out.writeUInt16BE(data.length, 2);
    data.copy(out, 4);
  } else {
    const id = Buffer.concat([uint32(COOKIE), crypto.randomBytes(12)]);
    out = message(DATA | INDICATION, id, [maskedAddress(A.peer, from.address, from.port, id), attribute(A.data, data)]);
  }
  to.socket.send(out, to.from.port, to.from.address);
}

/* ---------- answering ---------- */

// Tied to the caller's address, so a recorded request is useless from anywhere else.
const nonceFor = (place) => crypto.createHmac('sha256', secret).update(place).digest('hex').slice(0, 32);

function handle(m, from, socket) {
  const place = `${from.address}|${from.port}`;
  if (m.length >= 4 && (m[0] & 0xc0) === 0x40) { // a packet on a channel, which is nearly all of the traffic
    const a = allocations.get(place), size = m.readUInt16BE(2), channel = a?.channels.get(m.readUInt16BE(0));
    if (channel?.expires > Date.now() && size <= m.length - 4) deliver(a, channel.peer, m.subarray(4, 4 + size));
    return;
  }
  const q = parse(m);
  if (!q) return;
  const { method, id, attributes } = q, reply = (out) => socket.send(out, from.port, from.address);
  if (q.kind === INDICATION) {
    const a = method === SEND && allocations.get(place), peer = a && readPeer(attributes.get(A.peer)), data = attributes.get(A.data);
    if (peer && data && a.permissions.get(peer.address) > Date.now()) deliver(a, `${peer.address}:${peer.port}`, data);
    return;
  }
  if (q.kind !== REQUEST) return;
  if (method === BINDING) return reply(message(BINDING | SUCCESS, id, [maskedAddress(A.mapped, from.address, from.port, id)]));
  if (![ALLOCATE, REFRESH, PERMISSION, BIND].includes(method)) return;

  const refuse = (code, text, more = [], key) => reply(message(method | ERROR, id, [attribute(A.error, Buffer.concat([Buffer.from([0, 0, Math.floor(code / 100), code % 100]), Buffer.from(text)])), ...more], key));
  const challenge = (code, text) => refuse(code, text, [attribute(A.realm, Buffer.from(REALM)), attribute(A.nonce, Buffer.from(nonceFor(place)))]);
  const signature = attributes.get(A.integrity);
  if (!signature) return challenge(401, 'Unauthorized');
  const session = sessions.get(attributes.get(A.username)?.toString());
  if (!session || signature.length !== 20) return challenge(401, 'Unauthorized');
  const signed = Buffer.from(m.subarray(0, q.end));
  signed.writeUInt16BE(q.end + 24 - 20, 2);
  if (!crypto.timingSafeEqual(sign(session.key, signed), signature)) return challenge(401, 'Unauthorized');
  if (attributes.get(A.nonce)?.toString() !== nonceFor(place)) return challenge(438, 'Stale Nonce');

  const fail = (code, text) => refuse(code, text, [], session.key), done = (...more) => reply(message(method | SUCCESS, id, more, session.key));
  const now = Date.now();
  let a = allocations.get(place);
  if (method === ALLOCATE) {
    if (a && !a.id.equals(id)) return fail(437, 'Allocation Mismatch');
    if (!a) {
      if (attributes.get(A.transport)?.[0] !== 17) return fail(442, 'Unsupported Transport Protocol');
      if (attributes.get(A.family)?.[0] === 2) return fail(440, 'Address Family not Supported');
      if (session.allocations.size >= MAX_PER_PERSON) return fail(486, 'Allocation Quota Reached');
      a = allocate(session, socket, from, id);
      a.place = place;
      a.expires = now + LIFETIME;
      allocations.set(place, a);
    }
    return done(maskedAddress(A.relayed, a.address, a.port, id), attribute(A.lifetime, uint32(LIFETIME / 1000)), maskedAddress(A.mapped, from.address, from.port, id));
  }
  if (!a) return fail(437, 'Allocation Mismatch');
  if (a.session !== session) return fail(441, 'Wrong Credentials');
  if (method === REFRESH) {
    const wanted = attributes.get(A.lifetime);
    if (wanted?.length === 4 && wanted.readUInt32BE(0) === 0) { release(a); return done(attribute(A.lifetime, uint32(0))); }
    a.expires = now + LIFETIME;
    return done(attribute(A.lifetime, uint32(LIFETIME / 1000)));
  }
  const peer = readPeer(attributes.get(A.peer));
  if (!peer) return fail(443, 'Peer Address Family Mismatch');
  if (method === BIND) {
    const number = attributes.get(A.channel)?.length === 4 ? attributes.get(A.channel).readUInt16BE(0) : 0, key = `${peer.address}:${peer.port}`;
    if (number < 0x4000 || number > 0x4fff || (a.channels.get(number)?.peer ?? key) !== key || (a.numbers.get(key) ?? number) !== number) return fail(400, 'Bad Request');
    a.channels.set(number, { peer: key, expires: now + CHANNEL_TIME });
    a.numbers.set(key, number);
  }
  if (a.permissions.size > 500) return fail(508, 'Insufficient Capacity');
  a.permissions.set(peer.address, now + PERMISSION_TIME);
  done();
}

setInterval(() => {
  const now = Date.now();
  for (const a of allocations.values()) {
    if (a.expires < now) { release(a); continue; }
    for (const [k, t] of a.permissions) if (t < now) a.permissions.delete(k);
    for (const [n, c] of a.channels) if (c.expires < now) { a.channels.delete(n); a.numbers.delete(c.peer); }
  }
}, 30_000);

/* ---------- people joining and leaving calls ---------- */

parentPort.on('message', ({ start, end }) => {
  if (start) sessions.set(start.username, { call: start.call, key: crypto.createHash('md5').update(`${start.username}:${REALM}:${start.credential}`).digest(), allocations: new Set() });
  if (end) {
    for (const a of sessions.get(end)?.allocations ?? []) release(a);
    sessions.delete(end);
  }
});

for (const type of ['udp4', 'udp6']) {
  const socket = dgram.createSocket({ type, ipv6Only: type === 'udp6' });
  socket.on('message', (m, from) => { try { handle(m, from, socket); } catch (e) { console.warn('A call packet was dropped:', e.message); } });
  // Without IPv6 on this computer, IPv4 is enough.
  socket.on('error', (e) => { if (type === 'udp4') parentPort.postMessage({ failed: e.code }); });
  socket.bind(workerData.port, () => {
    try { socket.setRecvBufferSize(4 << 20); socket.setSendBufferSize(4 << 20); } catch { /* the system allows less */ }
    if (type === 'udp4') parentPort.postMessage({ ready: true });
  });
}
