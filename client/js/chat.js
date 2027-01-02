// The message list, composer, emoji picker, search and pins.
import { language, tr } from './i18n.js';
import { api, attempt, channelName, chat, closePanel, colorIn, findChannel, go, guild, isMuted, jumpTo, loadChat, markRead, memberOf, nameIn, others, prefs, relation, sendLive, set, silencedUntil, state, toast, toggleMuted, unread, update, uploadSealed, inVoice } from './store.js';
import { Avatar, Dialog, Field, Form, Icon, IconButton, closeModal, confirm, dayOf, fileSize, fullTime, h, html, openMenu, openModal, pickFile, timeOf, useEffect, useLayoutEffect, untilWhen, useRef, useState, when, Extras, onPhone } from './ui.js';
import { Component } from '../vendor/preact.js';
import { acceptKeys, openAll, openFile, seal } from './crypto.js';
import { Markdown, customEmoji, decode, encode, said } from './md.js';
import { MembersButton, SideMembers, memberMenu, openProfile } from './members.js';
import { call, join } from './voice.js';
import { Stage } from './stage.js';
import { P } from './perms.js';
import { ReportDialog } from './staff.js';
import { DmFace } from './dms.js';
import { lookIn } from './look.js';
import { LookCard } from './lookpanel.js';
import { Previews, withPreviews } from './previews.js';
import { PendingPoll, PollCard, canPoll, draftPoll, dropPoll, forServer, inMessage, writePoll } from './poll.js';

const base = (m) => `/channels/${m.channelId}/messages/${m.id}`;
const can = (c, p) => (c.perms & p) === p;

/** Only who to notify, never what was written. The server needs this to raise a badge. */
export const mentionsIn = (text) => ({
  users: [...text.matchAll(/<@(\d+)>/g)].map((x) => x[1]), roles: [...text.matchAll(/<@&(\d+)>/g)].map((x) => x[1]),
  everyone: /(^|\s)@(everyone|here)\b/.exec(text)?.[2] ?? null,
});

function KeysChangedDialog({ users }) {
  const names = users.map((id) => state.users.get(id)?.displayName ?? tr('Someone')).join(', ');
  return html`<${Dialog} title="Security keys changed"><p><b>${names}</b> ${users.length > 1 ? tr('have') : tr('has')} new security keys, so your message was not sent.</p>
    <p>This happens when someone replaces their encryption keys. It could also mean somebody is posing as them. Ask them another way before you accept.</p>
    <${Form} danger action="Accept new keys" quiet=${html`<button type="button" class="btn quiet" onClick=${closeModal}>Not now</button>`} onSubmit=${async () => { for (const id of users) await acceptKeys(id); closeModal(); toast(tr('Accepted. You can send your message now.')); }} /><//>`;
}
export const report = (e) => (e.users ? openModal(KeysChangedDialog, { users: e.users }) : toast(e.message, true));

/* ---------- emoji ---------- */

let emojiGroups = null;
export const emojiBySlug = new Map();
fetch('/vendor/emoji.json').then((r) => r.json()).then((d) => { emojiGroups = d; for (const [, list] of d) for (const [char, slug] of list) emojiBySlug.set(slug, char); });

const recentEmoji = () => JSON.parse(localStorage.getItem('emoji') ?? '["👍","❤️","😂","🎉","👀","🙏"]');
const remember = (e) => localStorage.setItem('emoji', JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, 18)));

/** onPick gets a character, or <:name:id> for a server's own emoji. */
function EmojiDialog({ onPick }) {
  const [q, setQ] = useState('');
  const pick = (e, keep) => { remember(e); onPick(e); if (!keep) closeModal(); };
  const button = (value, title, content) => html`<button type="button" title=${title} aria-label=${title} onClick=${(e) => pick(value, e.shiftKey)}>${content}</button>`;
  const own = [...state.guilds.values()].flatMap((g) => g.emojis.map((e) => ({ ...e, g: g.name })));
  const show = (value) => { const m = /^<:(\w+):(.+)>$/.exec(value); return m ? customEmoji(m[1], m[2]) : value; };
  const query = q.trim().toLowerCase().replace(/\s+/g, '_');
  const hits = query && [...own.filter((e) => e.name.toLowerCase().includes(query)).map((e) => [`<:${e.name}:${e.id}>`, e.name]), ...emojiGroups.flatMap((g) => g[1]).filter((e) => e[1].includes(query))].slice(0, 120);
  return html`<${Dialog} title="Emoji"><div class="emoji-picker">
    <input type="search" placeholder="Search emoji" aria-label="Search emoji" autofocus value=${q} onInput=${(e) => setQ(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && hits?.[0] && pick(hits[0][0])} />
    <div class="scroll">${query ? html`<div class="grid">${hits.map(([v, n]) => button(v, n, show(v)))}</div>${!hits.length && html`<p class="muted">No emoji match “${q}”.</p>`}`
    : html`<h3>Recent</h3><div class="grid">${recentEmoji().map((e) => button(e, e, show(e)))}</div>
      ${own.length > 0 && html`<h3>From your communities</h3><div class="grid">${own.map((e) => button(`<:${e.name}:${e.id}>`, `${e.name} (${e.g})`, customEmoji(e.name, e.id)))}</div>`}
      ${(emojiGroups ?? []).map(([name, list]) => html`<h3>${tr(name)}</h3><div class="grid">${list.map(([c, n]) => button(c, n.replaceAll('_', ' '), c))}</div>`)}`}</div>
  </div><//>`;
}
export const pickEmoji = (onPick) => openModal(EmojiDialog, { onPick });

/* ---------- message actions ---------- */

export const react = (m, emoji) => {
  const mine = m.reactions.find((r) => r.emoji === emoji)?.users.includes(state.me.id);
  attempt(api(mine ? 'DELETE' : 'PUT', `${base(m)}/reactions/${encodeURIComponent(emoji)}`));
};
const remove = (m) => attempt(api('DELETE', base(m)));
const askRemove = (e, m) => (e?.shiftKey ? remove(m) : confirm({ title: tr('Delete message?'), text: tr("This can't be undone."), action: tr('Delete'), onYes: () => remove(m) }));
const startReply = (m) => { state.replies.set(m.channelId, m); update(); document.querySelector('.composer textarea')?.focus(); };
function ThreadDialog({ c, m }) {
  return html`<${Dialog} title="Start a thread"><${Form} action="Start thread" onSubmit=${async (f) => { const r = await api('POST', `/channels/${c.id}/threads`, { name: f.get('name'), messageId: m?.id }); closeModal(); go(c.guildId, r.id); }}>
    <${Field} label="Thread name" name="name" maxlength="60" required autofocus hint="Names of channels and threads are visible to whoever runs the server." /><//><//>`;
}
function actions(m, c) {
  const mine = m.author.id === state.me.id, normal = m.type === 'default';
  return [
    can(c, P.REACT) && [tr('Add reaction'), () => pickEmoji((e) => react(m, e)), { icon: 'smile' }],
    can(c, P.SEND) && normal && [tr('Reply'), () => startReply(m), { icon: 'reply' }],
    mine && normal && !m.locked && can(c, P.SEND) && [tr('Edit'), () => set({ editing: m.id }), { icon: 'edit' }],
    c.type === 'text' && normal && !m.thread && can(c, P.THREADS | P.SEND) && [tr('Start thread'), () => openModal(ThreadDialog, { c, m }), { icon: 'thread' }],
    can(c, c.guildId ? P.MANAGE_MESSAGES : P.SEND) && normal && [m.pinned ? tr('Unpin') : tr('Pin'), () => attempt(api(m.pinned ? 'DELETE' : 'PUT', `${base(m)}/pin`)), { icon: 'pin' }],
    m.content && [tr('Copy text'), () => navigator.clipboard?.writeText(decode(m.content, guild())).then(() => toast(tr('Copied'))), { icon: 'copy' }],
    (!mine || can(c, P.MANAGE_MESSAGES)) && null,
    !mine && normal && [tr('Report'), () => openModal(ReportDialog, { m }), { icon: 'shield', danger: true }],
    (mine || can(c, P.MANAGE_MESSAGES)) && [tr('Delete'), () => askRemove(null, m), { icon: 'trash', danger: true }],
  ];
}

/* ---------- one message ---------- */

function ImageDialog({ file, src }) {
  return html`<${Dialog} title=${file.name} bare><img class="full-image" src=${src} alt=${file.name} onClick=${closeModal} /><p class="caption"><a href=${src} download=${file.name}>Save picture</a></p><//>`;
}
export const PICTURE = /^image\/(png|jpeg|gif|webp|avif)$/, VIDEO = /^video\/(mp4|webm)$/, SOUND = /^audio\/(mpeg|ogg|wav|webm|mp4)$/;
/** A picture that stands in the text of a post. It is as wide as its author chose, and has its height before it is loaded. */
export function Placed({ file: f, src: given, side, width }) {
  const [src, setSrc] = useState(given ?? null), [error, setError] = useState('');
  useEffect(() => { if (!given) openFile(f, f.mime).then(setSrc, (e) => setError(e.message)); }, []);
  return html`<span class="pic" data-side=${side} style=${{ width: `${width}%` }}>${error ? `${f.name}: ${error}` : html`<button type="button" aria-label=${tr`Open ${f.name}`} disabled=${!src} onClick=${() => openModal(ImageDialog, { file: f, src })}><img src=${src ?? 'data:,'} alt=${src ? f.name : ''} width=${f.width || null} height=${f.height || null} /></button>`}</span>`;
}
export function Attachment({ file: f }) {
  const kind = PICTURE.test(f.mime) ? 'image' : VIDEO.test(f.mime) ? 'video' : SOUND.test(f.mime) ? 'audio' : 'file';
  const [src, setSrc] = useState(null), [error, setError] = useState(''), [part, setPart] = useState(null);
  // Types that a browser could run as a page are only ever saved, never shown.
  const load = () => openFile(f, kind === 'file' ? 'application/octet-stream' : f.mime, setPart).then((url) => { setSrc(url); setPart(null); return url; }, (e) => setError(e.message));
  useEffect(() => { if (kind === 'image') load(); }, []);
  if (error) return html`<div class="file">${f.name}: ${error}</div>`;
  if (kind === 'image') {
    const w = f.width || 420, k = Math.min(1, 420 / w, 320 / (f.height || 320));
    return html`<button type="button" class="image" aria-label=${tr`Open ${f.name}`} disabled=${!src} onClick=${() => openModal(ImageDialog, { file: f, src })}>
      <img src=${src ?? 'data:,'} alt=${src ? f.name : ''} width=${Math.round(w * k)} height=${f.height ? Math.round(f.height * k) : null} /></button>`;
  }
  if (src && kind === 'video') return html`<video src=${src} controls autoplay></video>`;
  if (src && kind === 'audio') return html`<div class="audio"><span>${f.name}</span><audio src=${src} controls autoplay></audio></div>`;
  const act = async () => { const url = await load(); if (url && kind === 'file') Object.assign(document.createElement('a'), { href: url, download: f.name }).click(); };
  return html`<button type="button" class="file" onClick=${act}><${Icon} name="file" size=${26} /><span><b>${f.name}</b><small>${fileSize(f.size)}${part !== null && `, ${Math.floor(part * 100)}%`}</small></span><${Icon} name=${kind === 'file' ? 'download' : 'play'} size=${18} /></button>`;
}

function Editor({ m, g }) {
  const ref = useRef();
  useEffect(() => { const t = ref.current; t.focus(); t.setSelectionRange(t.value.length, t.value.length); grow(t); }, []);
  const save = async () => {
    const content = encode(ref.current.value, g, emojiBySlug).trim();
    if (content === m.content) return set({ editing: null });
    if (!content && !m.attachments.length && !m.ask) return askRemove(null, m);
    try { await api('PATCH', base(m), { sealed: await seal(findChannel(m.channelId), 'message', { body: content, ...(await withPreviews(findChannel(m.channelId), content, m.previews)), edits: m.id, ...(m.ask && { poll: m.ask }), ...(m.attachments.length && { files: m.attachments }), ...(m.replyTo && { replyTo: m.replyTo.id }) }) }); set({ editing: null }); } catch (e) { report(e); }
  };
  return html`<div class="editor"><textarea ref=${ref} aria-label="Edit message" maxlength="4000" defaultValue=${decode(m.content, g)} onInput=${(e) => grow(e.target)}
    onKeyDown=${(e) => { if (e.key === 'Escape') { e.stopPropagation(); set({ editing: null }); } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); } }}></textarea>
    <p><button type="button" class="link" onClick=${() => set({ editing: null })}>Cancel</button> or <button type="button" class="link" onClick=${save}>save</button></p></div>`;
}
export const grow = (t) => { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, innerHeight * 0.4)}px`; };

export const LOCKED = { key: "This message was sent to people who were here at the time, so this device can't open it.", changed: "Hidden, because this person's security keys changed. Open their profile to review.", checking: "Waiting to confirm which device sent this.", broken: "This message couldn't be verified, so it isn't shown." };

export const Reactions = ({ m, g, readonly }) => m.reactions.length > 0 && html`<div class="reactions">${m.reactions.map((r) => {
  const e = /^<:(\w+):(.+)>$/.exec(r.emoji), who = r.users.slice(0, 12).map((id) => (state.users.has(id) ? nameIn(g, state.users.get(id)) : tr('someone'))).join(', ');
  return html`<button type="button" key=${r.emoji} class=${r.users.includes(state.me.id) ? 'mine' : ''} title=${who} disabled=${readonly} onClick=${() => react(m, r.emoji)}>${e ? customEmoji(e[1], e[2]) : r.emoji} <span>${r.users.length}</span></button>`;
})}</div>`;

/** Redraws only when something it shows has changed. */
export class Message extends Component {
  shouldComponentUpdate(next, st) {
    return st !== this.state || ['m', 'g', 'first', 'editing', 'target', 'compact', 'blocked', 'author', 'readonly', 'faces', 'lang'].some((k) => next[k] !== this.props[k]);
  }
  render({ m, g, c, first, editing, target, compact, blocked, readonly }, { shown }) {
    if (blocked && !shown) return html`<li class="msg note"><button type="button" class="link" onClick=${() => this.setState({ shown: true })}>Message from someone you blocked. Show it</button></li>`;
    const name = nameIn(g, m.author), author = html`<button type="button" class="author" style=${{ color: colorIn(g, m.author.id) }} onClick=${(e) => openProfile(e, m.author, g)} onContextMenu=${(e) => memberMenu(e, m.author, g)}>${name}</button>`;
    if (m.type === 'join') return html`<li class="msg note" data-id=${m.id}><${Icon} name="adduser" size=${16} /> ${author} joined the community <time title=${fullTime(m.created)}>${when(m.created)}</time></li>`;
    const pinged = m.mentions.includes(state.me.id) && c?.guildId;
    const menu = (e) => { if (!readonly && !e.target.closest('a, img, textarea, [data-user]') && !String(getSelection())) openMenu(e, actions(m, c)); };
    return html`<li class=${`msg ${first ? 'first' : ''} ${compact ? 'compact' : ''} ${pinged ? 'pinged' : ''} ${target ? 'target' : ''} ${m.author.id === state.me.id ? 'own' : ''}`} data-id=${m.id} onContextMenu=${menu}>
      ${m.replyTo && html`<button type="button" class="reply-line" disabled=${m.replyTo.deleted} onClick=${() => jumpTo(m.channelId, m.replyTo.id, m.topicId)}>
        ${m.replyTo.deleted ? html`<i>Original message was deleted</i>` : html`<b data-user=${m.replyTo.author.id}>${nameIn(g, m.replyTo.author)}</b> ${said(m.replyTo, g).slice(0, 140) || (m.replyTo.locked ? tr('Message you can’t open') : tr('Attachment'))}`}</button>`}
      <div class="gutter">${first ? !compact && html`<button type="button" tabindex="-1" aria-hidden="true" onClick=${(e) => openProfile(e, m.author, g)}><${Avatar} user=${m.author} /></button>` : html`<time title=${fullTime(m.created)}>${timeOf(m.created)}</time>`}</div>
      <div class="body">
        ${first && html`<div class="byline">${author}<time title=${fullTime(m.created)}>${when(m.created)}</time>${m.pinned && html`<${Icon} name="pin" size=${12} />`}</div>`}
        ${m.title && html`<b class="post-title">${m.title}</b>`}
        ${m.locked ? html`<p class="locked"><${Icon} name="lock" size=${14} /> ${tr(LOCKED[m.locked])}</p>` : editing ? html`<${Editor} m=${m} g=${g} />` : m.content && lookIn(m.content) ? html`<${LookCard} look=${lookIn(m.content)} files=${m.attachments} />` : m.content && html`<${Markdown} text=${m.content} guild=${g} everyone=${m.everyone} />`}
        ${m.ask && !m.locked && html`<${PollCard} m=${m} c=${c} readonly=${readonly} />`}
        ${m.edited && !editing && html`<small class="edited" title=${fullTime(m.edited)}>edited</small>`}
        ${!editing && html`<${Previews} m=${m} />`}
        ${m.attachments.length > 0 && html`<div class="attachments">${m.attachments.map((f) => html`<${Attachment} key=${f.id} file=${f} />`)}</div>`}
        ${m.thread && html`<button type="button" class="thread-link" onClick=${() => go(c.guildId, m.thread.id)}><${Icon} name="thread" size=${16} /> ${m.thread.name}</button>`}
        <${Reactions} m=${m} g=${g} readonly=${readonly} />
      </div>
      ${!readonly && !editing && html`<div class="tools">
        ${can(c, P.REACT) && html`<${IconButton} icon="smile" size=${18} label="Add reaction" onClick=${() => pickEmoji((e) => react(m, e))} />`}
        ${can(c, P.SEND) && html`<${IconButton} icon="reply" size=${18} label="Reply" onClick=${() => startReply(m)} />`}
        ${m.author.id === state.me.id && !m.locked && can(c, P.SEND) && html`<${IconButton} icon="edit" size=${18} label="Edit" onClick=${() => set({ editing: m.id })} />`}
        <${IconButton} icon="more" size=${18} label="More actions" onClick=${(e) => openMenu(e, actions(m, c))} />
      </div>`}
    </li>`;
  }
}

/* ---------- message list ---------- */

export const focused = () => state.shown && document.visibilityState === 'visible' && document.hasFocus();

function MessageList({ c, g }) {
  const log = chat(c.id), box = useRef(), list = useRef();
  const view = useRef({ stick: true, height: 0, first: null }).current;
  const [newFrom] = useState(() => (unread(c) ? c.lastRead ?? '' : null));
  const [atBottom, setAtBottom] = useState(true);

  useEffect(() => { if (!log.loaded) loadChat(c.id); }, [state.connected]);
  // Stay at the bottom as things arrive, and hold position when older messages load above.
  useLayoutEffect(() => {
    const el = box.current;
    if (log.target) {
      const t = list.current.querySelector(`[data-id="${log.target}"]`);
      if (t) { view.stick = false; t.scrollIntoView({ block: 'center' }); const at = log.target; setTimeout(() => { const now = state.chats.get(c.id); if (now?.target === at) { state.chats.set(c.id, { ...now, target: null }); update(); } }, 2500); }
    } else if (view.first && log.list[0]?.id !== view.first && log.list.some((m) => m.id === view.first)) el.scrollTop += el.scrollHeight - view.height;
    else if (view.stick && !log.after) el.scrollTop = el.scrollHeight;
    view.height = el.scrollHeight;
    view.first = log.list[0]?.id;
  }, [log.list, log.target, log.loaded]);
  useEffect(() => {
    const el = box.current;
    const ro = new ResizeObserver(() => { if (view.stick) el.scrollTop = el.scrollHeight; view.height = el.scrollHeight; });
    ro.observe(list.current); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const seen = () => { if (view.stick && focused() && !log.after && log.loaded) markRead(c, log.list.at(-1)?.id); };
  useEffect(() => { seen(); addEventListener('focus', seen); return () => removeEventListener('focus', seen); });

  const scroll = () => {
    const el = box.current;
    if (!el) return;
    const left = el.scrollHeight - el.scrollTop - el.clientHeight;
    view.stick = left < 60;
    if (view.stick !== atBottom) setAtBottom(view.stick);
    if (!log.loaded || log.loading) return;
    if (el.scrollTop < 400 && log.before) loadChat(c.id, `&before=${log.list[0].id}`);
    else if (left < 400 && log.after) loadChat(c.id, `&after=${log.list.at(-1).id}`);
    if (view.stick) seen();
  };
  const toPresent = async () => { view.stick = true; if (log.after) await loadChat(c.id); box.current.scrollTop = box.current.scrollHeight; setAtBottom(true); };

  const rows = [];
  let prev = null, marked = false;
  for (const m of log.list) {
    const newDay = !prev || new Date(prev.created).toDateString() !== new Date(m.created).toDateString();
    if (newDay) rows.push(html`<li key=${`d${m.id}`} class="divider"><span>${dayOf(m.created)}</span></li>`);
    const isNew = !marked && newFrom !== null && m.id > newFrom && m.author.id !== state.me.id;
    if (isNew) { marked = true; rows.push(html`<li key="new" class="divider new"><span>New messages</span></li>`); }
    const first = newDay || isNew || !!m.replyTo || prev.type !== 'default' || prev.author.id !== m.author.id || m.created - prev.created > 420_000;
    rows.push(html`<${Message} key=${m.id} m=${m} c=${c} g=${g} first=${first} author=${state.users.get(m.author.id)} editing=${state.editing === m.id} target=${log.target === m.id} compact=${prefs.compact} faces=${prefs.look.faces} lang=${language()} blocked=${relation(m.author.id) === 'blocked'} />`);
    prev = m;
  }
  return html`<div class="log-wrap"><div class="log" ref=${box} onScroll=${scroll} tabindex="0" role="log" aria-label="Messages"><ol ref=${list}>
    ${log.loaded && !log.before && html`<li class="welcome">${c.recipients && html`<${DmFace} c=${c} size=${80} />`}<h2>${c.recipients ? channelName(c) : c.type === 'thread' ? c.name : `#${c.name}`}</h2>
      <p>${c.type === 'dm' ? tr`This is the start of your conversation with @${others(c)[0]?.username ?? ''}.` : c.type === 'thread' ? tr('This is the start of the thread.') : tr('This is the start of the channel.')}</p></li>`}
    ${!log.loaded && html`<li class="loading">Loading messages…</li>`}
    ${rows}</ol></div>
    ${(!atBottom || log.after) && html`<button type="button" class="to-present" onClick=${toPresent}><${Icon} name="arrowdown" size=${16} /> Jump to latest</button>`}</div>`;
}

/* ---------- composer ---------- */

/** Files that are being encrypted and sent while someone is still writing. */
/** `others` are files that were there before and count as well. `inText` says which of the pictures in the text are still there. */
export function useFiles(allowed, others = 0, inText = () => true) {
  const [files, setFiles] = useState([]);
  const add = (list) => {
    if (!allowed) { toast(tr("You can't attach files here."), true); return []; }
    const room = 10 - others - files.filter((f) => !f.placed || inText(f)).length, items = [];
    if (list.length > room) toast(tr('You can attach up to 10 files.'), true);
    for (const file of [...list].slice(0, Math.max(0, room))) {
      const item = { file, key: Math.random(), url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null };
      const stop = new AbortController();
      item.stop = () => stop.abort();
      item.done = uploadSealed(file, (part) => setFiles((f) => f.map((x) => (x.key === item.key ? Object.assign(x, { part }) : x))), stop.signal);
      item.done.catch((e) => { if (!stop.signal.aborted) toast(e.message, true); setFiles((f) => f.filter((x) => x !== item)); });
      items.push(item);
    }
    setFiles((f) => [...f, ...items]);
    return items;
  };
  const clear = () => { files.forEach((f) => f.url && URL.revokeObjectURL(f.url)); setFiles([]); };
  return { files, add, clear, setFiles };
}
export const PendingFiles = ({ files, setFiles }) => files.length > 0 && html`<div class="pending">${files.map((f) => html`<div key=${f.key}>${f.url ? html`<img src=${f.url} alt="" />` : html`<${Icon} name="file" size=${32} />`}<span>${f.file.name}${f.part < 1 && ` (${Math.floor(f.part * 100)}%)`}</span><${IconButton} icon="x" size=${14} label=${tr`Remove ${f.file.name}`} onClick=${() => { f.stop(); setFiles(files.filter((x) => x !== f)); }} /></div>`)}</div>`;

let lastTyping = 0;
function Composer({ c, g }) {
  const ref = useRef(), { files, add, clear, setFiles } = useFiles(can(c, P.ATTACH)), [hint, setHint] = useState(null), [busy, setBusy] = useState(false);
  const reply = state.replies.get(c.id), blocked = c.type === 'dm' && others(c).some((u) => relation(u.id) === 'blocked');
  const timedOut = g && memberOf(g, state.me.id)?.timeoutUntil > Date.now(), noText = g && silencedUntil(memberOf(g, state.me.id), 'noText');
  useEffect(() => { ref.current.value = state.drafts.get(c.id) ?? ''; grow(ref.current); if (!matchMedia('(hover: none)').matches) ref.current.focus(); }, []);

  const allowed = can(c, P.SEND) && !blocked;
  const addFiles = (list) => allowed && add(list);
  useEffect(() => {
    const drop = (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } };
    const over = (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    addEventListener('drop', drop); addEventListener('dragover', over);
    return () => { removeEventListener('drop', drop); removeEventListener('dragover', over); };
  });

  const send = async () => {
    const text = ref.current.value, poll = draftPoll(c.id);
    if (busy || (!text.trim() && !files.length && !poll)) return;
    setBusy(true);
    try {
      const sent = await Promise.all(files.map((f) => f.done)), replyTo = state.replies.get(c.id)?.id, body = encode(text, g, emojiBySlug).trim();
      const sealed = await seal(c, 'message', { body, ...(await withPreviews(c, body)), ...inMessage(poll), ...(sent.length && { files: sent }), ...(replyTo && { replyTo }) });
      await api('POST', `/channels/${c.id}/messages`, { sealed, attachments: sent.map((f) => f.id), replyTo, mentions: mentionsIn(body), ...forServer(poll) });
      if (poll) dropPoll(c.id);
      // Keep anything typed while the message was on its way.
      const box = ref.current, rest = box && box.value !== text && box.value.startsWith(text) ? box.value.slice(text.length) : '';
      state.drafts.set(c.id, rest);
      if (box) { box.value = rest; grow(box); }
      clear();
      state.replies.delete(c.id);
      lastTyping = 0;
      if (chat(c.id).after) loadChat(c.id);
    } catch (e) { report(e); }
    setBusy(false);
    ref.current?.focus();
  };

  const suggest = () => {
    const may = can(c, P.MENTION_EVERYONE), t = ref.current, m = /(?:^|\s)([@#:])([\p{L}\p{N}_.+-]*)$/u.exec(t.value.slice(0, t.selectionStart));
    if (!m) return setHint(null);
    const [, kind, word] = m, q = word.toLowerCase();
    let options = [];
    if (kind === '@') {
      const people = g ? g.members.map((x) => x.user) : c.recipients;
      options = people.filter((u) => `${u.username} ${u.displayName} ${memberOf(g, u.id)?.nick ?? ''}`.toLowerCase().includes(q)).slice(0, 7).map((u) => ({ insert: `@${u.username} `, label: nameIn(g, u), side: `@${u.username}`, icon: html`<${Avatar} user=${u} size=${22} />` }));
      if (g) {
        options.push(...g.roles.filter((r) => r.id !== g.id && r.name.toLowerCase().includes(q)).map((r) => ({ insert: `@${r.name} `, label: `@${r.name}`, ...(r.mentionable || may ? { side: tr('role') } : { off: true, side: tr('Only people with the permission can mention this role.') }) })));
        options.push(...['everyone', 'here'].filter((x) => x.startsWith(q)).map((x) => ({ insert: `@${x} `, label: `@${x}`, ...(may ? { side: x === 'here' ? tr('everyone online') : tr('the whole channel') } : { off: true, side: tr("You don't have the permission for this.") }) })));
      }
    } else if (kind === '#' && g) options = g.channels.filter((x) => ['text', 'thread', 'forum'].includes(x.type) && x.name.toLowerCase().includes(q)).slice(0, 8).map((x) => ({ insert: `#${x.name} `, label: `#${x.name}` }));
    else if (kind === ':' && q.length > 1) {
      options = [...state.guilds.values()].flatMap((x) => x.emojis).filter((e) => e.name.toLowerCase().includes(q)).slice(0, 5).map((e) => ({ insert: `:${e.name}: `, label: `:${e.name}:`, icon: customEmoji(e.name, e.id) }));
      for (const [slug, char] of emojiBySlug) { if (options.length >= 8) break; if (slug.includes(q)) options.push({ insert: `${char} `, label: `:${slug}:`, icon: char }); }
    }
    setHint(options.length ? { options, at: options.findIndex((o) => !o.off), from: t.selectionStart - word.length - 1 } : null);
  };
  const accept = (o) => {
    if (o.off) return;
    const t = ref.current;
    t.setRangeText(o.insert, hint.from, t.selectionStart, 'end');
    state.drafts.set(c.id, t.value);
    setHint(null);
    t.focus();
  };
  const insert = (text) => { const t = ref.current; t.setRangeText(text, t.selectionStart, t.selectionEnd, 'end'); state.drafts.set(c.id, t.value); grow(t); t.focus(); };
  /** The button does what typing an @ does, for those who don't know about it. */
  const mention = () => {
    const t = ref.current;
    if (!/(?:^|\s)@[\p{L}\p{N}_.+-]*$/u.test(t.value.slice(0, t.selectionStart))) insert(/\S$/.test(t.value.slice(0, t.selectionStart)) ? ' @' : '@');
    t.focus();
    suggest();
  };
  const input = (e) => {
    state.drafts.set(c.id, e.target.value);
    grow(e.target);
    suggest();
    if (e.target.value && Date.now() - lastTyping > 4000) { lastTyping = Date.now(); sendLive('typing', { channelId: c.id }); }
  };
  const key = (e) => {
    if (e.isComposing) return;
    if (hint && (e.key === 'Escape' || (hint.at >= 0 && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key)))) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') setHint(null);
      else if (e.key.startsWith('Arrow')) { const n = hint.options.length, by = e.key === 'ArrowDown' ? 1 : n - 1; let at = (hint.at + by) % n; while (hint.options[at].off) at = (at + by) % n; setHint({ ...hint, at }); }
      else accept(hint.options[hint.at]);
    } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    else if (e.key === 'ArrowUp' && !e.target.value) {
      const mine = chat(c.id).list.findLast((m) => m.author.id === state.me.id && m.type === 'default' && !m.locked);
      if (mine) { e.preventDefault(); set({ editing: mine.id }); }
    } else if (e.key === 'Escape' && reply) { state.replies.delete(c.id); update(); }
  };

  const who = [...(state.typing.get(c.id)?.keys() ?? [])].filter((id) => state.users.has(id) && relation(id) !== 'blocked').map((id) => nameIn(g, state.users.get(id)));
  const typing = who.length > 3 ? tr('Several people are typing…') : who.length ? who.length > 1 ? tr`${who.join(', ')} are typing…` : tr`${who[0]} is typing…` : '';
  const label = blocked ? tr('You blocked this person') : timedOut ? tr`You're timed out until ${when(memberOf(g, state.me.id).timeoutUntil)}` : noText ? tr`You can't write here: a moderator silenced you ${untilWhen(noText)}` : !allowed ? tr("You can't send messages here") : tr`Message ${c.recipients || c.type === 'thread' ? channelName(c) : `#${c.name}`}`;
  return html`<div class="composer">
    ${hint && html`<ul class="hints" role="listbox">${hint.options.map((o, i) => html`<li role="option" aria-selected=${i === hint.at} aria-disabled=${o.off} class=${i === hint.at ? 'on' : o.off ? 'off' : ''} onMouseDown=${(e) => { e.preventDefault(); accept(o); }}>${o.icon}<span>${o.label}</span><small>${o.side}</small></li>`)}</ul>`}
    ${reply && html`<div class="replying">Replying to <b data-user=${reply.author.id}>${nameIn(g, reply.author)}</b><span>${said(reply, g).slice(0, 100)}</span><${IconButton} icon="x" size=${16} label="Cancel reply" onClick=${() => { state.replies.delete(c.id); update(); }} /></div>`}
    <${PendingFiles} files=${files} setFiles=${setFiles} />${allowed && html`<${PendingPoll} at=${c.id} />`}
    <div class="compose-row">
      ${can(c, P.ATTACH) && allowed && html`<${IconButton} icon="clip" label="Attach files" onClick=${async () => addFiles(await pickFile('', true))} />`}
      ${canPoll(c) && allowed && html`<${IconButton} icon="poll" label="Create a poll" onClick=${() => writePoll(c.id)} />`}
      <textarea ref=${ref} rows="1" maxlength="4000" disabled=${!allowed} placeholder=${label} aria-label=${label} onInput=${input} onKeyDown=${key} onClick=${suggest} onBlur=${() => setHint(null)}
        onPaste=${(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}></textarea>
      ${allowed && c.type !== 'dm' && html`<${IconButton} icon="at" label="Mention someone" onClick=${mention} />`}
      ${allowed && html`<${IconButton} icon="emoji" label="Insert emoji" onClick=${() => pickEmoji((e) => insert(e.replace(/^<:(\w+):.+>$/, ':$1:') + ' '))} />
      <${IconButton} icon="send" label="Send" on=${false} disabled=${busy} onClick=${send} />`}
    </div>
    <div class="typing" aria-live="polite">${typing || (c.slowmode ? tr`Slow mode: one message every ${c.slowmode >= 60 ? tr`${c.slowmode / 60} min` : `${c.slowmode}s`}` : '')}</div>
  </div>`;
}

/* ---------- side panels ---------- */

function Results({ list, g, empty }) {
  if (!list) return html`<p class="muted pad">Loading…</p>`;
  if (!list.length) return html`<p class="muted pad">${empty}</p>`;
  return html`<ol class="results">${list.map((m) => { const c = findChannel(m.channelId); return html`<li key=${m.id}><div class="result-head"><span>${c && (c.guildId ? `#${c.name}` : channelName(c))}</span><button type="button" class="link" onClick=${() => jumpTo(m.channelId, m.id, m.topicId)}>Jump</button></div>
    <ol><${Message} m=${m} c=${c} g=${g} first author=${m.author} readonly /></ol></li>`; })}</ol>`;
}
/** The server can't read messages, so searching happens here: fetch history, open it and look inside. */
const BATCH = 100, STEPS = 6;
function parseQuery(q) {
  const f = { words: [], from: null, in: null, file: false };
  for (const part of q.toLowerCase().split(/\s+/)) {
    const [, key, value] = /^(from|in|has):(.+)$/.exec(part) ?? [];
    if (key === 'from') f.from = value.replace(/^@/, ''); else if (key === 'in') f.in = value.replace(/^#/, ''); else if (key === 'has') f.file = true; else if (part) f.words.push(part);
  }
  return f;
}
export function SearchPanel({ c, g }) {
  const { q } = state.search, [found, setFound] = useState([]), [busy, setBusy] = useState(true), run = useRef(null);
  const look = async (job) => {
    setBusy(true);
    for (let step = 0; step < STEPS && job.live; step++) {
      // Always continue in the channel that is least far back, so results come newest first.
      const next = job.places.filter((p) => !p.done).sort((a, b) => (b.before > a.before ? 1 : -1))[0];
      if (!next) break;
      const r = await attempt(api('GET', `/channels/${next.id}/messages?limit=${BATCH}&before=${next.before}`));
      if (!r) break;
      next.done = !r.before;
      if (r.messages.length) next.before = r.messages[0].id;
      const hits = (await openAll(r.messages)).filter((m) => {
        const text = `${m.title ?? ''} ${m.ask ? [m.ask.question, ...m.ask.options.map((o) => o.text)].join(' ') : ''} ${said(m, g)} ${m.attachments.map((x) => x.name).join(' ')}`.toLowerCase();
        return m.type === 'default' && !m.locked && job.f.words.every((w) => text.includes(w)) && (!job.f.from || m.author.username === job.f.from) && (!job.f.file || m.attachments.length);
      });
      if (job.live && hits.length) setFound((old) => [...old, ...hits].sort((a, b) => (b.id > a.id ? 1 : -1)));
    }
    if (job.live) setBusy(false);
  };
  useEffect(() => {
    const f = parseQuery(q), places = (g ? g.channels.filter((x) => ['text', 'thread', 'forum'].includes(x.type) && can(x, P.VIEW) && (!f.in || x.name.toLowerCase() === f.in)) : [c]).filter((x) => x.lastMessageId);
    const job = (run.current = { live: true, f, places: places.map((x) => ({ id: x.id, before: `${x.lastMessageId}~`, done: false })) });
    setFound([]);
    look(job);
    return () => (job.live = false);
  }, [q, g ? g.id : c.id]);
  const more = run.current?.places.some((p) => !p.done);
  return html`<aside class="side panel" aria-label="Search results"><header><h2>Results for “${q}”</h2><${IconButton} icon="x" label="Close search" onClick=${closePanel} /></header>
    ${found.length > 0 ? html`<${Results} list=${found} g=${g} />` : !busy && html`<p class="muted pad">Nothing found${more ? tr(' in recent messages') : ''}. You can add from:username, in:channel or has:file.</p>`}
    <p class="muted pad">${busy ? tr('Searching on this device…') : more && html`<button type="button" class="btn quiet" onClick=${() => look(run.current)}>Search further back</button>`}</p></aside>`;
}
function PinsPanel({ c, g }) {
  const [list, setList] = useState(null), pinned = chat(c.id).list.filter((m) => m.pinned).map((m) => m.id).join();
  useEffect(() => { attempt(api('GET', `/channels/${c.id}/pins`)).then(async (r) => setList(await openAll(r ?? []))); }, [c.id, pinned]);
  return html`<aside class="side panel" aria-label="Pinned messages"><header><h2>Pinned messages</h2><${IconButton} icon="x" label="Close" onClick=${closePanel} /></header>
    <${Results} list=${list} g=${g} empty="Nothing is pinned here yet." /></aside>`;
}
function ThreadsDialog({ c }) {
  const list = guild()?.channels.filter((t) => t.type === 'thread' && t.parentId === c.id) ?? [];
  return html`<${Dialog} title=${tr`Threads in #${c.name}`}>${list.length ? html`<ul class="plain-list">${list.map((t) => html`<li><button type="button" class="row-btn" onClick=${() => { closeModal(); go(c.guildId, t.id); }}><${Icon} name="thread" size=${16} /> ${t.name}</button></li>`)}</ul>` : html`<p class="muted">No threads yet.</p>`}
    ${can(c, P.THREADS | P.SEND) && html`<footer><button type="button" class="btn" onClick=${() => { closeModal(); openModal(ThreadDialog, { c }); }}>Start a thread</button></footer>`}<//>`;
}

/* ---------- the whole pane ---------- */

const look = (e) => { e.preventDefault(); const q = e.target.q.value.trim(); set({ search: q ? { q } : null, searching: false }); };
/** On a phone it is a button at first, and then lies over the whole top bar. */
export function SearchBox() {
  const small = onPhone();
  if (small && !state.searching) return html`<${IconButton} icon="search" label="Search messages" onClick=${startSearch} />`;
  return html`<form class="search" role="search" onSubmit=${look}><${Icon} name="search" size=${16} /><input name="q" type="search" placeholder="Search" aria-label="Search messages" />${small && html`<${IconButton} icon="x" label="Close search" onClick=${() => set({ searching: false })} />`}</form>`;
}
export function startSearch() {
  const box = () => document.querySelector('.search input')?.focus();
  set({ searching: true });
  box();
  setTimeout(box, 30);
}
export const Sealed = ({ c }) => html`<span class="seal" title="End-to-end encrypted"><${Icon} name="lock" size=${13} /></span>${c.openHistory && html`<small class="open-note" title="New members can read messages sent since this was turned on">open history</small>`}`;
/** For Extras: notifications of this channel on or off. */
export const muteItem = (c) => ({ icon: isMuted(c) ? 'belloff' : 'bell', label: isMuted(c) ? tr('Unmute::channel') : tr('Mute notifications'), onClick: () => toggleMuted(c.id) });
export function ChatPane({ c, AddPeople }) {
  const g = guild(), dm = c.type === 'dm' && others(c)[0];
  const calling = c.recipients && inVoice(c.id).length > 0;
  return html`<section class="pane" aria-label=${channelName(c)}>
    <header class="top"><${IconButton} icon="menu" label="Open channel list" onClick=${() => set({ drawer: true })} />
      <div class="title">${dm ? html`<${Avatar} user=${dm} size=${26} status />` : html`<${Icon} name=${c.type === 'thread' ? 'thread' : c.type === 'group' ? 'users' : 'hash'} />`}<h1>${channelName(c)}</h1><${Sealed} c=${c} />
        ${(c.topic || dm?.customStatus) && html`<p title=${c.topic || dm.customStatus}>${c.topic || dm.customStatus}</p>`}</div>
      <div class="actions">
        ${c.recipients && call.channelId !== c.id && html`<${IconButton} icon="phone" label=${calling ? tr('Join call') : tr('Start call')} on=${!!calling} onClick=${() => join(c.id)} />${!calling && html`<${IconButton} icon="cam" label="Start video call" onClick=${() => join(c.id, { video: true })} />`}`}
        <${Extras} items=${[
          c.type === 'group' && { icon: 'adduser', label: tr('Add people'), onClick: () => openModal(AddPeople, { dm: c }) },
          c.type === 'text' && { icon: 'thread', label: tr('Threads'), onClick: () => openModal(ThreadsDialog, { c }) },
          muteItem(c),
          { icon: 'pin', label: tr('Pinned messages'), on: state.panel === 'pins' && !state.search, onClick: () => (state.panel === 'pins' && !state.search ? closePanel() : set({ panel: 'pins', search: null })) },
        ]} />
        <${MembersButton} dm=${!!dm} />
        <${SearchBox} />
      </div></header>
    <div class="columns"><div class="chat">
      ${calling && html`<${Stage} channelId=${c.id} small />`}
      <${MessageList} key=${`l${c.id}`} c=${c} g=${g} /><${Composer} key=${`c${c.id}`} c=${c} g=${g} /></div>
      ${state.search ? html`<${SearchPanel} c=${c} g=${g} />` : state.panel === 'pins' ? html`<${PinsPanel} c=${c} g=${g} />` : html`<${SideMembers} />`}
    </div></section>`;
}
