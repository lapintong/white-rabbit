// One server hosts many communities. Here the SuperAdmin decides who may create one and how large it may get, and whoever manages a
// community sees those limits and goes lower. What happens inside a community is not shown to the server's staff.
import { tr } from './i18n.js';
import { api, attempt, go, state, toast } from './store.js';
import { Dialog, Field, Form, Icon, IconButton, Scope, Toggle, closeModal, confirm, copy, fileSize, html, initials, openMenu, openModal, useEffect, useState, when } from './ui.js';
import { RATES, SIZES } from './share.js';
import { ChannelDialog, ChannelSettings, inviteLink } from './settings.js';
import { P } from './perms.js';

const GB = 1024, size = (bytes) => (bytes < 1048576 * GB ? fileSize(bytes) : tr`${Math.round(bytes / 1048576 / GB * 10) / 10} GB`);
const has = (o) => Object.values(o).some(Boolean);

/* ---------- limits ---------- */

/** The fields of a limit, within `most` if someone above has set one. An empty field means no limit. */
function LimitFields({ value, most = {} }) {
  const none = (k, text) => (most[k] ? tr`${text} at most` : tr('No limit')), list = (k, all) => all.filter((v) => !most[k] || v <= most[k]);
  const choice = (k, label, all, name) => html`<${Field} label=${label}><select name=${k}><option value="" selected=${!value[k]}>${none(k, most[k] && name(most[k]))}</option>${list(k, all).map((v) => html`<option value=${v} selected=${v === value[k]}>${name(v)}</option>`)}</select><//>`;
  return html`<div class="two"><${Field} label="Members" name="members" type="number" min="1" max=${most.members ?? 1000000} defaultValue=${value.members} placeholder=${none('members', most.members)} />
      <${Field} label="Storage in GB" name="storage" type="number" min="0.1" step="0.1" max=${most.storageMb ? most.storageMb / GB : 97000} defaultValue=${value.storageMb && value.storageMb / GB} placeholder=${none('storageMb', most.storageMb / GB)} /></div>
    <${Field} label="Largest file in MB" name="fileMb" type="number" min="1" max=${most.fileMb ?? 100000} defaultValue=${value.fileMb} placeholder=${none('fileMb', most.fileMb)} />
    <div class="two">${choice('height', tr('Highest resolution'), [2160, 1440, 1080, 720], (v) => SIZES[v])}${choice('fps', tr('Highest frame rate'), [60, 30, 15], (v) => tr(RATES[v]))}</div>`;
}
const limitsFrom = (f) => Object.fromEntries([['members', 1], ['fileMb', 1], ['height', 1], ['fps', 1], ['storageMb', GB, 'storage']].map(([k, by, name = k]) => [k, f.get(name) ? Math.round(Number(f.get(name)) * by) : null]));
function limitText(l) {
  return [l.members && tr`${l.members} members`, l.storageMb && tr`${l.storageMb / GB} GB of storage`, l.fileMb && tr`files up to ${l.fileMb} MB`, (l.height || l.fps) && tr`streams up to ${[l.height && `${l.height}p`, l.fps && tr`${l.fps} frames`].filter(Boolean).join(', ')}`].filter(Boolean).join(' · ');
}
/** For whoever manages the community. */
export function LimitsTab({ g }) {
  const [r, setR] = useState(null), load = () => attempt(api('GET', `/guilds/${g.id}/limits`)).then((x) => x && setR(x));
  useEffect(() => { load(); }, []);
  if (!r) return html`<p>Loading…</p>`;
  return html`<p>${r.members === 1 ? tr('1 member') : tr`${r.members} members`}, ${size(r.storage)} of files.</p>
    <p>${has(r.most) ? html`The SuperAdmin of this server allows this community: <b>${limitText(r.most)}</b>.` : tr('The SuperAdmin of this server has set no limit for this community. What counts for the whole server also counts here.')}</p>
    <h3>Lower limits for this community</h3><p class="muted">You can go lower than the SuperAdmin, not higher. Empty fields follow the server.</p>
    <${Form} save onSubmit=${async (f) => { await api('PATCH', `/guilds/${g.id}`, { limits: limitsFrom(f) }); load(); }}><${LimitFields} value=${r.own} most=${r.most} /><//>`;
}
const CommunityLimits = ({ c, after }) => html`<${Dialog} title=${tr`Limits of ${c.name}`}><p>Its admins can set lower ones, but not higher. Who is already in stays, and no file is deleted.</p>
  <${Form} action="Save" onSubmit=${async (f) => { await api('PATCH', `/staff/communities/${c.id}`, { limits: limitsFrom(f) }); closeModal(); after(); }}><${LimitFields} value=${c.limits} /><//><//>`;

/* ---------- forums ---------- */

const FORUM_RULES = { topics: 'Start topics', replies: 'Reply', files: 'Attach files', moderate: 'Pin, lock, move and delete posts of others', boards: 'Set up the forum: banner, levels, titles and sections' };
const STANDING_NEEDED = ['Everyone the roles allow', 'Moderators and above', 'Admins and above', 'Only the owner'];
const NO_RULES = { topics: 0, replies: 0, files: 0, moderate: 0, boards: 0 };
const ForumRules = ({ rules, onChange }) => html`<div class="rules">${Object.entries(FORUM_RULES).map(([k, label]) => html`<label key=${k}><span>${tr(label)}</span><select value=${rules[k]} onChange=${(e) => onChange({ ...rules, [k]: Number(e.target.value) })}>${STANDING_NEEDED.map((r, i) => html`<option value=${i}>${tr(r)}</option>`)}</select></label>`)}</div>`;
export function ForumsTab({ g }) {
  const { all = NO_RULES, own = {} } = g.forumRules ?? {}, forums = g.channels.filter((c) => c.type === 'forum'), put = (rules) => attempt(api('PATCH', `/guilds/${g.id}`, { forumRules: { all, own, ...rules } }));
  return html`<p>People need the permission from their roles and what you choose here. Moderators are those whose roles let them delete messages, time out, kick or ban. Admins may manage the community.</p>
    <h3>In all forums</h3><${ForumRules} rules=${all} onChange=${(rules) => put({ all: rules })} />
    <h3>Forums in this community</h3>${!forums.length && html`<p class="muted">There is no forum yet.</p>`}
    <ul class="forums">${forums.map((c) => { const rules = own[c.id]; return html`<li key=${c.id}><div class="forum-row"><${Icon} name="forum" /><span><b>${c.name}</b></span>
        <button type="button" class="btn quiet" onClick=${() => { closeModal(); go(g.id, c.id); }}>Open</button>${c.perms & P.MANAGE_ROLES ? html`<button type="button" class="btn quiet" onClick=${() => openModal(ChannelSettings, { id: c.id })}>Settings and roles</button>` : null}</div>
      <${Toggle} label="Its own rules" hint="Off, it follows the rules for all forums." checked=${!!rules} onChange=${(on) => { const next = { ...own }; if (on) next[c.id] = all; else delete next[c.id]; put({ own: next }); }} />
      ${rules && html`<${ForumRules} rules=${rules} onChange=${(r) => put({ own: { ...own, [c.id]: r } })} />`}</li>`; })}</ul>
    ${g.perms & P.MANAGE_CHANNELS ? html`<footer><button type="button" class="btn" onClick=${() => { closeModal(); openModal(ChannelDialog, { g, kind: 'forum' }); }}><${Icon} name="plus" size=${17} /> Add a forum</button></footer>` : null}
    <h3>Who can read</h3><p class="muted">Posts are end-to-end encrypted, so the people who can see a forum are the ones who get its keys. That is set by role under “Settings and roles”. The server knows the banner, the names of sections and how titles look, who posts and when, and what is pinned or locked.</p>`;
}

/* ---------- for the SuperAdmin ---------- */

function InviteCreator({ after }) {
  const [code, setCode] = useState(null);
  return html`<${Dialog} title="Invite someone to create a community">${code ? html`<p>This link works once. Send it to one person.</p>
      <div class="copy-row"><input readonly aria-label="Invite link" value=${inviteLink(code)} onFocus=${(e) => e.target.select()} /><button type="button" class="btn" onClick=${() => copy(inviteLink(code), tr('Invite link copied'))}>Copy</button></div>
      <footer><button type="button" class="btn quiet" onClick=${closeModal}>Close</button></footer>`
    : html`<p>They get an account without further approval and run only the community they create. They don't see the other communities, nor that there are any, and can't change the server.</p>
      <${Form} action="Make the link" onSubmit=${async (f) => { setCode((await api('POST', '/staff/creation-invites', { note: f.get('note'), communities: Number(f.get('communities')), days: Number(f.get('days')) })).code); after(); }}>
        <${Field} label="Who is it for? (optional, only you see it)" name="note" maxlength="60" autocomplete="off" autofocus />
        <div class="two"><${Field} label="Communities they can create" name="communities" type="number" min="1" max="100" required defaultValue="1" />
        <${Field} label="Expires"><select name="days">${[[1, tr('in 1 day')], [7, tr('in 7 days')], [30, tr('in 30 days')], [0, tr('never')]].map(([v, l]) => html`<option value=${v} selected=${v === 7}>${l}</option>`)}</select><//></div><//>`}<//>`;
}
const DeleteCommunity = ({ c, after }) => html`<${Dialog} title=${tr`Delete ${c.name}?`}><p>Its channels, messages and files are deleted for everyone in it, and this can't be undone. Its admins are told.</p>
  <${Form} danger action="Delete community" onSubmit=${async (f) => { await api('DELETE', `/staff/communities/${c.id}`, { name: f.get('name') }); closeModal(); after(); }}><${Field} label=${tr`Type “${c.name}” to confirm`} name="name" required autocomplete="off" autofocus /><//><//>`;

export function Communities() {
  const [r, setR] = useState(null), [s, setS] = useState(null), load = () => attempt(api('GET', '/staff/communities')).then((x) => x && setR(x));
  useEffect(() => { load(); attempt(api('GET', '/staff/settings')).then((x) => x && setS(x.settings)); }, []);
  if (!r || !s) return html`<p>Loading…</p>`;
  const change = (c, patch) => async () => { await attempt(api('PATCH', `/staff/communities/${c.id}`, patch)); load(); };
  const save = async (patch) => { const x = await api('PATCH', '/staff/settings', patch); setS(x.settings); load(); };
  const join = (c) => confirm({ title: tr`Join ${c.name} with the rights of an admin?`, text: tr('Its admins are told right away, it goes into its audit log, and everyone in it sees you in the list of members. Private channels stay closed until someone lets you in.'), action: tr('Join'),
    onYes: async () => { const x = await attempt(api('POST', `/staff/communities/${c.id}/join`)); if (x) { closeModal(); go(x.id); } } });
  const items = (c) => [
    [tr('Set its limits…'), () => openModal(CommunityLimits, { c, after: load }), { icon: 'sliders' }],
    s.visits && !c.joined && c.owner?.id !== state.me.id && [tr('Join with admin rights…'), () => join(c), { icon: 'into' }],
    c.suspended ? [tr('Open it again'), change(c, { suspended: false }), { icon: 'check' }]
      : [tr('Suspend…'), () => confirm({ title: tr`Suspend ${c.name}?`, text: tr('Nobody can open its channels until you open it again. Nothing is deleted. Its admins are told.'), action: tr('Suspend'), onYes: change(c, { suspended: true }) }), { icon: 'lock', danger: true }],
    [tr('Delete…'), () => openModal(DeleteCommunity, { c, after: load }), { icon: 'trash', danger: true }],
  ];
  return html`<div class="levels-of"><div><${Icon} name="server" /><span><b>${state.config.name}</b><small>This server. You run it: accounts, address, updates and limits. Server managers and assistants help you with that.</small></span></div>
      <div><${Icon} name="users" /><span><b>${r.communities.length === 1 ? tr('1 community') : tr`${r.communities.length} communities`}</b><small>Each has its own owner, admins, roles, channels and members. Ranks of the server don't count inside, and nobody in one learns about the others.</small></span></div></div>
    <h3>Who can create a community</h3><p class="muted">Only you, and whoever you allow. Send someone new a link, or choose “Let them create a community” under People for someone who has an account.</p>
    <footer><button type="button" class="btn" onClick=${() => openModal(InviteCreator, { after: load })}><${Icon} name="adduser" size=${17} /> Invite someone to create a community</button></footer>
    ${r.invites.length > 0 && html`<ul class="plain-list">${r.invites.map((i) => html`<li key=${i.code}><span>${i.note || tr('Open invitation')}<small>${i.communities === 1 ? tr('for 1 community') : tr`for ${i.communities} communities`}, ${i.expires ? tr`expires ${when(i.expires)}` : tr('never expires')}</small></span>
      <${IconButton} icon="copy" size=${16} label="Copy link" onClick=${() => copy(inviteLink(i.code), tr('Invite link copied'))} /><${IconButton} icon="trash" size=${16} danger label="Delete invite" onClick=${async () => { await attempt(api('DELETE', `/staff/creation-invites/${i.code}`)); load(); }} /></li>`)}</ul>`}
    <h3>Communities on this server</h3><p class="muted">This is all you see of a community you aren't in. Its channels, messages and members stay its own.</p>
    <ul class="plain-list hosted">${r.communities.map((c) => html`<li key=${c.id}><span class="guild-icon">${c.icon ? html`<img src=${`/files/${c.icon}`} alt="" />` : initials(c.name)}</span>
      <span><b>${c.name}</b>${c.suspended && html` <em>${tr('Suspended')}</em>`}${c.joined > 0 && html` <em>${tr('You are in it as SuperAdmin')}</em>`}<small>${c.owner ? tr`Owner: @${c.owner.username}` : ''} · ${c.members === 1 ? tr('1 member') : tr`${c.members} members`} · ${size(c.storage)}</small>${has(c.limits) && html`<small>${tr('Limits')}: ${limitText(c.limits)}</small>`}</span>
      <${IconButton} icon="more" label=${tr`Actions for ${c.name}`} onClick=${(e) => openMenu(e, items(c))} /></li>`)}</ul>
    <h3>Joining communities yourself</h3>
    <${Toggle} label="Let me join any community" hint="With the rights of its admins. They are told each time you join. Private channels still need an invitation from inside, and direct messages stay closed. Turning this off ends your visits." checked=${s.visits} onChange=${(visits) => attempt(save({ visits }))} />
    <h3>Limits of new communities</h3><p class="muted">Each new community starts with these. Change a single one with its button above.</p>
    <${Form} save onSubmit=${(f) => save({ communityLimits: limitsFrom(f) })}><${LimitFields} value=${s.communityLimits} /><//>`;
}

/* ---------- roles from an earlier update ---------- */

const later = new Set(); // communities whose question waits until the next start
/** Version 1.1.0 made roles out of the server's ranks. Nobody but the community itself decides what becomes of them. */
/** The roles that 1.1.0 made. Servers before 1.1.2 only tell while nobody has decided. */
export const copiedIn = (g) => g?.copied ?? g?.copiedRoles ?? [];
export function CopiedRoles({ id, asked }) {
  const g = state.guilds.get(id), copied = copiedIn(g).map((r) => g.roles.find((x) => x.id === r)).filter((r) => r && r.position < g.top), [choices, setChoices] = useState({}), done = !copied.length;
  useEffect(() => { if (done) closeModal(); }, [done]);
  if (done) return null;
  const others = g.roles.filter((r) => r.id !== g.id && r.position < g.top && !copiedIn(g).includes(r.id)), count = (r) => g.members.filter((m) => m.roles.includes(r.id)).length;
  return html`<${Dialog} title="Roles from an earlier update" wide><${Scope} g=${g}>Version 1.1.0 copied these roles from the ranks of the server. What should happen to them?<//>
    ${copied.map((r) => html`<label class="role-row" key=${r.id}><i class="swatch" style=${{ background: r.color || 'var(--faint)' }}></i><span><b>${r.name}</b><small>${count(r) === 1 ? tr('1 member has it') : tr`${count(r)} members have it`}</small></span>
      <select value=${choices[r.id] ?? 'keep'} onChange=${(e) => setChoices({ ...choices, [r.id]: e.target.value })}><option value="keep">Keep it</option>${others.map((o) => html`<option value=${o.id}>${tr`Merge into “${o.name}”`}</option>`)}<option value="remove">Remove it</option></select></label>`)}
    <p class="muted">Merging gives the other role to everyone who has this one. Nothing changes until you press Apply, and everyone keeps their other roles. You can come back to this at any time, in the community's settings under Roles.</p>
    <${Form} action="Apply" quiet=${html`<button type="button" class="btn quiet" onClick=${closeModal}>${asked ? tr('Ask me later') : tr('Cancel')}</button>`} onSubmit=${async () => { await api('PUT', `/guilds/${id}/copied-roles`, { choices: Object.fromEntries(copied.map((r) => [r.id, choices[r.id] ?? 'keep'])) }); closeModal(); }}><//><//>`;
}
/** Asks once after the start, when nothing else is open. */
export function askCopiedRoles() {
  const g = state.phase === 'ready' && state.shown && !state.modals.length && !state.menu && state.guilds.get(state.guildId);
  if (!g?.copiedRoles || later.has(g.id)) return;
  later.add(g.id);
  openModal(CopiedRoles, { id: g.id, asked: true });
}

/* ---------- what admins have to hear ---------- */

const NOTICES = {
  visit: (n) => [tr`The SuperAdmin joined ${n.community}`, tr`@${n.byName} runs this server and joined with the rights of an admin. Private channels stay closed to them until someone lets them in, and so do direct messages. They are in the list of members, and it is in the audit log.`],
  suspended: (n) => [tr`${n.community} is suspended`, tr`@${n.byName}, who runs this server, has suspended it. Nobody can open its channels for now. Nothing was deleted.`],
  reopened: (n) => [tr`${n.community} is open again`, tr`@${n.byName}, who runs this server, has opened it again.`],
  deleted: (n) => [tr`${n.community} was deleted`, tr`@${n.byName}, who runs this server, has deleted it with everything in it.`],
};
export function Notices() {
  const list = state.notices, read = () => { for (const n of list) attempt(api('DELETE', `/me/notices/${n.id}`)); state.notices = []; closeModal(); };
  return html`<${Dialog} title="News about your community">${list.map((n) => { const [heading, text] = NOTICES[n.kind]?.(n) ?? [n.community, '']; return html`<section key=${n.id}><h3>${heading}</h3><p>${text}</p><p class="muted">${when(n.created)}</p></section>`; })}
    <footer><button type="button" class="btn" onClick=${read}>OK</button></footer><//>`;
}
/** Waits while something else is open. */
export const showNotices = () => { if (state.phase === 'ready' && state.notices.length && !state.modals.length) openModal(Notices); };
