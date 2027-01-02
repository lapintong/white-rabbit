// Member list, profile cards and moderation.
import { tr } from './i18n.js';
import { api, attempt, colorIn, guild, go, memberOf, nameIn, prefs, relation, set, setPrefs, silencedUntil, state, toast, togglePeople, update } from './store.js';
import { Avatar, Dialog, Field, Form, Icon, IconButton, Toggle, KindHead, Scope, closeModal, confirm, copy, html, openMenu, openModal, percent, shownPeople, STATUS_LABEL, untilWhen, useEffect, useRef, useState, when } from './ui.js';
import { applyOutput, call, isHushed, join, toggleHush } from './voice.js';
import { P, PERM_GROUPS, permsOf, standingOf } from './perms.js';
import { BanPerson, LEVEL, RANK, RANK_MEANS, level, rankItems } from './staff.js';
import { CopiedRoles, copiedIn } from './communities.js';
import { DmPanel, quickMessage } from './dms.js';
import { report } from './chat.js';
import { UserSettings, knows } from './settings.js';
import { acceptKeys, markVerified, safetyCode } from './crypto.js';

export async function message(userId) {
  const r = await attempt(api('POST', '/dms', { userIds: [userId] }));
  if (r) { state.modals = []; go(null, r.id); }
}
const roleTop = (g, m) => (g.ownerId === m.user.id ? Infinity : m.visiting ? 1e8 : Math.max(0, ...g.roles.filter((r) => m.roles.includes(r.id)).map((r) => r.position)));
/** Until 1.0 a rank on the server counted above every role. */
const topOf = (g, m) => (state.info?.api >= 7 ? roleTop(g, m) : Math.max(roleTop(g, m), LEVEL[state.users.get(m.user.id)?.rank ?? ''] * 1e6));
const STANDING = ['Member', 'Moderator', 'Admin', 'Owner'];
/** What someone is in a community, from its own roles. Only the SuperAdmin is named everywhere, so that nobody overlooks who runs the server. */
export function standingIn(g, u) {
  const rank = state.users.get(u.id)?.rank ?? u.rank ?? '', m = memberOf(g, u.id);
  if (!m || rank === 'superadmin' || !(state.info?.api >= 7)) return { level: LEVEL[rank] + (rank === 'superadmin'), cls: rank, label: tr(RANK[rank]) };
  const n = standingOf(g, m);
  return { level: n, cls: ['', 'moderator', 'admin', 'owner'][n], label: tr(STANDING[n]) };
}

function NickDialog({ g, m }) {
  return html`<${Dialog} title="Change nickname"><${Form} action="Save" onSubmit=${async (f) => { await api('PATCH', `/guilds/${g.id}/members/${m.user.id}`, { nick: f.get('nick') }); closeModal(); }}>
    <${Field} label=${tr`Nickname in ${g.name}`} name="nick" maxlength="32" defaultValue=${m.nick ?? ''} placeholder=${m.user.displayName} autofocus /><//><//>`;
}
function TimeoutDialog({ g, m }) {
  return html`<${Dialog} title=${tr`Time out ${nameIn(g, m.user)}`}><p>They can read but not post, react or join voice until it ends.</p>
    <${Form} danger action="Time out" onSubmit=${async (f) => { await api('PATCH', `/guilds/${g.id}/members/${m.user.id}`, { timeoutMinutes: Number(f.get('min')) }); closeModal(); }}>
    <${Field} label="For"><select name="min">${[[5, tr('5 minutes')], [60, tr('1 hour')], [1440, tr('1 day')], [10080, tr('1 week')], [40320, tr('4 weeks')]].map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select><//><//><//>`;
}
/** Voice and written messages are separate choices. The person sees that they are silenced, and it is in the audit log. */
function SilenceDialog({ g: { id }, m: { user } }) {
  const g = state.guilds.get(id), m = memberOf(g, user.id) ?? { user }; // as it is now, also when it changed while this was open
  const now = (what) => silencedUntil(m, what), kinds = [['voice', 'noVoice', tr('Voice'), tr('Nobody hears them in the voice channels here.')], ['text', 'noText', tr('Written messages'), tr('They can read, but not write, react or send files here.')]];
  const [on, setOn] = useState(() => (now('noVoice') || now('noText') ? { voice: !!now('noVoice'), text: !!now('noText') } : { voice: true, text: true }));
  const save = async (f) => {
    const minutes = Number(f.get('min')), silence = {};
    for (const [what, field] of kinds) if (on[what] || now(field)) silence[what] = on[what] ? (now(field) && minutes === 0 ? undefined : minutes || -1) : 0;
    await api('PATCH', `/guilds/${g.id}/members/${m.user.id}`, { silence });
    closeModal();
  };
  const active = now('noVoice') || now('noText');
  return html`<${Dialog} title=${tr`Silence ${nameIn(g, m.user)}`}><${Form} danger action="Save" onSubmit=${save}>
    ${kinds.map(([what, field, label, hint]) => html`<label class="toggle" key=${what}><span>${label}<small>${hint}${now(field) ? ` ${tr`Silenced ${untilWhen(now(field))}.`}` : ''}</small></span><input type="checkbox" role="switch" checked=${on[what]} onChange=${(e) => setOn({ ...on, [what]: e.target.checked })} /></label>`)}
    <${Field} label="For"><select name="min">${[active && [0, tr('As it is now')], [-1, tr('Until someone lifts it')], [10, tr('10 minutes')], [60, tr('1 hour')], [1440, tr('1 day')], [10080, tr('1 week')]].filter(Boolean).map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select><//>
    <p class="muted">It covers this community and not direct messages. They see that they are silenced, and leaving and coming back doesn't lift it.</p><//><//>`;
}
function BanDialog({ g, m }) {
  return html`<${Dialog} title=${tr`Ban ${nameIn(g, m.user)}`}><p>They will be removed and can't rejoin with an invite.</p>
    <${Form} danger action="Ban" onSubmit=${async (f) => { await api('PUT', `/guilds/${g.id}/bans/${m.user.id}`, { reason: f.get('reason') }); closeModal(); }}>
    <${Field} label="Reason (optional)" name="reason" maxlength="300" autofocus /><//><//>`;
}

/** How loud this person is for you. It stays on this device, and they are not told. */
function VolumePiece({ id, name }) {
  const v = prefs.volumes[id] ?? 1, off = isHushed(id);
  return html`<label><span>${off ? tr('Volume (muted for you)') : tr('Volume for you')}<b>${percent(v)}</b></span><input type="range" min="0" max="1" step="0.05" value=${v} aria-label=${tr`Volume of ${name}`} aria-valuetext=${percent(v)}
    onInput=${(e) => { setPrefs({ volumes: { ...prefs.volumes, [id]: Number(e.target.value) } }); applyOutput(); }} /></label>`;
}
/** A direct message without leaving the page. It is sealed like any other. */
function WritePiece({ id, name }) {
  const ref = useRef(), [busy, setBusy] = useState(false);
  const send = async (e) => {
    e.preventDefault();
    const text = ref.current.value.trim();
    if (!text || busy) return;
    setBusy(true);
    try { await quickMessage(id, text); toast(tr`Sent to ${name}`); set({ menu: null }); } catch (x) { report(x); setBusy(false); }
  };
  return html`<form class="menu-write" onSubmit=${send}><input ref=${ref} type="text" maxlength="4000" autocomplete="off" disabled=${busy} placeholder=${tr`Message @${name}`} aria-label=${tr`Message @${name}`} /><button class="icon-btn" disabled=${busy} title=${tr('Send')} aria-label=${tr('Send')}><${Icon} name="send" size=${16} /></button></form>`;
}
/** Whether this person may move another one between the voice channels here. The server checks it again, and whether both may enter. */
export function mayMove(g, userId) {
  const m = memberOf(g, userId), me = memberOf(g, state.me.id), v = state.voice.get(userId);
  if (!m || !me || !(state.info?.api >= 8) || !g.channels.some((c) => c.id === v?.channelId && c.type === 'voice')) return false;
  if (userId === state.me.id) return v.channelId === call.channelId;
  return state.users.get(userId)?.rank === 'superadmin' ? !!g.mayMove?.includes(userId) : !!(g.perms & P.MOVE) && roleTop(g, me) >= roleTop(g, m);
}
export const moveTo = (g, userId, channelId) => (userId === state.me.id ? join(channelId) : state.voice.get(userId)?.channelId !== channelId && attempt(api('POST', `/guilds/${g.id}/move`, { userId, channelId })));
const placesToGo = (g, userId) => g.channels.filter((c) => c.type === 'voice' && c.perms & P.CONNECT && c.id !== state.voice.get(userId)?.channelId);
/** Only for the SuperAdmin, in their own profile: who may move them in this community. Off at first. */
function Movers({ g }) {
  const on = !!g.movers, { roles = [], users = [] } = g.movers ?? {}, save = (next) => attempt(api('PUT', `/guilds/${g.id}/movers`, next)), flip = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const rest = g.members.filter((m) => m.user.id !== state.me.id && !users.includes(m.user.id));
  return html`<${Toggle} label="Others may move me between voice channels" hint="Only the roles and people you choose here, and only in this community." checked=${on} onChange=${(v) => save(v ? { roles: [], users: [] } : { on: false })} />
    ${on && html`<div class="chips">${g.roles.filter((r) => r.id !== g.id).map((r) => html`<button type="button" key=${r.id} class=${`chip ${roles.includes(r.id) ? 'chosen' : ''}`} aria-pressed=${roles.includes(r.id)} onClick=${() => save({ roles: flip(roles, r.id), users })}><i style=${{ background: r.color || 'var(--faint)' }}></i>${r.name}</button>`)}
      ${users.map((id) => memberOf(g, id)).filter(Boolean).map((m) => html`<span class="chip chosen" key=${m.user.id}>${nameIn(g, m.user)}<button type="button" aria-label=${tr`Remove ${nameIn(g, m.user)}`} onClick=${() => save({ roles, users: flip(users, m.user.id) })}><${Icon} name="x" size=${12} /></button></span>`)}
      ${rest.length > 0 && html`<select class="chip" aria-label="Add a person" value="" onChange=${(e) => { save({ roles, users: flip(users, e.target.value) }); e.target.value = ''; }}><option value="">${tr('+ Add a person')}</option>${rest.map((m) => html`<option value=${m.user.id}>${nameIn(g, m.user)}</option>`)}</select>`}</div>`}`;
}
const GroupName = ({ text }) => html`<span class="menu-name">${text}</span>`;
/** The roles below one's own, with a tick on those that the person has. */
function roleItems(g, m, top) {
  const url = `/guilds/${g.id}/members/${m.user.id}`, list = g.roles.filter((r) => r.id !== g.id && (r.position < top || m.roles.includes(r.id)));
  return list.map((r) => { const on = m.roles.includes(r.id), fixed = r.position >= top; return [html`<i class="swatch" style=${{ background: r.color || 'var(--faint)' }}></i>${r.name}`, () => attempt(api('PATCH', url, { roles: on ? m.roles.filter((x) => x !== r.id) : [...m.roles, r.id] })),
    { check: on, keep: true, disabled: fixed, title: fixed ? tr('This role is not below yours.') : undefined, side: copiedIn(g).includes(r.id) && tr('copied from the server') }]; });
}
/** Server role and community roles in one list, each under its own name and with a line between them. */
function bothRoles(g, user, community) {
  const u = state.users.get(user.id) ?? user, now = g && state.guilds.get(g.id), me = now && memberOf(now, state.me.id), m = memberOf(now, user.id);
  const own = community && m && me, top = own ? roleTop(now, me) : 0, copied = own && copiedIn(now).some((id) => now.roles.some((r) => r.id === id && r.position < top));
  return [
    { Piece: KindHead, key: 'server', server: true, title: tr('Server role'), name: state.config.name }, ...rankItems(u),
    ...(own ? [null, { Piece: KindHead, key: 'community', title: tr('Community roles'), name: now.name }, ...roleItems(now, m, top), copied && [tr('Merge or remove the copied role…'), () => openModal(CopiedRoles, { id: now.id }), { icon: 'edit' }]] : []),
  ];
}
/** Permissions for this person alone. It shows which role gives each of the others, and those only the roles can take away. */
function PermissionsDialog({ id, userId }) {
  const g = state.guilds.get(id), m = memberOf(g, userId), gone = !m, [own, setOwn] = useState(m?.allow ?? 0);
  useEffect(() => { if (gone) closeModal(); }, [gone]);
  if (gone) return null;
  const name = nameIn(g, m.user), roles = g.roles.filter((r) => r.id === g.id || m.roles.includes(r.id)), owner = g.ownerId === userId;
  const row = ([key, label]) => {
    const bit = P[key], from = roles.find((r) => r.perms & (bit | P.ADMIN)), given = owner || !!from, lacking = !(g.perms & bit), on = given || !!(own & bit);
    const source = owner ? tr('as the owner') : from ? (from.id === g.id ? tr('from everyone’s role') : tr`from the role ${from.name}`) : on ? tr`given to ${name} alone` : '';
    return html`<label class="perm" key=${key} title=${given ? tr('One of their roles allows this.') : lacking ? tr("You don't have this permission yourself.") : undefined}><span>${tr(label)}</span>
      ${source && html`<small class="from"><i style=${{ background: from ? from.color || 'var(--faint)' : 'var(--accent)' }}></i>${source}</small>`}
      <input type="checkbox" role="switch" checked=${on} disabled=${given || lacking} onChange=${() => setOwn(own ^ bit)} /></label>`;
  };
  const u = state.users.get(userId) ?? m.user, rank = u.rank ?? '', ranks = rankItems(u);
  return html`<${Dialog} title=${tr`Permissions of ${name}`} wide>
    <section class="block of-server"><${KindHead} server title=${tr('Server permissions')} name=${state.config.name} />
      <p><b>${tr(RANK[rank])}</b>${ranks.length > 1 && html` <button type="button" class="link" aria-haspopup="menu" onClick=${(e) => openMenu(e, () => rankItems(state.users.get(userId) ?? m.user))}>Change</button>`}</p>
      <ul class="points">${RANK_MEANS[rank].map((x) => html`<li key=${x}>${tr(x)}</li>`)}</ul><p><small class="muted">The server role decides these. They can't be switched one by one.</small></p></section>
    <hr class="between" /><${KindHead} title=${tr('Community permissions')} name=${g.name} />
    <${Form} action="Save" quiet=${html`<button type="button" class="btn quiet" onClick=${closeModal}>Cancel</button>`} onSubmit=${async () => { if (own !== (m.allow ?? 0)) await api('PATCH', `/guilds/${g.id}/members/${userId}`, { allow: own }); closeModal(); }}>
      ${PERM_GROUPS.map(([group, list]) => html`<h3>${tr(group)}</h3><div class="perm-box">${list.filter(([k]) => knows(k)).map(row)}</div>`)}<//><//>`;
}
/** Whether a direct message would be accepted: from friends and from people in the same community. */
const reachable = (id) => relation(id) === 'friend' || [...state.guilds.values()].some((g) => g.memberMap.has(id));

export function memberItems(user, { id: guildId } = {}) {
  const g = state.guilds.get(guildId), m = memberOf(g, user.id), me = memberOf(g, state.me.id), self = user.id === state.me.id, rel = relation(user.id), name = nameIn(g, user), u = state.users.get(user.id) ?? user;
  const above = m && me && topOf(g, me) > topOf(g, m), can = (p) => g && (g.perms & p) === p, over = above && !self, assigns = m && can(P.MANAGE_ROLES);
  const relate = (method, type) => () => attempt(api(method, `/relationships/${user.id}`, type && { type }));
  const moderation = [
    over && can(P.TIMEOUT) && (m.timeoutUntil > Date.now()
      ? [tr('End timeout'), () => attempt(api('PATCH', `/guilds/${g.id}/members/${user.id}`, { timeoutMinutes: 0 })), { icon: 'clock' }]
      : [tr('Time out'), () => openModal(TimeoutDialog, { g, m }), { icon: 'clock', danger: true }]),
    over && can(P.TIMEOUT) && state.info?.api >= 6 && [silencedUntil(m, 'noVoice') || silencedUntil(m, 'noText') ? tr('Change the silence…') : tr('Silence…'), () => openModal(SilenceDialog, { g, m }), { icon: 'micoff', danger: true }],
    over && can(P.KICK) && [tr('Kick'), () => confirm({ title: tr`Kick ${name}?`, text: tr('They can come back with a new invite.'), action: tr('Kick'), onYes: () => attempt(api('DELETE', `/guilds/${g.id}/members/${user.id}`)) }), { icon: 'exit', danger: true }],
    over && can(P.BAN) && [tr('Ban'), () => openModal(BanDialog, { g, m }), { icon: 'shield', danger: true }],
  ].filter(Boolean);
  const ranks = !self && u.standing !== 'deleted' && level() >= 2 && LEVEL[u.rank ?? ''] < level();
  const moves = g && mayMove(g, user.id) && placesToGo(g, user.id).length > 0;
  // Visitors can't give themselves roles: one of them could open a private channel.
  const mayAssign = assigns && !(self && me.visiting), top = me ? roleTop(g, me) : 0, roles = mayAssign && g.roles.some((r) => r.id !== g.id && r.position < top);
  return [
    [tr('Profile'), () => openModal(Profile, { user, g }), { icon: 'user' }],
    !self && [tr('Message'), () => message(user.id), { icon: 'chat' }],
    !self && (!rel || rel === 'incoming') && [rel ? tr('Accept friend request') : tr('Add friend'), async () => { await api('PUT', `/relationships/${user.id}`, { type: 'friend' }).then(() => !rel && toast(tr('Friend request sent'))).catch((e) => toast(e.message, true)); }, { icon: 'adduser' }],
    !self && [tr('Verify security keys'), () => openModal(VerifyDialog, { user }), { icon: 'shield' }],
    [tr('Copy username'), () => copy(user.username), { icon: 'copy' }],
    m && (self || (above && can(P.MANAGE_ROLES))) && [tr('Change nickname'), () => openModal(NickDialog, { g, m }), { icon: 'edit' }],
    !self && null,
    !self && { Piece: VolumePiece, key: 'volume', id: user.id, name },
    !self && [isHushed(user.id) ? tr('Hear them again') : tr('Mute for me'), () => { toggleHush(user.id); toast(isHushed(user.id) ? tr`You no longer hear ${name}. They are not told.` : tr`You hear ${name} again.`); }, { icon: isHushed(user.id) ? 'volume' : 'volumeoff' }],
    null,
    (roles || (m && ranks) || (over && can(P.MANAGE_ROLES)) || moderation.length > 0 || moves) && { Piece: GroupName, key: 'in', text: tr`In ${g?.name}` },
    moves && [tr('Move to'), () => placesToGo(g, user.id).map((c) => [c.name, () => moveTo(g, user.id, c.id), { icon: 'volume' }]), { sub: true, icon: 'move' }],
    (roles || ranks) && [tr('Roles'), () => bothRoles(g, u, roles), { sub: true, icon: 'crown' }],
    over && can(P.MANAGE_ROLES) && state.info?.api >= 7 && [tr('Permissions…'), () => openModal(PermissionsDialog, { id: g.id, userId: user.id }), { icon: 'sliders' }],
    moderation.length > 0 && [tr('Moderation'), () => moderation, { sub: true, icon: 'shield', danger: true }],
    null,
    !self && rel === 'friend' && [tr('Remove friend'), relate('DELETE'), { danger: true }],
    !self && (rel === 'blocked' ? [tr('Unblock'), relate('DELETE')] : [tr('Block'), relate('PUT', 'blocked'), { danger: true }]),
    !self && rel !== 'blocked' && reachable(user.id) && { Piece: WritePiece, key: 'write', id: user.id, name },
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
export const memberMenu = (e, user, g) => openMenu(e, () => memberItems(user, g));
/** Wherever someone's name or picture stands, a right click on it opens their menu. */
addEventListener('contextmenu', (e) => {
  const id = e.target.closest?.('[data-user]')?.dataset.user, user = id && (state.users.get(id) ?? shownPeople.get(id));
  if (user && state.phase === 'ready' && user.username) memberMenu(e, user, guild());
});
export const openProfile = (e, user, g) => { e?.stopPropagation(); openModal(Profile, { user, g }); };

function Profile({ user, g }) {
  g = g && state.guilds.get(g.id);
  const u = state.users.get(user.id) ?? user, m = memberOf(g, u.id), me = memberOf(g, state.me.id), self = u.id === state.me.id;
  const mine = me ? roleTop(g, me) : 0, stands = standingIn(g, u), stance = m && stands.cls !== 'superadmin' ? stands.label : '', roles = m ? g.roles.filter((r) => r.id !== g.id && m.roles.includes(r.id)) : [];
  const mayBan = !self && level() > LEVEL[u.rank ?? ''];
  const canRoles = m && (g.perms & P.MANAGE_ROLES) && !(self && me.visiting);
  const give = (id) => attempt(api('PATCH', `/guilds/${g.id}/members/${u.id}`, { roles: m.roles.includes(id) ? m.roles.filter((r) => r !== id) : [...m.roles, id] }));
  const addable = canRoles ? g.roles.filter((r) => r.id !== g.id && r.position < mine && !m.roles.includes(r.id)) : [];
  const mutual = [...state.guilds.values()].filter((x) => x.memberMap.has(u.id));
  const here = call.channelId && state.voice.get(u.id)?.channelId === call.channelId;
  return html`<${Dialog} title=${u.displayName}>
    <div class="profile">
      <div class="profile-top" data-user=${u.id}><${Avatar} user=${u} size=${84} status />
        <div><strong>${nameIn(g, u)}</strong><span class="muted">@${u.username}</span><span>${u.customStatus || tr(STATUS_LABEL[u.status])}</span></div></div>
      ${u.bio && html`<section><h3>About</h3><p class="prewrap">${u.bio}</p></section>`}
      ${u.tags?.length > 0 && html`<section><h3>Tags</h3><div class="chips">${u.tags.map((t) => html`<span class="chip tag">${t}</span>`)}</div></section>`}
      ${m && html`<section class="block"><h3><${KindHead} title=${tr('Community roles')} name=${g.name} /></h3>${stance && html`<p><b>${stance}</b></p>`}<div class="chips">
        ${roles.map((r) => html`<span class="chip"><i style=${{ background: r.color || 'var(--faint)' }}></i>${r.name}
          ${canRoles && r.position < mine && html`<button type="button" aria-label=${tr`Remove ${r.name}`} onClick=${() => give(r.id)}><${Icon} name="x" size=${12} /></button>`}</span>`)}
        ${addable.length > 0 && html`<select class="chip" aria-label="Add a role" value="" onChange=${(e) => { give(e.target.value); e.target.value = ''; }}><option value="">+ Add role</option>${addable.map((r) => html`<option value=${r.id}>${r.name}</option>`)}</select>`}
      </div><p class="muted">${tr('Joined')} ${when(m.joined)}${m.timeoutUntil > Date.now() ? tr` · timed out until ${when(m.timeoutUntil)}` : ''}${[['noVoice', tr('Voice silenced')], ['noText', tr('Messages silenced')]].map(([k, label]) => (silencedUntil(m, k) ? ` · ${label} ${untilWhen(m[k])}` : ''))}</p>${self && u.rank === 'superadmin' && state.info?.api >= 8 && html`<${Movers} g=${g} />`}</section>`}
      ${(u.rank || mayBan) && html`<section class="block of-server"><h3><${KindHead} server title=${tr('Server role')} name=${state.config.name} /></h3><p><b>${tr(RANK[u.rank ?? ''])}</b></p>${mayBan && html`<button type="button" class="btn quiet" onClick=${() => openModal(BanPerson, { user: u })}>Ban from the server…</button>`}</section>`}
      ${!self && mutual.length > 0 && html`<section><h3>Communities you share</h3><p>${mutual.map((x) => x.name).join(', ')}</p></section>`}
      ${!self && html`<${Toggle} label="Mute for me" hint="You don't hear their voice or their soundboard, in any call. Only on this device, and they are not told." checked=${isHushed(u.id)} onChange=${() => toggleHush(u.id)} />`}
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
  setTimeout(() => { state.menu = { x, y, items: () => memberItems(u, g).slice(1) }; update(); });
}

/* ---------- the column on the right ---------- */

const people = new Intl.Collator();
/** Everyone in the community, or in all of the person's communities on the friends page: the pseudonym and the rank, nothing else. */
export function MemberList() {
  const g = guild(), c = state.dms.get(state.channelId), rank = (u) => standingIn(g, u);
  const row = (u) => html`<li key=${u.id}><button type="button" class=${`person ${u.status === 'offline' ? 'off' : 'here'}`} onClick=${(e) => openProfile(e, u, g)} onContextMenu=${(e) => memberMenu(e, u, g)}>
    <${Avatar} user=${u} size=${32} status /><span><b style=${{ color: colorIn(g, u.id) }}>${nameIn(g, u)}</b><small class=${`rank ${rank(u).cls}`}>${rank(u).label}</small></span></button></li>`;
  const section = (name, users) => {
    const sorted = users.sort((a, b) => rank(b).level - rank(a).level || people.compare(nameIn(g, a), nameIn(g, b)));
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
