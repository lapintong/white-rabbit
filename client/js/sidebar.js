// The server rail, channel lists and the bar with your own controls.
import { tr } from './i18n.js';
import { openSoundboard } from './soundboard.js';
import { api, attempt, channelName, desktop, findChannel, go, guild, inVoice, isMuted, nameIn, others, setPrefs, prefs, server, set, state, toggleMuted, unread, update } from './store.js';
import { Avatar, Icon, IconButton, STATUS_LABEL, confirm, copy, html, initials, openMenu, openModal } from './ui.js';
import { ChannelDialog, ChannelSettings, GuildDialog, GuildSettings, InviteDialog, LeaveServer, NewDm, UserSettings } from './settings.js';
import { memberMenu, openProfile } from './members.js';
import { call, join, leave, toggleDeaf, toggleMute } from './voice.js';
import { P } from './perms.js';
import { StaffDialog, level, waitingCount } from './staff.js';
import { Scene } from './art.js';
import { WatchBar } from './watch.js';

const Badge = ({ n }) => n > 0 && html`<span class="badge" aria-label=${tr`${n} mentions`}>${n > 99 ? '99+' : n}</span>`;
export const guildUnread = (g) => g.channels.some((c) => c.perms & P.VIEW && c.type !== 'category' && unread(c));
export const guildMentions = (g) => g.channels.reduce((n, c) => n + (isMuted(c) ? 0 : c.mentions ?? 0), 0);
export const homeCount = () => [...state.dms.values()].reduce((n, c) => n + (isMuted(c) ? 0 : c.mentions ?? 0), 0) + state.relationships.filter((r) => r.type === 'incoming').length;

export function guildItems(g) {
  const can = (p) => (g.perms & p) === p;
  return [
    can(P.INVITE) && [tr('Invite people'), () => openModal(InviteDialog, { g }), { icon: 'adduser' }],
    can(P.MANAGE_CHANNELS) && [tr('Create channel'), () => openModal(ChannelDialog, { g }), { icon: 'plus' }],
    can(P.MANAGE_CHANNELS) && [tr('Create category'), () => openModal(ChannelDialog, { g, category: true }), { icon: 'plus' }],
    (g.perms & (P.MANAGE_GUILD | P.MANAGE_ROLES | P.MANAGE_EMOJI | P.BAN)) !== 0 && [tr('Community settings'), () => openModal(GuildSettings, { id: g.id }), { icon: 'gear' }],
    [prefs.muted.includes(g.id) ? tr('Unmute community') : tr('Mute community'), () => toggleMuted(g.id), { icon: prefs.muted.includes(g.id) ? 'bell' : 'belloff' }],
    g.ownerId !== state.me.id && null,
    g.ownerId !== state.me.id && [tr('Leave community'), () => LeaveServer(g), { icon: 'exit', danger: true }],
  ];
}

/** What the column shows for this server. The desktop app passes it to the views of the other servers. */
export function summary() {
  const ready = state.phase === 'ready';
  return {
    name: state.config?.name ?? state.info?.name ?? new URL(server).host, ready, call: !!call.channelId, count: ready ? homeCount() + (state.ring ? 1 : 0) : 0,
    guilds: ready ? [...state.guilds.values()].map((g) => ({ id: g.id, name: g.name, icon: g.icon, fresh: guildUnread(g), count: guildMentions(g) })) : [],
  };
}
const appOrigin = (address) => `app://${new URL(address).host.replace(':', '--')}`;
const removeServer = (s) => confirm({ title: tr`Remove ${s.name} from the list?`, text: tr('You stay signed in on this computer, so you can add it again by its address. Sign out first if you want nothing to stay here.'), action: tr('Remove'), onYes: () => desktop.remove(s.address) });

export function Rail() {
  const tile = ({ key, label, on, fresh, count, onClick, onMenu, children, cls = '' }) => html`<li key=${key} class=${`${on ? 'on' : ''} ${fresh ? 'fresh' : ''}`}>
    <button type="button" class=${`tile-btn ${cls}`} title=${label} aria-label=${label} aria-current=${on} onClick=${onClick} onContextMenu=${onMenu}>${children}</button><${Badge} n=${count} /></li>`;
  const ready = state.phase === 'ready', own = { address: server, ...summary() }, list = state.servers.length ? state.servers.map((s) => (s.address === server ? own : s)) : [own], many = list.length > 1;
  // Your account, friends and messages are separate on every server, so each has a group of its own.
  const group = (s, i) => {
    const here = s.address === server, open = (id) => { if (here) { if (ready) { go(id); if (id) set({ drawer: true }); } } else desktop.open(s.address, id); }, name = s.name ?? new URL(s.address).host;
    return html`${i > 0 && html`<li class="gap" aria-hidden="true"></li>`}
    ${tile({ key: `home ${s.address}`, label: many ? tr`Friends and messages on ${name}${s.call ? tr(', in a call') : ''}` : tr('Friends and messages'), on: here && !state.guildId, count: s.count, onClick: () => open(null),
      onMenu: many ? (e) => openMenu(e, [[tr('Remove from the list'), () => removeServer({ ...s, name }), { icon: 'exit', danger: true }]]) : undefined,
      children: html`<${Icon} name=${s.call && !here ? 'volume' : 'chat'} size=${24} />${many && html`<small>${name}</small>`}`, cls: 'home' })}
    ${here && ready && level() > 0 && tile({ key: 'staff', label: tr`Run ${state.config.name}`, count: waitingCount(), onClick: () => openModal(StaffDialog), children: html`<${Icon} name="shield" size=${22} />` })}
    ${!many && html`<li class="gap" aria-hidden="true"></li>`}
    ${(s.guilds ?? []).map((g) => tile({ key: g.id, label: g.name, on: here && state.guildId === g.id, fresh: g.fresh, count: g.count, onClick: () => open(g.id), onMenu: here ? (e) => openMenu(e, guildItems(state.guilds.get(g.id))) : undefined, children: g.icon ? html`<img src=${`${here ? '' : appOrigin(s.address)}/files/${g.icon}`} alt="" />` : initials(g.name) }))}`;
  };
  return html`<nav class="rail" aria-label="Communities"><ul>
    ${list.map(group)}
    ${tile({ key: 'add', label: ready ? tr('Add a community') : tr('Connect to another server'), onClick: () => (ready ? openModal(GuildDialog) : desktop.setup()), children: html`<${Icon} name="plus" size=${24} />`, cls: 'add' })}
  </ul></nav>`;
}

/* ---------- channels ---------- */

let dragging = null;
function drop(g, target, e) {
  e.preventDefault();
  const id = dragging, moved = g.channels.find((c) => c.id === id);
  dragging = null;
  if (!moved || id === target.id) return update();
  const inside = target.type === 'category' && moved.type !== 'category';
  const parentId = moved.type === 'category' ? null : inside ? target.id : target.parentId;
  if (moved.type === 'category' && target.parentId) return update();
  const siblings = g.channels.filter((c) => c.type !== 'thread' && (c.parentId ?? null) === (parentId ?? null) && c.id !== id);
  siblings.splice(inside ? siblings.length : siblings.indexOf(target), 0, moved);
  attempt(api('PUT', `/guilds/${g.id}/channel-order`, { groups: [{ parentId, ids: siblings.map((c) => c.id) }] }));
}

function channelItems(c, g) {
  const manage = c.perms & P.MANAGE_CHANNELS, mineThread = c.type === 'thread' && c.ownerId === state.me.id;
  return [
    c.type !== 'category' && [prefs.muted.includes(c.id) ? tr('Unmute::channel') : tr('Mute::channel'), () => toggleMuted(c.id), { icon: prefs.muted.includes(c.id) ? 'bell' : 'belloff' }],
    c.type !== 'category' && [tr('Copy link'), () => copy(`${server}/c/${g.id}/${c.id}`), { icon: 'link' }],
    c.type === 'category' && g.perms & P.MANAGE_CHANNELS && [tr('Create channel here'), () => openModal(ChannelDialog, { g, parentId: c.id }), { icon: 'plus' }],
    (manage || mineThread || (c.perms & P.MANAGE_ROLES && c.type !== 'thread')) && [tr('Settings'), () => openModal(ChannelSettings, { id: c.id }), { icon: 'gear' }],
    (manage || mineThread) && [tr('Delete'), () => confirm({ title: tr`Delete ${c.name}?`, text: c.type === 'category' ? tr('Channels inside it stay.') : tr("Its messages are deleted too. This can't be undone."), action: tr('Delete'), onYes: () => attempt(api('DELETE', `/channels/${c.id}`)) }), { icon: 'trash', danger: true }],
  ];
}

function GuildList({ g }) {
  const canMove = g.perms & P.MANAGE_CHANNELS, closed = prefs.closed ?? [];
  const drag = (c) => canMove && c.type !== 'thread' && {
    draggable: true, onDragStart: (e) => { dragging = c.id; e.dataTransfer.setData('text/plain', c.name); },
    onDragOver: (e) => { if (dragging && dragging !== c.id) { e.preventDefault(); e.currentTarget.classList.add('over'); } },
    onDragLeave: (e) => e.currentTarget.classList.remove('over'), onDrop: (e) => { e.currentTarget.classList.remove('over'); drop(g, c, e); },
  };
  const row = (c) => {
    const voice = c.type === 'voice', people = voice ? inVoice(c.id) : [], on = state.channelId === c.id;
    const threads = c.type === 'text' ? g.channels.filter((t) => t.type === 'thread' && t.parentId === c.id && (on || state.channelId === t.id || unread(t))) : [];
    const locked = c.overwrites.some((o) => o.roleId === g.id && o.deny & P.VIEW);
    return html`<li key=${c.id}><div class=${`chan ${on ? 'on' : ''} ${unread(c) ? 'fresh' : ''} ${isMuted(c) ? 'muted' : ''}`} ...${drag(c)}>
      <button type="button" aria-current=${on} onClick=${() => { go(g.id, c.id); if (voice && c.perms & P.CONNECT) join(c.id); }} onContextMenu=${(e) => openMenu(e, channelItems(c, g))}>
        <${Icon} name=${{ voice: 'volume', thread: 'thread', forum: 'forum', watch: 'tv' }[c.type] ?? (locked ? 'lock' : 'hash')} size=${17} /><span>${c.name}</span></button>
      <${Badge} n=${c.mentions} />
      ${(c.perms & P.MANAGE_CHANNELS) !== 0 && html`<${IconButton} icon="gear" size=${15} label=${tr`Settings for ${c.name}`} onClick=${() => openModal(ChannelSettings, { id: c.id })} />`}</div>
      ${people.length > 0 && html`<ul class="in-voice">${people.map((v) => { const u = state.users.get(v.userId); return u && html`<li><button type="button" class=${call.speaking.has(u.id) ? 'speaking' : ''} onClick=${(e) => openProfile(e, u, g)} onContextMenu=${(e) => memberMenu(e, u, g)}>
        <${Avatar} user=${u} size=${22} /><span>${nameIn(g, u)}</span>${v.screen && html`<em>Live</em>`}${v.cam && html`<${Icon} name="cam" size=${14} />`}${v.mute && html`<${Icon} name="micoff" size=${14} />`}${v.deaf && html`<${Icon} name="deaf" size=${14} />`}</button></li>`; })}</ul>`}
      ${threads.length > 0 && html`<ul class="threads">${threads.map(row)}</ul>`}</li>`;
  };
  const inside = (id) => g.channels.filter((c) => c.type !== 'category' && c.type !== 'thread' && (c.parentId ?? null) === id);
  return html`<ul class="channels">${inside(null).map(row)}
    ${g.channels.filter((c) => c.type === 'category').map((cat) => {
      const shut = closed.includes(cat.id), list = inside(cat.id);
      return html`<li key=${cat.id} class="category"><div class="cat-head" ...${drag(cat)}>
        <button type="button" aria-expanded=${!shut} onClick=${() => setPrefs({ closed: shut ? closed.filter((x) => x !== cat.id) : [...closed, cat.id] })} onContextMenu=${(e) => openMenu(e, channelItems(cat, g))}><${Icon} name="down" size=${14} />${cat.name}</button>
        ${canMove !== 0 && html`<${IconButton} icon="plus" size=${16} label=${tr`Create channel in ${cat.name}`} onClick=${() => openModal(ChannelDialog, { g, parentId: cat.id })} />`}</div>
        <ul>${list.filter((c) => !shut || state.channelId === c.id || unread(c) || inVoice(c.id).length).map(row)}</ul></li>`;
    })}</ul>`;
}

/* ---------- direct messages ---------- */

function HomeList() {
  const pending = state.relationships.filter((r) => r.type === 'incoming').length;
  const dms = [...state.dms.values()].sort((a, b) => ((b.lastMessageId ?? b.id) > (a.lastMessageId ?? a.id) ? 1 : -1));
  return html`<ul class="channels"><li><div class=${`chan ${!state.channelId ? 'on' : ''}`}><button type="button" onClick=${() => { go(null); set({ drawer: false }); }}><${Icon} name="users" size=${18} /><span>Friends</span></button><${Badge} n=${pending} /></div></li>
    <li class="category"><div class="cat-head"><span>Direct messages</span><${IconButton} icon="plus" size=${16} label="New message" onClick=${() => openModal(NewDm)} /></div><ul>
    ${dms.map((c) => { const u = c.type === 'dm' && others(c)[0]; return html`<li key=${c.id}><div class=${`chan dm ${state.channelId === c.id ? 'on' : ''} ${unread(c) ? 'fresh' : ''}`}>
      <button type="button" onClick=${() => go(null, c.id)}>${u ? html`<${Avatar} user=${u} size=${30} status />` : html`<span class="group-icon"><${Icon} name="users" size=${16} /></span>`}<span>${channelName(c)}</span>${inVoice(c.id).length > 0 && html`<${Icon} name="phone" size=${14} />`}</button><${Badge} n=${c.mentions} />
      <${IconButton} icon="x" size=${15} label=${u ? tr('Close conversation') : tr('Leave group')} onClick=${() => (u ? attempt(api('DELETE', `/dms/${c.id}`)) : confirm({ title: tr('Leave group?'), text: tr('You need someone in it to add you back.'), action: tr('Leave'), onYes: () => attempt(api('DELETE', `/dms/${c.id}`)) }))} /></div></li>`; })}
    ${!dms.length && html`<li class="muted pad">Conversations you start show up here.</li>`}</ul></li></ul>`;
}

/* ---------- sidebar ---------- */

export function Sidebar() {
  const g = guild(), me = state.users.get(state.me.id), where = call.channelId && findChannel(call.channelId);
  const status = (s) => [tr(STATUS_LABEL[s]), () => attempt(api('PATCH', '/me', { status: s }))];
  return html`<div class="sidebar">
    ${prefs.look.banner !== 'off' && html`<div class="banner"><${Scene} kind=${prefs.look.banner} /></div>`}
    ${g ? html`<button type="button" class="guild-name" onClick=${(e) => openMenu(e, guildItems(g))}><span><small>Community</small>${g.name}</span><${Icon} name="down" size=${18} /></button>` : html`<div class="guild-name"><span><small>Server</small>${state.config.name}</span></div>`}
    ${g && g.perms & P.INVITE ? html`<button type="button" class="btn invite-btn" onClick=${() => openModal(InviteDialog, { g })}><${Icon} name="adduser" size=${18} /> Invite people</button>` : null}
    <div class="scroll">${g ? html`<${GuildList} g=${g} />` : html`<${HomeList} />`}</div>
    ${where && html`<div class="in-call"><button type="button" onClick=${() => go(where.guildId, where.id)}><b>In call</b><span>${channelName(where)}</span></button><${IconButton} icon="music" label="Open the soundboard" onClick=${openSoundboard} /><${IconButton} icon="hangup" label="Leave call" danger onClick=${leave} /></div>`}
    <${WatchBar} />
    <div class="me"><button type="button" onClick=${(e) => openMenu(e, [status('online'), status('idle'), status('dnd'), status('invisible'), null, [tr('Change the look'), () => set({ styling: true, drawer: false }), { icon: 'palette' }], [tr('Soundboard'), openSoundboard, { icon: 'music' }], [tr('Settings'), () => openModal(UserSettings), { icon: 'gear' }]])}>
      <${Avatar} user=${{ ...me }} size=${34} status /><span><b>${state.me.displayName}</b><small>${state.me.customStatus || tr(STATUS_LABEL[state.me.chosenStatus])}</small></span></button>
      <${IconButton} icon=${call.mute ? 'micoff' : 'mic'} size=${18} danger=${call.mute} label=${call.mute ? tr('Unmute') : tr('Mute')} onClick=${toggleMute} />
      <${IconButton} icon=${call.deaf ? 'deaf' : 'ear'} size=${18} danger=${call.deaf} label=${call.deaf ? tr('Undeafen') : tr('Deafen')} onClick=${toggleDeaf} />
      <${IconButton} icon="gear" size=${18} label="Settings" onClick=${() => openModal(UserSettings)} /></div>
  </div>`;
}
