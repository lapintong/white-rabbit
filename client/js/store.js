// App state, the REST client and the live connection. Every change ends in update(), which redraws the app.
import { LANGUAGES, heard, setLanguage, tr } from './i18n.js';
import * as e2e from './crypto.js';
import { clean, cleanSound } from './clean.js';
import { checkedKeys } from './keys.js';
import { TEMPLATES, cleanLook, wear, wearForum } from './look.js';

export const state = {
  phase: 'loading', info: null, me: null, config: null, connected: false,
  guilds: new Map(), dms: new Map(), users: new Map(), relationships: [], voice: new Map(),
  chats: new Map(), typing: new Map(), drafts: new Map(), replies: new Map(),
  guildId: null, channelId: null, at: '', panel: 'members', styling: false, quiet: false, watch: null, drawer: false, search: null, searching: false, editing: null,
  modals: [], menu: null, toasts: [], invite: null, owner: null, arriving: false, staff: null, notices: [], ring: null, restart: null, servers: [], shown: true, update: null, updating: null,
};


/** The desktop app carries its own copy of this client, so there the server is somewhere else. */
export const desktop = window.whiteRabbit;
export const server = desktop?.server ?? location.origin;

let draw = () => {}, queued = false;
export const onUpdate = (fn) => (draw = fn);
export function update() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; draw(); });
}
export const set = (patch) => { Object.assign(state, patch); update(); };

/* ---------- saved preferences ---------- */

const PREFS = { theme: 'dark', look: TEMPLATES[0], looks: [], wallpaper: false, forumLook: null, forumWallpaper: false, forumAuthor: 'side', people: true, watchAgreed: false, compact: false, sounds: true, muted: [], lastChannel: {}, railOrder: [], mic: '', speaker: '', camera: '', noise: true, denoise: true, noiseCut: 0.5, nearOnly: false, echo: true, agc: true, micVolume: 1, output: 1, inputMode: 'voice', autoSense: true, sense: -50, talkKey: { code: 'ControlLeft', name: 'Left Ctrl' }, talkDelay: 200, talkAnywhere: true,
  lang: 'auto', volumes: {}, streams: {}, board: 0.6, soundVolumes: {}, deckSounds: null, ownSounds: {}, silent: [], hushed: [], remind: 15,
  cam: { height: 720, fps: 30, background: 'none', mirror: true, preview: true }, camOwn: [],
  share: { mic: true, sound: true, height: 1080, fps: 60, style: 'motion', hardware: true }, keys: {} };
export const prefs = { ...PREFS, ...JSON.parse(localStorage.getItem('prefs') ?? '{}') };
const checked = (looks) => (Array.isArray(looks) ? looks : []).flatMap((x) => { try { return [cleanLook(x)]; } catch { return []; } });
prefs.looks = checked(prefs.looks);
prefs.keys = checkedKeys(prefs.keys);
prefs.look = checked([prefs.look])[0] ?? TEMPLATES[0];
prefs.forumLook = checked([prefs.forumLook])[0] ?? null;
/** The members stand beside every page while there is room. In a narrow window they lie over it, so they only come when asked for. */
const narrow = matchMedia('(max-width: 1000px)');
const homePanel = () => (prefs.people && !narrow.matches ? 'members' : null);
state.panel = homePanel();
narrow.addEventListener('change', () => { state.panel = homePanel(); update(); });
export function togglePeople() {
  const show = state.panel !== 'members' || !!state.search;
  if (!narrow.matches) setPrefs({ people: show });
  set({ panel: show ? 'members' : null, search: null });
}
export const closePanel = () => set({ panel: homePanel(), search: null });
/** Whether the members lie over the page. */
export const peopleOver = () => narrow.matches && (state.panel !== null || !!state.search);
/** The language that the SuperAdmin has set for everyone, if any. */
export const fixedLanguage = () => { const l = (state.config ?? state.info)?.language; return l in LANGUAGES ? l : null; };
export const followLanguage = () => setLanguage(fixedLanguage() ?? prefs.lang).then((changed) => { if (changed) update(); });
/** The parts of the look that the desktop app keeps the same on every server. */
const LOOK = ['theme', 'look', 'looks', 'lang', 'forumLook', 'forumAuthor', 'seenNotes', 'keys'];
let telling;
export function setPrefs(patch, { quiet = false } = {}) {
  Object.assign(prefs, patch);
  if (!quiet && desktop?.saveLook && LOOK.some((k) => k in patch)) { clearTimeout(telling); telling = setTimeout(() => desktop.saveLook(Object.fromEntries(LOOK.map((k) => [k, prefs[k]]))), 300); }
  localStorage.setItem('prefs', JSON.stringify(prefs));
  applyTheme();
  if ('lang' in patch) followLanguage();
  update();
}
/** The look that was chosen in the view of another server. */
export function takeLook(x) {
  if (!x || LOOK.every((k) => JSON.stringify(x[k]) === JSON.stringify(prefs[k]))) return;
  setPrefs({ theme: ['dark', 'light', 'auto'].includes(x.theme) ? x.theme : prefs.theme, look: checked([x.look])[0] ?? prefs.look, looks: checked(x.looks), lang: x.lang ?? prefs.lang,
    forumLook: checked([x.forumLook])[0] ?? null, forumAuthor: x.forumAuthor === 'top' ? 'top' : 'side', seenNotes: x.seenNotes ?? prefs.seenNotes, keys: checkedKeys(x.keys) }, { quiet: true });
}
const wallpapers = { wallpaper: null, forumWallpaper: null }; // the addresses of a person's own background pictures, while the app is open
export const setWallpaper = (url, which = 'wallpaper') => { if (wallpapers[which]) URL.revokeObjectURL(wallpapers[which]); wallpapers[which] = url; };
export const applyTheme = () => { wear(prefs.look, prefs.theme, wallpapers.wallpaper); wearForum(prefs.forumLook, prefs.theme, wallpapers.forumWallpaper); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyTheme(); update(); });
export const isMuted = (c) => prefs.muted.includes(c.id) || (c.guildId && prefs.muted.includes(c.guildId));
export const toggleMuted = (id) => setPrefs({ muted: prefs.muted.includes(id) ? prefs.muted.filter((x) => x !== id) : [...prefs.muted, id] });

/* ---------- REST ---------- */

let token = localStorage.getItem('token');
export const getToken = () => token;

const writes = new Set();
/** Resolves when every change that is on its way has reached the server, to whether all of them worked. */
export const written = async () => (await Promise.allSettled([...writes])).every((r) => r.status === 'fulfilled');
export function api(method, ...rest) {
  const job = request(method, ...rest);
  if (method !== 'GET') { const done = () => writes.delete(job); writes.add(job); job.then(done, done); }
  return job;
}
async function request(method, url, body, { type = 'application/json' } = {}) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { 'content-type': type }) },
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error(tr("Can't reach the server. Check your connection."));
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token && !url.startsWith('/auth/')) signedOut();
  if (!res.ok) throw Object.assign(new Error(heard(data.error) || tr('Something went wrong.')), { status: res.status, size: data.size });
  return data;
}
/** Run an action and show its error, if any. Resolves to undefined when it failed. */
export async function attempt(promise) {
  try { return await promise; } catch (e) { toast(e.message, true); }
}
export function toast(text, bad = false) {
  const t = { text, bad, key: Math.random() };
  set({ toasts: [...state.toasts.filter((x) => x.text !== text), t] });
  setTimeout(() => set({ toasts: state.toasts.filter((x) => x !== t) }), bad ? 6000 : 3000);
}

/** For pictures that the server has to show: avatars, server icons and emoji. */
export async function upload(file) {
  checkSize(file);
  file = await cleaned(file);
  return api('POST', '/uploads?name=image', file.slice(0, file.size, file.type), { type: file.type || 'application/octet-stream' });
}
/** For the soundboard, which the server keeps readable. Titles, names and comments inside the file are taken out first. */
export async function uploadSound(file, { made = false } = {}) {
  const { sound, hidden } = made ? { sound: file } : await cleanSound(file); // a file made by this app has nothing hidden in it
  if (hidden) toast(tr("This kind of file may contain hidden details, such as a title or who made it. White Rabbit can't remove them from it."), true);
  return api('POST', '/uploads?name=sound', sound, { type: sound.type });
}
/** Pictures lose their hidden location and camera data first. */
async function cleaned(file) {
  const done = await clean(file);
  if (!done) toast(tr`${file.name || tr('This file')} may contain hidden details such as where it was taken. White Rabbit can't remove them from this kind of file.`, true);
  return done ?? file;
}
function checkSize(file) {
  const { rank } = state.me, own = guild()?.limits?.fileMb * 1048576 || Infinity, max = Math.min(own, rank === 'superadmin' ? Infinity : rank === 'admin' ? 2 ** 31 : state.config.maxUpload);
  if (file.size > max) throw new Error(tr`${file.name} is over the ${max === 2 ** 31 ? tr('2 GB') : tr`${Math.floor(max / 1048576)} MB`} limit.`);
}
/** Attachments are sealed before they leave the device. Their name, type and key travel inside the message. */
export async function uploadSealed(file, progress, signal) {
  checkSize(file);
  file = await cleaned(file);
  const about = { name: file.name || 'image.png', mime: file.type || 'application/octet-stream', size: file.size };
  if (file.type.startsWith('image/')) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (bmp) { about.width = bmp.width; about.height = bmp.height; bmp.close(); }
  }
  let id = null, size = 0;
  const put = async (blob) => {
    for (let tries = 0; ; tries++) {
      if (signal?.aborted) throw new Error('Removed.');
      try {
        if (id) await api('POST', `/uploads/${id}?at=${size}`, blob, { type: 'application/octet-stream' });
        else ({ id } = await api('POST', '/uploads?name=sealed', blob, { type: 'application/octet-stream' }));
        break;
      } catch (e) {
        if (e.status === 409 && e.size === size + blob.size) break; // it did arrive, only the answer got lost
        if ((e.status && e.status !== 502 && e.status !== 409) || tries >= 5) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** tries));
      }
    }
    size += blob.size;
    progress?.(Math.min(1, size / file.size));
  };
  const key = await e2e.sealFile(file, put);
  return { id, key, ...about };
}

/* ---------- lookups ---------- */

export const guild = () => state.guilds.get(state.guildId);
export function findChannel(id) {
  if (state.dms.has(id)) return state.dms.get(id);
  for (const g of state.guilds.values()) { const c = g.channels.find((x) => x.id === id); if (c) return c; }
}
export const channel = () => findChannel(state.channelId);
export const memberOf = (g, userId) => g?.memberMap.get(userId);
export function nameIn(g, user) {
  return memberOf(g, user.id)?.nick || (state.users.get(user.id) ?? user).displayName;
}
export function colorIn(g, userId) {
  const m = memberOf(g, userId);
  const color = m && g.roles.find((r) => r.color && m.roles.includes(r.id))?.color;
  return color && `color-mix(in oklab, ${color} var(--tint), var(--text))`; // readable on either theme
}
/** Until when a member may not write ('noText') or speak ('noVoice'), or 0. */
export const silencedUntil = (m, what) => (m?.[what] > Date.now() ? m[what] : 0);
export const others = (dm) => dm.recipients.filter((u) => u.id !== state.me.id).map((u) => state.users.get(u.id) ?? u);
export const channelName = (c) => (c.recipients ? c.name || others(c).map((u) => u.displayName).join(', ') || tr('Empty group') : c.name);
export const relation = (userId) => state.relationships.find((r) => r.user.id === userId)?.type;
export const inVoice = (channelId) => [...state.voice.values()].filter((v) => v.channelId === channelId);
export const unread = (c) => !!c.lastMessageId && c.lastMessageId > (c.lastRead ?? '') && !isMuted(c);

/** The communities in the order this person gave them. New ones come last. It stays on the device. */
export function orderedGuilds() {
  const place = (g) => { const i = prefs.railOrder.indexOf(g.id); return i < 0 ? Infinity : i; };
  return [...state.guilds.values()].sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
}

/* ---------- navigation ---------- */

/** `at` is the place inside a forum: a board or a topic. */
export function go(guildId, channelId, { replace = false, at = '' } = {}) {
  const g = state.guilds.get(guildId);
  if (g && !channelId) {
    channelId = prefs.lastChannel[guildId];
    if (!g.channels.some((c) => c.id === channelId)) channelId = (g.channels.find((c) => c.type === 'text') ?? g.channels.find((c) => c.type === 'forum'))?.id ?? null;
  }
  if (g && channelId) { prefs.lastChannel[guildId] = channelId; localStorage.setItem('prefs', JSON.stringify(prefs)); }
  const path = channelId ? `/c/${guildId ?? 'me'}/${channelId}${at && `/${at}`}` : guildId ? `/c/${guildId}` : '/';
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState'](null, '', path);
  set({ guildId: guildId ?? null, channelId: channelId ?? null, at, search: null, searching: false, editing: null, menu: null, drawer: !channelId, panel: state.panel === 'pins' ? homePanel() : state.panel });
}
export function route() {
  const [, kind, a, b, at] = location.pathname.split('/');
  if (kind === 'invite' && a) state.invite = a;
  if (kind === 'c' && a) {
    const c = b && findChannel(b);
    if (state.guilds.has(a)) return go(a, c ? b : null, { replace: true, at: ['forum', 'calendar'].includes(c?.type) ? at : '' });
    if (a === 'me' && c) return go(null, b, { replace: true });
  }
  go(null, null, { replace: true });
}

/* ---------- chat history ---------- */

const KEEP = 400;
const empty = () => ({ list: [], before: true, after: false, loading: false, loaded: false });
export const chat = (id) => state.chats.get(id) ?? empty();
export const setChat = (id, patch) => { state.chats.set(id, { ...chat(id), ...patch }); update(); };

export async function loadChat(id, where = '') {
  const c = chat(id);
  if (c.loading) return;
  setChat(id, { loading: true });
  try {
    const r = await api('GET', `/channels/${id}/messages?limit=50${where}`);
    r.messages = await e2e.openAll(r.messages);
    const now = chat(id);
    if (where.startsWith('&before')) setChat(id, { list: [...r.messages, ...now.list], before: r.before });
    else if (where.startsWith('&after')) setChat(id, { list: [...now.list, ...r.messages], after: r.after });
    else setChat(id, { list: r.messages, before: r.before, after: !!r.after, loaded: true });
  } catch (e) {
    toast(e.message, true);
    setChat(id, { loaded: true });
  } finally {
    setChat(id, { loading: false });
    const c = findChannel(id);
    if (c && chat(id).list.some((m) => m.locked === 'key')) e2e.wantHistory(c);
  }
}
export async function jumpTo(channelId, messageId, topicId) {
  const c = findChannel(channelId);
  if (!c) return toast(tr('That channel is gone.'), true);
  if (topicId) return go(c.guildId, channelId, { at: `t${topicId}-p${messageId}` });
  if (channelId !== state.channelId) go(c.guildId, channelId);
  if (!chat(channelId).list.some((m) => m.id === messageId)) await loadChat(channelId, `&around=${messageId}`);
  setChat(channelId, { target: messageId });
}
export function markRead(c, id) {
  if (!id || id <= (c.lastRead ?? '')) return;
  c.lastRead = id;
  c.mentions = 0;
  api('POST', `/channels/${c.id}/read`, { messageId: id }).catch(() => {});
  update();
}

/* ---------- live connection ---------- */

const STOP = Symbol('stop');
let ws, retry = 0, retryTimer;
const listeners = new Map();
export const on = (t, fn) => listeners.set(t, [...(listeners.get(t) ?? []), fn]);
export const emit = (t, d) => { for (const fn of listeners.get(t) ?? []) fn(d); };
export const sendLive = (t, d) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t, d })); };

export function connect() {
  clearTimeout(retryTimer);
  const mine = (ws = new WebSocket(`${server.replace(/^http/, 'ws')}/gateway`));
  mine.onopen = () => mine.send(JSON.stringify({ t: 'identify', d: { token } }));
  // Events are handled strictly in order, because keys arrive ahead of the messages they open.
  let queue = Promise.resolve();
  mine.onmessage = (e) => {
    const { t, d } = JSON.parse(e.data);
    queue = queue.then(async () => {
      if (ws !== mine) return;
      const result = handlers[t] ? (await handlers[t](d)) ?? d : d;
      if (result !== STOP) for (const fn of listeners.get(t) ?? []) await fn(result);
      update();
    }).catch((x) => console.error(t, x));
  };
  mine.onclose = (e) => {
    if (ws !== mine) return;
    set({ connected: false });
    if (e.code === 4001) return signedOut();
    if (e.code === 4002 || e.code === 4003) retry = 0; // let in, or sent back for approval
    for (const fn of listeners.get('offline') ?? []) fn();
    if (token) retryTimer = setTimeout(connect, Math.min(15_000, 500 * 2 ** retry++) * (0.7 + Math.random() * 0.6));
  };
}
export function signIn(newToken) {
  token = newToken;
  localStorage.setItem('token', token);
  state.phase = 'loading';
  update();
  begin();
}
/** Connect, unless another tab is already using this device's keys. */
export async function begin(steal = false) {
  if (!e2e.supported()) return set({ phase: 'unsupported' });
  const lost = () => { const old = ws; ws = null; clearTimeout(retryTimer); old?.close(); for (const fn of listeners.get('offline') ?? []) fn(); e2e.stop(); set({ phase: 'elsewhere' }); };
  if (!(await e2e.claimTab(steal, lost))) return set({ phase: 'elsewhere' });
  set({ phase: 'loading' });
  connect();
}
/** Refuses when the latest keys can't be backed up first, because they would be gone for good. */
export async function signOut() {
  if (state.phase === 'ready') await e2e.backUpNow();
  await api('POST', '/auth/logout');
  signedOut();
}
export function signedOut() {
  if (!token) return;
  token = null;
  localStorage.removeItem('token');
  localStorage.removeItem('ballots');
  const old = ws;
  ws = null;
  old?.close();
  desktop?.watch('close');
  for (const fn of listeners.get('offline') ?? []) fn();
  e2e.forget().finally(e2e.freeTab);
  for (const k of ['guilds', 'dms', 'users', 'voice', 'chats', 'typing', 'drafts', 'replies']) state[k].clear();
  set({ phase: 'auth', me: null, staff: null, notices: [], modals: [], menu: null, ring: null, guildId: null, channelId: null, relationships: [] });
}

const seeUser = (u) => state.users.set(u.id, u);
const keepRead = (next, old) => {
  if (old && (old.lastRead ?? '') > (next.lastRead ?? '')) { next.lastRead = old.lastRead; next.mentions = old.mentions; }
};
function setGuild(g) {
  const old = state.guilds.get(g.id);
  g.memberMap = new Map(g.members.map((m) => [m.user.id, m]));
  g.members.forEach((m) => seeUser(m.user));
  for (const c of g.channels) keepRead(c, old?.channels.find((x) => x.id === c.id));
  for (const [id, v] of state.voice) if (old?.channels.some((c) => c.id === v.channelId)) state.voice.delete(id);
  g.voice.forEach((v) => state.voice.set(v.userId, v));
  state.guilds.set(g.id, g);
}
function changeMembers(guildId, change) {
  const g = state.guilds.get(guildId);
  if (!g) return;
  const members = change(g.members);
  state.guilds.set(guildId, { ...g, members, memberMap: new Map(members.map((m) => [m.user.id, m])) });
}
function setDm(d) {
  keepRead(d, state.dms.get(d.id));
  d.recipients.forEach(seeUser);
  d.voice.forEach((v) => state.voice.set(v.userId, v));
  state.dms.set(d.id, d);
}
const patchMessage = (m) => {
  const c = state.chats.get(m.channelId);
  if (c?.list.some((x) => x.id === m.id)) setChat(m.channelId, { list: c.list.map((x) => (x.id === m.id ? (x.topic ? { ...m, topic: x.topic } : m) : x)) });
};

function enter(d) {
  retry = 0;
  state.voice.clear(); state.guilds.clear(); state.dms.clear(); state.chats.clear();
  Object.assign(state, { me: d.me, config: d.config, update: d.update, staff: d.staff, notices: d.notices ?? [], relationships: d.relationships, connected: true });
  heardRestart(d.restart);
  d.relationships.forEach((r) => seeUser(r.user));
  d.guilds.forEach(setGuild);
  d.dms.forEach(setDm);
  seeUser(d.me);
  if (state.phase !== 'ready') { state.phase = 'ready'; route(); }
  else if (state.channelId && !channel()) go(state.guilds.has(state.guildId) ? state.guildId : null);
}
/** Carry on after the account number was accepted. What arrived meanwhile is fetched again. */
export function unlocked() {
  ws?.close();
  retry = 0;
  connect();
}

/** The server is about to restart for an update. The time left is counted on this device, because clocks differ. */
const heardRestart = (d) => { state.restart = d ? { version: d.version, at: Date.now() + d.in } : null; };

const handlers = {
  waiting() { set({ arriving: true, phase: 'waiting', connected: true, modals: [], menu: null }); return STOP; },
  config(d) { state.config = d; return followLanguage(); },
  staff(d) { state.staff = d; },
  notices(d) { state.notices = d; },
  restart: (d) => { heardRestart(d); },
  async ready(d) {
    state.me = d.me;
    state.config = d.config;
    await followLanguage();
    let status;
    try { status = await e2e.start(d); } catch (e) { console.error(e); set({ phase: 'failed', failure: e.message }); return STOP; }
    if (status === 'locked') { set({ phase: 'locked', connected: true }); return STOP; }
    enter(d);
  },
  'guild.sync'(g) {
    setGuild(g);
    if (state.guildId === g.id && !channel()) go(g.id, null, { replace: true });
  },
  'member.add'({ guildId, member }) {
    seeUser(member.user);
    changeMembers(guildId, (list) => [...list.filter((m) => m.user.id !== member.user.id), member]);
  },
  'member.remove'({ guildId, userId }) { changeMembers(guildId, (list) => list.filter((m) => m.user.id !== userId)); },
  'guild.remove'({ id }) {
    state.guilds.delete(id);
    if (state.guildId === id) go(null);
  },
  'dm.sync': setDm,
  'dm.remove'({ id }) {
    state.dms.delete(id);
    if (state.channelId === id) go(null);
  },
  relationships(list) {
    list.forEach((r) => seeUser(r.user));
    state.relationships = list;
  },
  'user.update': seeUser,
  'me.update'(me) { state.me = me; },
  async 'message.create'(m) {
    m = await e2e.open(m);
    const c = findChannel(m.channelId);
    const log = state.chats.get(m.channelId);
    if (!m.topicId && log?.loaded && !log.after && !log.list.some((x) => x.id === m.id)) { // forum.js fetches its page again
      const list = [...log.list, m];
      setChat(m.channelId, list.length > KEEP && c?.type !== 'calendar' ? { list: list.slice(-KEEP + 100), before: true } : { list });
    }
    state.typing.get(m.channelId)?.delete(m.author.id);
    if (!c) return STOP;
    c.lastMessageId = m.id;
    if (m.author.id === state.me.id) { c.lastRead = m.id; c.mentions = 0; }
    else if (m.mentions.includes(state.me.id)) c.mentions = (c.mentions ?? 0) + 1;
    return m;
  },
  async 'message.update'(m) { patchMessage(await e2e.open(m)); },
  'message.delete'({ id, channelId }) {
    const c = state.chats.get(channelId);
    if (c) setChat(channelId, { list: c.list.filter((m) => m.id !== id).map((m) => (m.replyTo?.id === id ? { ...m, replyTo: { id, deleted: true } } : m)) });
  },
  poll({ channelId, messageId, poll }) {
    const c = state.chats.get(channelId);
    if (c?.list.some((m) => m.id === messageId)) setChat(channelId, { list: c.list.map((m) => (m.id === messageId ? { ...m, poll } : m)) });
  },
  answers({ channelId, messageId, answers }) {
    const c = state.chats.get(channelId);
    if (c?.list.some((m) => m.id === messageId)) setChat(channelId, { list: c.list.map((m) => (m.id === messageId ? { ...m, answers } : m)) });
  },
  read({ channelId, lastRead }) {
    const c = findChannel(channelId);
    if (c && lastRead >= (c.lastRead ?? '')) { c.lastRead = lastRead; c.mentions = 0; }
  },
  typing({ channelId, userId }) {
    if (userId === state.me.id) return;
    if (!state.typing.has(channelId)) state.typing.set(channelId, new Map());
    const who = state.typing.get(channelId);
    const until = Date.now() + 6000;
    who.set(userId, until);
    setTimeout(() => { if (who.get(userId) === until) { who.delete(userId); update(); } }, 6000);
  },
  'voice.state'(v) {
    if (!v.left) state.voice.set(v.userId, v);
    else if (state.voice.get(v.userId)?.channelId === v.channelId) state.voice.delete(v.userId);
    if (state.ring && !inVoice(state.ring.channelId).length) state.ring = null;
  },
  'call.ring'(d) { if (state.me.chosenStatus !== 'dnd') state.ring = d; },
};
