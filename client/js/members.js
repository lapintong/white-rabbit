// Member list, profile cards and moderation.
import { tr } from './i18n.js';
import { api, attempt, colorIn, guild, go, memberOf, nameIn, prefs, relation, setPrefs, state, toast, togglePeople, update } from './store.js';
import { Avatar, Dialog, Field, Form, Icon, IconButton, closeModal, confirm, copy, html, openMenu, openModal, STATUS_LABEL, useEffect, useState, when } from './ui.js';
import { applyOutput, call } from './voice.js';
import { P } from './perms.js';
import { BanPerson, LEVEL, RANK, level } from './staff.js';
import { DmPanel } from './dms.js';
import { UserSettings } from './settings.js';
import { acceptKeys, markVerified, safetyCode } from './crypto.js';

export async function message(userId) {
  const r = await attempt(api('POST', '/dms', { userIds: [userId] }));
  if (r) { state.modals = []; go(null, r.id); }
}
const roleTop = (g, m) => (g.ownerId === m.user.id ? Infinity : Math.max(0, ...g.roles.filter((r) => m.roles.includes(r.id)).map((r) => r.position)));
/** A rank on the whole server counts above every role. */
const topOf = (g, m) => Math.max(roleTop(g, m), LEVEL[state.users.get(m.user.id)?.rank ?? ''] * 1e6);

function NickDialog({ g, m }) {
  return html`<${Dialog} title="Change nickname"><${Form} action="Save" onSubmit=${async (f) => { await api('PATCH', `/guilds/${g.id}/members/${m.user.id}`, { nick: f.get('nick') }); closeModal(); }}>
    <${Field} label=${tr`Nickname in ${g.name}`} name="nick" maxlength="32" defaultValue=${m.nick ?? ''} placeholder=${m.user.displayName} autofocus /><//><//>`;
}
function TimeoutDialog({ g, m }) {
  return html`<${Dialog} title=${tr`Time out ${nameIn(g, m.user)}`}><p>They can read but not post, react or join voice until it ends.</p>
    <${Form} danger action="Time out" onSubmit=${async (f) => { await api('PATCH', `/guilds/${g.id}/members/${m.user.id}`, { timeoutMinutes: Number(f.get('min')) }); closeModal(); }}>
    <${Field} label="For"><select name="min">${[[5, tr('5 minutes')], [60, tr('1 hour')], [1440, tr('1 day')], [10080, tr('1 week')], [40320, tr('4 weeks')]].map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select><//><//><//>`;
}
function BanDialog({ g, m }) {
  return html`<${Dialog} title=${tr`Ban ${nameIn(g, m.user)}`}><p>They will be removed and can't rejoin with an invite.</p>
    <${Form} danger action="Ban" onSubmit=${async (f) => { await api('PUT', `/guilds/${g.id}/bans/${m.user.id}`, { reason: f.get('reason') }); closeModal(); }}>
    <${Field} label="Reason (optional)" name="reason" maxlength="300" autofocus /><//><//>`;
}

export function memberItems(user, g) {
  const m = memberOf(g, user.id), me = memberOf(g, state.me.id), self = user.id === state.me.id, rel = relation(user.id);
  const above = m && me && topOf(g, me) > topOf(g, m), can = (p) => g && (g.perms & p) === p;
  const relate = (method, type) => () => attempt(api(method, `/relationships/${user.id}`, type && { type }));
  return [
    [tr('Profile'), () => openModal(Profile, { user, g }), { icon: 'user' }],
    !self && [tr('Message'), () => message(user.id), { icon: 'chat' }],
    !self && (!rel || rel === 'incoming') && [rel ? tr('Accept friend request') : tr('Add friend'), async () => { await api('PUT', `/relationships/${user.id}`, { type: 'friend' }).then(() => !rel && toast(tr('Friend request sent'))).catch((e) => toast(e.message, true)); }, { icon: 'adduser' }],
    !self && [tr('Verify security keys'), () => openModal(VerifyDialog, { user }), { icon: 'shield' }],
    [tr('Copy username'), () => copy(user.username), { icon: 'copy' }],
    m && (self || (above && can(P.MANAGE_ROLES))) && [tr('Change nickname'), () => openModal(NickDialog, { g, m }), { icon: 'edit' }],
    !self && null,
    !self && rel === 'friend' && [tr('Remove friend'), relate('DELETE'), { danger: true }],
    !self && (rel === 'blocked' ? [tr('Unblock'), relate('DELETE')] : [tr('Block'), relate('PUT', 'blocked'), { danger: true }]),
    above && !self && can(P.TIMEOUT) && (m.timeoutUntil > Date.now()
      ? [tr('End timeout'), () => attempt(api('PATCH', `/guilds/${g.id}/members/${user.id}`, { timeoutMinutes: 0 })), { icon: 'clock' }]
      : [tr('Time out'), () => openModal(TimeoutDialog, { g, m }), { icon: 'clock', danger: true }]),
    above && !self && can(P.KICK) && [tr('Kick'), () => confirm({ title: tr`Kick ${nameIn(g, user)}?`, text: tr('They can come back with a new invite.'), action: tr('Kick'), onYes: () => attempt(api('DELETE', `/guilds/${g.id}/members/${user.id}`)) }), { icon: 'exit', danger: true }],
    above && !self && can(P.BAN) && [tr('Ban'), () => openModal(BanDialog, { g, m }), { icon: 'shield', danger: true }],
    !self && level() > LEVEL[state.users.get(user.id)?.rank ?? ''] && [tr`Ban from ${state.config.name}`, () => openModal(BanPerson, { user }), { icon: 'shield', danger: true }],
  ];
}
function VerifyDialog({ user }) {
  const [info, setInfo] = useState(undefined), load = () => attempt(safetyCode(user.id)).then((r) => setInfo(r ?? null));
  useEffect(() => { load(); }, []);
  return html`<${Dialog} title=${tr`Verify ${user.displayName}`}>${info === undefined ? html`<p>Loading…</p>` : !info ? html`<p>They haven't finished setting up encryption yet.</p>` : html`
    ${info.changed && html`<p class="error">Their security keys changed since you last saw them. Compare the code before you accept.</p>`}
    <p>Compare this code with the one on their screen, in person or on a call where you recognize them. If it matches, nobody is in between.</p>
    <p class="safety">${info.code.map((x) => html`<span>${x}</span>`)}</p>
    <footer>${info.changed && html`<button type="button" class="btn quiet" onClick=${async () => { await acceptKeys(user.id); load(); }}>Accept without comparing</button>`}
      ${info.verified && !info.changed ? html`<p>You verified them.</p>` : html`<button type="button" class="btn" onClick=${async () => { await attempt(markVerified(user.id)); load(); }}>The codes match</button>`}</footer>`}<//>`;
}
export const memberMenu = (e, user, g) => openMenu(e, memberItems(user, g));
export const openProfile = (e, user, g) => { e?.stopPropagation(); openModal(Profile, { user, g }); };

function Profile({ user, g }) {
  g = g && state.guilds.get(g.id);
  const u = state.users.get(user.id) ?? user, m = memberOf(g, u.id), me = memberOf(g, state.me.id), self = u.id === state.me.id;
  const rank = tr(RANK[u.rank || '']), roles = m ? g.roles.filter((r) => r.id !== g.id && m.roles.includes(r.id)) : [];
  const mine = me ? roleTop(g, me) : 0, canRoles = m && (g.perms & P.MANAGE_ROLES);
  const give = (id) => attempt(api('PATCH', `/guilds/${g.id}/members/${u.id}`, { roles: m.roles.includes(id) ? m.roles.filter((r) => r !== id) : [...m.roles, id] }));
  const addable = canRoles ? g.roles.filter((r) => r.id !== g.id && r.position < mine && !m.roles.includes(r.id)) : [];
  const mutual = [...state.guilds.values()].filter((x) => x.memberMap.has(u.id));
  const here = call.channelId && state.voice.get(u.id)?.channelId === call.channelId;
  return html`<${Dialog} title=${u.displayName}>
    <div class="profile">
      <div class="profile-top"><${Avatar} user=${u} size=${84} status />
        <div><strong>${nameIn(g, u)}</strong><span class="muted">@${u.username}${u.rank && ` · ${rank}`}</span><span>${u.customStatus || tr(STATUS_LABEL[u.status])}</span></div></div>
      ${u.bio && html`<section><h3>About</h3><p class="prewrap">${u.bio}</p></section>`}
      ${m && (roles.length > 0 || addable.length > 0) && html`<section><h3>Roles</h3><div class="chips">
        ${roles.map((r) => html`<span class="chip"><i style=${{ background: r.color || 'var(--faint)' }}></i>${r.name}
          ${canRoles && r.position < mine && html`<button type="button" aria-label=${tr`Remove ${r.name}`} onClick=${() => give(r.id)}><${Icon} name="x" size=${12} /></button>`}</span>`)}
        ${addable.length > 0 && html`<select class="chip" aria-label="Add a role" value="" onChange=${(e) => { give(e.target.value); e.target.value = ''; }}><option value="">+ Add role</option>${addable.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select>`}
      </div></section>`}
      ${m && html`<section><h3>Joined</h3><p>${when(m.joined)}${m.timeoutUntil > Date.now() ? tr` · timed out until ${when(m.timeoutUntil)}` : ''}</p></section>`}
      ${!self && mutual.length > 0 && html`<section><h3>Communities you share</h3><p>${mutual.map((x) => x.name).join(', ')}</p></section>`}
      ${here && !self && html`<section><h3>Volume for you</h3><input type="range" min="0" max="1" step="0.05" value=${prefs.volumes[u.id] ?? 1} aria-label="Volume"
        onInput=${(e) => { setPrefs({ volumes: { ...prefs.volumes, [u.id]: Number(e.target.value) } }); applyOutput(); }} /></section>`}
      ${!self && html`<footer><button type="button" class="btn quiet" onClick=${(e) => memberMenuInDialog(e, u, g)}>More</button><button type="button" class="btn" onClick=${() => message(u.id)}>Message</button></footer>`}
      ${self && html`<footer><button type="button" class="btn" onClick=${() => { closeModal(); openModal(UserSettings); }}>Edit profile</button></footer>`}
    </div><//>`;
}
// Menus sit under open dialogs, so the profile closes before its menu shows.
function memberMenuInDialog(e, u, g) {
  const { left: x, top: y } = e.currentTarget.getBoundingClientRect();
  closeModal();
  setTimeout(() => { state.menu = { x, y, items: memberItems(u, g).slice(1).filter((i) => i === null || i) }; update(); });
}

/* ---------- the column on the right ---------- */

const people = new Intl.Collator();
/** Everyone in the community, or in all of the person's communities on the friends page: the pseudonym and the rank, nothing else. */
export function MemberList() {
  const g = guild(), c = state.dms.get(state.channelId), rank = (u) => LEVEL[u.rank ?? ''];
  const row = (u) => html`<li key=${u.id}><button type="button" class=${`person ${u.status === 'offline' ? 'off' : 'here'}`} onClick=${(e) => openProfile(e, u, g)} onContextMenu=${(e) => memberMenu(e, u, g)}>
    <${Avatar} user=${u} size=${32} status /><span><b style=${{ color: colorIn(g, u.id) }}>${nameIn(g, u)}</b><small class=${`rank ${u.rank ?? ''}`}>${tr(RANK[u.rank ?? ''])}</small></span></button></li>`;
  const section = (name, users) => {
    const sorted = users.sort((a, b) => rank(b) - rank(a) || people.compare(nameIn(g, a), nameIn(g, b)));
    return users.length > 0 && html`<h3>${name} · ${users.length}</h3><ul>${sorted.slice(0, 300).map(row)}</ul>`;
  };
  const isHere = (u) => u.status !== 'offline', user = (u) => state.users.get(u.id) ?? u;
  if (c?.type === 'dm') return html`<${DmPanel} c=${c} />`;
  if (!g) {
    const all = c ? c.recipients : [...new Map([...state.guilds.values()].flatMap((x) => x.members.map((m) => [m.user.id, m.user]))).values()], known = all.map(user);
    return html`<aside class="side members" aria-label="Members">${section(tr('Online'), known.filter(isHere))}${section(tr('Offline'), known.filter((u) => !isHere(u)))}</aside>`;
  }
  const online = new Map([['', []]]), offline = [];
  for (const m of g.members) {
    const u = user(m.user);
    if (!isHere(u)) { offline.push(u); continue; }
    const r = g.roles.find((x) => x.hoist && m.roles.includes(x.id))?.id ?? '';
    online.has(r) ? online.get(r).push(u) : online.set(r, [u]);
  }
  return html`<aside class="side members" aria-label="Members">
    ${g.roles.filter((r) => online.has(r.id)).map((r) => section(r.name, online.get(r.id)))}
    ${section(tr('Online'), online.get(''))}
    ${section(tr('Offline'), offline)}
  </aside>`;
}
const listed = () => state.panel === 'members' && !state.search;
export const MembersButton = ({ dm }) => html`<${IconButton} icon=${dm ? 'user' : 'users'} label=${dm ? tr('Profile') : tr('Members')} on=${listed()} onClick=${togglePeople} />`;
export const SideMembers = () => listed() && html`<${MemberList} />`;
