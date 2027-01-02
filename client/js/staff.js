// Running the server: for moderators, admins and the SuperAdmin.
import { LANGUAGES, decimal, heard, locale, tr } from './i18n.js';
import { VERSION } from './version.js';
import { api, attempt, findChannel, state, toast } from './store.js';
import { Avatar, Dialog, Field, Form, Icon, Scope, Toggle, closeModal, confirm, copy, html, openMenu, openModal, useEffect, useRef, useState, when } from './ui.js';
import { Tabs } from './settings.js';
import { Communities } from './communities.js';
import { handOver, open } from './crypto.js';
import { Message } from './chat.js';
import { RATES, SIZES } from './share.js';
import { Autostart, PreLabel, ServerUpdate, appIsPre, mayUpdate } from './updates.js';
import { pickLogo } from './logo.js';
import { AboveField } from './above.js';

export const LEVEL = { '': 0, moderator: 1, admin: 2, superadmin: 3 };
/** Ranks are about running the server. They have names of their own, because “Admin” and “Moderator” belong to communities. */
export const RANK = { '': 'Member', moderator: 'Server assistant', admin: 'Server manager', superadmin: 'SuperAdmin' };
/** What each server role allows, for everyone to read. */
export const RANK_MEANS = { '': ['Nothing on the server itself'], moderator: ['Lets newcomers in', 'Handles reports and bans from the server'], admin: ['Lets newcomers in', 'Handles reports and bans from the server', 'Looks after people, their server roles and communities'], superadmin: ['Everything on the server'] };
/** Asks before someone gets another server role. */
export const changeRank = (p, rank, after = () => {}) => confirm({
  title: rank === 'admin' ? tr`Make ${p.displayName} a server manager?` : rank ? tr`Make ${p.displayName} a server assistant?` : tr`Take the server role of ${p.displayName} away?`,
  text: rank === 'admin' ? tr`They help run the server ${state.config.name}. Only the SuperAdmin can take that back. It gives them no rights inside communities.` : rank ? tr`They let newcomers in and handle reports on the server ${state.config.name}. It gives them no rights inside communities.` : tr`They no longer help run the server ${state.config.name}. Their roles in communities stay.`,
  action: rank ? tr('Give the role') : tr('Take it away'), onYes: async () => { await attempt(api('PUT', `/staff/people/${p.id}/rank`, { rank })); after(); } });
/** The server roles as a single choice. Those who may not change it see what it is. */
export function rankItems(u) {
  const now = u.rank ?? '', may = u.id !== state.me.id && level() >= 2 && LEVEL[now] < level();
  return (may ? ['', 'moderator', 'admin'] : [now]).map((r) => [tr(RANK[r]), () => r !== now && changeRank(u, r), { check: r === now, radio: true, disabled: !may, title: may ? undefined : tr("You can't change this server role.") }]);
}
export const level = () => LEVEL[state.me?.rank ?? ''];
const day = (t) => (t ? new Date(t).toLocaleDateString(locale()) : '');
const at = (p) => (p ? `@${p.username}` : '');

function useList(url, deps = []) {
  const [list, setList] = useState(null), load = () => attempt(api('GET', url)).then((r) => setList(r ?? []));
  useEffect(() => { load(); }, deps);
  return [list, load, setList];
}
function csv(name, rows) {
  // Spreadsheets run cells that start with these signs as formulas.
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' })), download: `${name}-${new Date().toISOString().slice(0, 10)}.csv` }).click();
}

/* ---------- requests ---------- */

function Requests() {
  const [list, load] = useList('/staff/requests', [state.staff?.requests]);
  const act = async (u, method, path, body) => { await attempt(api(method, `/staff/people/${u.id}/${path}`, body)); load(); };
  return html`<p>These people have an account but can't see or do anything until someone lets them in.</p>
    ${list && !list.length && html`<p class="muted">Nobody is waiting.</p>`}
    <ul class="plain-list">${(list ?? []).map((r) => html`<li key=${r.user.id} data-user=${r.user.id}><${Avatar} user=${r.user} size=${34} /><span>${r.user.displayName} <small class="inline">@${r.user.username}</small>
      <small>${r.invitedBy ? tr`Invited by ${at(r.invitedBy)}` : tr('No invite')}${r.server ? tr` to ${r.server}` : ''}, ${when(r.created)}${r.returning ? tr('. Was a member before.') : ''}</small></span>
      <button type="button" class="btn" onClick=${() => act(r.user, 'POST', 'approve')}>Approve</button>
      <button type="button" class="btn quiet" onClick=${() => (r.returning ? openModal(BanPerson, { user: r.user, after: load }) : act(r.user, 'POST', 'refuse'))}>${r.returning ? tr('Ban') : tr('Refuse')}</button></li>`)}</ul>`;
}

/* ---------- bans ---------- */

export function BanPerson({ user, after }) {
  return html`<${Dialog} title=${tr`Ban ${user.displayName} from ${state.config.name}`}>
    <p>They are signed out, removed everywhere here, and their invites stop working. To come back they need a new account, an invite and someone's approval.</p>
    <${Form} danger action="Ban" onSubmit=${async (f) => {
      const r = await api('PUT', `/staff/people/${user.id}/ban`, { reason: f.get('reason'), reviewInvited: !!f.get('review') });
      closeModal(); after?.();
      toast([tr`${user.displayName} is banned.`, r.reviewed && tr`${r.reviewed} invited by them wait for approval.`, r.owned && tr`They still own ${r.owned}.`].filter(Boolean).join(' '));
    }}>
      <${Field} label="Reason (optional). They see it when they try to sign in." name="reason" maxlength="300" autofocus />
      <label class="toggle"><span>Check the people they invited again<small>Those people have to be approved once more before they can go on.</small></span><input type="checkbox" role="switch" name="review" /></label><//><//>`;
}
function Bans() {
  const [list, load] = useList('/staff/bans');
  return html`${list && !list.length && html`<p class="muted">Nobody is banned.</p>`}<ul class="plain-list">${(list ?? []).map((b) => html`<li key=${b.user.id} data-user=${b.user.id}><${Avatar} user=${b.user} size=${30} /><span>${b.user.displayName} <small class="inline">@${b.user.username}</small><small>${b.reason || tr('No reason given')}. Banned by ${at(b.by) || tr('someone')}.</small></span>
    <button type="button" class="btn quiet" onClick=${async () => { await attempt(api('DELETE', `/staff/people/${b.user.id}/ban`)); load(); }}>Unban</button></li>`)}</ul>`;
}

/* ---------- reports ---------- */

export const REASONS = { spam: 'Spam', harassment: 'Harassment or hate', violence: 'Violence or threats', sexual: 'Sexual content', illegal: 'Something illegal', other: 'Something else' };
export function ReportDialog({ m }) {
  return html`<${Dialog} title="Report message"><p>Moderators are told who wrote it and where. They can read it only if they can open this channel, because the server can't read messages.</p>
    <${Form} action="Send report" onSubmit=${async (f) => { await api('POST', '/reports', { messageId: m.id, reason: f.get('reason') }); closeModal(); toast(tr('Report sent')); }}>
    <${Field} label="What is wrong with it?"><select name="reason">${Object.entries(REASONS).map(([v, l]) => html`<option value=${v}>${tr(l)}</option>`)}</select><//><//><//>`;
}
function Reports() {
  const [list, load, setList] = useList('/staff/reports', [state.staff?.reports]);
  useEffect(() => { if (list?.some((r) => r.message?.content === undefined && r.message)) Promise.all(list.map(async (r) => ({ ...r, message: r.message && { content: '', ...await open(r.message) } }))).then(setList); }, [list]);
  const act = async (r, action) => { await attempt(api('POST', `/staff/reports/${r.id}/${action}`)); load(); };
  return html`${list && !list.length && html`<p class="muted">There are no open reports.</p>`}<ul class="reports">${(list ?? []).map((r) => html`<li key=${r.id}>
    <p><b>${tr(REASONS[r.reason])}</b> in ${heard(r.where)}<small>Written by @${r.target.username}. Reported by ${at(r.reporter)}, ${when(r.created)}.</small></p>
    ${r.message?.content !== undefined ? html`<ol class="results"><${Message} m=${r.message} c=${null} g=${state.guilds.get(findChannel(r.message.channelId)?.guildId)} first author=${r.message.author} readonly /></ol>` : html`<p class="muted">${r.deleted ? tr('The message was already deleted.') : tr("You can't open this channel, so you can't read the message.")}</p>`}
    <footer>${!r.deleted && html`<button type="button" class="btn danger" onClick=${() => act(r, 'delete')}>Delete message</button>`}
      ${LEVEL[r.target.rank] < level() && html`<button type="button" class="btn danger" onClick=${() => openModal(BanPerson, { user: r.target, after: load })}>Ban author</button>`}
      <button type="button" class="btn quiet" onClick=${() => act(r, 'close')}>Close report</button></footer></li>`)}</ul>`;
}

/* ---------- everyone ---------- */

function personItems(p, load, showInvited) {
  const over = LEVEL[p.rank] < level() && p.id !== state.me.id, do_ = (method, path, body) => async () => { await attempt(api(method, `/staff/people/${p.id}/${path}`, body)); load(); };
  const rank = (r) => over && p.standing === 'active' && p.rank !== r && [r ? tr`Give the server role “${tr(RANK[r])}”` : tr('Take the server role away'), () => changeRank(p, r, load), { icon: r ? 'up' : 'arrowdown' }];
  return [
    p.invited > 0 && [tr('Show who they invited'), () => showInvited(p), { icon: 'users' }],
    rank('admin'), rank('moderator'), p.rank && rank(''),
    over && !p.rank && p.standing === 'active' && [p.trusted ? tr('Treat as newcomer again') : tr('Trust now'), do_('PUT', 'trusted', { trusted: !p.trusted }), { icon: 'check' }],
    over && level() === 3 && p.standing === 'active' && [p.mayCreate ? tr('No longer let them create a community') : tr('Let them create a community'), do_('PUT', 'communities', { communities: p.mayCreate ? 0 : 1 }), { icon: 'users' }],
    over && null,
    over && [tr('Reset name and picture'), () => confirm({ title: tr`Reset the profile of ${p.displayName}?`, text: tr('They get a random name, and their picture and texts are removed.'), action: tr('Reset'), onYes: do_('POST', 'reset-profile') }), { icon: 'edit', danger: true }],
    over && (p.standing === 'banned' ? [tr('Unban'), do_('DELETE', 'ban')] : [tr('Ban'), () => openModal(BanPerson, { user: p, after: load }), { icon: 'shield', danger: true }]),
    level() === 3 && over && p.standing === 'active' && [tr('Hand the server over'), () => openModal(HandOver, { person: p, after: load }), { danger: true }],
  ];
}
const STANDING = { active: 'Active', pending: 'Waiting', banned: 'Banned' };
function People() {
  const [list, load] = useList('/staff/people'), [q, setQ] = useState(''), [by, setBy] = useState(null);
  const shown = (list ?? []).filter((p) => (!by || p.invitedBy?.id === by.id) && `${p.displayName} ${p.username} ${at(p.invitedBy)} ${at(p.approvedBy)} ${tr(RANK[p.rank])} ${p.standing}`.toLowerCase().includes(q.toLowerCase()));
  const save = () => csv('white-rabbit-people', [['Pseudonym', 'Username', 'Rank', 'State', 'Invited by', 'Approved by', 'Account created', 'Approved', 'People invited', 'Communities', 'Ban reason'].map((x) => tr(x)),
    ...shown.map((p) => [p.displayName, p.username, tr(RANK[p.rank]), tr(STANDING[p.standing] ?? p.standing), p.invitedBy?.username, p.approvedBy?.username, day(p.created), day(p.approvedAt), p.invited, p.servers, p.reason])]);
  return html`<p>Who helps run the server. A ${tr(RANK.admin)} looks after people, communities and reports. A ${tr(RANK.moderator)} lets people in and handles reports.</p><div class="report-bar"><input type="search" aria-label="Search people" placeholder="Name, inviter, approver, server role…" value=${q} onInput=${(e) => setQ(e.target.value)} /><button type="button" class="btn quiet" onClick=${save}>Save as CSV</button></div>
    <p class="muted">${by ? html`Invited by ${at(by)}. <button type="button" class="link" onClick=${() => setBy(null)}>Show everyone</button>` : `${shown.length} ${shown.length === 1 ? tr('person') : tr('people')}`}</p>
    <div class="table"><table><thead><tr><th>Person</th><th>Rank</th><th>Invited by</th><th>Approved by</th><th>Joined</th><th aria-label="Actions"></th></tr></thead><tbody>
    ${shown.map((p) => html`<tr key=${p.id}><td><span class="who" data-user=${p.id}><${Avatar} user=${p} size=${28} /><span>${p.displayName}<small>@${p.username}</small></span></span></td>
      <td>${p.standing === 'active' ? tr(RANK[p.rank]) : html`<b class=${p.standing}>${tr(STANDING[p.standing])}</b>`}</td><td>${at(p.invitedBy) || '–'}</td><td>${at(p.approvedBy) || (p.rank === 'superadmin' ? '–' : p.standing === 'pending' ? '–' : tr('Automatic'))}</td><td>${day(p.approvedAt ?? p.created)}</td>
      <td><button type="button" class="icon-btn" aria-label=${tr`Actions for ${p.displayName}`} onClick=${(e) => { const items = personItems(p, load, setBy); items.some(Boolean) ? openMenu(e, items) : toast(tr('There is nothing you can change here.')); }}><${Icon} name="more" size=${18} /></button></td></tr>`)}</tbody></table></div>`;
}
function HandOver({ person, after }) {
  return html`<${Dialog} title="Hand the server over"><p>${person.displayName} becomes the SuperAdmin and you become a server manager. Only they can undo it.</p>
    <${Form} danger action="Hand over" onSubmit=${async (f) => { await handOver(person.id, f.get('number')); closeModal(); after?.(); }}><${Field} label="Your account number" name="number" required autocomplete="off" spellcheck=${false} class="number" /><//><//>`;
}

/* ---------- audit log ---------- */

function Log() {
  const [list, setList] = useState([]), [more, setMore] = useState(true), [q, setQ] = useState('');
  const load = async () => { const r = await attempt(api('GET', `/staff/log?before=${list.at(-1)?.id ?? ''}`)); if (r) { setList([...list, ...r]); setMore(r.length === 200); } };
  useEffect(() => { load(); }, []);
  // What people wrote themselves, such as the reason of a ban, stays as it is.
  const detail = (l) => (['banned', 'refused', 'deleted a sound of', 'removed a template of', 'created the community', 'joined the community', 'deleted the community', 'suspended the community', 'reopened the community', 'set the limits of the community', 'made an invite to create a community'].includes(l.action) ? l.detail : l.action === 'set' ? l.detail.split(', ').map(heard).join(', ') : heard(l.detail)) ?? '';
  const line = (l) => `${at(l.by)} ${heard(l.action)} ${at(l.target)}${l.target && l.detail ? tr(': ') : ''}${detail(l)}`;
  const shown = list.filter((l) => line(l).toLowerCase().includes(q.toLowerCase()));
  return html`<div class="report-bar"><input type="search" aria-label="Search the log" placeholder="Person or action…" value=${q} onInput=${(e) => setQ(e.target.value)} />
      <button type="button" class="btn quiet" onClick=${() => csv('white-rabbit-log', [['When', 'By', 'Action', 'Person', 'Detail'].map((x) => tr(x)), ...shown.map((l) => [new Date(l.created).toISOString(), l.by?.username, heard(l.action), l.target?.username, detail(l)])])}>Save as CSV</button></div>
    <p class="muted">This is about the server. What happens inside a community is in its own audit log, for whoever manages it.</p><ul class="plain-list">${shown.map((l) => html`<li key=${l.id}><span>${line(l)}<small>${when(l.created)}</small></span></li>`)}</ul>
    ${more && html`<button type="button" class="btn quiet" onClick=${load}>Load older</button>`}`;
}

/* ---------- the SuperAdmin's settings ---------- */

const CODECS = { AV1: 'AV1', H265: 'H.265', VP9: 'VP9', H264: 'H.264', VP8: 'VP8' };
function useSettings() {
  const [s, setS] = useState(null), latest = useRef(0);
  const load = () => attempt(api('GET', '/staff/settings')).then((r) => r && setS(r));
  useEffect(() => { load(); }, []);
  /** Shows the change right away, so that a second one made before the server answers builds on it. */
  const save = async (patch) => {
    const n = ++latest.current;
    setS((old) => ({ ...old, settings: { ...old.settings, ...patch } }));
    try {
      const r = await api('PATCH', '/staff/settings', patch);
      if (n === latest.current) setS(r);
    } catch (e) { load(); throw e; }
    toast(tr('Saved'));
  };
  return [s, save, setS];
}
const most = (list, value, onChange) => pick([...new Set([...list, value])].sort((a, b) => a - b).map((v) => [v, v || tr('None')]), value, (v) => onChange(Number(v)));
const pick = (list, value, onChange) => html`<select value=${value} onChange=${(e) => onChange(e.target.value)}>${list.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select>`;
/** What server managers can change as well. */
const ServerPicture = () => html`<${AboveField} now=${state.config.banner} put=${(banner) => api('PUT', '/staff/banner', { banner })}>It shows in every community without a picture of its own, and in direct messages. Server managers can change it too.<//>`;
const General = () => (level() === 3 ? html`<${Settings} />` : html`<${ServerPicture} />`);
function Settings() {
  const [s, save, setS] = useSettings();
  if (!s) return html`<p>Loading…</p>`;
  const { settings: o } = s, put = (patch) => attempt(save(patch)), logo = async (icon) => setS(await api('PUT', '/staff/logo', { icon }));
  return html`<div class="image-row"><span class="guild-icon">${o.icon ? html`<img src=${`/files/${o.icon}`} alt="" />` : html`<${Icon} name="chat" size=${24} />`}</span><button type="button" class="btn quiet" onClick=${() => pickLogo(logo)}>Change logo</button>${o.icon && html`<button type="button" class="btn quiet" onClick=${() => attempt(logo(null))}>Remove</button>`}</div>
    <p class="muted">The logo is on the server's button at the top left, and on the sign-in page. Anyone who opens this server's address can see it.</p>
    ${state.info?.api >= 9 && html`<${ServerPicture} />`}
    <${Form} save onSubmit=${(f) => save({ name: f.get('name') })}><${Field} label="Name of this server" name="name" required maxlength="60" defaultValue=${o.name} /><//>
    <${Field} label="New accounts" hint="Approval is the only choice that keeps a banned person from simply making another account.">${pick([['approval', tr('With an invite, after approval')], ['invite', tr('With an invite')], ['open', tr('Open to everyone')], ['closed', tr('Closed')]], o.registration, (registration) => put({ registration }))}<//>
    <${Field} label="Newcomers" hint="Until then they can't send files, invite people or write to strangers. The server's assistants and managers can trust someone sooner.">${pick([[0, tr('No limits')], [1, tr('Limited for 1 hour')], [24, tr('Limited for 1 day')], [168, tr('Limited for 1 week')], [720, tr('Limited for 30 days')]], o.newcomerHours, (v) => put({ newcomerHours: Number(v) }))}<//>
    <${Field} label="Language for everyone" hint="With one language set, nobody can choose another in their own settings.">${pick([['choice', tr('Each person chooses')], ...Object.entries(LANGUAGES)], o.language ?? 'choice', (language) => put({ language }))}<//>
    <${Field} label="Largest file for members" hint="Server managers can send up to 2 GB. You have no limit. A community can have a lower one.">${pick([...new Set([10, 25, 50, 100, 250, 500, o.maxUploadMb])].sort((a, b) => a - b).map((v) => [v, tr`${v} MB`]), o.maxUploadMb, (v) => put({ maxUploadMb: Number(v) }))}<//>
    ${o.linkPreviews !== undefined && html`<${Toggle} label="Link previews" hint="When someone posts a link in a channel, this server fetches the page's title and picture. It then sees that link, but keeps no record of it, and the site sees this server's address. Never in direct messages." checked=${o.linkPreviews} onChange=${(linkPreviews) => put({ linkPreviews })} />`}
    ${o.looksEach !== undefined && html`<h3>Shared templates</h3><p class="muted">People can add their own look to this server, for everyone here. They are not encrypted.</p><div class="two"><${Field} label="Most per person">${most([0, 5, 10, 20, 50, 100], o.looksEach, (v) => put({ looksEach: v }))}<//><${Field} label="Most on this server">${most([50, 100, 200, 500, 1000], o.looksTotal, (v) => put({ looksTotal: v }))}<//></div>`}
    ${state.info?.api >= 6 && html`<${Autostart} />`}`;
}
function Streaming() {
  const [s, save] = useSettings();
  if (!s) return html`<p>Loading…</p>`;
  const { settings: o } = s, put = (patch) => attempt(save(patch));
  return html`<${Toggle} label="Cameras" checked=${o.camera} onChange=${(camera) => put({ camera })} />
    <${Toggle} label="Screen streaming" checked=${o.screen} onChange=${(screen) => put({ screen })} />
    <${Toggle} label="4K streaming" checked=${o.stream4k} onChange=${(stream4k) => put({ stream4k })} />
    <p class="muted">${o.stream4k ? tr('People can stream in up to 4K. One viewer can take up to 80 Mbit/s of this server\'s connection.') : tr('Off. Streams go up to the resolution below.')}</p>
    <div class="two"><${Field} label="Highest resolution">${o.stream4k ? html`<select disabled><option>${SIZES[2160]}</option></select>` : pick(Object.entries(SIZES).reverse().filter(([h]) => h < 2160), o.streamHeight, (v) => put({ streamHeight: Number(v) }))}<//>
    <${Field} label="Highest frame rate">${pick([0, 60, 30, 15].map((v) => [v, v ? tr(RATES[v]) : tr('No limit')]), o.streamFps, (v) => put({ streamFps: Number(v) }))}<//></div>
    <h3>Video codecs</h3><p class="muted">Each device picks the best of these that it can handle. New calls use the change.</p>
    ${Object.entries(CODECS).map(([k, label]) => html`<${Toggle} key=${k} label=${label} checked=${o.codecs.includes(k)} onChange=${(on) => put({ codecs: on ? [...o.codecs, k] : o.codecs.filter((c) => c !== k) })} />`)}
    <p class="muted">Calls are encrypted between people, so the server can't look inside. The White Rabbit apps follow these limits, but a modified app could ignore them.</p>`;
}
function Network() {
  const [s, save, setS] = useSettings();
  if (!s) return html`<p>Loading…</p>`;
  const { network: n, settings: o } = s, relay = o.iceServers?.find((x) => x.urls.startsWith('turn')) ?? {};
  return html`<h3>Ports</h3>${n.locked ? html`<p>Web port ${n.port}, call port ${n.stunPort}. The Docker setup fixes them. Change them in the compose file.</p>` : html`
    <${Form} save onSubmit=${async (f) => { setS(await api('PUT', '/staff/network', { port: Number(f.get('port')), stunPort: Number(f.get('stun')) })); toast(tr('Saved. Restart the server to use the new ports.')); }}>
      <div class="two"><${Field} label="Web port (TCP)" name="port" type="number" min="1" max="65535" required defaultValue=${n.port} /><${Field} label="Call port (UDP)" name="stun" type="number" min="0" max="65535" required defaultValue=${n.stunPort} /></div>
      <p class="muted">They change when the server restarts. Then run “white-rabbit network” on it, which shows what to change in the router and firewall.</p><//>`}
    <hr /><h3>Calls</h3>
    <${Toggle} label="Hide internet addresses in calls" checked=${o.hideAddresses} onChange=${(hideAddresses) => attempt(save({ hideAddresses }))} />
    <p class="muted">${o.hideAddresses ? tr("Calls go through this server, still encrypted, so people in a call can't see each other's address. Its connection has to carry every stream once for each viewer.") : tr("Calls connect people directly. That takes load off this server, but people in a call can find each other's address.")} New calls use the change.</p>
    <details><summary>Use another relay</summary><${Form} save onSubmit=${(f) => save({ iceServers: f.get('urls') ? [{ urls: f.get('urls'), username: f.get('user'), credential: f.get('pass') }] : null })}>
      <${Field} label="Address" name="urls" defaultValue=${relay.urls} placeholder="turn:turn.example.com:3478" hint="A TURN server. Leave it empty to use the relay that is built into this server." />
      <div class="two"><${Field} label="User" name="user" autocomplete="off" defaultValue=${relay.username} /><${Field} label="Password" name="pass" type="password" autocomplete="off" defaultValue=${relay.credential} /></div><//></details>`;
}

/* ---------- what the server can carry ---------- */

const mbit = (n) => (n >= 10 ? Math.round(n) : decimal(n));
function ServerCheck() {
  const [r, setR] = useState(null), [busy, setBusy] = useState(false), [byHand, setByHand] = useState(false);
  useEffect(() => { attempt(api('GET', '/staff/check')).then((x) => x && setR(x)); }, []);
  const check = async (body) => { setBusy(true); try { setR(await api('POST', '/staff/check', body)); setByHand(false); } finally { setBusy(false); } };
  if (!r) return html`<p>Loading…</p>`;
  if (busy) return html`<p role="status"><b>Checking…</b> This takes about 15 seconds.</p>`;
  const { result, advice: a } = r, s = a?.settings;
  const apply = async () => { if (await attempt(api('PATCH', '/staff/settings', s))) toast(tr('The recommended settings are on')); };
  return html`${!result && html`<p>Find out how many people this server can carry, and which settings suit it.</p>`}
    ${a && html`<p class="big"><b>${a.online}</b> people online at once</p>
      <p>That fits about ${a.accounts} accounts, if a quarter of them are online at busy times. ${a.relayed ? tr`The ${a.limit === 'connection' ? tr('internet connection') : tr('processor')} sets the limit.` : tr('Calls connect directly, so they hardly load this server.')} It assumes that 3 in 10 are in voice calls of 5 and 1 in 10 watches a stream.</p>
      ${a.relayed && html`<div class="table"><table><thead><tr><th>If the server did only this</th><th>People at once</th></tr></thead><tbody>
        <tr><td>Voice, in calls of 5</td><td>${a.voice}</td></tr><tr><td>Cameras on, in calls of 5</td><td>${a.cameras}</td></tr>
        ${Object.entries(a.viewers).map(([k, n]) => { const [h, f] = k.split('/'); return html`<tr><td>Watching a stream in ${h === '2160' ? '4K' : `${h}p`}, ${f} frames</td><td>${n}</td></tr>`; })}</tbody></table></div>`}
      <h3>Recommended settings</h3><ul class="plain-list">
        <li><span>4K streaming ${s.stream4k ? tr('on') : tr('off')}, ${s.stream4k ? '' : tr`up to ${SIZES[s.streamHeight]}, `}${s.streamFps} frames per second</span></li>
        <li><span>Codecs: ${s.codecs.map((c) => CODECS[c]).join(', ')}<small>${a.tight ? tr('The newer ones give a better picture on a tight connection. VP8 stays for devices that have none of them.') : tr('All of them, so each device uses its fastest one. The server never converts video, so codecs don’t load it.')}</small></span></li></ul>
      <footer><button type="button" class="btn" onClick=${apply}>Use these settings</button></footer>
      <h3>What was found</h3><p class="muted">${mbit(result.up)} Mbit/s up and ${mbit(result.down)} Mbit/s down${result.measured ? '' : tr(', as you entered')}. ${result.cores} processor cores, ${decimal(result.memoryMb / 1024)} GB of memory, up to ${Math.round(result.packets * 9600 / 1e6)} Mbit/s of calls. Checked ${when(result.at)}. Servers that share this computer or connection share these numbers.</p><hr />`}
    <p>The speed test sends data to and from Cloudflare, a company that sees this server's internet address. Nothing about you or your users is sent. You can enter your speeds yourself instead.</p>
    ${byHand ? html`<${Form} action="Check" onSubmit=${(f) => check({ up: Number(f.get('up')), down: Number(f.get('down')) })}><div class="two"><${Field} label="Upload in Mbit/s" name="up" type="number" min="0.1" step="any" required autofocus /><${Field} label="Download in Mbit/s" name="down" type="number" min="0.1" step="any" required /></div><//>`
      : html`<footer><button type="button" class="btn quiet" onClick=${() => setByHand(true)}>Enter speeds myself</button><button type="button" class=${a ? 'btn quiet' : 'btn'} onClick=${() => attempt(check({ internet: true }))}>${a ? tr('Test again') : tr('Test this server')}</button></footer>`}`;
}

/* ---------- the address, and whether it works ---------- */

const PROBLEMS = {
  address: () => tr("This server has no domain name yet, so nobody outside this computer can open it."),
  dns: (a) => tr`${a?.domain ?? tr('The domain name')} doesn't lead anywhere yet.`,
  elsewhere: (a) => tr`${a?.domain ?? tr('The domain name')} leads to ${a?.resolved?.join(', ') ?? tr('another address')}, but this server is at ${a?.ip ?? tr('a different one')}.`,
  https: () => tr("The web server that adds encryption (Caddy) isn't running on this computer."),
  port: (a) => tr`Connections from the internet don't get through to port ${a?.webPort ?? 443}. The router or a firewall stops them.`,
  taken: (a) => tr`From the internet, port ${a?.webPort ?? 443} leads to another computer, not to this server. Change the forwarding in the router, or give this server a port of its own under “Use other ports than 80 and 443”.`,
  shared: () => tr("Your internet provider shares one address between several customers, so nothing can be forwarded to you. Ask them for a public address, or use a rented server."),
  certificate: (a) => tr`The server answers, but without a valid security certificate for ${a?.domain ?? tr('its name')}.`,
  other: (a) => tr`Another program answers at ${a?.address ?? tr('this address')} instead of this server.`,
};
const STEP_OF = { address: 0, dns: 0, elsewhere: 0, https: 1, certificate: 1, other: 1, port: 2, shared: 2, taken: 2 };
/** What the SuperAdmin sees all over the app while people can't get in. */
export function Trouble() {
  const r = state.staff?.reach;
  return r?.state === 'failed' && html`<div class="trouble" role="alert"><span><b>People on the internet can't reach this server.</b> ${PROBLEMS[r.problem]?.()}</span><button type="button" class="btn" onClick=${() => openModal(StaffDialog, { open: 'Address' })}>Show how to fix it</button></div>`;
}
function AskTest({ go }) {
  return html`<${Dialog} title="Test from the internet?"><p>A real test needs someone outside. This server asks the website <b>ifconfig.co</b> to connect back to it.</p>
    <ul class="points"><li>ifconfig.co learns this server's internet address and that something runs there.</li><li>It isn't told your domain name, and nothing about you, your users or messages.</li><li>It is run by someone else, so White Rabbit can't promise what it records.</li></ul>
    <p>To avoid that, test with a phone instead, as described under Address.</p>
    <footer><button type="button" class="btn quiet" onClick=${closeModal}>Cancel</button><button type="button" class="btn" onClick=${() => { closeModal(); go(); }}>Allow and test</button></footer><//>`;
}
const CADDY_TROUBLE = {
  rights: 'Linux only lets administrators use ports below 1024. Run this once on the server\'s computer, then press “Start again”:',
  busy: ({ blocker: b }) => tr`Another program already uses port ${b?.port ?? tr('that Caddy needs')} on this computer${b?.name ? `: ${b.name}` : ''}. Stop it, then press “Start again”.${/^caddy/i.test(b?.name ?? '') ? tr(' It looks like a Caddy that was started by hand.') : ''}`,
  unreachable: "Let's Encrypt couldn't connect to this server. The ports in the table have to be open in the firewall and the router. Caddy tries again by itself.",
  dns: "The domain name doesn't lead to this server yet, so there is no certificate. Caddy tries again by itself.",
  elsewhere: "Let's Encrypt reached another computer under this name, so there is no certificate. The router probably sends ports 80 and 443 to another server. Correct that, or use the check through DNS, which needs neither port.",
  ports: "With your ports, Let's Encrypt can't check the name over the web. Use the check through DNS or a self-signed certificate.",
  provider: "The certificate couldn't be fetched through DNS. The last line of the log says why. White Rabbit tries again every few hours.",
  access: "The company that manages your DNS refused the access data. Check the user name and the token, and enter them again.",
  slow: "The access data works, but the new DNS entry couldn't be seen in time. Some companies take longer than others, so try again. White Rabbit also does so every few hours.",
  later: "Let's Encrypt was asked too often and wants a break. Caddy tries again by itself.",
  caa: "The domain's CAA record doesn't allow Let's Encrypt. Change it at the company where you have the name.",
};
const caddyTrouble = (c) => { const t = CADDY_TROUBLE[c.problem]; return html`<p class="error">${typeof t === 'function' ? t(c) : t ? tr(t) : tr('Caddy reports a problem.')}${c.detail && c.problem !== 'busy' && c.problem !== 'rights' && html`<small class="detail">${heard(c.detail)}</small>`}</p>`; };
const STEPS = { caddy: 'Download Caddy, the web server that adds https', lego: 'Download lego, which gets the certificate', entry: 'Add an entry to your DNS', wait: 'Wait until the entry can be seen', check: "Let's Encrypt checks the name and makes the certificate", start: 'Start Caddy with the certificate' };
const lasted = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** What happens while a certificate is made: a bar, the steps and everything the server reports. */
function Progress({ p }) {
  const [, tick] = useState(0), log = useRef(), got = useRef(0), at = useRef(null), working = p.state === 'working';
  if (at.current !== p) { at.current = p; got.current = Date.now(); }
  useEffect(() => { if (!working) return undefined; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [working]);
  useEffect(() => { log.current.scrollTop = log.current.scrollHeight; }, [p.log.length]);
  const now = working ? p.now + Date.now() - got.current : p.ended ?? p.now, i = p.steps.indexOf(p.step), done = p.state === 'done';
  const within = p.limit ? Math.min(0.95, (now - p.since) / p.limit) : p.part, share = done ? 1 : (Math.max(0, i) + within) / p.steps.length;
  const time = (t) => new Date(t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return html`<div class="setup"><p role="status"><b>${done ? tr('The certificate is ready.') : working ? tr`Step ${i + 1} of ${p.steps.length}: ${tr(STEPS[p.step])}` : tr`Stopped at step ${i + 1} of ${p.steps.length}: ${tr(STEPS[p.step])}`}</b> <span class="muted">${lasted(now - p.began)}${working && p.limit ? tr`, this step takes up to ${lasted(p.limit)}` : ''}</span></p>
    <progress max="1" value=${share} aria-label="Progress of the certificate"></progress>
    <ol>${p.steps.map((id, n) => { const state = done || n < i ? 'yes' : n > i ? '' : working ? 'now' : 'no'; return html`<li key=${id} class=${state}><span aria-hidden="true">${{ yes: '✓', no: '✕', now: '●' }[state] ?? '○'}</span>${tr(STEPS[id])}</li>`; })}</ol>
    <pre ref=${log} tabindex="0" aria-label="What the server is doing">${p.log.map((l) => `${time(l.at)}  ${heard(l.text)}${l.times ? tr` Checked ${l.times} times.` : ''}`).join('\n')}</pre>
    <button type="button" class="btn quiet" onClick=${() => copy(p.log.map((l) => `${time(l.at)}  ${heard(l.text)}${l.times ? tr` Checked ${l.times} times.` : ''}`).join('\n'), tr('Log copied'))}>Copy the log</button></div>`;
}
/** Asks which certificate to use before anything is downloaded, then stays open until it is there or it is clear why not. */
function AskCaddy({ report, done }) {
  const { caddy, domain, web, letsEncrypt, providers, dnsProvider } = report, blocked = report.reach?.problem === 'taken' || caddy.problem === 'elsewhere' || (caddy.state !== 'running' && report.outside?.[80] === 'something');
  const [kind, setKind] = useState(caddy.state !== 'none' && caddy.kind !== 'web' ? caddy.kind : letsEncrypt && !blocked ? 'web' : 'dns'), [provider, setProvider] = useState(dnsProvider ?? providers[0].id);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [now, setNow] = useState(null), form = useRef(), open = useRef(true), chosen = providers.find((p) => p.id === provider);
  useEffect(() => () => { open.current = false; }, []);
  const go = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(Object.keys(chosen.fields).map((n) => [n, form.current.elements[n]?.value.trim() ?? '']));
    setBusy(true); setError(''); setNow(null);
    try {
      const began = report.caddy.progress?.began, look = async () => { const r = await api('GET', '/staff/address'); if (open.current && r.caddy?.progress && r.caddy.progress.began !== began) setNow(r.caddy); return r; };
      let ready = false;
      const sent = api('POST', '/staff/caddy', { agreed: true, certificate: kind, ...(kind === 'dns' && { provider, values }) }).finally(() => { ready = true; });
      sent.catch(() => {});
      while (!ready && open.current) { await Promise.race([sent.catch(() => {}), new Promise((x) => setTimeout(x, 1000))]); if (!ready) await look().catch(() => {}); }
      let r = await sent;
      for (let miss = 0; open.current && (r.caddy.state === 'asking' || r.caddy.progress?.state === 'working') && miss < 30;) { setNow(r.caddy); await new Promise((x) => setTimeout(x, 1000)); try { r = await look(); miss = 0; } catch { miss++; } }
      done?.(r);
      if (!open.current) return;
      setNow(r.caddy);
    } catch (x) { setError(x.message); done?.(await api('GET', '/staff/address').catch(() => null)); }
    setBusy(false);
  };
  const choice = (value, title, text, off) => html`<label class="choice"><input type="radio" name="kind" checked=${kind === value} disabled=${!!busy || off} onChange=${() => setKind(value)} /><span><b>${title}</b>${text}</span></label>`;
  const shared = html`Let's Encrypt learns your domain name and this server's internet address. All its certificates are listed in public logs, so anyone can find out that ${domain} exists.`;
  if (now?.progress && (busy || !error)) {
    const p = now.progress, ready = p.state === 'done', self = now.kind === 'self';
    return html`<${Dialog} wide title=${ready ? tr('The certificate is ready') : p.state === 'working' ? tr`Setting up the certificate for ${domain}` : tr("The certificate isn't ready")}><${Progress} p=${p} />
      ${ready ? html`<p>${self ? tr('Browsers warn people about a self-signed certificate. The fingerprint to compare is under Address.') : tr('It is renewed by itself.')} Now test from the internet under Address.</p>` : p.state === 'working' ? html`<p class="muted">You can close this window. The work goes on, and the Address page shows the same view.</p>` : now.problem && caddyTrouble({ ...now, detail: '' })}${now.command && html`<code>${now.command}</code>`}
      <footer>${!ready && !busy && html`<button type="button" class="btn quiet" onClick=${() => setNow(null)}>Change the settings</button>`}<button type="button" class="btn" onClick=${closeModal}>Close</button></footer><//>`;
  }
  return html`<${Dialog} title="Let White Rabbit set up the certificate?"><form ref=${form} onSubmit=${go}><p>Browsers need https, and https needs a certificate for ${domain}. White Rabbit can set one up.</p>
    ${choice('web', tr("Let's Encrypt, checked over the web"), !letsEncrypt ? html`<small>Not possible with your ports. This check needs outside port 80 or 443, and you use neither.</small>` : html`<small>People get in without a warning. ${blocked ? html`<b>It can't work while ports 80 and 443 lead to another computer.</b>` : tr`${web.publicPort === 443 ? tr('Outside port 443 has') : tr`Outside port 80 has to lead to port ${web.httpPort} on this computer, and outside port ${web.publicPort} has`} to be open.`} ${shared}</small>`, !letsEncrypt)}
    ${choice('dns', tr("Let's Encrypt, checked through DNS"), html`<small>People get in without a warning, and ports 80 and 443 can stay closed or belong to another server. White Rabbit proves that the name is yours with a short-lived entry in your DNS. ${shared}</small>`)}
    ${kind === 'dns' && html`<div class="dns"><${Field} label="Who manages your DNS?"><select value=${provider} onChange=${(e) => setProvider(e.target.value)}>${providers.map((p) => html`<option value=${p.id}>${p.name}${p.free ? tr(' (free)') : ''}</option>`)}</select><//>
      ${Object.entries(chosen.fields).map(([name, label]) => html`<${Field} key=${name} label=${heard(label)} name=${name} type=${/USER/.test(name) ? 'text' : 'password'} autocomplete="off" spellcheck=${false} maxlength="500" required=${dnsProvider !== provider} placeholder=${dnsProvider === provider ? tr('Saved. Leave empty to keep it.') : ''} />`)}
      ${chosen.help && html`<p class="muted">${heard(chosen.help)}</p>`}
      <p class="muted"><b>This access data can change your DNS entries.</b> It is stored on the server's computer in White Rabbit's data folder, because the certificate has to be renewed every few weeks. Anyone who can read that folder can read it, so don't share backups of it. It is sent only to ${chosen.name}.</p>
      <p class="muted">To see whether the entry has arrived, White Rabbit asks ${report.windows ? tr("Cloudflare's public name servers, which then see the domain name") : tr("this computer's name servers")}.</p>
      <p class="muted">Yours isn't in the list? No-IP and FreeDNS (afraid.org) don't work with this check. A name from one of the free companies does.</p></div>`}
    ${choice('self', tr('Self-signed'), html`<small>Made on this computer, so no one else learns about it. <b>But every browser warns people, and they have to click past it.</b> Someone in between could then pose as your server and read along without anyone noticing. The desktop app is safe if people compare the fingerprint once.</small>`)}
    ${caddy.state === 'none' && html`<p class="muted">White Rabbit downloads Caddy ${caddy.version}${kind === 'dns' ? tr(' and lego, two free open source programs') : tr(', a free open source web server')}, from github.com, which sees this server's internet address. The files are checked before they run. Later server versions update them the same way.</p>`}
    ${caddy.state !== 'none' && kind === 'dns' && html`<p class="muted">White Rabbit downloads lego, a free open source program, from github.com, which sees this server's internet address. The file is checked before it runs.</p>`}
    ${busy && html`<p role="status"><b>Starting…</b></p>`}${error && html`<p class="error" role="alert">${error}</p>`}
    <footer><button type="button" class="btn quiet" onClick=${closeModal}>${busy ? tr('Close') : tr('Not now')}</button><button class="btn" disabled=${busy}>${error ? tr('Try again') : tr('Set it up')}</button></footer></form><//>`;
}
function AskPorts({ router, name, ports, go }) {
  const list = ports.map((p) => `${p.protocol} ${router ? p.outside : p.port} (${heard(p.why)})`).join(', ');
  return html`<${Dialog} title=${router ? tr('Open the ports in the router?') : tr("Open this computer's firewall?")}>
    ${router ? html`<p>White Rabbit asks your router, ${name}, to send these ports to this computer: <b>${list}</b>.</p><p>Anyone on the internet can then connect to them. That is what lets people in, and it also means strangers can knock. The router closes them a day after the server stops, or when you press “Close them again”. A few routers only keep such entries until someone removes them.</p>`
      : html`<p>These ports are opened for incoming connections: <b>${list}</b>. Nothing else changes.</p><p>Your system asks for administrator rights <b>on the screen of the computer that runs the server</b>. Accept it there.</p>`}
    <footer><button type="button" class="btn quiet" onClick=${closeModal}>Cancel</button><button type="button" class="btn" onClick=${() => { closeModal(); go(); }}>${router ? tr('Open them in the router') : tr('Open them in the firewall')}</button></footer><//>`;
}
const cell = (value, words) => { const [text, kind] = words[value] ?? [tr('Not known'), '']; return html`<td class=${kind}>${text}</td>`; };
/** All ports with their status along the way: this computer, its firewall, the router and the internet. */
function Ports({ ready, tested, caddy }) {
  const [r, setR] = useState(null), [busy, setBusy] = useState('');
  const load = async (job) => { const x = await attempt(job); setR(x ?? (await attempt(api('GET', '/staff/ports')))); setBusy(''); };
  useEffect(() => { load(api('GET', '/staff/ports')); }, [ready, tested, caddy?.state, caddy?.kind]);
  if (!r) return html`<p class="muted" role="status">Looking at the ports, the firewall and the router…</p>`;
  const change = (where, props) => openModal(AskPorts, { ...props, go: () => { setBusy(where); load(api('POST', `/staff/ports/${where}`, { agreed: true })); } });
  const shut = r.ports.filter((p) => p.firewall === 'closed' || p.firewall === 'unknown'), missing = r.ports.filter((p) => p.router === 'closed' || p.router === 'unknown'), taken = r.ports.filter((p) => p.router === 'other');
  const idle = !caddy ? tr('It adds https in front of White Rabbit.') : caddy.state === 'none' ? tr('It adds https. Set up the certificate first.') : caddy.state === 'asking' || caddy.progress?.state === 'working' ? tr('It starts when the certificate is here.') : caddy.problem ? tr('The certificate setup stopped. See above.') : tr('It waits for a certificate.');
  return html`<div class="table"><table><thead><tr><th>Port</th><th>Program</th><th>Firewall</th><th>Router</th><th>From the internet</th></tr></thead><tbody>
    ${r.ports.map((p) => html`<tr key=${`${p.protocol}${p.outside}`}><td><b>${p.protocol} ${p.outside}</b><small>${heard(p.why)}${p.outside !== p.port && tr`, port ${p.port} on this computer`}</small></td>
      <td class=${p.running ? 'yes' : p.running === false ? 'no' : ''}>${heard(p.program)}${tr(': ')}${p.running ? tr('running') : p.running === false ? tr('not running') : tr('not known')}${p.running === false && p.program === 'Caddy' && html`<small>${idle}</small>`}</td>
      ${cell(p.firewall, { open: [tr('Open'), 'yes'], closed: [tr('Closed'), 'no'], off: [tr('No firewall'), ''], docker: [tr('Docker opens it'), ''], unknown: [tr('Only an administrator can see it'), ''] })}
      ${cell(p.router, { open: [tr('Open'), 'yes'], closed: [tr('Closed'), 'no'], other: [tr('Sent to another computer'), 'no'] })}
      ${p.protocol === 'UDP' ? html`<td>Can't be tested. Try a call.</td>` : cell(String(p.reached), { true: [tr('Reachable'), 'yes'], false: [tr('Not reachable'), 'no'], other: [tr('Another computer answers'), 'no'], something: [tr('Something answers'), ''], null: [tr('Not tested'), ''] })}</tr>`)}</tbody></table></div>
    ${busy ? html`<p role="status"><b>${busy === 'firewall' ? tr("Waiting for the firewall. Accept the question on the server's screen.") : tr('Asking the router…')}</b></p>`
      : html`${r.router ? html`<p class="muted">Your router (${r.router.name}) accepts UPnP, so White Rabbit can open the ports there.${r.router.shared ? '' : tr(' Ports that you forwarded by hand may show as closed here.')}</p>` : !r.docker && html`<p class="muted">No router that accepts UPnP was found, so forward the ports by hand in step 3.</p>`}
        ${r.router?.shared && html`<p class="error">${PROBLEMS.shared()}</p>`}
        ${taken.length > 0 && html`<p class="error">Your router already sends ${taken.map((p) => `${p.protocol} ${p.outside}`).join(', ')} to another computer. Remove that entry in the router first.</p>`}
        ${!ready ? html`<p class="muted">Enter a domain name above before you open anything. Without one, open ports are of no use.</p>`
          : html`<footer>${r.router && r.ports.some((p) => p.router === 'open') && html`<button type="button" class="btn quiet" onClick=${() => { setBusy('router'); load(api('DELETE', '/staff/ports/router')); }}>Close them again in the router</button>`}
            ${shut.length > 0 && html`<button type="button" class="btn" onClick=${() => change('firewall', { ports: shut })}>Open the firewall…</button>`}
            ${r.router && !r.router.shared && missing.length > 0 && html`<button type="button" class="btn" onClick=${() => change('router', { router: true, name: r.router.name, ports: missing })}>Open the router…</button>`}</footer>`}`}`;
}
function Address() {
  const [a, setA] = useState(null), [busy, setBusy] = useState(false), box = useRef(), testing = useRef(false), latest = useRef(null), reach = state.staff?.reach;
  useEffect(() => { attempt(api('GET', '/staff/address')).then((r) => r && setA(r)); }, [reach?.at]);
  latest.current = a;
  const waiting = a?.caddy?.state === 'asking' || a?.caddy?.progress?.state === 'working' || (a?.caddy?.state === 'running' && !a.caddy.certificate);
  useEffect(() => { if (!waiting) return undefined; const t = setInterval(() => api('GET', '/staff/address').then(setA, () => {}), 2000); return () => clearInterval(t); }, [waiting]);
  if (!a) return html`<p>Loading…</p>`;
  const offer = (r) => openModal(AskCaddy, { report: r, done: (x) => x && setA(x) }), missing = (r) => !!r.domain && !!r.caddy && (r.caddy.state === 'none' || (r.caddy.kind === 'web' && !r.letsEncrypt)), fixable = (r) => !!r.domain && !!r.caddy && ['https', 'certificate', 'taken'].includes(r.reach?.problem);
  const test = async () => { setBusy(true); const r = await attempt(api('POST', '/staff/address/test', { agreed: true })); if (r) { setA(r); if (fixable(r)) offer(r); } setBusy(false); };
  const rename = async (f) => {
    const n = (name) => (f.has(name) ? Number(f.get(name) || 0) : undefined);
    const r = await api('PUT', '/staff/address', { domain: f.get('domain'), publicPort: n('publicPort'), httpsPort: n('httpsPort'), httpPort: n('httpPort') });
    setA(r); latest.current = r;
    if (missing(r) && !testing.current) setTimeout(() => offer(r), 300); // after “Save and close” has closed the settings
  };
  /** Buttons that use the settings save them first, so nothing that was typed is lost. */
  const saved = async () => { const form = box.current.querySelector('form[data-unsaved]'); testing.current = true; const ok = !form || (await form.save()); testing.current = false; return ok; };
  const ask = async () => { if (await saved()) openModal(AskTest, { go: test }); }, setUp = async () => { if (await saved()) offer(latest.current); };
  const ok = a.reach?.state === 'ok', failed = a.reach?.state === 'failed', now = failed ? STEP_OF[a.reach.problem] : -1;
  const domain = a.domain ?? 'chat.example.com', near = a.near ?? tr("this computer's local address"), web = a.caddy && a.caddy.kind !== 'web' && a.web.publicPort !== 443 ? { ...a.web, httpPort: 0 } : a.web, own = !a.docker && !a.ownCertificate && !a.external, standard = web.publicPort === 443 && web.httpsPort === 443 && web.httpPort === 80;
  const forward = !own ? [...(a.ownCertificate || a.external ? [] : [['TCP', 80, 80]]), ['TCP', a.webPort, a.webPort]] : [...(web.httpPort ? [['TCP', 80, web.httpPort]] : []), ['TCP', web.publicPort, web.httpsPort]];
  const command = (text) => html`<span class="copy-row"><code>${text}</code><button type="button" class="btn quiet" onClick=${() => copy(text)}>Copy</button></span>`;
  const byHand = html`Install Caddy from caddyserver.com on this computer, then run this and keep it running. It gets the certificate by itself.${standard ? command(`caddy reverse-proxy --from ${domain} --to 127.0.0.1:${a.port}`) : html` ${command(a.windows ? '.\\white-rabbit.cmd network' : './white-rabbit network')} It writes the settings for your ports and shows the command to start Caddy.`}`;
  const c = a.caddy, removeCaddy = () => confirm({ title: tr('Remove Caddy?'), text: tr`People can no longer reach this server at ${domain}, unless another web server takes over.`, action: tr('Remove Caddy'), danger: true, onYes: async () => { const r = await attempt(api('DELETE', '/staff/caddy')); if (r) setA(r); } });
  const again = async () => { if (!(await saved())) return; const r = await attempt(api('POST', '/staff/caddy', { agreed: true, certificate: c.kind, provider: a.dnsProvider })); if (r) setA(r); };
  const encryption = a.external ? html`Your settings say that a web server on another computer passes people on to this one, so that server needs the certificate for ${domain}. The README says how to set it up.` : !c ? html`Browsers need it for calls and keys. ${byHand}`
    : c.state === 'none' ? html`Browsers need it for calls and keys. ${a.domain ? html`White Rabbit can set it up, with a certificate from Let's Encrypt or a self-signed one.<div><button type="button" class="btn" onClick=${setUp}>Set up the certificate…</button></div>` : tr('Once you have entered a domain name, White Rabbit can set it up for you.')}<details><summary>Do it by hand instead</summary>${byHand}</details>`
      : html`${c.state === 'asking' || c.progress?.state === 'working' ? html`<p role="status"><b>White Rabbit is getting the certificate.</b> The progress is above.</p>` : c.state !== 'running' ? html`<p class="error" role="alert"><b>Caddy, which adds https, isn't running.</b></p>`
        : !c.certificate ? html`<p role="status"><b>Caddy is running and asks for the certificate.</b> That takes about a minute once the ports in the table are open in the firewall and the router.</p>`
          : c.kind === 'self' ? html`<p role="status"><b>Caddy is running with a self-signed certificate.</b> Browsers warn people about it. In the desktop app, they compare this fingerprint, so give it to them in person or over a channel you trust:</p>${command(c.certificate.fingerprint)}`
            : html`<p class="good" role="status"><b>Caddy is running and has a certificate for ${domain}.</b> It is renewed by itself.</p>`}
        ${c.problem && caddyTrouble(c)}${c.command && command(c.command)}
        <footer><button type="button" class="btn quiet" onClick=${removeCaddy}>Remove Caddy</button><button type="button" class="btn quiet" onClick=${setUp}>Change the certificate…</button>${c.state !== 'asking' && (c.state !== 'running' || (c.problem && !c.certificate)) && html`<button type="button" class="btn" onClick=${again}>${c.state === 'running' ? tr('Try again now') : tr('Start again')}</button>`}</footer>`;
  const steps = [
    [tr('Get a domain name and point it here'), html`Buy one, or use a free one such as those from duckdns.org, dynu.com or desec.io. At that company, set its A record to ${a.ip ? html`<b>${a.ip}</b>, which is this server's internet address` : tr("this server's internet address. The test shows it, and your router does too")}. Then enter the name above. Changes can take up to an hour.`],
    a.docker ? [tr('Check the certificate'), html`Docker's Caddy gets it by itself once the other steps are done. <code>docker compose logs caddy</code> says what is missing.`]
      : a.ownCertificate ? [tr('Check your certificate'), tr('It has to be valid for the name above, and not expired.')]
        : [tr('Turn on encryption'), encryption],
    [tr('Open the way through the router'), html`If the table above says it accepts UPnP, use the button there. Otherwise look for “port forwarding”, “NAT” or “virtual servers” in the router and forward these:<ul class="points">${[...forward, ['UDP', a.callPort, a.callPort]].map(([kind, from, to]) => html`<li>${kind} ${from} from outside to <b>${near}</b>, port ${to}</li>`)}</ul> On a rented server, allow them in the provider's firewall instead.<small>If the router's own internet address starts with 10., 192.168., 172.16 to 172.31 or 100.64 to 100.127, your provider shares it between customers and this can't work. Ask them for a public address, or use a rented server.</small>`],
    !a.docker && [tr('Open this computer\'s firewall'), html`Use the button under the table, or do it yourself. ${a.windows ? tr('Right-click Start, open the terminal as administrator, go to the server\'s folder and run:') : tr('In the server\'s folder, run:')}${command(a.windows ? '.\\white-rabbit.cmd firewall --apply' : 'sudo ./white-rabbit firewall --apply')}`],
  ].filter(Boolean);
  return html`<div ref=${box}>
    <h3>What people type to join</h3>
    ${a.address ? html`<div class="copy-row"><input readonly class="address" aria-label="Address of this server" value=${a.address} onFocus=${(e) => e.target.select()} /><button type="button" class="btn" onClick=${() => copy(a.address, tr('Address copied'))}>Copy</button></div><p class="muted">They open it in a browser, or enter it in the desktop app. New people also need an invite link, which starts with this address.</p>`
      : html`<p><b>Nothing yet.</b> Right now this server only opens on this computer. Give it a domain name, and people type that.</p>`}
    ${a.docker ? html`<p class="muted">The name comes from DOMAIN in your Docker setup.</p>` : html`<${Form} key=${`${a.domain} ${Object.values(a.web)}`} save onSubmit=${rename}><${Field} label="Domain name" name="domain" maxlength="253" autocomplete="off" autocapitalize="none" spellcheck=${false} placeholder="chat.example.com" defaultValue=${a.domain ?? ''} />
      ${own && html`<details open=${!standard}><summary>Use other ports than 80 and 443</summary>
        <${Field} label="Port that people use from outside" hint=${tr`443 is the only one that can be left out of the address. With 8443, people type https://${domain}:8443.`} type="number" name="publicPort" min="1" max="65535" required defaultValue=${web.publicPort} />
        <div class="two"><${Field} label="Https port on this computer" hint="Where the router sends the port above." type="number" name="httpsPort" min="1" max="65535" required defaultValue=${web.httpsPort} />
        <${Field} label="Certificate check on this computer" hint="Where the router sends outside port 80. Enter 0 if port 80 can't be used." type="number" name="httpPort" min="0" max="65535" required defaultValue=${a.web.httpPort} /></div>
        <p class="muted">Let's Encrypt only checks a name through outside port 80 or 443. If neither leads here, choose the check through DNS in the next step. After a change, people have to use the new address, and the desktop app needs it added again.</p></details>`}<//>`}
    ${ok && html`<p class="good" role="status"><b>People on the internet can reach this server.</b> Confirmed ${when(a.reach.at)}.</p>${c?.kind === 'self' && html`<p class="muted">Their browser warns them first, because the certificate is self-signed.</p>`}`}
    ${c?.progress && c.progress.state !== 'done' && html`<h3>Certificate</h3><${Progress} p=${c.progress} />${c.progress.state === 'failed' && c.problem && caddyTrouble({ ...c, detail: '' })}${c.progress.state === 'failed' && html`<footer><button type="button" class="btn" onClick=${setUp}>Set up the certificate…</button></footer>`}`}
    ${failed && html`<div class="bad-box" role="alert"><b>People on the internet can't reach this server${c?.progress?.state === 'working' ? tr(' yet') : ''}.</b><p>${c?.progress?.state === 'working' ? tr('The certificate is being made. When it is ready, test again.') : html`${PROBLEMS[a.reach.problem]?.(a)} ${tr`Start with step ${now + 1} below${a.reach.problem === 'port' && !a.docker ? tr(', then step 4') : ''}, and test again.`}`}</p>${fixable(a) && !c.progress && html`${c.problem && caddyTrouble(c)}<button type="button" class="btn" onClick=${setUp}>Set up the certificate…</button>`}</div>`}
    <footer>${failed && html`<button type="button" class="btn quiet" onClick=${async () => { const r = await attempt(api('POST', '/staff/address/private')); if (r) setA(r); }}>I only use it on this computer</button>`}
      <button type="button" class=${ok ? 'btn quiet' : 'btn'} disabled=${busy} onClick=${ask}>${busy ? tr('Testing…') : a.reach && a.reach.state !== 'private' ? tr('Test again') : tr('Test from the internet')}</button></footer>
    ${a.address && !ok && html`<p class="muted">Or test without any outside website: turn off Wi-Fi on a phone and open the address above. When the phone gets through, this page says so by itself.</p>`}
    <h3>Ports, and where they are open</h3><${Ports} ready=${!!a.address} tested=${a.reach?.at} caddy=${c} />
    <h3>How to let people in</h3><ol class="how">${steps.map(([title, text], i) => html`<li key=${i} class=${i === now || (now === 2 && i === 3) ? 'now' : ''}><b>${i + 1}. ${title}</b><div>${text}</div></li>`)}</ol></div>`;
}

export const waitingCount = () => (state.staff ? state.staff.requests + state.staff.reports : 0);
export const staffTabs = () => [
  ['Requests', Requests, state.staff?.requests], ['Reports', Reports, state.staff?.reports], level() >= 2 && ['People', People], ['Bans', Bans], level() >= 2 && ['Audit log', Log],
  level() === 3 && ['Communities', Communities], level() === 3 && ['Address', Address], level() === 3 && ['Server check', ServerCheck], (level() === 3 || (level() === 2 && state.info?.api >= 9)) && ['General', General], level() === 3 && ['Streaming', Streaming], level() === 3 && ['Network', Network], mayUpdate() && ['Updates', ServerUpdate]].filter(Boolean);
export const StaffDialog = ({ open: first }) => html`<${Tabs} title="Server administration" area="server" cls="has-scope of-server" scope=${html`<${Scope}>For the people who run this server. It gives no rights inside communities.<//>`} huge first=${first} note=${html`${tr`Server version ${state.staff?.version ?? tr('unknown')} · App version ${VERSION}`}<${PreLabel} on=${appIsPre()} />`} tabs=${staffTabs()} />`;
