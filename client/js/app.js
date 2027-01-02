import { tr } from './i18n.js';
import { render } from '../vendor/preact.js';
import { api, applyTheme, attempt, begin, channel, findChannel, followLanguage, getToken, go, guild, isMuted, nameIn, on, onUpdate, prefs, relation, route, server, desktop, sendLive, set, signIn, signOut, signedOut, state, takeLook, unlocked, unread, channelName } from './store.js';
import { Avatar, Field, Form, Icon, IconButton, Menu, Modals, STATUS_LABEL, Toasts, confirm, copy, html, openMenu, notify, openModal, useEffect, useRef, useState } from './ui.js';
import { Rail, Sidebar, guildMentions, homeCount, summary, takeOrder } from './sidebar.js';
import { MembersButton, SideMembers, memberItems, message, openProfile } from './members.js';
import { P } from './perms.js';
import { AddPeople, GuildDialog, InviteDialog, JoinInvite } from './settings.js';
import { ChatPane, SearchPanel, focused } from './chat.js';
import { SearchBox, openManual } from './manual.js';
import { ForumPane, placeIn } from './forum.js';
import { CalendarPane } from './calendar.js';
import { WatchPane, placeWatch, takeWatch } from './watch.js';
import { Stage } from './stage.js';
import { join, leave, takeQuiet } from './voice.js';
import { act, pressed, tellState } from './actions.js';
import { takeDeck, drawDeck } from './deck.js';
import { listenToCall, ringing, sound } from './sounds.js';
import { said } from './md.js';
import { showWhatsNew } from './whatsnew.js';
import { login, numberSaved, register, unlock, vault, wire } from './crypto.js';
import { StaffDialog, level, Trouble } from './staff.js';
import { askCopiedRoles, showNotices } from './communities.js';
import { AppUpdate, RestartNotice, UpdateBar, offerUpdate } from './updates.js';
import { VERSION, tooOld } from './version.js';
import { LookPanel, loadWallpaper } from './lookpanel.js';
import { sweepPictures } from './above.js';
import { Scene } from './art.js';

/* ---------- signing in ---------- */

/** Invite and setup links end in /invite/CODE and /owner/CODE. */
function takeLink(text) {
  const [, kind, code] = /\/(invite|owner)\/([\w-]+)\/?$/.exec(text.trim()) ?? [];
  if (kind) state[kind] = code;
  return !!kind;
}
function Auth() {
  const [creating, setCreating] = useState(!!state.invite || !!state.owner), info = state.info, name = info?.name ?? 'White Rabbit', [maker, setMaker] = useState(false);
  // The SuperAdmin's own invitation counts as the approval, also while new accounts are closed.
  useEffect(() => { if (state.invite) api('GET', `/invites/${encodeURIComponent(state.invite)}`).then((r) => setMaker(!!r.create), () => {}); }, [state.invite]);
  // An invite is needed unless the server is open. The very first account is the owner's.
  const allowed = !!state.owner || (info?.ready !== false && (maker || info?.registration === 'open' || (!!state.invite && info?.registration !== 'closed')));
  const isNew = creating && allowed;
  const create = async (f) => {
    const r = await register(f.get('pseudonym'), { invite: state.invite ?? undefined, owner: state.owner ?? undefined });
    Object.assign(state, { invite: null, owner: null, arriving: true });
    history.replaceState(null, '', '/');
    return r;
  };
  const submit = async (f) => signIn((await (isNew ? create(f) : login(f.get('number')))).token);
  const scene = prefs.look.banner !== 'off';
  return html`<main class=${`auth ${scene ? 'with-scene' : ''}`}>${scene && html`<${Scene} tall kind=${prefs.look.banner} />`}<div class="auth-card">${(info?.icon || !scene) && html`<img class="logo" src=${info?.icon ? `/files/${info.icon}` : '/icon.svg'} alt="" width="56" height="56" />`}<h1>${isNew ? (state.owner ? tr`Set up ${name}` : tr`Join ${name}`) : tr`Sign in to ${name}`}</h1>
    ${state.owner && isNew && html`<p>This creates the SuperAdmin account, which runs this server and names its admins.</p>`}
    ${maker && html`<p>You are invited to create a community of your own here.</p>`}${state.invite && html`<p>You have an invitation. ${isNew ? tr('Create an account') : tr('Sign in')} to accept it.${isNew && !maker && info?.registration === 'approval' ? tr(' Someone who helps run the server then lets you in.') : ''}</p>`}
    <${Form} key=${isNew} action=${isNew ? tr('Create account') : tr('Sign in')} onSubmit=${submit}>
      ${isNew ? html`<p>No email, phone number or password. You get a random account number, and that's all you need to sign in.</p>
        <${Field} label="Pseudonym (optional)" name="pseudonym" maxlength="32" autocomplete="off" autofocus hint="Any name you like. Leave it empty for a random one. You can change it later." />`
        : html`<${Field} label="Account number" name="number" required autocomplete="off" autocapitalize="characters" spellcheck=${false} autofocus placeholder="XXXX XXXX XXXX XXXX XXXX XXXX XXXX XXXX" class="number" />`}<//>
    ${!allowed && html`<hr /><p class="muted">${info?.ready === false ? tr("This server isn't set up yet. Its owner opens the setup link that the server showed when it started.") : info?.registration === 'closed' ? tr('New accounts are closed on this server.') : tr('New here? You need an invite link from someone on this server.')}</p>
      ${(info?.ready === false || info?.registration !== 'closed') && html`<${Form} action="Continue" onSubmit=${(f) => { if (!takeLink(f.get('link'))) throw new Error(tr("That isn't an invite link.")); setCreating(true); }}><${Field} label=${info?.ready === false ? tr('Setup link') : tr('Invite link')} name="link" required autocomplete="off" spellcheck=${false} /><//>`}`}
    ${allowed && html`<p>${isNew ? tr('Already have an account?') : tr('New here?')} <button type="button" class="link" onClick=${() => setCreating(!isNew)}>${isNew ? tr('Sign in') : tr('Create an account')}</button></p>`}
    ${desktop && html`<p class="muted">${new URL(server).host} <button type="button" class="link" onClick=${() => desktop.setup()}>Connect to another server</button></p>`}
    <p><button type="button" class="link" onClick=${() => openManual()}>Manual</button></p></div></main>`;
}

/* ---------- account number ---------- */

function SaveNumber() {
  const ref = useRef(), [done, setDone] = useState(false), number = vault.unsaved;
  useEffect(() => { ref.current.showModal(); }, []);
  const save = () => { Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([tr`White Rabbit account number for ${new URL(server).host}\n\n${number}\n`], { type: 'text/plain' })), download: 'white-rabbit-account-number.txt' }).click(); setDone(true); };
  return html`<dialog ref=${ref} aria-label="Save your account number" onCancel=${(e) => e.preventDefault()}><div class="dialog-body"><header><h2>Save your account number</h2></header>
    <p>This number is your whole account. It signs you in and unlocks your encrypted messages on other devices. Anyone who has it can do the same, so don't share it.</p>
    <p class="secret">${number}</p><p><b>If you lose it, nobody can recover it for you.</b> Keep it in a password manager or somewhere else safe.</p>
    <footer><button type="button" class="btn quiet" onClick=${() => copy(number).then(() => setDone(true))}>Copy</button><button type="button" class="btn quiet" onClick=${save}>Download</button><button type="button" class="btn" disabled=${!done} onClick=${() => { numberSaved(); offerInvite(); }}>I've saved it</button></footer></div></dialog>`;
}
const Unlock = () => html`<h1>Enter your account number</h1><p>It unlocks your encrypted messages on this device.</p>
  <${Form} action="Unlock" onSubmit=${async (f) => { await unlock(f.get('number')); unlocked(); }}><${Field} label="Account number" name="number" required autofocus autocomplete="off" autocapitalize="characters" spellcheck=${false} class="number" /><//>
  <p><button type="button" class="link" onClick=${() => attempt(signOut())}>Sign out</button></p>`;

/* ---------- friends ---------- */

function Friends() {
  const [tab, setTab] = useState('All'), of = (t) => state.relationships.filter((r) => r.type === t).map((r) => state.users.get(r.user.id));
  const friends = of('friend').sort((a, b) => a.displayName.localeCompare(b.displayName)), incoming = of('incoming'), outgoing = of('outgoing'), blocked = of('blocked');
  const act = (method, u, type) => () => attempt(api(method, `/relationships/${u.id}`, type && { type }));
  const row = (u, buttons, note) => html`<li key=${u.id} data-user=${u.id}><button type="button" class="person" onClick=${(e) => openProfile(e, u)}><${Avatar} user=${u} size=${38} status /><span><b>${u.displayName}</b><small>${note ?? (u.customStatus || tr(STATUS_LABEL[u.status]))}</small></span></button>${buttons}</li>`;
  const friendRow = (u) => row(u, html`<${IconButton} icon="chat" label=${tr`Message ${u.displayName}`} onClick=${() => message(u.id)} /><${IconButton} icon="more" label="More" onClick=${(e) => openMenu(e, () => memberItems(u))} />`);
  const online = friends.filter((u) => u.status !== 'offline'), inviteTo = [...state.guilds.values()].find((g) => g.perms & P.INVITE);
  const tabs = { All: friends.length, Online: online.length, Requests: incoming.length + outgoing.length, Blocked: blocked.length };
  return html`<section class="pane" aria-label="Friends"><header class="top"><${IconButton} icon="menu" label="Open menu" onClick=${() => set({ drawer: true })} /><div class="title"><${Icon} name="users" /><h1>Friends</h1></div>
    <div class="pills">${Object.entries(tabs).map(([t, n]) => html`<button type="button" aria-pressed=${t === tab} onClick=${() => setTab(t)}>${tr(t)} <span>${n}</span></button>`)}</div><div class="actions"><${MembersButton} /><${SearchBox} /></div></header>
    <div class="columns"><div class="friends"><${Form} action="Send request" onSubmit=${async (f, el) => { await api('POST', '/relationships', { username: f.get('name') }); el.reset(); setTab('Requests'); }}><${Field} label="Add a friend by username" name="name" required placeholder="username" autocomplete="off" autocapitalize="none" /><//>
    <ul class="friend-list">
      ${tab === 'All' && friends.map(friendRow)}${tab === 'Online' && online.map(friendRow)}
      ${tab === 'Requests' && [...incoming.map((u) => row(u, html`<button type="button" class="btn" onClick=${act('PUT', u, 'friend')}>Accept</button><button type="button" class="btn quiet" onClick=${act('DELETE', u)}>Decline</button>`, tr`@${u.username} wants to be friends`)), ...outgoing.map((u) => row(u, html`<button type="button" class="btn quiet" onClick=${act('DELETE', u)}>Cancel</button>`, tr('Request sent')))]}
      ${tab === 'Blocked' && blocked.map((u) => row(u, html`<button type="button" class="btn quiet" onClick=${act('DELETE', u)}>Unblock</button>`, `@${u.username}`))}
    </ul>
    ${tab === 'All' && !friends.length && (inviteTo ? html`<div class="empty"><h2>Bring people in</h2><p>Send an invite link to your community, or add someone by username above.</p><button type="button" class="btn" onClick=${() => openModal(InviteDialog, { g: inviteTo })}>Invite people to ${inviteTo.name}</button></div>`
      : html`<div class="empty"><h2>Start with a community</h2><p>A community has its own channels and members. Once you have one, you can invite people to it.</p><button type="button" class="btn" onClick=${() => openModal(GuildDialog)}>Create or join a community</button></div>`)}</div><${SideMembers} /></div></section>`;
}

/* ---------- layout ---------- */

function VoicePane({ c }) {
  return html`<section class="pane" aria-label=${c.name}><header class="top"><${IconButton} icon="menu" label="Open channel list" onClick=${() => set({ drawer: true })} /><div class="title"><${Icon} name="volume" /><h1>${c.name}</h1></div><div class="actions"><${MembersButton} /><${SearchBox} /></div></header><div class="columns"><${Stage} channelId=${c.id} />${state.search ? html`<${SearchPanel} c=${c} g=${guild()} />` : html`<${SideMembers} />`}</div></section>`;
}
function Ring() {
  const { channelId, userId, video } = state.ring, u = state.users.get(userId);
  return html`<div class="ring" data-user=${userId} role="alertdialog" aria-label="Incoming call"><${Avatar} user=${u} size=${52} /><div><b>${u.displayName}</b><span>${video ? tr('is calling with video') : tr('is calling')}</span></div>
    <button type="button" class="btn" onClick=${() => { go(null, channelId); join(channelId); }}>Answer</button>${video && html`<button type="button" class="btn" onClick=${() => { go(null, channelId); join(channelId, { video: true }); }}>Answer with video</button>`}<button type="button" class="btn quiet" onClick=${() => set({ ring: null })}>Dismiss</button></div>`;
}
/** In the desktop app, the way to the other servers stays open while this one waits or asks to sign in. */
const beside = (page) => (desktop && state.servers.length > 1 ? html`<div class="beside"><${Rail} />${page}</div><${Menu} /><${Modals} />` : html`${page}<${Menu} /><${Modals} />`);
function App() {
  if (state.phase === 'loading') return html`${beside(html`<main class="auth"><p class="muted">Connecting…</p></main>`)}<${Toasts} />`;
  const notices = {
    locked: Unlock,
    waiting: () => html`<h1>Waiting for approval</h1><p>Your account is ready. Someone who helps run this server has to let you in, and then this page opens by itself. You can close it and come back with your account number.</p>
      <footer><button type="button" class="btn quiet" onClick=${() => attempt(signOut())}>Sign out</button></footer>`,
    unsupported: () => html`<h1>A secure connection is needed</h1><p>Encryption only works on https:// addresses or on localhost, in an up-to-date browser. Private windows in some browsers don't allow it either.</p>`,
    elsewhere: () => html`<h1>Open in another tab</h1><p>White Rabbit runs in one tab at a time, so that your encryption keys stay consistent.</p><footer><button type="button" class="btn" onClick=${() => begin(true)}>Use it here</button></footer>`,
    failed: () => html`<h1>Encryption couldn't start</h1><p>${state.failure}</p><footer><button type="button" class="btn" onClick=${() => location.reload()}>Try again</button></footer>`,
  };
  const old = state.info && tooOld(state.info);
  const Notice = old ? () => html`<${Outdated} old=${old} />` : notices[state.phase];
  if (Notice) return html`${beside(html`<main class="auth"><div class="auth-card"><img src="/icon.svg" alt="" width="56" height="56" /><${Notice} /></div></main>`)}${vault.unsaved && html`<${SaveNumber} />`}<${Toasts} />`;
  if (state.phase === 'auth') return html`${beside(html`<${Auth} />`)}<${Toasts} />`;
  const c = channel(), g = guild();
  return html`<div class=${`app ${state.drawer ? 'drawer' : ''} ${state.styling ? 'styling' : ''}`}>
    <div class="notices"><${Trouble} /><${UpdateBar} /><${RestartNotice} />${!state.connected && !state.restart && html`<div class="offline" role="status">Connection lost. Reconnecting…</div>`}</div>
    <${Rail} /><${Sidebar} /><div class="shade" onClick=${() => set({ drawer: false })}></div>
    ${c ? c.type === 'voice' ? html`<${VoicePane} c=${c} />` : c.type === 'forum' ? html`<${ForumPane} key=${c.id} c=${c} />` : c.type === 'watch' ? html`<${WatchPane} key=${c.id} c=${c} />` : c.type === 'calendar' ? html`<${CalendarPane} key=${c.id} c=${c} />` : html`<${ChatPane} c=${c} AddPeople=${AddPeople} />`
      : g?.suspended ? html`<section class="pane"><header class="top"><${IconButton} icon="menu" label="Open channel list" onClick=${() => set({ drawer: true })} /><div class="actions"><${SearchBox} /></div></header><div class="empty"><h2>This community is suspended</h2><p>The SuperAdmin of this server has closed it for now. Nothing was deleted.</p></div></section>`
      : g ? html`<section class="pane"><header class="top"><${IconButton} icon="menu" label="Open channel list" onClick=${() => set({ drawer: true })} /><div class="actions"><${SearchBox} /></div></header><div class="empty"><h2>No text channels here</h2><p>There is nothing you can read in this community yet.</p></div></section>` : html`<${Friends} />`}
    ${state.styling && html`<${LookPanel} key=${String(state.styling)} forum=${state.styling === 'forum' && c?.type === 'forum'} />`}
  </div><${Menu} /><${Modals} />${vault.unsaved && html`<${SaveNumber} />`}${state.ring && html`<${Ring} />`}<${Toasts} />`;
}

/** A server and an app that don't understand each other would lose messages, so they don't try. */
const Outdated = ({ old }) => (old === 'server'
  ? html`<h1>This server needs an update</h1><p>It is too old for this app (version ${VERSION}). Ask the person who runs it to install the current server version. Your account and messages stay as they are.</p>`
  : html`<h1>This app needs an update</h1><p>${desktop ? tr`Version ${VERSION} is too old for this server. ${getToken() ? tr('Update it here, get') : tr('Get')} the current app from the person who runs the server, or open the server's address in a browser, which always fits.` : tr('The server was updated. Reload the page to get the app that belongs to it.')}</p>
    ${!desktop ? html`<footer><button type="button" class="btn" onClick=${() => location.reload()}>Reload</button></footer>` : getToken() && html`<${AppUpdate} />`}`);

function title() {
  if (state.phase !== 'ready') return state.info?.name ?? 'White Rabbit';
  const n = homeCount() + [...state.guilds.values()].reduce((a, g) => a + guildMentions(g), 0), c = channel();
  const fresh = [...state.guilds.values()].some((g) => g.channels.some(unread)) ? '• ' : '';
  return `${n ? `(${n}) ` : fresh}${c ? channelName(c) : tr('Friends')} · ${state.config.name}`;
}
/** Tells the desktop app what to show for this server while another one is on screen. */
let reported = '';
function report() {
  const data = desktop && summary(), text = JSON.stringify(data);
  if (text !== reported) { reported = text; desktop?.report(data); }
}
desktop?.listen((d) => {
  if (d.type === 'servers') set({ servers: d.list, shown: d.shown });
  else if (d.type === 'go') { if (state.phase === 'ready') { go(d.guildId); set({ drawer: !!d.guildId }); } }
  else if (d.type === 'hangup') leave();
  else if (d.type === 'quiet') takeQuiet(d.on === true);
  else if (d.type === 'act') act(d.id, d);
  else if (d.type?.startsWith('deck')) takeDeck(d);
  else if (d.type === 'look') takeLook(d.look);
  else if (d.type === 'order') takeOrder(d.guilds);
  else if (d.type === 'update') set({ updating: d.state });
  else if (d.type === 'watch') takeWatch(d.state);
  if (d.type === 'servers' && d.shown) dispatchEvent(new Event('focus')); // marks what is now on screen as read
});
desktop?.deck?.('info'); // nothing else tells this page about a Stream Deck before the plugin is installed
const root = document.getElementById('app');
onUpdate(() => {
  render(html`<${App} />`, root);
  placeWatch();
  ringing();
  listenToCall();
  showNotices();
  if (greeted) askCopiedRoles();
  const t = title();
  if (document.title !== t) document.title = t;
  document.documentElement.toggleAttribute('data-trouble', state.phase === 'ready' && state.staff?.reach?.state === 'failed');
  report();
  tellState();
  drawDeck();
});

/* ---------- notifications ---------- */

on('message.create', (m) => {
  const c = findChannel(m.channelId);
  if (!c || m.author.id === state.me.id || !m.mentions.includes(state.me.id) || isMuted(c) || relation(m.author.id) === 'blocked') return;
  if (state.me.chosenStatus === 'dnd' || (focused() && state.channelId === c.id && (!m.topicId || placeIn(state.at).topic === m.topicId))) return;
  const g = state.guilds.get(c.guildId);
  sound('message');
  notify(`${nameIn(g, m.author)}${g ? tr` in #${c.name}` : ''}`, m.locked ? tr('New message') : m.event ? tr`You are invited: ${m.event.title}` : said(m, g).slice(0, 200) || tr('Sent an attachment'), m.topicId ?? c.id, () => go(c.guildId, c.id, { at: m.topicId ? `t${m.topicId}-p${m.id}` : '' }));
});
on('call.ring', (d) => { if (state.ring === d) notify(tr('Incoming call'), state.users.get(d.userId).displayName, d.channelId, () => {}); });

let newcomer = false, greeted = false; // `greeted`: the news of an update had its turn
/** An invitation waits until the account number is safe. */
function offerInvite() {
  if (state.owner) {
    const code = state.owner;
    state.owner = null;
    history.replaceState(null, '', '/');
    confirm({ title: tr`Become SuperAdmin of ${state.config.name}?`, text: tr`This account, @${state.me.username}, will run the server. The current SuperAdmin becomes a server manager.`, action: tr('Become SuperAdmin'), onYes: () => attempt(api('POST', '/owner', { code })) });
    return;
  }
  if (vault.unsaved || state.modals.length) return;
  if (!state.invite) { if (newcomer && !state.guilds.size && state.me.mayCreate) openModal(GuildDialog); newcomer = false; return; } // invited to create a community
  openModal(JoinInvite, { code: state.invite });
  history.replaceState(null, '', '/');
}

/* ---------- start ---------- */

let idleTimer, idle = false;
const setIdle = (v) => { if (idle !== v) { idle = v; sendLive('idle', { idle }); } };
const active = () => { setIdle(false); clearTimeout(idleTimer); idleTimer = setTimeout(() => setIdle(true), 600_000); };
for (const e of ['pointerdown', 'keydown', 'pointermove', 'focus']) addEventListener(e, active, { passive: true });
active();
on('ready', () => {
  if (idle) sendLive('idle', { idle });
  newcomer ||= !!state.arriving;
  offerInvite();
  // Newcomers start in the community they were invited to.
  if (state.arriving && !state.guildId && state.guilds.size === 1) go([...state.guilds.keys()][0], null, { replace: true });
  if (state.arriving && level() === 3) openModal(StaffDialog, { open: 'Address' }); // the last step of setting up a server
  state.arriving = false;
  setTimeout(() => { showWhatsNew(); greeted = true; set({}); }, 300); // the desktop app first tells what was seen on another server
  offerUpdate();
});
addEventListener('popstate', () => state.phase === 'ready' && route());
addEventListener('keydown', (e) => {
  if (pressed(e)) return;
  // Typing anywhere goes to the message box.
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ' && document.activeElement === document.body && !state.modals.length) document.querySelector('.composer textarea')?.focus();
});

wire();
applyTheme();
loadWallpaper();
sweepPictures().catch(() => {});
loadWallpaper('forumWallpaper');
takeLink(location.pathname);
const askServer = () => api('GET', '/info').then((info) => { set({ info }); return followLanguage(); }, () => {});
await followLanguage();
on('ready', askServer); // it may have been updated while the connection was lost
await askServer();
if (state.info && tooOld(state.info)) set({ phase: 'outdated' });
else if (getToken()) begin();
else set({ phase: 'auth' });
