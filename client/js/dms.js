// Direct messages: the list, the buttons of unread conversations, finding someone, and who you are talking to.
import { tr } from './i18n.js';
import { api, attempt, channelName, go, inVoice, isMuted, markRead, others, prefs, relation, set, state, toggleMuted, unread } from './store.js';
import { Avatar, Dialog, Icon, IconButton, STATUS_LABEL, closeModal, confirm, html, openMenu, openModal, useState } from './ui.js';
import { NewDm } from './settings.js';
import { memberItems, message, openProfile } from './members.js';
import { Badge } from './sidebar.js';
import { emojiBySlug, mentionsIn } from './chat.js';
import { encode } from './md.js';
import { seal } from './crypto.js';

/** Writes to someone without opening the conversation. */
export async function quickMessage(userId, text) {
  const { id } = await api('POST', '/dms', { userIds: [userId] });
  for (let i = 0; !state.dms.has(id) && i < 50; i++) await new Promise((r) => setTimeout(r, 100)); // it arrives over the live connection
  const c = state.dms.get(id);
  if (!c) throw new Error(tr("Can't reach the server. Check your connection."));
  const body = encode(text, null, emojiBySlug).trim();
  await api('POST', `/channels/${id}/messages`, { sealed: await seal(c, 'message', { body }), attachments: [], mentions: mentionsIn(body) });
}
const latest = (c) => c.lastMessageId ?? c.id;
export const sortedDms = () => [...state.dms.values()].sort((a, b) => (latest(b) > latest(a) ? 1 : -1));
export const freshDms = () => sortedDms().filter((c) => c.mentions > 0 && !isMuted(c));
const partner = (c) => c.type === 'dm' && others(c)[0];

export const DmFace = ({ c, size, status }) => { const u = partner(c); return u ? html`<${Avatar} user=${u} size=${size} status=${status} />` : html`<span class="group-icon" style=${{ '--size': `${size}px` }}><${Icon} name="users" size=${Math.round(size / 2)} /></span>`; };

const close = (c) => (c.type === 'dm' ? attempt(api('DELETE', `/dms/${c.id}`)) : confirm({ title: tr('Leave group?'), text: tr('You need someone in it to add you back.'), action: tr('Leave'), onYes: () => attempt(api('DELETE', `/dms/${c.id}`)) }));
export function dmItems(c) {
  const u = partner(c), muted = prefs.muted.includes(c.id);
  return [
    unread(c) && [tr('Mark as read'), () => markRead(c, c.lastMessageId), { icon: 'check' }],
    [muted ? tr('Unmute conversation') : tr('Mute conversation'), () => toggleMuted(c.id), { icon: muted ? 'bell' : 'belloff' }],
    [u ? tr('Close conversation') : tr('Leave group'), () => close(c), { icon: u ? 'x' : 'exit', danger: !u }],
    ...(u ? [null, ...memberItems(u).filter((i) => i?.[0] !== tr('Message'))] : []),
  ];
}

export function HomeList() {
  const pending = state.relationships.filter((r) => r.type === 'incoming').length, dms = sortedDms();
  const about = (c) => { const u = partner(c); return u ? u.customStatus : c.recipients.length === 1 ? tr('1 member') : tr`${c.recipients.length} members`; };
  return html`<ul class="channels"><li><div class=${`chan ${!state.channelId ? 'on' : ''}`}><button type="button" onClick=${() => { go(null); set({ drawer: false }); }}><${Icon} name="users" size=${18} /><span>Friends</span></button><${Badge} n=${pending} /></div></li>
    <li class="category"><div class="cat-head"><span>Direct messages</span><${IconButton} icon="plus" size=${16} label="New message" onClick=${() => openModal(NewDm)} /></div><ul>
    ${dms.map((c) => html`<li key=${c.id}><div class=${`chan dm ${state.channelId === c.id ? 'on' : ''} ${unread(c) ? 'fresh' : ''} ${isMuted(c) ? 'muted' : ''}`}>
      <button type="button" aria-current=${state.channelId === c.id} onClick=${() => go(null, c.id)} onContextMenu=${(e) => openMenu(e, () => dmItems(c))}><${DmFace} c=${c} size=${32} status /><span>${channelName(c)}${about(c) && html`<small>${about(c)}</small>`}</span>${inVoice(c.id).length > 0 && html`<${Icon} name="phone" size=${14} />`}</button><${Badge} n=${c.mentions} />
      <${IconButton} icon="x" size=${15} label=${c.type === 'dm' ? tr('Close conversation') : tr('Leave group')} onClick=${() => close(c)} /></div></li>`)}
    ${!dms.length && html`<li class="muted pad">Conversations you start show up here.</li>`}</ul></li></ul>`;
}

/** Everyone that this person may write to: conversations first, then friends, then people from the same communities. */
export function FindDm() {
  const [q, setQ] = useState(''), open = sortedDms(), known = new Set(open.map((c) => partner(c)?.id));
  const people = [...state.relationships.filter((r) => r.type === 'friend').map((r) => r.user), ...[...state.guilds.values()].flatMap((g) => g.members.map((m) => m.user))]
    .filter((u) => u.id !== state.me.id && relation(u.id) !== 'blocked' && !known.has(u.id) && known.add(u.id)).map((u) => state.users.get(u.id) ?? u);
  const wanted = q.trim().toLowerCase().replace(/^@/, ''), fits = (...names) => names.join(' ').toLowerCase().includes(wanted);
  const found = [...open.filter((c) => fits(channelName(c), ...others(c).map((u) => u.username))).map((c) => ({ key: c.id, face: html`<${DmFace} c=${c} size=${32} status />`, name: channelName(c), about: partner(c) && `@${partner(c).username}`, go: () => { closeModal(); go(null, c.id); } })),
    ...people.filter((u) => fits(u.displayName, u.username)).map((u) => ({ key: u.id, face: html`<${Avatar} user=${u} size=${32} status />`, name: u.displayName, about: `@${u.username}`, go: () => message(u.id) }))].slice(0, 50);
  return html`<${Dialog} title="Find or start a conversation"><form onSubmit=${(e) => { e.preventDefault(); found[0]?.go(); }}><input type="search" aria-label="Name" placeholder="Who do you want to talk to?" autocomplete="off" autofocus value=${q} onInput=${(e) => setQ(e.target.value)} /></form>
    <ul class="found">${found.map((f) => html`<li key=${f.key}><button type="button" class="person" onClick=${f.go}>${f.face}<span><b>${f.name}</b>${f.about && html`<small>${f.about}</small>`}</span></button></li>`)}</ul>
    ${!found.length && html`<p class="muted">Nobody found. You can write to friends and to people in your communities.</p>`}<//>`;
}

/** Beside a conversation with one person: who they are. */
export function DmPanel({ c }) {
  const u = partner(c);
  if (!u) return null;
  const shared = [...state.guilds.values()].filter((g) => g.memberMap.has(u.id));
  return html`<aside class="side members dm-side" aria-label="Profile"><${Avatar} user=${u} size=${96} status /><h2>${u.displayName}</h2><p class="muted">@${u.username}</p><p>${u.customStatus || tr(STATUS_LABEL[u.status])}</p>
    ${u.bio && html`<h3>About</h3><p class="prewrap">${u.bio}</p>`}
    ${shared.length > 0 && html`<h3>Communities you share</h3><ul>${shared.map((g) => html`<li key=${g.id}><button type="button" class="person" onClick=${() => go(g.id)}><span>${g.name}</span></button></li>`)}</ul>`}
    <button type="button" class="btn quiet" onClick=${(e) => openProfile(e, u)}>Show full profile</button></aside>`;
}
