// Dialogs for creating things and changing settings.
import { LANGUAGES, heard, tr } from './i18n.js';
import { VERSION } from './version.js';
import { api, attempt, channelName, desktop, findChannel, fixedLanguage, go, others, prefs, server, set, setPrefs, signOut, signedOut, state, toast, update, upload, written } from './store.js';
import { Avatar, Dialog, Field, Form, Icon, IconButton, Toggle, closeModal, Scope, confirm, copy, html, initials, openModal, percent, pickFile, pickImage, useEffect, useRef, useState, when, onPhone, openMenu } from './ui.js';
import { VideoTab } from './camera.js';
import { applyInput, canListen, chooseKey, isPreparing, stopChoosing, watchLevel } from './mic.js';
import { applyOutput, call, currentTake, deleteTake, finishTake, isTesting, listening, playTake, recordTake, recorded, restartMic, stopTest, testMic } from './voice.js';
import { changeNumber, deleteAccount, replaceKeys } from './crypto.js';
import { LONGEST, SOUNDS, setOwn, setWanted, tryOut } from './sounds.js';
import { CHANNEL_PERMS, P, PERM_GROUPS, isPlace, permLabel, topOrder } from './perms.js';
import { level } from './staff.js';
import { canPreview } from './previews.js';
import { CopiedRoles, copiedIn, ForumsTab, LimitsTab } from './communities.js';
import { ShortcutsTab } from './shortcuts.js';
import { AppUpdate, PreLabel, appIsPre } from './updates.js';
import { pickLogo } from './logo.js';
import { AboveField } from './above.js';
import { WhatsNew } from './whatsnew.js';
import { HelpMark } from './manual.js';

const onlyHere = (address) => /^(localhost|127\.0\.0\.1)$/.test(new URL(address).hostname);
/** Someone who runs the server and opens it as localhost still gets a link that works for others, once it has a domain name. */
const inviteBase = () => (onlyHere(server) && state.config.address) || server;
export const inviteLink = (code) => `${inviteBase()}/invite/${code}`;

/** The settings pages. A section with unsaved text stays in the page while another one is shown, and Save covers them all. */
export function Tabs({ title, tabs, huge, first, note, scope, cls, area }) {
  const list = tabs.filter(Boolean), [at, setAt] = useState(first ?? list[0][0]), [kept, setKept] = useState([]), [busy, setBusy] = useState(false), box = useRef();
  const here = Math.max(0, list.findIndex((t) => t[0] === at)), current = list[here][0], section = (name) => box.current.querySelector(`[data-section="${name}"]`);
  const show = (name) => {
    if (name === current) return;
    const unsaved = !!section(current).querySelector('form[data-unsaved]');
    setKept((k) => [...k.filter((x) => x !== current && x !== name), ...(unsaved ? [current] : [])]);
    setAt(name);
  };
  const save = async (close) => {
    setBusy(true);
    try {
      for (const form of box.current.querySelectorAll('form[data-unsaved]')) {
        const ok = form.checkValidity() && (await form.save());
        if (!ok) { show(form.closest('[data-section]').dataset.section); setTimeout(() => form.reportValidity(), 50); return; }
      }
      if (!(await written())) return; // the message about it is already on screen
      if (close) {
        closeModal();
        if (!state.guildId && !state.channelId && state.guilds.size) go([...state.guilds.keys()][0]);
      }
      toast(tr('Settings saved'));
    } finally { setBusy(false); }
  };
  const arrow = (by, side, label) => { const to = list[here + by]?.[0]; return html`<button type="button" class=${`step ${side}`} disabled=${!to} aria-label=${to ? `${label}: ${tr(to)}` : label} title=${to && tr(to)} onClick=${() => show(to)}><${Icon} name="down" size=${20} /><span>${to && tr(to)}</span></button>`; };
  return html`<${Dialog} title=${title} wide huge=${huge} cls=${cls}>${scope}<div class="settings" ref=${box}>
    <div class="tabs" role="tablist">${list.map(([name, , n]) => html`<button type="button" role="tab" aria-selected=${name === current} onClick=${() => show(name)}>${tr(name)}${n > 0 && html` <span class="badge">${n}</span>`}</button>`)}</div>
    <div class="tab-main">${list.length > 1 && html`<div class="steps">${arrow(-1, 'back', tr('Previous section'))}<div class="step-name"><h3>${onPhone() ? html`<button type="button" class="section-pick" aria-haspopup="menu" onClick=${(e) => openMenu(e, list.map(([name, , n]) => [tr(name), () => show(name), { check: name === current, side: n > 0 ? n : undefined }]))}>${tr(current)}<${Icon} name="down" size=${18} /></button>` : tr(current)}</h3><${HelpMark} place=${`${area}/${current}`} /></div>${arrow(1, 'next', tr('Next section'))}</div>`}
      ${list.filter(([name]) => name === current || kept.includes(name)).map(([name, Body]) => html`<div class="tab-body" role="tabpanel" key=${name} data-section=${name} hidden=${name !== current}><${Body} /></div>`)}</div></div>
    <footer class="save-bar">${note && html`<small class="versions">${note}</small>`}<button type="button" class="btn quiet" disabled=${busy} onClick=${() => save(false)}>Save</button><button type="button" class="btn" disabled=${busy} onClick=${() => save(true)}>${busy ? tr('Saving…') : tr('Save and close')}</button></footer><//>`;
}

/* ---------- creating and joining ---------- */

export function GuildDialog() {
  const allowed = state.info?.api >= 7 ? state.me.mayCreate : state.config.createServers === 'everyone' || level() > 1;
  return html`<${Dialog} title="Add a community"><p>${state.config.name} is the server. It can host several communities, and each has its own channels, members, roles and admins.</p>
    ${allowed && html`<${Form} action="Create community" onSubmit=${async (f) => { const r = await api('POST', '/guilds', { name: f.get('name') }); closeModal(); go(r.id); }}>
      <${Field} label="Name of your new community" hint="You become its owner. Running the server stays with its SuperAdmin." name="name" required minlength="2" maxlength="100" defaultValue=${tr`${state.me.displayName}'s community`} autofocus /><//>`}
    ${allowed ? html`<hr />` : state.info?.api >= 7 && html`<p class="muted">To create one here, ask the SuperAdmin of this server for an invitation.</p>`}
    <${Form} action="Join" onSubmit=${async (f) => {
      const text = f.get('code').trim();
      let other = null; // the address of another White Rabbit server, or an invite to one
      if (/^https?:\/\/|[.:]/i.test(text)) { try { other = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { throw new Error(tr("That doesn't look like an invite or an address.")); } }
      if (other && other.origin !== server) {
        if (desktop) { const error = await desktop.add(text); if (error) throw new Error(heard(error)); } else window.open(other, '_blank', 'noopener');
        return closeModal();
      }
      const r = await api('POST', `/invites/${encodeURIComponent(text.split('/').pop())}`);
      closeModal();
      if (r.create) { state.me = { ...state.me, mayCreate: true }; openModal(GuildDialog); } else go(r.id);
    }}>
      <${Field} label="Or enter an invite link, or the address of another White Rabbit server" hint=${desktop ? tr('You stay connected to all servers. Each has an account and keys of its own, and none learns about the others.') : tr('Other addresses open in a tab of their own. The desktop app shows everything in one list.')} name="code" required placeholder=${inviteLink('AbC123')} /><//><//>`;
}
export function JoinInvite({ code }) {
  const [info, setInfo] = useState(null);
  useEffect(() => { api('GET', `/invites/${encodeURIComponent(code)}`).then(setInfo, (e) => setInfo({ error: e.message })); }, []);
  const done = () => { state.invite = null; closeModal(); };
  return html`<${Dialog} title="Invitation">${!info ? html`<p>Loading…</p>` : info.error ? html`<p>${info.error}</p><footer><button type="button" class="btn" onClick=${done}>Close</button></footer>`
    : info.create ? html`<p>${info.create === 1 ? tr`The SuperAdmin of ${state.config.name} invites you to create a community of your own here.` : tr`The SuperAdmin of ${state.config.name} invites you to create up to ${info.create} communities of your own here.`}</p><${Form} action="Accept" onSubmit=${async () => { await api('POST', `/invites/${encodeURIComponent(code)}`); state.me = { ...state.me, mayCreate: true }; done(); openModal(GuildDialog); }} />`
    : html`<p>You're invited to <b>${info.name}</b>, which has ${info.members} ${info.members === 1 ? tr('member') : tr('members')}.</p>
      <${Form} action="Join" onSubmit=${async () => { const r = await api('POST', `/invites/${encodeURIComponent(code)}`); done(); go(r.id, null, { replace: true }); }} />`}<//>`;
}
export function InviteDialog({ g }) {
  const [hours, setHours] = useState(168), [uses, setUses] = useState(0), [code, setCode] = useState('');
  useEffect(() => { setCode(''); attempt(api('POST', `/guilds/${g.id}/invites`, { hours, maxUses: uses })).then((r) => setCode(r?.code ?? '')); }, [hours, uses]);
  return html`<${Dialog} title=${tr`Invite people to ${g.name}`}>
    <div class="copy-row"><input readonly aria-label="Invite link" value=${code ? inviteLink(code) : tr('Creating…')} onFocus=${(e) => e.target.select()} /><button type="button" class="btn" disabled=${!code} onClick=${() => copy(inviteLink(code), tr('Invite link copied'))}>Copy</button></div>
    ${onlyHere(inviteBase()) && html`<p class="warning">This link only works on this computer, because this server has no public address yet. ${level() === 3 ? tr('Give it a domain name first. The guide explains how under “Let other people in”.') : ''}</p>`}
    <div class="two"><${Field} label="Expires"><select value=${hours} onChange=${(e) => setHours(Number(e.target.value))}>${[[1, tr('in 1 hour')], [24, tr('in 1 day')], [168, tr('in 7 days')], [0, tr('never')]].map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select><//>
    <${Field} label="Can be used"><select value=${uses} onChange=${(e) => setUses(Number(e.target.value))}>${[[0, tr('any number of times')], [1, tr('once')], [10, tr('10 times')], [50, tr('50 times')]].map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select><//></div><//>`;
}
const KINDS = [['text', 'hash', () => tr('Text')], ['voice', 'volume', () => tr('Voice')], ['forum', 'forum', () => tr('Forum')], ['watch', 'tv', () => tr('Watch2Gether')], ['calendar', 'calendar', () => tr('Calendar')]];
export function ChannelDialog({ g, parentId = null, category, kind: first = 'text' }) {
  const [kind, setKind] = useState(first), name = useRef(), given = (k) => ({ forum: tr('Forum'), watch: 'Watch2Gether', calendar: tr('Calendar') })[k] ?? '';
  const kinds = KINDS.filter(([k]) => k === 'text' || k === 'voice' || state.info?.api >= (k === 'calendar' ? 6 : 4));
  /** The two special ones start with a name, which can be changed. */
  const choose = (k) => { if (name.current.value === given(kind)) name.current.value = given(k); setKind(k); };
  return html`<${Dialog} title=${category ? tr('Create category') : tr('Create channel')}><${Form} action="Create" onSubmit=${async (f) => {
    const type = category ? 'category' : f.get('type');
    const r = await api('POST', `/guilds/${g.id}/channels`, { type, name: f.get('name'), parentId, private: !!f.get('private'), openHistory: !!f.get('history') });
    closeModal();
    if (type !== 'category' && type !== 'voice') go(g.id, r.id);
  }}>${!category && html`<fieldset class="choice kinds"><legend>Type</legend>${kinds.map(([k, icon, say]) => html`<label><input type="radio" name="type" value=${k} checked=${k === kind} onChange=${() => choose(k)} /><${Icon} name=${icon} /> ${say()}</label>`)}</fieldset>
      ${kind === 'forum' && html`<p class="muted">Categories with topics and replies, end-to-end encrypted like messages.</p>`}${kind === 'watch' && html`<p class="muted">Shows the website w2g.tv, where people watch videos together. It isn't part of White Rabbit, so everyone is warned before it opens.</p>`}${kind === 'calendar' && html`<p class="muted">Events with invitations, answers and reminders, end-to-end encrypted like messages. Whoever may write in it can add events.</p>`}`}
    <${Field} label="Name"><input ref=${name} name="name" required maxlength="60" autofocus defaultValue=${given(first)} /><//>
    ${!category && kind === 'forum' && html`<label class="toggle"><span>New members can read earlier posts<small>Covers posts written while this is on. Someone who has them must be online to pass on the keys. You can change it later.</small></span><input type="checkbox" role="switch" name="history" /></label>`}
    ${!category && kind === 'calendar' && html`<label class="toggle"><span>New members can read earlier events<small>Covers events added while this is on. Someone who has them must be online to pass on the keys. You can change it later.</small></span><input type="checkbox" role="switch" name="history" defaultChecked /></label>`}
    <label class="toggle"><span>Private<small>Only roles you add in its permissions can see it.</small></span><input type="checkbox" role="switch" name="private" /></label><//><//>`;
}
/** A line in the channel list, with or without words on it. */
export function SeparatorDialog({ g, parentId = null, after }) {
  return html`<${Dialog} title="Add a separator"><${Form} action="Add" onSubmit=${async (f) => { await api('POST', `/guilds/${g.id}/channels`, { type: 'separator', name: f.get('name'), parentId, after }); closeModal(); }}>
    <${Field} label="Text on the line (optional)" name="name" maxlength="60" autofocus autocomplete="off" hint="Everyone who sees the channels around it sees the line. Drag it to move it." /><//><//>`;
}
/** Another way to move things than dragging, which needs a mouse. */
export function MoveChannel({ g, c }) {
  return html`<${Dialog} title=${tr`Move ${c.name || tr('Separator')}`}><${Form} action="Move" onSubmit=${async (f) => { const parentId = f.get('parent') || null, list = (parentId ? g.channels.filter((x) => x.parentId === parentId) : topOrder(g.channels)).filter((x) => x !== c); list.splice(parentId || !isPlace(c) ? list.length : list.findLastIndex(isPlace) + 1, 0, c); await api('PUT', `/guilds/${g.id}/channel-order`, { groups: [{ parentId, ids: list.map((x) => x.id) }] }); closeModal(); }}>
    <${Field} label="Category" hint="A channel without permissions of its own takes over those of the category."><select name="parent"><option value="" selected=${!c.parentId}>${tr('No category')}</option>${g.channels.filter((x) => x.type === 'category').map((x) => html`<option value=${x.id} selected=${x.id === c.parentId}>${x.name}</option>`)}</select><//><//><//>`;
}
function PeoplePicker({ people }) {
  return people.length ? html`<ul class="pick-list">${people.map((u) => html`<li data-user=${u.id}><label><${Avatar} user=${u} size=${28} /><span>${u.displayName} <small>@${u.username}</small></span><input type="checkbox" name="who" value=${u.id} /></label></li>`)}</ul>` : html`<p class="muted">Add friends first, then you can start a conversation here.</p>`;
}
const friends = () => state.relationships.filter((r) => r.type === 'friend').map((r) => state.users.get(r.user.id));
export function NewDm() {
  return html`<${Dialog} title="New message"><p>Choose one friend, or several for a group.</p><${Form} action="Start" onSubmit=${async (f) => { const r = await api('POST', '/dms', { userIds: f.getAll('who') }); closeModal(); go(null, r.id); }}><${PeoplePicker} people=${friends()} /><//><//>`;
}
export function AddPeople({ dm }) {
  const there = dm.recipients.map((u) => u.id);
  return html`<${Dialog} title="Edit group"><${Form} action="Save" onSubmit=${async (f) => { if (f.get('name') !== dm.name) await api('PATCH', `/channels/${dm.id}`, { name: f.get('name') }); for (const id of f.getAll('who')) await api('PUT', `/dms/${dm.id}/recipients/${id}`); closeModal(); }}>
    <${Field} label="Group name" name="name" maxlength="60" defaultValue=${dm.name} placeholder=${others(dm).map((u) => u.displayName).join(', ')} />
    <h3>Add friends</h3><${PeoplePicker} people=${friends().filter((u) => !there.includes(u.id))} />
    ${dm.ownerId === state.me.id && html`<h3>In this group</h3><ul class="plain-list">${others(dm).map((u) => html`<li data-user=${u.id}><${Avatar} user=${u} size=${28} /><span>${u.displayName}</span><button type="button" class="btn quiet" onClick=${() => { closeModal(); attempt(api('DELETE', `/dms/${dm.id}/recipients/${u.id}`)); }}>Remove</button></li>`)}</ul>`}<//><//>`;
}
export const LeaveServer = (g) => confirm({ title: tr`Leave ${g.name}?`, text: tr('You need a new invite to come back.'), action: tr('Leave'), onYes: () => attempt(api('POST', `/guilds/${g.id}/leave`)) });

/* ---------- your settings ---------- */

const MOST_TAGS = 12;
/** With what was typed but not added yet. */
const tagsIn = (f) => [...new Set([...JSON.parse(f.get('tags')), ...f.get('tag').split(',').map((t) => t.trim().slice(0, 24)).filter(Boolean)])].slice(0, MOST_TAGS);
/** Short words about oneself, such as the games one plays. They are saved with the rest of the profile. */
function Tags({ value }) {
  const [tags, setTags] = useState(value), typed = useRef();
  const change = (next) => { setTags(next); typed.current.form.dataset.unsaved = ''; };
  const add = () => {
    const fresh = typed.current.value.split(',').map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 24)).filter((t, i, all) => t && all.indexOf(t) === i && !tags.some((x) => x.toLowerCase() === t.toLowerCase()));
    typed.current.value = '';
    if (tags.length + fresh.length > MOST_TAGS) toast(tr`Use at most ${MOST_TAGS} tags.`, true);
    if (fresh.length) change([...tags, ...fresh].slice(0, MOST_TAGS));
  };
  return html`<div class="field"><span id="tags-label">Tags</span>${tags.length > 0 && html`<div class="chips">${tags.map((t) => html`<span class="chip tag" key=${t}>${t}<button type="button" aria-label=${tr`Remove ${t}`} onClick=${() => change(tags.filter((x) => x !== t))}><${Icon} name="x" size=${12} /></button></span>`)}</div>`}
    <div class="copy-row"><input ref=${typed} name="tag" aria-labelledby="tags-label" maxlength="100" autocomplete="off" placeholder="For example: Diablo IV" onKeyDown=${(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} /><button type="button" class="btn quiet" onClick=${add}>Add</button></div><input type="hidden" name="tags" value=${JSON.stringify(tags)} />
    <small>The games you play or what you like, for example. Everyone who can see your profile can read them, and so can whoever runs the server. Together they can make you recognisable, so leave out what you want to keep to yourself.</small></div>`;
}
function ProfileTab() {
  const me = state.me;
  return html`<div class="image-row"><${Avatar} user=${me} size=${84} /><button type="button" class="btn quiet" onClick=${async () => { const id = await pickImage(); if (id) attempt(api('PATCH', '/me', { avatar: id })); }}>Change picture</button>${me.avatar && html`<button type="button" class="btn quiet" onClick=${() => attempt(api('PATCH', '/me', { avatar: null }))}>Remove</button>`}</div>
    <${Form} save onSubmit=${async (f) => { await api('PATCH', '/me', { displayName: f.get('name'), username: f.get('username'), customStatus: f.get('status'), bio: f.get('bio'), ...(f.has('tags') && { tags: tagsIn(f) }) }); }}>
      <${Field} label="Pseudonym" name="name" required maxlength="32" defaultValue=${me.displayName} hint="Any name you like" />
      <${Field} label="Username" name="username" required minlength="2" maxlength="32" autocomplete="off" autocapitalize="none" defaultValue=${me.username} hint="People use it to add and mention you. Letters, numbers, dots and underscores." />
      <${Field} label="Custom status" name="status" maxlength="80" defaultValue=${me.customStatus} placeholder="What are you up to?" />
      <${Field} label="About you"><textarea name="bio" rows="3" maxlength="300">${me.bio}</textarea><//>${me.tags && html`<${Tags} value=${me.tags} />`}<//>
    <hr /><h3>Account number</h3><p class="muted">It can't be shown here, because no device keeps it. That way nobody who uses your computer can take your account. Look for the copy you saved when you created the account.</p>`;
}
const NumberField = () => html`<${Field} label="Your account number" name="number" required autocomplete="off" autocapitalize="characters" spellcheck=${false} class="number" />`;
/** On this device only, so the server doesn't learn it. The desktop app uses it for every server that leaves the choice. */
function Language() {
  const fixed = fixedLanguage();
  return html`<${Field} label="Language" hint=${fixed ? tr('The SuperAdmin of this server has set one language for everyone.') : tr('Only on this device. The server is not told.')}><select disabled=${!!fixed} value=${fixed ?? prefs.lang} onChange=${(e) => setPrefs({ lang: e.target.value })}>
    <option value="auto">Same as this device</option>${Object.entries(LANGUAGES).map(([id, name]) => html`<option value=${id} lang=${id}>${name}</option>`)}</select><//>`;
}
function AccountTab() {
  return html`<${Language} /><hr /><p>You're signed in as <b>@${state.me.username}</b>. Your account number is the only way to sign in, and it isn't stored on this device.</p>
    <button type="button" class="btn quiet" onClick=${() => attempt(signOut())}>Sign out</button>
    <hr /><h3>Change account number</h3><p>Do this if someone may have seen it. You get a new number, and your other devices are signed out.</p>
    <${Form} action="Get a new number" onSubmit=${async (f, el) => { await changeNumber(f.get('number')); el.reset(); }}><${NumberField} /><//>
    <hr /><h3>Replace encryption keys</h3><p>Do this if a device of yours was stolen or broken into. Your other devices are signed out, and people you talk to are told that your keys changed. Your messages stay readable.</p>
    <${Form} danger action="Replace keys" onSubmit=${async (f, el) => { await replaceKeys(f.get('number')); el.reset(); toast(tr('Your encryption keys were replaced.')); }}><${NumberField} /><//>
    <hr /><h3>Delete account</h3><p>Your profile, friends and memberships are erased for good. Messages you sent stay where you sent them, from “Deleted account”.</p>
    <${Form} danger action="Delete my account" onSubmit=${async (f) => { await deleteAccount(f.get('number')); signedOut(); }}><${NumberField} /><//>`;
}
const VOICE = { micVolume: 1, output: 1, inputMode: 'voice', autoSense: true, sense: -50, talkKey: { code: 'ControlLeft', name: 'Left Ctrl' }, talkDelay: 200, talkAnywhere: true, noise: true, denoise: true, noiseCut: 0.5, nearOnly: false, echo: true, agc: true };
const Slider = ({ label, hint, show, onInput, ...input }) => html`<${Field} label=${html`${label}<b class="value">${show}</b>`} hint=${hint}><input type="range" ...${input} aria-valuetext=${show} onInput=${(e) => onInput(Number(e.target.value))} /><//>`;
/** The microphone's level as it is right now. It is drawn directly, because it moves 20 times a second. */
function Level() {
  const bar = useRef(), live = listening();
  useEffect(() => {
    const draw = ({ level, open, threshold } = { level: -100, threshold: -100 }) => {
      if (!bar.current) return;
      bar.current.style.setProperty('--level', `${level + 100}%`);
      bar.current.style.setProperty('--from', `${prefs.inputMode === 'push' ? 0 : threshold + 100}%`);
      bar.current.classList.toggle('open', !!open);
    };
    if (live) return watchLevel(draw);
    draw();
  }, [live]);
  return html`<div class="level" ref=${bar} aria-hidden="true"></div>`;
}
function InputMode() {
  const [choosing, setChoosing] = useState(false), put = (patch) => { setPrefs(patch); applyInput(); };
  useEffect(() => stopChoosing, []);
  const mode = (value, label, hint) => html`<label class="choice"><input type="radio" name="input-mode" checked=${prefs.inputMode === value} onChange=${() => put({ inputMode: value })} /><span>${label}<small>${hint}</small></span></label>`;
  const change = async () => { setChoosing(true); const talkKey = await chooseKey(); setChoosing(false); if (talkKey) put({ talkKey }); };
  return html`<h3>When others hear you</h3>
    <div role="radiogroup" aria-label="When others hear you">${mode('voice', tr('Voice activity'), tr('The microphone opens by itself when you speak.'))}${mode('push', tr('Push to talk'), tr('The microphone is only open while you hold a key.'))}</div>
    ${prefs.inputMode === 'voice' ? html`<${Toggle} label="Find the sensitivity automatically" hint="Follows how loud your room is." checked=${prefs.autoSense} onChange=${(v) => put({ autoSense: v })} />
      ${prefs.autoSense && html`<${Toggle} label="Ignore quieter voices" hint="Keeps out a TV or people behind you while you are silent. If you speak much more softly than usual, you may not be heard for a moment." checked=${prefs.nearOnly} onChange=${(v) => put({ nearOnly: v })} />`}
      ${!prefs.autoSense && html`<${Slider} label="Sensitivity" show=${prefs.sense <= -100 ? tr('Always open') : `${prefs.sense} dB`} min="-100" max="0" step="1" value=${prefs.sense} onInput=${(v) => put({ sense: v })} hint="Only sound louder than this is sent. Set it just above the noise of your room." />`}`
      : html`<div class="sound-row"><span>Key<small>${choosing ? tr('Press a key or an extra mouse button. Escape cancels.') : tr(prefs.talkKey.name)}</small></span><button type="button" class="btn quiet" disabled=${choosing} onClick=${change}>${choosing ? tr('Waiting for a key…') : tr('Change key')}</button></div>
      ${canListen ? html`<${Toggle} label="Also while another app is in front" hint="For games. Your system then reports every key you press to White Rabbit, only during calls. It ignores all but this one, and never stores or sends them." checked=${prefs.talkAnywhere} onChange=${(v) => put({ talkAnywhere: v })} />`
        : html`<p class="muted">It works while this window is in front. The desktop app can also hear the key while you are in a game.</p>`}
      <${Slider} label="Keep open after letting go" show=${tr`${prefs.talkDelay} ms`} min="0" max="2000" step="20" value=${prefs.talkDelay} onInput=${(v) => put({ talkDelay: v })} />`}`;
}
function useDevices() {
  const [devices, setDevices] = useState([]);
  const refresh = () => navigator.mediaDevices?.enumerateDevices().then(setDevices);
  useEffect(() => { refresh(); }, []);
  return [devices, refresh];
}
const Device = ({ label, kind, name, devices, after }) => html`<${Field} label=${label}><select value=${prefs[name]} onChange=${(e) => { setPrefs({ [name]: e.target.value }); after?.(); }}><option value="">System default</option>
  ${devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default').map((d) => html`<option value=${d.deviceId}>${d.label || tr('Unnamed device')}</option>`)}</select><//>`;
/** The light filter works inside the browser's recording, so only the other two can be compared with one recording. */
function Recorder() {
  const doing = isTesting(), take = currentTake(), time = (s) => `0:${String(s).padStart(2, '0')}`.replace('0:60', '1:00');
  return html`<div class="recorder"><div>${doing === 'record' ? html`<button type="button" class="btn danger" onClick=${finishTake}>Stop and listen</button><span role="timer">${time(recorded())} / 1:00</span>`
    : html`${take && html`<button type="button" class="btn" onClick=${doing === 'play' ? stopTest : playTake}>${doing === 'play' ? tr('Stop playing') : tr('Play the recording')}</button>`}<button type="button" class="btn quiet" onClick=${recordTake}>${take ? tr('Record again') : tr('Record your voice')}</button>${take && html`<button type="button" class="link" onClick=${deleteTake}>Delete</button>`}`}</div>
    <p class="muted">${doing === 'record' ? tr("Speak, and make the noises you want removed. A call doesn't hear you now.") : doing === 'play' ? (take.light ? tr('You hear yourself as others would.') : tr('You hear yourself as others would, again and again. Move the slider or choose Off to compare.')) : tr('Up to 1 minute, to hear how you sound to others. The recording stays on this device and is deleted when you leave these settings.')}</p></div>`;
}
function NoiseMode() {
  const now = !prefs.noise ? 'off' : prefs.denoise ? 'strong' : 'light';
  const pick = (value) => { if (currentTake() && (value === 'light') !== currentTake().light) deleteTake(); setPrefs({ noise: value !== 'off', ...(value !== 'off' && { denoise: value === 'strong' }) }); restartMic(); };
  const mode = (value, label, hint) => html`<label class="choice"><input type="radio" name="noise" checked=${now === value} onChange=${() => pick(value)} /><span>${label}<small>${hint}</small></span></label>`;
  return html`<h3>Reduce background noise</h3>
    <div role="radiogroup" aria-label="Reduce background noise">${mode('strong', tr('Strong'), isPreparing() ? tr('Getting ready…') : tr('Also removes keyboards, mouse clicks and other sudden sounds. All of it happens on this device.'))}${mode('light', tr('Light::noise'), tr("Your browser's own filter, for steady sounds like a fan. It needs the least computing power."))}${mode('off', tr('Off::noise'), tr('For music and instruments.'))}</div>
    ${now === 'strong' && html`<${Slider} label="How much to remove" show=${percent(prefs.noiseCut)} min="0.1" max="1" step="0.05" value=${prefs.noiseCut} onInput=${(v) => { setPrefs({ noiseCut: v }); applyInput(); }} hint="More makes it quieter around you, but can make your voice sound less natural. Record your voice below to compare." />`}<${Recorder} />`;
}
function VoiceTab() {
  const [devices, refresh] = useDevices();
  useEffect(() => deleteTake, []);
  const testing = isTesting() === 'live', reopen = (key) => (v) => { setPrefs({ [key]: v }); restartMic(); };
  const reset = () => { deleteTake(); setPrefs(structuredClone(VOICE)); applyInput(); applyOutput(); restartMic(); toast(tr('Voice settings are back to the original')); };
  const named = devices.some((d) => d.label);
  return html`${!window.isSecureContext && html`<p class="error">Browsers only allow microphones and cameras on https:// addresses or localhost. The README explains how to turn on HTTPS.</p>`}
    <div class="two"><${Device} label="Microphone" kind="audioinput" name="mic" devices=${devices} after=${restartMic} /><${Device} label="Speaker" kind="audiooutput" name="speaker" devices=${devices} after=${applyOutput} /></div>
    <div class="two"><${Slider} label="Microphone volume" show=${percent(prefs.micVolume)} min="0" max="2" step="0.05" value=${prefs.micVolume} onInput=${(v) => { setPrefs({ micVolume: v }); applyInput(); }} />
    <${Slider} label="Speaker volume" show=${percent(prefs.output)} min="0" max="2" step="0.05" value=${prefs.output} onInput=${(v) => { setPrefs({ output: v }); applyOutput(); }} /></div>
    ${!named && navigator.mediaDevices && html`<button type="button" class="btn quiet" onClick=${async () => { try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); refresh(); } catch { toast(tr('The microphone is blocked or missing.'), true); } }}>Show device names</button>`}
    <div class="mic-test"><button type="button" class=${`btn ${testing ? 'danger' : 'quiet'}`} onClick=${testing ? stopTest : testMic}>${testing ? tr('Stop the test') : tr('Test the microphone')}</button><${Level} /></div>
    <p class="muted">${testing ? tr`You hear yourself as others would.${call.channelId ? tr(" The call doesn't hear you during the test.") : ''}` : listening() ? tr('The bar turns green when others hear you.') : tr('The microphone stays off here until you start a test or join a call.')}</p>
    <${NoiseMode} />
    <${InputMode} />
    <h3>Sound quality</h3>
    <${Toggle} label="Cancel echo" hint="Keeps others from hearing themselves through your speakers." checked=${prefs.echo} onChange=${reopen('echo')} />
    <${Toggle} label="Even out my loudness" hint="Raises a quiet voice and lowers a loud one." checked=${prefs.agc} onChange=${reopen('agc')} />
    <button type="button" class="link" onClick=${reset}>Reset voice settings</button>`;
}
/** The editor needs the app in view, so it opens beside it and not in the settings. */
function style() {
  if (document.querySelector('dialog form[data-unsaved]')) return toast(tr('Save your other changes first.'), true);
  closeModal();
  set({ styling: true, drawer: false });
}
/** Only in the desktop app: a browser can't be started by a page. */
function StartWithComputer() {
  const [on, setOn] = useState(null);
  useEffect(() => { desktop.autostart().then(setOn, () => {}); }, []);
  return on !== null && html`<${Toggle} label="Start White Rabbit with the computer" hint="The app opens when you sign in to this computer." checked=${on} onChange=${async (v) => { const now = await attempt(desktop.autostart(v)); setOn(now ?? on); if (now !== undefined && now !== v) toast(tr('Your system did not allow this. Look in its settings for programs that start by themselves.'), true); }} />`;
}
/** What the cross in the corner of the window does, for the whole desktop app. */
function ClosingCross() {
  const [v, setV] = useState(null);
  useEffect(() => { desktop.closing().then(setV, () => {}); }, []);
  return v && html`<${Field} label="When I close the window" hint=${v === 'tray' ? tr('Calls and messages go on. Open White Rabbit again from its icon beside the clock, or quit there.') : v === 'taskbar' ? tr('Calls and messages go on, and the window stays in the taskbar. To quit, use the icon beside the clock or the menu.') : tr('You leave your call, and no messages arrive until you open the app again.')}><select value=${v} onChange=${async (e) => setV(await desktop.closing(e.target.value))}>
    <option value="quit">Quit White Rabbit</option><option value="taskbar">Minimise to the taskbar</option><option value="tray">Minimise to the icon beside the clock</option></select><//>`;
}
function AppTab() {
  const allowed = 'Notification' in window && Notification.permission === 'granted';
  return html`<${AppUpdate} /><button type="button" class="link" onClick=${() => openModal(WhatsNew)}>What's new in version ${VERSION}</button><${Field} label="Theme"><select value=${prefs.theme} onChange=${(e) => setPrefs({ theme: e.target.value })}><option value="dark">Dark</option><option value="light">Light</option><option value="auto">Same as this device</option></select><//>
    <button type="button" class="btn quiet" onClick=${style}>Change the look</button>
    <${Toggle} label="Compact messages" hint="Hides pictures next to messages." checked=${prefs.compact} onChange=${(v) => setPrefs({ compact: v })} />
    ${canPreview() && html`<${Toggle} label="Previews for links I post" hint="The server fetches the page's title and picture, so it sees the link. Nothing else of your message is readable to it. Never in direct messages." checked=${prefs.previews !== false} onChange=${(previews) => setPrefs({ previews })} />`}
    ${desktop?.closing && html`<${ClosingCross} />`}${desktop?.autostart && html`<${StartWithComputer} />`}
    <${Toggle} label="Desktop notifications" hint=${allowed ? tr('For mentions and direct messages. Turn them off in your browser.') : tr('For mentions and direct messages.')} checked=${allowed} disabled=${allowed || !('Notification' in window)}
      onChange=${async () => { if ((await Notification.requestPermission()) !== 'granted') toast(tr('Your browser is blocking notifications. Allow them in the site settings.'), true); update(); }} />`;
}
function SoundsTab() {
  const row = ([kind, label, about]) => html`<div class="sound-row" key=${kind}><span>${tr(label)}<small>${prefs.ownSounds[kind] ?? tr(about)}</small></span><${IconButton} icon="play" label=${tr`Play: ${tr(label)}`} onClick=${() => tryOut(kind)} />
    <button type="button" class="btn quiet" aria-label=${tr`Choose a file: ${tr(label)}`} onClick=${async () => { const f = await pickFile('audio/*'); if (f) attempt(setOwn(kind, f)); }}>Choose a file</button>${prefs.ownSounds[kind] && html`<button type="button" class="link" onClick=${() => attempt(setOwn(kind, null))}>Use the original</button>`}
    <input type="checkbox" role="switch" aria-label=${tr(label)} checked=${!prefs.silent.includes(kind)} disabled=${!prefs.sounds} onChange=${(e) => setWanted(kind, e.target.checked)} /></div>`;
  return html`<${Toggle} label="Sounds" hint="Turns all of them on or off at once. The soundboard has its own volume." checked=${prefs.sounds} onChange=${(v) => setPrefs({ sounds: v })} />
    ${Object.entries(SOUNDS).map(([group, list]) => html`<h3>${tr(group)}</h3>${list.map(row)}`)}
    <p class="muted">Your own files stay on this device, and only you hear them. Except for ringing and answering, they stop after ${LONGEST} seconds.</p>`;
}
export const userTabs = () => [['Profile', ProfileTab], ['Voice', VoiceTab], state.config.camera && ['Video', VideoTab], ['Sounds', SoundsTab], ['Shortcuts', ShortcutsTab], ['App', AppTab], ['Account', AccountTab]].filter(Boolean);
export const UserSettings = ({ open }) => html`<${Tabs} title="Settings" area="settings" first=${open} note=${html`${tr`App version ${VERSION}`}<${PreLabel} on=${appIsPre()} />`} tabs=${userTabs()} />`;

/* ---------- community settings ---------- */

/** Older servers refuse permissions that came after them. */
export const knows = (k) => state.info?.api >= ({ POLLS: 5, MOVE: 8 }[k] ?? 0);
function Permissions({ value, onChange, holder, keys }) {
  return PERM_GROUPS.map(([name, list]) => html`<h3>${tr(name)}</h3>${list.filter(([k]) => (!keys || keys.includes(k)) && knows(k)).map(([k, label]) => html`<${Toggle} label=${tr(label)} checked=${!!(value & P[k])} disabled=${!(holder & P[k])} onChange=${(on) => onChange(on ? value | P[k] : value & ~P[k])} />`)}`);
}
function RolesTab({ g }) {
  const [id, setId] = useState(null), role = g.roles.find((r) => r.id === id), url = `/guilds/${g.id}/roles`;
  const movable = g.roles.filter((r) => r.id !== g.id);
  const save = (patch) => attempt(api('PATCH', `${url}/${id}`, patch));
  const move = (r, by) => { const ids = movable.map((x) => x.id), i = ids.indexOf(r.id); ids.splice(i, 1); ids.splice(i + by, 0, r.id); attempt(api('PUT', `/guilds/${g.id}/role-order`, { ids })); };
  if (!role) {
    return html`<p>Community roles count in ${g.name} only. People get the permissions of every role they have, and higher roles can manage lower ones. Server roles are in Server administration.</p>
      <ul class="plain-list">${g.roles.map((r, i) => html`<li key=${r.id}><i class="swatch" style=${{ background: r.color || 'var(--faint)' }}></i><button type="button" class="row-btn" onClick=${() => setId(r.id)}>${r.id === g.id ? tr('everyone') : r.name}<small>${r.id === g.id ? tr('all members') : tr`${g.members.filter((m) => m.roles.includes(r.id)).length} members`}${copiedIn(g).includes(r.id) ? ` · ${tr('copied from the server in 1.1.0')}` : ''}</small></button>
        ${copiedIn(g).includes(r.id) && r.position < g.top && html`<button type="button" class="btn quiet" onClick=${() => openModal(CopiedRoles, { id: g.id })}>Merge or remove</button>`}
        ${r.id !== g.id && r.position < g.top && html`<${IconButton} icon="up" size=${16} label=${tr`Move ${r.name} up`} disabled=${i === 0 || g.roles[i - 1].position >= g.top} onClick=${() => move(r, -1)} /><${IconButton} icon="arrowdown" size=${16} label=${tr`Move ${r.name} down`} disabled=${i >= movable.length - 1} onClick=${() => move(r, 1)} />`}</li>`)}</ul>
      <footer><button type="button" class="btn" onClick=${async () => { const r = await attempt(api('POST', url, { name: tr('New role') })); if (r) setId(r.id); }}>Create role</button></footer>`;
  }
  const locked = role.position >= g.top, everyone = role.id === g.id;
  return html`<button type="button" class="link" onClick=${() => setId(null)}>← All roles</button>
    ${locked && html`<p class="error">This role is not below yours, so you can't change it.</p>`}
    <fieldset disabled=${locked} class="bare-set">
    ${!everyone && html`<div class="two"><${Field} label="Name" defaultValue=${role.name} maxlength="50" onChange=${(e) => e.target.value.trim() && save({ name: e.target.value })} />
      <${Field} label="Color"><div class="color-row"><input type="color" value=${role.color || '#8fa3a0'} onChange=${(e) => save({ color: e.target.value })} />${role.color && html`<button type="button" class="link" onClick=${() => save({ color: '' })}>Clear</button>`}</div><//></div>
      <${Toggle} label="Show separately in the member list" checked=${!!role.hoist} onChange=${(v) => save({ hoist: v })} />
      <${Toggle} label="Anyone can mention this role" checked=${!!role.mentionable} onChange=${(v) => save({ mentionable: v })} />`}
    <${Permissions} value=${role.perms} holder=${g.perms} onChange=${(perms) => save({ perms })} />
    ${!everyone && html`<footer><button type="button" class="btn danger" onClick=${async () => { await attempt(api('DELETE', `${url}/${id}`)); setId(null); }}>Delete role</button></footer>`}</fieldset>`;
}
/** Who may change the name and logo of a community. Ranks of the server don't count in it. */
export const canName = (g) => !!(g.perms & P.MANAGE_GUILD) || (state.info?.api < 7 && level() > 1);
function OverviewTab({ g }) {
  const heirs = g.members.filter((m) => m.user.id !== state.me.id), owner = g.ownerId === state.me.id;
  const icon = (v) => attempt(api('PATCH', `/guilds/${g.id}`, { icon: v }));
  return html`<div class="image-row"><span class="guild-icon">${g.icon ? html`<img src=${`/files/${g.icon}`} alt="" />` : initials(g.name)}</span><button type="button" class="btn quiet" onClick=${() => pickLogo((icon) => api('PATCH', `/guilds/${g.id}`, { icon }))}>Change logo</button>${g.icon && html`<button type="button" class="btn quiet" onClick=${() => icon(null)}>Remove</button>`}</div>
    <${Form} save onSubmit=${(f) => api('PATCH', `/guilds/${g.id}`, { name: f.get('name') })}><${Field} label="Community name" name="name" required minlength="2" maxlength="100" defaultValue=${g.name} /><//>
    ${state.info?.api >= 9 && html`<${AboveField} now=${g.banner} put=${(banner) => api('PATCH', `/guilds/${g.id}`, { banner })}>Everyone in this community sees it, whatever look they chose. Whoever runs the server can see it too.<//>`}
    ${owner && html`<hr />${heirs.length > 0 && html`<${Form} danger action="Transfer ownership" onSubmit=${(f) => { const m = g.memberMap.get(f.get('to')); confirm({ title: tr`Make ${m.user.displayName} the owner?`, text: tr("You can't take it back yourself."), action: tr('Transfer'), onYes: () => attempt(api('PUT', `/guilds/${g.id}/owner`, { userId: m.user.id })) }); }}>
      <${Field} label="Give this community to someone else"><select name="to">${heirs.map((m) => html`<option value=${m.user.id}>${m.user.displayName} (@${m.user.username})</option>`)}</select><//><//>`}
      <${Form} danger action="Delete community" onSubmit=${async (f) => { if (f.get('name') !== g.name) throw new Error(tr("The name doesn't match.")); await api('DELETE', `/guilds/${g.id}`); closeModal(); }}><${Field} label="Delete this community and everything in it" name="name" placeholder=${tr`Type “${g.name}” to confirm`} autocomplete="off" /><//>`}`;
}
function EmojiTab({ g }) {
  const add = async () => {
    const file = await pickFile('image/png,image/jpeg,image/gif,image/webp');
    if (!file) return;
    const name = file.name.replace(/\.\w+$/, '').replace(/\W+/g, '_').slice(0, 32).padEnd(2, '_');
    attempt(upload(file).then((r) => api('POST', `/guilds/${g.id}/emojis`, { name, file: r.id })));
  };
  return html`<p>Pictures up to 512 KB. The file name becomes the emoji's name.</p><ul class="plain-list">${g.emojis.map((e) => html`<li key=${e.id}><img class="emoji big" src=${`/files/${e.id}`} alt="" /><span>:${e.name}:</span><${IconButton} icon="trash" size=${16} label=${tr`Delete ${e.name}`} danger onClick=${() => attempt(api('DELETE', `/guilds/${g.id}/emojis/${e.id}`))} /></li>`)}</ul>
    <footer><button type="button" class="btn" onClick=${add}>Add emoji</button></footer>`;
}
function useList(url) {
  const [list, setList] = useState(null), load = () => attempt(api('GET', url)).then((r) => setList(r ?? []));
  useEffect(() => { load(); }, []);
  return [list, load];
}
function InvitesTab({ g }) {
  const [list, load] = useList(`/guilds/${g.id}/invites`);
  return html`${list && !list.length && html`<p class="muted">No active invites.</p>`}<ul class="plain-list">${(list ?? []).map((i) => html`<li key=${i.code}><span>${i.code}<small>by @${i.creator}, used ${i.uses}${i.maxUses ? tr` of ${i.maxUses}` : ''} times, ${i.expires ? tr`expires ${when(i.expires)}` : tr('never expires')}</small></span>
    <${IconButton} icon="copy" size=${16} label="Copy link" onClick=${() => copy(inviteLink(i.code))} /><${IconButton} icon="trash" size=${16} danger label="Delete invite" onClick=${async () => { await attempt(api('DELETE', `/invites/${i.code}`)); load(); }} /></li>`)}</ul>`;
}
function BansTab({ g }) {
  const [list, load] = useList(`/guilds/${g.id}/bans`);
  return html`${list && !list.length && html`<p class="muted">Nobody is banned.</p>`}<ul class="plain-list">${(list ?? []).map((b) => html`<li key=${b.user.id} data-user=${b.user.id}><${Avatar} user=${b.user} size=${30} /><span>${b.user.displayName}<small>${b.reason || tr('No reason given')}</small></span><button type="button" class="btn quiet" onClick=${async () => { await attempt(api('DELETE', `/guilds/${g.id}/bans/${b.user.id}`)); load(); }}>Unban</button></li>`)}</ul>`;
}
function AuditTab({ g }) {
  const [list] = useList(`/guilds/${g.id}/audit`);
  return html`<ul class="plain-list">${(list ?? []).map((a) => html`<li key=${a.id}><span><b>@${a.by}</b> ${heard(a.action)} <b>${a.target}</b><small>${when(a.created)}</small></span></li>`)}</ul>`;
}
export function guildTabs(g) {
  const can = (p) => g.perms & p, tab = (T) => () => html`<${T} g=${state.guilds.get(g.id)} />`, late = state.info?.api >= 7;
  return [canName(g) && ['Overview', tab(OverviewTab)], can(P.MANAGE_ROLES) && ['Roles', tab(RolesTab)], can(P.MANAGE_EMOJI) && ['Emoji', tab(EmojiTab)], can(P.MANAGE_GUILD) && late && ['Forum', tab(ForumsTab)], can(P.MANAGE_GUILD) && late && ['Limits', tab(LimitsTab)], can(P.MANAGE_GUILD) && ['Invites', tab(InvitesTab)], can(P.BAN) && ['Bans', tab(BansTab)], can(P.MANAGE_GUILD) && ['Audit log', tab(AuditTab)]].filter(Boolean);
}
export function GuildSettings({ id, open }) {
  const g = state.guilds.get(id), gone = !g;
  useEffect(() => { if (gone) closeModal(); }, [gone]);
  if (gone) return null;
  const [tabs] = useState(() => guildTabs(g));
  return html`<${Tabs} title="Community settings" area="community" first=${open} cls="has-scope" scope=${html`<${Scope} g=${g}>Everything here counts in this community only.<//>`} tabs=${tabs} />`;
}

/* ---------- channel settings ---------- */

function ChannelOverview({ c }) {
  const forum = c.type === 'forum', calendar = c.type === 'calendar', line = c.type === 'separator', written = c.type === 'text' || forum || calendar, voice = c.type === 'voice' && state.info?.api >= 7;
  const g = state.guilds.get(c.guildId), [afk, setAfk] = useState(g?.afk?.channelId === c.id), other = g?.afk && g.afk.channelId !== c.id && g.channels.find((x) => x.id === g.afk.channelId);
  return html`<${Form} save onSubmit=${(f) => api('PATCH', `/channels/${c.id}`, { name: f.get('name'), ...(written && { topic: f.get('topic'), ...(!calendar && { slowmode: Number(f.get('slowmode')) }), openHistory: !!f.get('history') }), ...(voice && { afk: !!f.get('afk'), ...(f.get('afk') && { afkMinutes: Number(f.get('minutes')) }) }) })}>
    <${Field} label=${line ? tr('Text on the line (optional)') : tr('Name')} name="name" required=${!line} maxlength="60" defaultValue=${c.name} />
    ${voice && html`<label class="toggle"><span>AFK channel<small>${other ? tr`Now it is ${other.name}. There is one in each community, so this takes its place. ` : ''}People who don't speak for a while are moved here, and nobody's microphone works in here. People who share their screen or watch a stream stay where they are.</small></span><input type="checkbox" name="afk" checked=${afk} onChange=${(e) => setAfk(e.target.checked)} /></label>
      ${afk && html`<${Field} label="Minutes without speaking" name="minutes" type="number" min="1" max="240" required defaultValue=${g.afk?.minutes ?? 15} />`}`}
    ${written && html`<${Field} label=${forum || calendar ? tr('Description') : tr('Topic')}><textarea name="topic" rows="2" maxlength="500">${c.topic}</textarea><//>
    ${!calendar && html`<${Field} label="Slow mode" hint=${forum ? tr('How long each person waits between posts.') : tr('How long each person waits between messages.')}><select name="slowmode">${[[0, tr('Off')], [5, tr('5 seconds')], [10, tr('10 seconds')], [30, tr('30 seconds')], [60, tr('1 minute')], [300, tr('5 minutes')], [3600, tr('1 hour')]].map(([v, l]) => html`<option value=${v} selected=${v === c.slowmode}>${l}</option>`)}</select><//>`}
    <label class="toggle"><span>${calendar ? tr('New members can read earlier events') : forum ? tr('New members can read earlier posts') : tr('New members can read earlier messages')}<small>${calendar ? tr('Covers events added while this is on. Someone who has them must be online to pass on the keys.') : forum ? tr('Covers posts written while this is on. Someone who has them must be online to pass on the keys.') : tr('Covers messages sent while this is on. Someone who has them must be online to pass on the keys.')}</small></span><input type="checkbox" role="switch" name="history" defaultChecked=${c.openHistory} /></label>`}<//>`;
}
const FORUM_LABELS = { VIEW: 'See the forum and read it', SEND: 'Reply', THREADS: 'Start topics', MANAGE_MESSAGES: 'Moderate: pin, lock, move and delete', MANAGE_CHANNELS: 'Manage sections and this forum' };
const CALENDAR_LABELS = { VIEW: 'See the calendar and answer invitations', SEND: 'Add events', MENTION_EVERYONE: 'Invite everyone with a notification', MANAGE_MESSAGES: "Delete other people's events", MANAGE_CHANNELS: 'Manage this calendar' };
function ChannelPermissions({ c }) {
  const g = state.guilds.get(c.guildId), [roleId, setRole] = useState(g.id);
  const o = c.overwrites.find((x) => x.roleId === roleId) ?? { allow: 0, deny: 0 }, role = g.roles.find((r) => r.id === roleId);
  const locked = role.id !== g.id && role.position >= g.top;
  const save = (bit, v) => attempt(api('PUT', `/channels/${c.id}/overwrites/${roleId}`, { allow: v === 'allow' ? o.allow | bit : o.allow & ~bit, deny: v === 'deny' ? o.deny | bit : o.deny & ~bit }));
  const writing = ['SEND', 'ATTACH', 'REACT', 'THREADS', 'POLLS', 'MENTION_EVERYONE', 'MANAGE_MESSAGES'], calling = ['CONNECT', 'SPEAK', 'VIDEO'];
  const hide = { voice: writing, text: calling, forum: calling, watch: [...writing, ...calling], calendar: ['ATTACH', 'REACT', 'THREADS', 'POLLS', ...calling] }[c.type] ?? [];
  // In a forum the same permissions are about topics and posts.
  const label = (k) => tr((c.type === 'forum' && FORUM_LABELS[k]) || (c.type === 'calendar' && CALENDAR_LABELS[k]) || permLabel(k));
  return html`<p>${c.parentId && !c.overwrites.length ? tr('This channel follows its category until you change something here.') : tr('Settings here win over what roles allow in the rest of the community.')}</p>
    <${Field} label="For role"><select value=${roleId} onChange=${(e) => setRole(e.target.value)}>${g.roles.map((r) => html`<option value=${r.id}>${r.id === g.id ? tr('everyone') : r.name}${c.overwrites.some((x) => x.roleId === r.id) ? ' •' : ''}</option>`)}</select><//>
    ${CHANNEL_PERMS.filter((k) => !hide.includes(k) && knows(k)).map((k) => { const v = o.allow & P[k] ? 'allow' : o.deny & P[k] ? 'deny' : 'inherit'; return html`<div class="perm-row" key=${k}><span>${label(k)}</span><div class="tri" role="radiogroup" aria-label=${label(k)}>
      ${[['deny', 'x', tr('Deny')], ['inherit', null, tr('Role default')], ['allow', 'check', tr('Allow')]].map(([val, icon, label]) => html`<button type="button" role="radio" aria-checked=${v === val} class=${val} title=${label} aria-label=${label} disabled=${locked || !(c.perms & P[k])} onClick=${() => save(P[k], val)}>${icon ? html`<${Icon} name=${icon} size=${15} />` : '–'}</button>`)}</div></div>`; })}`;
}
export function channelTabs(c) {
  const tab = (T) => () => html`<${T} c=${findChannel(c.id)} />`;
  return [(c.perms & P.MANAGE_CHANNELS || c.ownerId === state.me.id) && ['Overview', tab(ChannelOverview)], c.type !== 'thread' && c.type !== 'separator' && c.perms & P.MANAGE_ROLES && ['Permissions', tab(ChannelPermissions)]].filter(Boolean);
}
export function ChannelSettings({ id, open }) {
  const c = findChannel(id), gone = !c;
  useEffect(() => { if (gone) closeModal(); }, [gone]);
  if (gone) return null;
  const [tabs] = useState(() => channelTabs(c));
  return html`<${Tabs} title=${channelName(c) || tr('Separator')} area="channel" first=${open} tabs=${tabs} />`;
}
