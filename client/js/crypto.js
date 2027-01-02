// End-to-end encryption. The cryptography is the Matrix project's library, unmodified, in vendor/crypto.
// This file moves keys between it and the server, and decides who receives them.
//
//  - Each person has an identity that signs their devices. Keys are only given to signed devices,
//    so the server can't slip in a device of its own.
//  - Identities are remembered. If one changes, sending stops until the person accepts the change.
//  - Private keys never leave the device readable. A copy is sealed with the account number, which the server never sees.
import { tr } from './i18n.js';
import * as mx from '../vendor/crypto/index.mjs';
import { api, findChannel, on, sendLive, state, toast, update } from './store.js';
import { viewersOf } from './perms.js';
import { cleanEvent } from './dates.js';

const uid = (id) => new mx.UserId(`@${id}:wr`);
const bare = (id) => String(id).slice(1, -3);
const room = (id) => new mx.RoomId(`!${id}:wr`);
const TYPE = { message: 'wr.message', signal: 'wr.signal' };
const rules = () => new mx.DecryptionSettings(mx.TrustRequirement.CrossSignedOrLegacy);

let machine = null, account = null, counts = new Map(), fallback = new Set();
/** `unsaved` is a new account number that the person hasn't said they saved. It stays on this device until they do. */
export const vault = { unsaved: localStorage.getItem('accountNumber') };
let typed = null; // the number just used to sign in, forgotten once this device is unlocked

/** One key exchange at a time, as the library requires. */
let tail = Promise.resolve();
const alone = (fn) => { const run = tail.then(fn); tail = run.catch(() => {}); return run; };

/* ---------- requests the library wants made ---------- */

const paths = {
  [mx.RequestType.KeysUpload]: '/keys/upload', [mx.RequestType.KeysQuery]: '/keys/query', [mx.RequestType.KeysClaim]: '/keys/claim',
  [mx.RequestType.SignatureUpload]: '/keys/signatures',
};
async function make(r) {
  const body = JSON.parse(r.body);
  const answer = r.type === mx.RequestType.ToDevice ? await api('POST', '/keys/send', { type: r.event_type, messages: body.messages }) : await api('POST', paths[r.type], body);
  if (r.id) await machine.markRequestAsSent(r.id, r.type, JSON.stringify(answer));
}
async function flush() {
  for (let i = 0; i < 5; i++) {
    const list = await machine.outgoingRequests();
    if (!list.length) return;
    for (const r of list) await make(r);
  }
}
const flushSoon = () => alone(flush).catch((e) => console.info('key exchange will retry', e.message));

/* ---------- starting up ---------- */

export const supported = () => window.isSecureContext && !!window.WebAssembly && !!crypto.subtle && !!window.indexedDB;

/** Two tabs must not share one device's keys, so only one tab is active at a time. */
let release = null;
export function claimTab(steal, onLost) {
  return new Promise((resolve) => {
    navigator.locks.request('white-rabbit', steal ? { steal: true } : { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      return lock && new Promise((done) => (release = done));
    }).catch(() => { release = null; onLost(); });
  });
}
export const freeTab = () => { release?.(); release = null; };

/** Returns 'ready', or 'locked' when this device still needs the account number. */
export async function start(ready) {
  await mx.initAsync();
  if (machine && account.deviceId !== ready.deviceId) await stop();
  if (!machine) {
    account = { userId: ready.me.id, deviceId: ready.deviceId };
    machine = await mx.OlmMachine.initialize(uid(account.userId), new mx.DeviceId(account.deviceId), `wr-${account.userId}-${account.deviceId}`);
    machine.roomKeyRequestsEnabled = false;
    machine.roomKeyForwardingEnabled = false;
    await machine.registerRoomKeyUpdatedCallback(async () => { retrySoon(); backUpSoon(); });
    await machine.registerDevicesUpdatedCallback(async () => { checked.clear(); retrySoon(); });
    await machine.registerUserIdentityUpdatedCallback(async () => { checked.clear(); update(); });
    navigator.storage?.persist?.();
  }
  await machine.markAllTrackedUsersAsDirty();
  await receive(ready.toDevice, []);
  await alone(async () => { await machine.updateTrackedUsers([uid(account.userId)]); await flush(); });
  const number = typed ?? vault.unsaved;
  typed = null;
  if (!ready.hasIdentity) {
    if (!number) return 'locked';
    await createIdentity(fromText(number));
    return 'ready';
  }
  if (!(await trusted())) {
    if (!number) return 'locked';
    await openVault(fromText(number));
    return 'ready';
  }
  await resumeBackup();
  return 'ready';
}
async function trusted() {
  const s = await machine.crossSigningStatus();
  const me = await machine.getDevice(uid(account.userId), new mx.DeviceId(account.deviceId));
  return s.hasMaster && s.hasSelfSigning && s.hasUserSigning && !!me?.isCrossSignedByOwner();
}
export async function stop() {
  const old = machine;
  machine = null;
  opened.clear(); files.clear(); checked.clear(); asked.clear(); given.clear(); tracked.clear();
  await tail;
  old?.close();
}
/** Signing out removes this device's keys. */
export async function forget() {
  await stop().catch(() => {});
  localStorage.removeItem('accountNumber');
  vault.unsaved = typed = null;
  for (const { name } of (await indexedDB.databases?.()) ?? []) if (name.startsWith('wr-')) indexedDB.deleteDatabase(name);
}

/* ---------- account number and identity ---------- */

// The account number is 20 random bytes, written in letters and digits that are hard to mix up. It is the only
// thing a person has to keep. Two independent keys come from it: one signs in, the other opens the vault. The server
// only gets the first, and can't work out the second or the number from it.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', BYTES = 20, LENGTH = 32;
function toText(bytes) {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{5}/g).map((x) => ALPHABET[parseInt(x, 2)]).join('').match(/.{4}/g).join(' ');
}
function fromText(text) {
  const clean = text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== LENGTH || [...clean].some((c) => !ALPHABET.includes(c))) throw new Error(tr("That isn't a complete account number. It has 8 groups of 4 characters."));
  const bits = [...clean].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Uint8Array.from({ length: BYTES }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
}
const derive = async (bytes, purpose) => [
  { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode(`white-rabbit/${purpose}/v1`) },
  await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey', 'deriveBits'])];
const sealingKey = async (bytes) => crypto.subtle.deriveKey(...(await derive(bytes, 'vault')), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const loginSecret = async (bytes) => b64(new Uint8Array(await crypto.subtle.deriveBits(...(await derive(bytes, 'login')), 256))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const newNumber = () => crypto.getRandomValues(new Uint8Array(BYTES));
function keepUnsaved(text) {
  vault.unsaved = text;
  localStorage.setItem('accountNumber', text);
}
/** Creates an account with a new random number and returns the session. */
export async function register(pseudonym, { invite, owner } = {}) {
  const bytes = newNumber(), session = await api('POST', '/auth/register', { login: await loginSecret(bytes), pseudonym, invite, owner });
  keepUnsaved(toText(bytes));
  return session;
}
export async function login(text) {
  const session = await api('POST', '/auth/login', { login: await loginSecret(fromText(text)) });
  typed = text;
  return session;
}
const b64 = (u8) => btoa(String.fromCharCode(...u8)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bound = () => new TextEncoder().encode(account.userId);

async function sealVault(bytes, contents) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound() }, await sealingKey(bytes), new TextEncoder().encode(contents));
  return JSON.stringify({ v: 1, iv: b64(iv), data: b64(new Uint8Array(data)) });
}
async function readVault(bytes) {
  const { sealed, version } = await api('GET', '/keys/vault'), box = JSON.parse(sealed);
  try {
    return { version, contents: new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: bound() }, await sealingKey(bytes), unb64(box.data))) };
  } catch {
    throw new Error(tr("That isn't this account's number."));
  }
}

/** Make a new identity, sealed with the account number. The server checks the login secret before it accepts one. */
async function createIdentity(bytes) {
  const login = await loginSecret(bytes);
  // In one piece, so that no backup for the old identity can finish halfway through and be counted for the new one.
  await alone(async () => {
    const backupKey = mx.BackupDecryptionKey.createRandomKey();
    const setup = await machine.bootstrapCrossSigning(true);
    const own = await machine.exportCrossSigningKeys();
    const contents = JSON.stringify({ master: own.masterKey, self: own.self_signing_key, user: own.userSigningKey, backup: backupKey.toBase64() });
    const { version } = await api('PUT', '/keys/vault', { sealed: await sealVault(bytes, contents), login });
    if (setup.uploadKeysRequest) await make(setup.uploadKeysRequest);
    await api('POST', '/keys/identity', { keys: JSON.parse(setup.uploadSigningKeysRequest.body), login });
    await make(setup.uploadSignaturesRequest);
    await machine.markAllTrackedUsersAsDirty();
    await flush();
    await machine.disableBackup();
    await enableBackup(backupKey, version);
  });
}
async function openVault(bytes) {
  const { version, contents } = await readVault(bytes), keys = JSON.parse(contents);
  await alone(async () => {
    await machine.markAllTrackedUsersAsDirty();
    await flush();
    await machine.importCrossSigningKeys(keys.master, keys.self, keys.user);
    const device = await machine.getDevice(uid(account.userId), new mx.DeviceId(account.deviceId));
    await make(await device.verify());
    await machine.markAllTrackedUsersAsDirty();
    await flush();
  });
  if (!(await trusted())) throw new Error(tr("The server's copy of your identity doesn't match your account number. Don't continue on this server until you know why."));
  const backupKey = mx.BackupDecryptionKey.fromBase64(keys.backup);
  await restore(backupKey, version);
  await enableBackup(backupKey, version);
}
/** For a device that is signed in but was never unlocked. */
export async function unlock(text) {
  const bytes = fromText(text), found = await api('GET', '/keys/vault').catch((e) => { if (e.status !== 404) throw e; });
  await (found ? openVault(bytes) : createIdentity(bytes));
}
/** New encryption keys under the same account number. Older messages are backed up again under the new keys. */
export async function replaceKeys(text) {
  const bytes = fromText(text);
  await readVault(bytes); // a wrong number must fail before anything changes here
  await createIdentity(bytes);
}
export async function changeNumber(text) {
  const old = fromText(text), next = newNumber(), { contents } = await readVault(old);
  await api('POST', '/me/number', { login: await loginSecret(old), next: await loginSecret(next), sealed: await sealVault(next, contents) });
  keepUnsaved(toText(next));
  update();
}
export const deleteAccount = async (text) => api('POST', '/me/delete', { login: await loginSecret(fromText(text)) });
export const handOver = async (to, text) => api('POST', '/staff/hand-over', { to, login: await loginSecret(fromText(text)) });
export function numberSaved() {
  if (state.phase === 'waiting') typed = vault.unsaved; // still needed once they are let in
  localStorage.removeItem('accountNumber');
  vault.unsaved = null;
  update();
}

/* ---------- key backup ---------- */

async function enableBackup(key, version) {
  const publicKey = key.megolmV1PublicKey.publicKeyBase64;
  await machine.saveBackupDecryptionKey(key, version);
  await machine.enableBackupV1(publicKey, version);
  backUpSoon();
}
async function resumeBackup() {
  const { decryptionKey, backupVersion } = await machine.getBackupKeys();
  if (decryptionKey && backupVersion) await enableBackup(decryptionKey, backupVersion);
}
async function backUp() {
  if (!machine || !(await machine.isBackupEnabled())) return;
  for (let r; (r = await machine.backupRoomKeys());) {
    const answer = await api('PUT', `/keys/backup?version=${encodeURIComponent(r.version)}`, JSON.parse(r.body));
    await machine.markRequestAsSent(r.id, r.type, JSON.stringify(answer));
  }
}
let backupTimer;
function backUpSoon(wait = 800) {
  clearTimeout(backupTimer);
  backupTimer = setTimeout(() => alone(backUp).catch((e) => { console.info('key backup will retry', e.message); if (machine) backUpSoon(15_000); }), wait);
}
/** Before signing out, so that keys which arrived moments ago aren't lost with this device. */
export const backUpNow = () => alone(backUp);
async function restore(key, version) {
  for (let after = 0; ;) {
    const page = await api('GET', `/keys/backup?after=${after}`);
    if (!page.length) return;
    after = page.at(-1).at;
    const rooms = new Map();
    for (const { room: roomId, session, json } of page) {
      try {
        const { ephemeral, mac, ciphertext } = json.session_data;
        const data = JSON.parse(key.decryptV1(ephemeral, mac, ciphertext));
        if (!rooms.has(roomId)) rooms.set(roomId, new Map());
        rooms.get(roomId).set(session, data);
      } catch (e) { console.warn('one backed-up key could not be opened', e); }
    }
    await machine.importBackedUpRoomKeys(new Map([...rooms].map(([id, m]) => [new mx.RoomId(id), m])), () => {}, version);
  }
}

/* ---------- keys arriving ---------- */

/** Fetch the public keys of people this device hasn't met, and follow changes to them from then on. */
const tracked = new Set();
async function track(ids) {
  const fresh = [...new Set(ids)].filter((id) => !tracked.has(id));
  if (!fresh.length) return;
  fresh.forEach((id) => tracked.add(id));
  await alone(async () => { await machine.updateTrackedUsers(fresh.map(uid)); await flush(); }).catch((e) => { fresh.forEach((id) => tracked.delete(id)); console.info('will retry', e.message); });
}

async function receive(batch, changed) {
  if (batch) {
    counts = new Map([['signed_curve25519', batch.oneTimeKeys]]);
    fallback = new Set(batch.fallbackUnused ? ['signed_curve25519'] : []);
  }
  // Know who is writing before opening it, so their messages can be checked as they arrive.
  await track((batch?.events ?? []).map((e) => bare(e.sender)));
  const done = await machine.receiveSyncChanges(JSON.stringify(batch?.events ?? []), new mx.DeviceLists(changed.map(uid)), new Map(counts), new Set(fallback), rules());
  if (batch?.upTo) sendLive('to_device.done', { upTo: batch.upTo });
  for (const e of done) {
    if (e.type !== mx.ProcessedToDeviceEventType.Decrypted) continue;
    const raw = JSON.parse(e.rawEvent);
    if (raw.type.endsWith('room_key_bundle')) openHistory(raw).catch((x) => console.warn('history keys failed', x));
  }
  flushSoon();
}
/** Start listening for keys. Called once by app.js, after every module has loaded. */
export function wire() {
  on('to_device', (batch) => machine && receive(batch, []));
  on('keys.changed', ({ userId }) => { if (machine) { checked.delete(userId); return receive(null, [userId]); } });
  on('history.wanted', giveHistory);
}

/* ---------- sending ---------- */

/** People whose identity changed since this device last saw it. */
export class ChangedKeys extends Error {
  constructor(users) {
    super(tr('Security keys changed.'));
    this.users = users;
  }
}
const checked = new Set();
async function checkIdentities(ids) {
  const bad = [];
  for (const id of ids) {
    if (id === account.userId || checked.has(id)) continue;
    const identity = await machine.getIdentity(uid(id));
    if (identity && (identity.identityNeedsUserApproval() || identity.hasVerificationViolation())) bad.push(id);
    else if (identity) checked.add(id);
  }
  if (bad.length) throw new ChangedKeys(bad);
}
export async function acceptKeys(id) {
  const identity = await machine.getIdentity(uid(id));
  if (identity?.hasVerificationViolation()) await identity.withdrawVerification();
  await identity?.pinCurrentMasterKey();
  checked.clear();
  retrySoon();
}

const readers = (c) => (c.recipients ? c.recipients.map((u) => u.id) : viewersOf(state.guilds.get(c.guildId), c));

export function seal(c, type, content) {
  return alone(async () => {
    if (!machine) throw new Error(tr('Encryption is not ready yet.'));
    const people = readers(c);
    await machine.updateTrackedUsers(people.map(uid));
    await flush();
    await checkIdentities(people);
    const claim = await machine.getMissingSessions(people.map(uid));
    if (claim) await make(claim);
    const settings = new mx.EncryptionSettings();
    settings.sharingStrategy = mx.CollectStrategy.identityBasedStrategy();
    // Marks these keys as ones that may later be passed on to new members.
    settings.historyVisibility = c.openHistory ? mx.HistoryVisibility.Shared : mx.HistoryVisibility.Joined;
    for (const r of await machine.shareRoomKey(room(c.id), people.map(uid), settings)) await make(r);
    return JSON.parse(await machine.encryptRoomEvent(room(c.id), TYPE[type], JSON.stringify(content)));
  });
}

/* ---------- opening ---------- */

async function unseal(type, channelId, senderId, eventId, time, sealed) {
  const event = { type: 'm.room.encrypted', event_id: `$${eventId}`, room_id: `!${channelId}:wr`, sender: `@${senderId}:wr`, origin_server_ts: time, content: sealed };
  const { type: found, content } = JSON.parse((await machine.decryptRoomEvent(JSON.stringify(event), room(channelId), rules())).event);
  if (found !== TYPE[type]) throw new Error('Unexpected content');
  return content;
}

/** The question and the answers of a poll, as its author sealed them. */
function cleanPoll({ question, options, multiple }) {
  const text = (v, most) => (typeof v === 'string' ? v.trim().slice(0, most) : '');
  return { question: text(question, 200), multiple: multiple === true, options: (Array.isArray(options) ? options : []).slice(0, 10).map((o) => ({ id: String(o?.id), text: text(o?.text, 100) })) };
}
const opened = new Map();
async function openOne(m, isReply) {
  if (!m?.sealed) return m;
  const key = `${m.id}/${m.edited ?? ''}`;
  let content = opened.get(key), locked = null;
  if (!content) {
    try {
      content = await unseal('message', m.channelId, m.author.id, m.id, m.created, m.sealed);
      // What the server says about a message has to agree with what its author sealed inside.
      if ((content.edits ?? null) !== (m.edited ? m.id : null) || (!isReply && ((content.replyTo ?? null) !== (m.replyTo?.id ?? null) || (content.topic ?? null) !== (m.topicId && m.topicId !== m.id ? m.topicId : null)))) throw new Error('Mismatch');
      opened.set(key, content);
    } catch (e) {
      const unknown = [mx.DecryptionErrorCode.UnknownSenderDevice, mx.DecryptionErrorCode.UnsignedSenderDevice].includes(e.code);
      if (unknown) track([m.author.id]).then(retrySoon);
      if (!(e instanceof mx.MegolmDecryptionError)) console.warn('message not shown', e);
      locked = unknown ? 'checking' : [mx.DecryptionErrorCode.MissingRoomKey, mx.DecryptionErrorCode.UnknownMessageIndex].includes(e.code) ? 'key'
        : e.code === mx.DecryptionErrorCode.SenderIdentityVerificationViolation ? 'changed' : 'broken';
    }
  }
  const event = content?.event && cleanEvent(content.event);
  return { ...m, locked, ...(event && { event }), ...(typeof content?.title === 'string' && { title: content.title.slice(0, 120) }), ...(content?.poll && { ask: cleanPoll(content.poll) }), content: event ? [event.title, event.about].filter(Boolean).join('\n') : typeof content?.body === 'string' ? content.body : '', attachments: Array.isArray(content?.files) ? content.files : [], previews: content?.previews, places: content?.places };
}
export async function open(m) {
  const out = await openOne(m);
  if (out.replyTo?.sealed) out.replyTo = await openOne(out.replyTo, true);
  return { content: '', ...out };
}
export const openAll = (list) => Promise.all(list.map(open));
const isLocked = (m) => m.locked || m.replyTo?.locked;

let retryTimer;
function retrySoon() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(async () => {
    for (const [id, c] of state.chats) {
      if (!c.list.some(isLocked)) continue;
      const fresh = new Map((await openAll(c.list.filter(isLocked))).map((m) => [m.id, m]));
      const now = state.chats.get(id);
      if (now) state.chats.set(id, { ...now, list: now.list.map((m) => (isLocked(m) ? fresh.get(m.id) ?? m : m)) });
    }
    update();
  }, 60);
}

/* ---------- history for new members, in channels that allow it ---------- */

const asked = new Map(), given = new Map();
/** Ask someone online for the keys to a channel's earlier messages. */
export function wantHistory(c, tries = 0) {
  if (!c.openHistory || tries > 4 || (tries === 0 && asked.has(c.id))) return;
  asked.set(c.id, true);
  if (tries && !state.chats.get(c.id)?.list.some((m) => m.locked === 'key')) return;
  sendLive('history.request', { channelId: c.id });
  setTimeout(() => machine && wantHistory(c, tries + 1), 5000);
}
function giveHistory({ channelId, userId }) {
  const c = findChannel(channelId), key = `${channelId}/${userId}`;
  if (!machine || !c?.openHistory || !readers(c).includes(userId) || given.get(key) > Date.now() - 4000) return;
  given.set(key, Date.now());
  // Not awaited, so a large history doesn't hold up new messages.
  alone(async () => {
    await machine.updateTrackedUsers([uid(userId)]);
    await flush();
    await checkIdentities([userId]);
    const claim = await machine.getMissingSessions([uid(userId)]);
    if (claim) await make(claim);
    const bundle = await machine.buildRoomKeyBundle(room(channelId));
    if (!bundle) return;
    const info = bundle.mediaEncryptionInfo;
    const { id } = await api('POST', '/uploads?name=keys', new Blob([bundle.encryptedData]), { type: 'application/octet-stream' });
    for (const r of await machine.shareRoomKeyBundleData(uid(userId), room(channelId), `/files/${id}`, info, mx.CollectStrategy.identityBasedStrategy())) await make(r);
  }).catch((e) => console.info('could not pass on history', e.message));
}
async function openHistory({ sender, content }) {
  const c = findChannel(String(content.room_id).slice(1, -3));
  if (!c || !readers(c).includes(bare(sender))) return;
  const mine = machine, data = await mine.getReceivedRoomKeyBundleData(room(c.id), new mx.UserId(sender));
  if (!data || !/^\/files\/[\w-]+$/.test(data.url)) return;
  const bytes = new Uint8Array(await (await fetch(data.url)).arrayBuffer());
  if (machine !== mine) return; // signed out meanwhile
  await mine.receiveRoomKeyBundle(data, bytes);
  retrySoon();
}

/* ---------- files ---------- */

const PART = 16 * 1048576;
const sealBytes = (bytes) => { const box = mx.Attachment.encrypt(bytes); return { key: box.mediaEncryptionInfo, blob: new Blob([box.encryptedData], { type: 'application/octet-stream' }) }; };
const openBytes = (bytes, key) => mx.Attachment.decrypt(new mx.EncryptedAttachment(bytes, key));
/**
 * Seals a file and hands it to `put` part by part, so its size doesn't matter. Every part has a key and checksum of its own.
 * With more than one part, these are sealed as well and come last, and only the key to that list goes into the message.
 */
export async function sealFile(file, put) {
  if (file.size <= PART) {
    const { key, blob } = sealBytes(new Uint8Array(await file.arrayBuffer()));
    await put(blob);
    return key;
  }
  const parts = [];
  let size = 0;
  for (let at = 0; at < file.size; at += PART) {
    const { key, blob } = sealBytes(new Uint8Array(await file.slice(at, at + PART).arrayBuffer()));
    await put(blob);
    parts.push([blob.size, key]);
    size += blob.size;
  }
  const { key, blob } = sealBytes(new TextEncoder().encode(JSON.stringify(parts)));
  await put(blob);
  return { parts: { at: size, size: blob.size, key } };
}
async function readFile(id, from, size) {
  for (let tries = 0; ; tries++) {
    try {
      const res = await fetch(`/files/${encodeURIComponent(id)}`, size && { headers: { range: `bytes=${from}-${from + size - 1}` } });
      if (res.status === 404) throw Object.assign(new Error(tr('This file is no longer on the server.')), { gone: true });
      if (!res.ok) throw new Error(tr("The file can't be loaded right now."));
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (size && bytes.length !== size) throw new Error(tr('The file is incomplete.'));
      return bytes;
    } catch (e) {
      if (e.gone || tries >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** tries));
    }
  }
}
const files = new Map();
/** Fetch and open an attachment. */
export async function openBlob(f, type, progress) {
  if (!f.key.parts) return new Blob([openBytes(await readFile(f.id), f.key)], { type });
  const { at, size, key } = f.key.parts, list = JSON.parse(new TextDecoder().decode(openBytes(await readFile(f.id, at, size), key))), out = [];
      let from = 0;
  // Browsers move finished parts to the disk, so this needs little memory.
  for (const [n, k] of list) { out.push(new Blob([openBytes(await readFile(f.id, from, n), k)])); from += n; progress?.(from / at); }
  return new Blob(out, { type });
}
/** Resolves to an address of the opened file that works in this tab only. */
export function openFile(f, type, progress) {
  if (!files.has(f.id)) {
    const job = openBlob(f, type, progress).then(URL.createObjectURL);
    job.catch(() => files.delete(f.id));
    files.set(f.id, job);
  }
  return files.get(f.id);
}

/* ---------- call setup ---------- */

// Call audio and video are encrypted between browsers. Sealing the setup messages stops the server from
// swapping in its own keys and listening in.
export const sealSignal = (channelId, to, data) => seal(findChannel(channelId), 'signal', { to, data });
export async function openSignal(channelId, from, sealed) {
  const { to, data } = await unseal('signal', channelId, from, `signal-${crypto.randomUUID()}`, Date.now(), sealed);
  if (to !== account.userId) throw new Error('Not for this person');
  return data;
}

/* ---------- comparing keys in person ---------- */

const master = (identity) => Object.values(JSON.parse(identity.masterKey).keys)[0];
/** The same digits for both people. If they differ, someone is in between. */
export async function safetyCode(id) {
  await alone(async () => { await machine.updateTrackedUsers([uid(id)]); await flush(); });
  const [mine, theirs] = [await machine.getIdentity(uid(account.userId)), await machine.getIdentity(uid(id))];
  if (!mine || !theirs) return null;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', new TextEncoder().encode([master(mine), master(theirs)].sort().join('|'))));
  const code = Array.from({ length: 12 }, (_, i) => String(((digest[i * 4] * 2 ** 24) + (digest[i * 4 + 1] << 16) + (digest[i * 4 + 2] << 8) + digest[i * 4 + 3]) % 100000).padStart(5, '0'));
  return { code, verified: theirs.isVerified(), changed: theirs.identityNeedsUserApproval() || theirs.hasVerificationViolation() };
}
export async function markVerified(id) {
  const identity = await machine.getIdentity(uid(id));
  await identity.pinCurrentMasterKey();
  await alone(async () => { await make(await identity.verify()); await machine.markAllTrackedUsersAsDirty(); await flush(); });
  checked.clear();
  toast(tr('Marked as verified'));
}
