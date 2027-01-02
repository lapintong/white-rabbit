// The server rail, channel lists and the bar with your own controls.
import { tr } from './i18n.js';
import { openSoundboard } from './soundboard.js';
import { api, attempt, channelName, desktop, findChannel, go, guild, inVoice, isMuted, nameIn, orderedGuilds, setPrefs, prefs, server, set, state, toggleMuted, unread, update } from './store.js';
import { Avatar, Icon, IconButton, STATUS_LABEL, confirm, copy, html, initials, openMenu, openModal } from './ui.js';
import { ChannelDialog, ChannelSettings, GuildDialog, GuildSettings, InviteDialog, LeaveServer, MoveChannel, SeparatorDialog, UserSettings, canName } from './settings.js';
import { DmFace, FindDm, HomeList, dmItems, freshDms } from './dms.js';
import { mayMove, moveTo, memberMenu, openProfile } from './members.js';
import { call, isHushed, join, leave, toggleDeaf, toggleMute } from './voice.js';
import { P, isPlace, topOrder } from './perms.js';
import { openManual } from './manual.js';
import { StaffDialog, level, waitingCount } from './staff.js';
import { Above } from './above.js';
import { WatchBar } from './watch.js';

export const Badge = ({ n }) => n > 0 && html`<span class="badge" aria-label=${tr`${n} mentions`}>${n > 99 ? '99+' : n}</span>`;
export const guildUnread = (g) => g.channels.some((c) => c.perms & P.VIEW && isPlace(c) && unread(c));
export const guildMentions = (g) => g.channels.reduce((n, c) => n + (isMuted(c) ? 0 : c.mentions ?? 0), 0);
const requests = () => state.relationships.filter((r) => r.type === 'incoming').length;
export const homeCount = () => freshDms().reduce((n, c) => n + c.mentions, 0) + requests();

/** What people who manage channels can add to the list. */
const organise = (g) => (g.perms & P.MANAGE_CHANNELS ? [
  [tr('Create channel'), () => openModal(ChannelDialog, { g }), { icon: 'plus' }], [tr('Create category'), () => openModal(ChannelDialog, { g, category: true }), { icon: 'folder' }],
  state.info?.api >= 5 && [tr('Add a separator'), () => openModal(SeparatorDialog, { g }), { icon: 'minus' }],
] : []);
export function guildItems(g) {
  const can = (p) => (g.perms & p) === p;
  return [
    can(P.INVITE) && [tr('Invite people'), () => openModal(InviteDialog, { g }), { icon: 'adduser' }],
    canName(g) && [tr('Change name and logo'), () => openModal(GuildSettings, { id: g.id }), { icon: 'edit' }],
        ...organise(g),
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
    name: state.config?.name ?? state.info?.name ?? new URL(server).host, icon: (state.config ?? state.info)?.icon ?? null, ready, call: !!call.channelId, count: ready ? homeCount() + (state.ring ? 1 : 0) : 0,
    guilds: ready ? orderedGuilds().map((g) => ({ id: g.id, name: g.name, icon: g.icon, fresh: guildUnread(g), count: guildMentions(g) })) : [],
  };
}
const appOrigin = (address) => `app://${new URL(address).host.replace(':', '--')}`;
const removeServer = (s) => confirm({ title: tr`Remove ${s.name} from the list?`, text: tr('You stay signed in on this computer, so you can add it again by its address. Sign out first if you want nothing to stay here.'), action: tr('Remove'), onYes: () => desktop.remove(s.address) });

/* The buttons can be put in another order: communities among those of their server, and in the desktop app whole servers.
   The order is each person's own and stays on the device. */
let lifted = null; // { kind, id, address }
const moved = (list, id, to) => { const rest = list.filter((x) => x !== id); rest.splice(to, 0, id); return rest; };
const arrange = (address, ids) => (address === server ? setPrefs({ railOrder: ids }) : desktop.order({ address, guilds: ids }));
export const takeOrder = (ids) => { if (Array.isArray(ids)) setPrefs({ railOrder: ids.filter((x) => typeof x === 'string') }); };
/** Moving one button among its neighbours, by dragging it or from its menu. */
function mover(kind, id, address, ids, save) {
  const i = ids.indexOf(id), fits = () => lifted?.kind === kind && lifted.id !== id && (kind === 'server' || lifted.address === address);
  return {
    items: ids.length > 1 ? [i > 0 && [tr('Move up'), () => save(moved(ids, id, i - 1)), { icon: 'up' }], i < ids.length - 1 && [tr('Move down'), () => save(moved(ids, id, i + 1)), { icon: 'arrowdown' }], null] : [],
    drag: ids.length > 1 && {
      draggable: true, onDragStart: (e) => { lifted = { kind, id, address }; e.dataTransfer.setData('text/plain', ''); e.dataTransfer.effectAllowed = 'move'; }, onDragEnd: () => { lifted = null; },
      onDragOver: (e) => { if (fits()) { e.preventDefault(); e.currentTarget.classList.add(ids.indexOf(lifted.id) < i ? 'after' : 'before'); } },
      onDragLeave: (e) => e.currentTarget.classList.remove('before', 'after'),
      onDrop: (e) => { e.currentTarget.classList.remove('before', 'after'); if (fits()) { e.preventDefault(); save(moved(ids, lifted.id, i)); } lifted = null; },
    },
  };
}

export function Rail() {
  const tile = ({ key, label, on, fresh, count, onClick, onMenu, children, cls = '', drag }) => html`<li key=${key} class=${`${on ? 'on' : ''} ${fresh ? 'fresh' : ''}`} ...${drag}>
    <button type="button" class=${`tile-btn ${cls}`} title=${label} aria-label=${label} aria-current=${on} onClick=${onClick} onContextMenu=${onMenu}>${children}</button><${Badge} n=${count} /></li>`;
  const ready = state.phase === 'ready', own = { address: server, ...summary() }, list = state.servers.length ? state.servers.map((s) => (s.address === server ? own : s)) : [own], many = list.length > 1;
  // Your account, friends and messages are separate on every server, so each has a group of its own.
  const group = (s, i) => {
    const here = s.address === server, open = (id) => { if (here) { if (ready) { go(id); if (id) set({ drawer: true }); } } else desktop.open(s.address, id); }, name = s.name ?? new URL(s.address).host, ids = (s.guilds ?? []).map((g) => g.id), mine = desktop?.order ? mover('server', s.address, s.address, list.map((x) => x.address), (servers) => desktop.order({ servers })) : { items: [] };
    return html`${i > 0 && html`<li class="gap" aria-hidden="true"></li>`}
    ${tile({ key: `home ${s.address}`, label: many ? tr`Friends and messages on ${name}${s.call ? tr(', in a call') : ''}` : tr('Friends and messages'), on: here && !state.guildId, count: here && ready ? requests() + (state.ring ? 1 : 0) : s.count, // unread conversations have buttons of their own
      onClick: () => open(null),
      drag: mine.drag, onMenu: many ? (e) => openMenu(e, [...mine.items, [tr('Remove from the list'), () => removeServer({ ...s, name }), { icon: 'exit', danger: true }]]) : undefined,
      children: s.icon && (here || !s.call) ? html`<img src=${`${here ? '' : appOrigin(s.address)}/files/${s.icon}`} alt="" />` : html`<${Icon} name=${s.call && !here ? 'volume' : 'chat'} size=${24} />${many && html`<small>${name}</small>`}`, cls: 'home' })}
    ${here && ready && freshDms().map((c) => tile({ key: c.id, label: channelName(c), fresh: true, count: c.mentions, onClick: () => go(null, c.id), onMenu: (e) => openMenu(e, dmItems(c)), children: html`<${DmFace} c=${c} size=${48} />`, cls: 'person-tile' }))}
    ${here && ready && level() > 0 && tile({ key: 'staff', label: tr`Server administration of ${state.config.name}`, count: waitingCount(), onClick: () => openModal(StaffDialog), children: html`<${Icon} name="shield" size=${22} />`, cls: 'of-server' })}
    ${!many && html`<li class="gap" aria-hidden="true"></li>`}
    ${(s.guilds ?? []).map((g) => { const m = here || desktop?.order ? mover('guild', g.id, s.address, ids, (next) => arrange(s.address, next)) : { items: [] }; return tile({ key: g.id, drag: m.drag, label: g.name, on: here && state.guildId === g.id, fresh: g.fresh, count: g.count, onClick: () => open(g.id), onMenu: here ? (e) => openMenu(e, [...m.items, ...guildItems(state.guilds.get(g.id))]) : m.items.length ? (e) => openMenu(e, m.items.filter(Boolean)) : undefined, children: g.icon ? html`<img src=${`${here ? '' : appOrigin(s.address)}/files/${g.icon}`} alt="" />` : initials(g.name) }); })}`;
  };
  return html`<nav class="rail" aria-label="Communities"><ul>
    ${list.map(group)}
    ${tile({ key: 'add', label: ready ? tr('Add a community') : tr('Connect to another server'), onClick: () => (ready ? openModal(GuildDialog) : desktop.setup()), children: html`<${Icon} name="plus" size=${24} />`, cls: 'add' })}
  </ul></nav>`;
}

/* ---------- channels ---------- */

let dragging = null;
const order = (g, parentId, list) => attempt(api('PUT', `/guilds/${g.id}/channel-order`, { groups: [{ parentId, ids: list.map((c) => c.id) }] }));
/** What stands in a category, or at the top, in the order in which it is shown. */
const inside = (g, id) => (id ? g.channels.filter((c) => c.type !== 'thread' && c.parentId === id) : topOrder(g.channels));
/** A channel dropped on a category goes into it. A category or a separator dropped on one goes above it. */
let person = null; // who is being dragged to another voice channel
const lands = (moved, target) => target.type === 'category' && isPlace(moved);
function drop(g, target, e) {
  e.preventDefault();
  const id = dragging, moved = g.channels.find((c) => c.id === id);
  dragging = null;
  if (!moved || id === target.id) return update();
  if (moved.type === 'category' && target.parentId) return update();
  const parentId = lands(moved, target) ? target.id : target.parentId ?? null, list = inside(g, parentId).filter((c) => c.id !== id);
  const first = list.findIndex((c) => c.type === 'category'), above = !parentId && isPlace(moved) && first >= 0 ? first : Infinity; // channels without a category stay above them
  list.splice(lands(moved, target) ? list.length : Math.min(above, list.indexOf(target)), 0, moved);
  order(g, parentId, list);
}
/** The neighbour that this can change places with, without leaving its kind: loose channels always stand above the categories. */
function neighbour(g, c, by) {
  const list = inside(g, c.parentId ?? null), next = list[list.indexOf(c) + by];
  return next && (c.parentId || c.type === 'separator' || next.type === 'separator' || isPlace(c) === isPlace(next)) ? next : null;
}
function swap(g, c, by) {
  const list = inside(g, c.parentId ?? null), i = list.indexOf(c);
  list.splice(i, 1);
  list.splice(i + by, 0, c);
  order(g, c.parentId ?? null, list);
}

function channelItems(c, g) {
  const manage = c.perms & P.MANAGE_CHANNELS, all = g.perms & P.MANAGE_CHANNELS && manage, mineThread = c.type === 'thread' && c.ownerId === state.me.id, place = isPlace(c), line = c.type === 'separator', sits = c.type !== 'thread' && all;
  return [
    place && [prefs.muted.includes(c.id) ? tr('Unmute::channel') : tr('Mute::channel'), () => toggleMuted(c.id), { icon: prefs.muted.includes(c.id) ? 'bell' : 'belloff' }],
    place && [tr('Copy link'), () => copy(`${server}/c/${g.id}/${c.id}`), { icon: 'link' }],
    c.type === 'category' && g.perms & P.MANAGE_CHANNELS && [tr('Create channel here'), () => openModal(ChannelDialog, { g, parentId: c.id }), { icon: 'plus' }],
    sits && state.info?.api >= 5 && [tr('Add a separator below'), () => openModal(SeparatorDialog, { g, parentId: c.parentId ?? null, after: c.id }), { icon: 'minus' }],
    sits && neighbour(g, c, -1) && [tr('Move up'), () => swap(g, c, -1), { icon: 'up' }],
    sits && neighbour(g, c, 1) && [tr('Move down'), () => swap(g, c, 1), { icon: 'arrowdown' }],
    sits && c.type !== 'category' && g.channels.some((x) => x.type === 'category' && x.id !== c.parentId) && [tr('Move to a category…'), () => openModal(MoveChannel, { g, c }), { icon: 'into' }],
    (manage || mineThread || (c.perms & P.MANAGE_ROLES && c.type !== 'thread' && !line)) && [line ? tr('Change') : c.type === 'category' ? tr('Rename and settings') : tr('Settings'), () => openModal(ChannelSettings, { id: c.id }), { icon: line ? 'edit' : 'gear' }],
    (manage || mineThread) && [tr('Delete'), () => (line ? attempt(api('DELETE', `/channels/${c.id}`)) : confirm({ title: tr`Delete ${c.name}?`, text: c.type === 'category' ? tr('Channels inside it stay.') : tr("Its messages are deleted too. This can't be undone."), action: tr('Delete'), onYes: () => attempt(api('DELETE', `/channels/${c.id}`)) })), { icon: 'trash', danger: true }],
  ];
}

function GuildList({ g }) {
  const canMove = g.perms & P.MANAGE_CHANNELS, closed = prefs.closed ?? [];
  const drag = (c) => canMove && c.type !== 'thread' && {
    draggable: true, onDragStart: (e) => { dragging = c.id; e.dataTransfer.setData('text/plain', c.name); }, onDragEnd: () => { dragging = null; },
    onDragOver: (e) => { const moved = g.channels.find((x) => x.id === dragging); if (moved && moved !== c && !(moved.type === 'category' && c.parentId)) { e.preventDefault(); e.currentTarget.classList.add('over'); e.currentTarget.classList.toggle('inside', lands(moved, c)); } },
    onDragLeave: (e) => e.currentTarget.classList.remove('over', 'inside'), onDrop: (e) => { e.currentTarget.classList.remove('over', 'inside'); drop(g, c, e); },
  };
  const row = (c) => {
    if (c.type === 'separator') {
      const words = c.name && html`<span>${c.name}</span>`;
      return html`<li key=${c.id}><div class="separator" role="separator" aria-label=${c.name || undefined} ...${drag(c)} onContextMenu=${canMove ? (e) => openMenu(e, channelItems(c, g)) : undefined}>${words}
        ${canMove !== 0 && html`<${IconButton} icon="more" size=${15} label=${c.name ? tr`Actions for ${c.name}` : tr('Actions for this separator')} onClick=${(e) => openMenu(e, channelItems(c, g))} />`}</div></li>`;
    }
    // Someone in another voice channel can be dropped here.
    const takes = (e) => { const ok = person && c.perms & P.CONNECT && state.voice.get(person)?.channelId !== c.id; if (ok) { e.preventDefault(); e.stopPropagation(); } return ok; };
    const bring = c.type === 'voice' && { onDragOver: (e) => { if (takes(e)) e.currentTarget.classList.add('takes'); }, onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('takes'); }, onDrop: (e) => { e.currentTarget.classList.remove('takes'); if (takes(e)) moveTo(g, person, c.id); } };
    const voice = c.type === 'voice', people = voice ? inVoice(c.id) : [], on = state.channelId === c.id;
    const threads = c.type === 'text' ? g.channels.filter((t) => t.type === 'thread' && t.parentId === c.id && (on || state.channelId === t.id || unread(t))) : [];
    const locked = c.overwrites.some((o) => o.roleId === g.id && o.deny & P.VIEW);
    return html`<li key=${c.id} ...${bring}><div class=${`chan ${on ? 'on' : ''} ${unread(c) ? 'fresh' : ''} ${isMuted(c) ? 'muted' : ''}`} ...${drag(c)}>
      <button type="button" aria-current=${on} onClick=${() => { go(g.id, c.id); if (voice && c.perms & P.CONNECT) join(c.id); }} onContextMenu=${(e) => openMenu(e, channelItems(c, g))}>
        <${Icon} name=${{ voice: 'volume', thread: 'thread', forum: 'forum', watch: 'tv', calendar: 'calendar' }[c.type] ?? (locked ? 'lock' : 'hash')} size=${17} /><span>${c.name}</span></button>
      <${Badge} n=${c.mentions} />
      ${(c.perms & P.MANAGE_CHANNELS) !== 0 && html`<${IconButton} icon="gear" size=${15} label=${tr`Settings for ${c.name}`} onClick=${() => openModal(ChannelSettings, { id: c.id })} />`}</div>
      ${people.length > 0 && html`<ul class="in-voice">${people.map((v) => { const u = state.users.get(v.userId); return u && html`<li><button type="button" draggable=${mayMove(g, u.id)} onDragStart=${(e) => { person = u.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', nameIn(g, u)); }} onDragEnd=${() => { person = null; }} class=${call.speaking.has(u.id) ? 'speaking' : ''} onClick=${(e) => openProfile(e, u, g)} onContextMenu=${(e) => memberMenu(e, u, g)}>
        <${Avatar} user=${u} size=${22} /><span>${nameIn(g, u)}</span>${v.screen && html`<em>Live</em>`}${v.cam && html`<${Icon} name="cam" size=${14} />`}${(v.mute || v.silenced) && html`<${Icon} name="micoff" size=${14} />`}${isHushed(u.id) && html`<${Icon} name="volumeoff" size=${14} />`}${v.deaf && html`<${Icon} name="deaf" size=${14} />`}</button></li>`; })}</ul>`}
      ${threads.length > 0 && html`<ul class="threads">${threads.map(row)}</ul>`}</li>`;
  };
  const category = (cat) => {
    const shut = closed.includes(cat.id);
    return html`<li key=${cat.id} class="category"><div class="cat-head" ...${drag(cat)}>
        <button type="button" aria-expanded=${!shut} onClick=${() => setPrefs({ closed: shut ? closed.filter((x) => x !== cat.id) : [...closed, cat.id] })} onContextMenu=${(e) => openMenu(e, channelItems(cat, g))}><${Icon} name="down" size=${14} /><span>${cat.name}</span></button>
        ${canMove !== 0 && html`<${IconButton} icon="more" size=${16} label=${tr`Actions for ${cat.name}`} onClick=${(e) => openMenu(e, channelItems(cat, g))} /><${IconButton} icon="plus" size=${16} label=${tr`Create channel in ${cat.name}`} onClick=${() => openModal(ChannelDialog, { g, parentId: cat.id })} />`}</div>
        <ul>${inside(g, cat.id).filter((c) => !shut || (isPlace(c) && (state.channelId === c.id || unread(c) || inVoice(c.id).length))).map(row)}</ul></li>`;
  };
  return html`<ul class="channels">${inside(g, null).map((c) => (c.type === 'category' ? category(c) : row(c)))}</ul>
    ${canMove !== 0 && html`<button type="button" class="organise" onClick=${(e) => openMenu(e, organise(g))}><${Icon} name="plus" size=${15} /> Add to this list</button>`}`;
}

/* ---------- sidebar ---------- */

export function Sidebar() {
  const g = guild(), me = state.users.get(state.me.id), where = call.channelId && findChannel(call.channelId);
  const status = (s) => [tr(STATUS_LABEL[s]), () => attempt(api('PATCH', '/me', { status: s }))];
  return html`<div class="sidebar">
    <${Above} />
    ${g ? html`<button type="button" class="guild-name" onClick=${(e) => openMenu(e, guildItems(g))}><span><small title=${tr`Community on the server ${state.config.name}`}>Community on ${state.config.name}</small>${g.name}</span><${Icon} name="down" size=${18} /></button>` : level() === 3 ? html`<button type="button" class="guild-name" onClick=${(e) => openMenu(e, [[tr('Change name and logo'), () => openModal(StaffDialog, { open: 'General' }), { icon: 'edit' }], [tr('Server administration'), () => openModal(StaffDialog), { icon: 'shield' }]])}><span><small>Server</small>${state.config.name}</span><${Icon} name="down" size=${18} /></button>` : html`<div class="guild-name"><span><small>Server</small>${state.config.name}</span></div>`}
    ${!g && html`<button type="button" class="find-dm" onClick=${() => openModal(FindDm)}>Find or start a conversation</button>`}
    ${g && g.perms & P.INVITE ? html`<button type="button" class="btn invite-btn" onClick=${() => openModal(InviteDialog, { g })}><${Icon} name="adduser" size=${18} /> Invite people</button>` : null}
    <div class="scroll">${g ? html`<${GuildList} g=${g} />` : html`<${HomeList} />`}</div>
    ${where && html`<div class="in-call"><button type="button" onClick=${() => go(where.guildId, where.id)}><b>In call</b><span>${channelName(where)}</span></button><${IconButton} icon="music" label="Open the soundboard" onClick=${openSoundboard} /><${IconButton} icon="hangup" label="Leave call" danger onClick=${leave} /></div>`}
    <${WatchBar} />
    <div class="me"><button type="button" onClick=${(e) => openMenu(e, [status('online'), status('idle'), status('dnd'), status('invisible'), null, [tr('Change the look'), () => set({ styling: true, drawer: false }), { icon: 'palette' }], [tr('Soundboard'), openSoundboard, { icon: 'music' }], [tr('Settings'), () => openModal(UserSettings), { icon: 'gear' }], [tr('Manual'), () => openManual(), { icon: 'book' }]])}>
      <${Avatar} user=${{ ...me }} size=${34} status /><span><b>${state.me.displayName}</b><small>${state.me.customStatus || tr(STATUS_LABEL[state.me.chosenStatus])}</small></span></button>
      <${IconButton} icon=${call.mute ? 'micoff' : 'mic'} size=${18} danger=${call.mute} label=${call.mute ? tr('Unmute') : tr('Mute')} onClick=${toggleMute} />
      <${IconButton} icon=${call.deaf ? 'deaf' : 'ear'} size=${18} danger=${call.deaf} label=${call.deaf ? tr('Undeafen') : tr('Deafen')} onClick=${toggleDeaf} />
      <${IconButton} icon="gear" size=${18} label="Settings" onClick=${() => openModal(UserSettings)} /></div>
  </div>`;
}
