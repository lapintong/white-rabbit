// Forum channels: sections inside each other, their topics and the posts in them. In the code a section is called a board.
// Titles and posts are sealed on this device like every message.
// What is on screen lives in state.chats under the channel's id, so late keys, edits and deletions reach it like any other message.
import { language, tr } from './i18n.js';
import { api, attempt, chat, colorIn, findChannel, go, guild, memberOf, nameIn, on, prefs, relation, server, set, setChat, state, toast, markRead } from './store.js';
import { Avatar, Dialog, Field, Form, Icon, IconButton, closeModal, confirm, copy, dayOf, fullTime, html, openMenu, openModal, pickFile, useEffect, useLayoutEffect, useRef, useState, when, Extras } from './ui.js';
import { Attachment, LOCKED, PICTURE, Placed, muteItem, PendingFiles, Reactions, SearchPanel, Sealed, emojiBySlug, focused, mentionsIn, pickEmoji, react, report, useFiles } from './chat.js';
import { openAll, openFile, seal, wantHistory } from './crypto.js';
import { Markdown, decode, encode, said } from './md.js';
import { SearchBox } from './manual.js';
import { MembersButton, SideMembers, memberMenu, openProfile, standingIn } from './members.js';
import { LookCard } from './lookpanel.js';
import { lookIn } from './look.js';
import { Paper } from './paper.js';
import { addSpots, cleanPlaces, hasSpot, takeSpots, withoutSpots } from './places.js';
import { Previews, withPreviews } from './previews.js';
import { PendingPoll, PollCard, canPoll, draftPoll, dropPoll, forServer, inMessage, writePoll } from './poll.js';
import { P, forumCan, standing } from './perms.js';
import { ReportDialog, level } from './staff.js';
import { CustomiseForum, StyleEditor, barStyle, kindOf, titleStyle } from './forumsetup.js';

/** A rank on the server counted until 1.0, and how high someone stands in the community since then. */
const may = (c, action) => { const g = state.guilds.get(c.guildId); return forumCan(c, action, state.info?.api >= 7 ? standing(g.ownerId === state.me.id, g.perms) : level()); };
const here = (c, at = '') => go(c.guildId, c.id, { at });

/** The place inside a forum as it stands in the address: b… is a board, t… a topic, then maybe a page or the post to show. */
export function placeIn(at) {
  const [, kind, id, post, n] = /^([bt])(\d+)(?:-(p?)(\d+))?$/.exec(at ?? '') ?? [];
  return kind === 'b' ? { board: id, page: Number(n) || 1 } : kind === 't' ? { topic: id, ...(post ? { post: n } : n ? { page: Number(n) } : { fresh: true }) } : {};
}

/* ---------- loading ---------- */

/** Servers before 0.9.0 have one level, and nothing to customise. */
const setupFrom = ({ banner = null, levels, words = {}, styles = {} }) => ({ banner, levels: levels ?? [null], words, styles, old: !levels });
const inside = (boards, id) => boards.filter((b) => b.parent === id);
/** Every section inside one, at any depth. */
const within = (boards, id) => inside(boards, id).flatMap((b) => [b, ...within(boards, b.id)]);
/** From the top of the forum down to this section. */
const pathTo = (boards, id) => { const list = []; for (let b = boards.find((x) => x.id === id); b; b = boards.find((x) => x.id === b.parent)) list.unshift(b); return list; };
const styleOf = (now, b) => titleStyle(b.style ?? now.setup.styles[pathTo(now.boards, b.id).length]);
const unique = (list) => [...new Map(list.filter(Boolean).map((m) => [m.id, m])).values()];
let turn = 0;
/** Fetches what the address asks for. Quietly, it only brings the page that is on screen up to date. */
async function load(c, at, quiet = false) {
  const mine = ++turn, place = placeIn(at), old = chat(c.id), url = `/channels/${c.id}`;
  if (!quiet) setChat(c.id, { at, loaded: false, list: [], error: '', page: null, seen: null, readTo: null, target: null });
  try {
    let next;
    const { boards, ...given } = await api('GET', `${url}/forum`), setup = setupFrom(given);
    for (const b of boards) { b.parent ??= null; b.topicsHere ??= true; }
    const latest = (from) => within(boards, from).map((b) => b.latest).filter(Boolean);
    if (place.board) {
      const r = await api('GET', `${url}/topics?board=${place.board}&page=${place.page}`);
      next = { page: r.page, pages: r.pages, list: await openAll(unique([...r.topics, ...latest(place.board)])), shown: r.topics.map((m) => m.id) };
    } else if (place.topic) {
      const r = await api('GET', `${url}/topics/${place.topic}?${quiet && old.page ? `page=${old.page}` : place.post ? `post=${place.post}` : place.page ? `page=${place.page}` : 'fresh'}`);
      next = { page: r.page, pages: r.pages, start: r.start, written: r.written, list: await openAll(unique([r.first, ...r.posts])), shown: r.posts.map((m) => m.id) };
      // The line above the new posts and the post to show stay as they were when the page was opened.
      if (!quiet) Object.assign(next, { readTo: r.readTo, target: r.goTo && (place.post || r.goTo !== r.posts[0]?.id || r.page > 1) ? r.goTo : null });
      const first = next.list.find((m) => m.id === place.topic);
      first.topic ??= r.first.topic;
    } else next = { list: await openAll(latest(null)) };
    if (mine !== turn) return;
    setChat(c.id, { ...next, boards, setup, at, loaded: true, loading: false });
    if (next.list.some((m) => m.locked === 'key')) wantHistory(c);
  } catch (e) {
    if (mine !== turn) return;
    if (e.status === 404 && at) { toast(e.message, true); return here(c); }
    if (!quiet) setChat(c.id, { at, loaded: true, error: e.message });
  }
}
let soon;
/** Something changed in a forum. If it is on screen, its page is fetched again. */
function changed(channelId) {
  if (channelId !== state.channelId) return void state.chats.delete(channelId);
  clearTimeout(soon);
  soon = setTimeout(() => { const c = findChannel(channelId); if (c?.type === 'forum' && state.channelId === channelId && chat(channelId).loaded) load(c, state.at, true); }, 250);
}
on('forum', ({ channelId }) => changed(channelId));
on('message.create', (m) => { if (m.topicId) changed(m.channelId); });
on('message.delete', (d) => {
  if (!d.topicId) return;
  if (d.id === d.topicId && d.channelId === state.channelId && placeIn(state.at).topic === d.id) { toast(tr('This topic was deleted.')); here(findChannel(d.channelId)); }
  changed(d.channelId);
});

/* ---------- small pieces ---------- */

const titleOf = (m) => (m.locked ? tr('A topic you can’t open') : m.title || tr('Without a title'));
const Name = ({ user, g }) => html`<button type="button" class="author" style=${{ color: colorIn(g, user.id) }} onClick=${(e) => openProfile(e, user, g)} onContextMenu=${(e) => memberMenu(e, user, g)}>${nameIn(g, user)}</button>`;
function Pages({ page, pages, to }) {
  if (pages < 2) return null;
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages);
  return html`<nav class="pages" aria-label="Pages">${near.map((n, i) => html`${i > 0 && n - near[i - 1] > 1 && html`<span>…</span>`}<button type="button" aria-label=${tr`Page ${n}`} aria-current=${n === page ? 'page' : undefined} onClick=${() => to(n)}>${n}</button>`)}</nav>`;
}
function Crumbs({ c, now, board, title }) {
  return html`<nav class="crumbs" aria-label="Where you are"><button type="button" onClick=${() => here(c)}>${c.name}</button>${pathTo(now.boards, board?.id).map((b) => html`<${Icon} name="down" size=${14} /><button type="button" onClick=${() => here(c, `b${b.id}`)}>${b.name}</button>`)}${title && html`<${Icon} name="down" size=${14} /><span>${title}</span>`}</nav>`;
}
const Last = ({ c, g, m }) => html`<span class="last"><button type="button" class="link" onClick=${() => here(c, `t${m.id}-p${m.topic.last.id}`)}>${titleOf(m)}</button><small>${nameIn(g, m.topic.last.by)}, <time title=${fullTime(m.topic.last.at)}>${when(m.topic.last.at)}</time></small></span>`;

/* ---------- writing ---------- */

const MARKS = [['bold', () => tr('Bold'), '**', '**'], ['italic', () => tr('Italic'), '*', '*'], ['quote', () => tr('Quote'), '> ', '', true], ['list', () => tr('List'), '- ', '', true], ['code', () => tr('Code'), '`', '`'], ['link', () => tr('Link'), '[', '](https://)']];
/** The editor for topics, replies and changes. `send` gets the text, the title, the finished files and where pictures stand in the text. */
function Writer({ c, g, draft, title, text = '', files: before = [], places = [], poll: ask, action, send, cancel, label, reply, clearReply, focus }) {
  const paper = useRef(), name = useRef(), [busy, setBusy] = useState(false), [view, setView] = useState(false), [kept, setKept] = useState(before);
  const there = (key) => paper.current?.pics().some((p) => p.key === String(key)), { files, add, clear, setFiles } = useFiles(may(c, 'files'), kept.length, (f) => there(f.key));
  const saved = draft && state.drafts.get(draft), isPicture = (f) => PICTURE.test(f.mime);
  // Where the pictures of a post stood when it was opened. They come from `before`, the others from `files`.
  const [inText, setInText] = useState(() => new Set(places.map((p) => p.file)));
  const srcOf = (f) => openFile(f, f.mime);
  useLayoutEffect(() => {
    if (name.current) name.current.value = saved?.title ?? title;
    if (focus) name.current ? name.current.focus() : paper.current.focus();
  }, []);
  useEffect(() => { if (reply) paper.current?.focus(); }, [reply?.id]);
  // A file that couldn't be sent takes its picture with it.
  const last = useRef([]);
  useEffect(() => { for (const key of last.current) if (!files.some((f) => String(f.key) === key)) paper.current.remove(key); last.current = files.map((f) => String(f.key)); }, [files]);
  const keep = () => { if (draft && paper.current) state.drafts.set(draft, { text: withoutSpots(paper.current.text()), title: name.current?.value }); };
  const mark = (before, after, line) => {
    const t = paper.current, all = t.text(), [start, end] = t.selection(), from = line ? all.lastIndexOf('\n', start - 1) + 1 : start, part = all.slice(from, end);
    if (line && !hasSpot.test(part)) t.replace(from, end, part.split('\n').map((l) => before + l).join('\n'));
    else if (line) t.replace(from, from, before);
    // Pictures between the marks stay where they are.
    else { if (after) t.replace(end, end, after); t.replace(start, start, before); const a = start + before.length; after.endsWith('(https://)') && part ? t.select(end + before.length + after.length - 9, end + before.length + after.length - 1) : part && after ? t.select(end + before.length + after.length) : t.select(a); }
    keep();
  };
  /** Pictures go into the text, other files below it. */
  const attach = (list, side) => { for (const f of add(list)) if (PICTURE.test(f.file.type)) { f.placed = true; paper.current.place({ key: f.key, src: f.url, name: f.file.name, side }); } };
  const putIn = (f) => { paper.current.place({ key: f.id, src: srcOf(f), name: f.name }); setInText(new Set([...inText, f.id])); };
  const content = () => takeSpots(encode(paper.current.text(), g, emojiBySlug));
  const submit = async (e) => {
    e?.preventDefault();
    if (busy) return;
    const { text: body, at } = content(), heading = name.current?.value.trim(), poll = draft && draftPoll(draft), pics = paper.current.pics();
    const has = (key) => pics.some((p) => p.key === String(key)), stay = kept.filter((f) => !inText.has(f.id) || has(f.id)), fresh = files.filter((f) => !f.placed || has(f.key));
    if (name.current && !heading) { name.current.focus(); return toast(tr('Give your topic a title.'), true); }
    if (body.length > 8000) return toast(tr`A post can have at most 8000 letters. Yours has ${body.length}.`, true);
    if (!body && !fresh.length && !stay.length && !poll && !ask) return paper.current.focus();
    setBusy(true);
    try {
      const sent = await Promise.all(fresh.map((f) => f.done)), idOf = (key) => stay.find((f) => f.id === key)?.id ?? sent[fresh.findIndex((f) => String(f.key) === key)]?.id;
      await send({ body, title: heading, files: [...stay, ...sent], places: pics.map((p, i) => ({ file: idOf(p.key), at: at[i], side: p.side, width: p.width })).filter((p) => p.file && p.at !== undefined), poll });
      if (draft) { state.drafts.delete(draft); dropPoll(draft); }
      clear();
      paper.current?.clear();
    } catch (x) { report(x); }
    setBusy(false);
  };
  const shown = () => { const { text: body, at } = content(), pics = paper.current.pics(), of = (key) => files.find((f) => String(f.key) === key); return !body && !pics.length ? html`<p class="muted">Nothing written yet.</p>`
    : html`<${Markdown} guild=${g} text=${addSpots(body, pics.map((p, i) => ({ at: at[i] ?? body.length })))} picture=${(i) => pics[i] && html`<${Placed} key=${pics[i].key} file=${of(pics[i].key)?.file ?? kept.find((f) => f.id === pics[i].key)} src=${of(pics[i].key)?.url} ...${{ side: pics[i].side, width: pics[i].width }} />`} />`; };
  const below = kept.filter((f) => !inText.has(f.id));
  return html`<form class="writer" onSubmit=${submit} onDrop=${(e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); attach([...e.dataTransfer.files]); } }} onDragOver=${(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}>
    ${title !== undefined && html`<input ref=${name} class="topic-title" type="text" maxlength="120" aria-label="Title" placeholder="Title" onInput=${keep} />`}
    ${reply && html`<div class="replying">Replying to <b>${nameIn(g, reply.author)}</b><span>${said(reply, g).slice(0, 100)}</span><${IconButton} icon="x" size=${16} label="Cancel reply" onClick=${clearReply} /></div>`}
    <div class="marks" role="toolbar" aria-label="Formatting">${MARKS.map(([icon, say, before, after, line]) => html`<${IconButton} icon=${icon} size=${17} label=${say()} disabled=${view} onClick=${() => mark(before, after, line)} />`)}
      <${IconButton} icon="emoji" size=${17} label="Insert emoji" disabled=${view} onClick=${() => pickEmoji((x) => mark(`${x.replace(/^<:(\w+):.+>$/, ':$1:')} `, ''))} />
      ${may(c, 'files') && html`<${IconButton} icon="clip" size=${17} label="Attach files" disabled=${view} onClick=${async () => attach(await pickFile('', true))} />`}
      ${draft && canPoll(c) && html`<${IconButton} icon="poll" size=${17} label="Create a poll" onClick=${() => writePoll(draft)} />`}
      <button type="button" class="link" aria-pressed=${view} onClick=${() => setView(!view)}>${view ? tr('Keep writing') : tr('Preview')}</button></div>
    <${Paper} control=${paper} label=${label} hidden=${view} start=${{ text: saved?.text ?? text, pics: saved ? [] : places.map((p) => { const f = before.find((x) => x.id === p.file); return { key: f.id, src: srcOf(f), name: f.name, side: p.side, width: p.width }; }) }} onChange=${keep} onFiles=${attach}
      onKeyDown=${(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(e); else if (e.key === 'Escape' && cancel) { e.stopPropagation(); cancel(); } }} />
    ${view && html`<div class="preview">${shown()}</div>`}
    ${below.length > 0 && html`<ul class="kept">${below.map((f) => html`<li key=${f.id}><${Icon} name="file" size=${16} /><span>${f.name}</span>${isPicture(f) && !view && html`<button type="button" class="link" onClick=${() => putIn(f)}>Put into the text</button>`}<${IconButton} icon="x" size=${14} label=${tr`Remove ${f.name}`} onClick=${() => setKept(kept.filter((x) => x !== f))} /></li>`)}</ul>`}
    <${PendingFiles} files=${files.filter((f) => !f.placed)} setFiles=${(list) => setFiles([...files.filter((f) => f.placed), ...list])} />${draft && html`<${PendingPoll} at=${draft} />`}
    <footer>${cancel && html`<button type="button" class="btn quiet" onClick=${cancel}>Cancel</button>`}<button class="btn" disabled=${busy}>${busy ? tr('Working…') : action}</button></footer></form>`;
}
const attached = (files, places) => files.length > 0 && { files, ...(places.length > 0 && { places }) };
const placesOf = (m) => cleanPlaces(m.places, m.attachments, m.content, (f) => PICTURE.test(f.mime));

/* ---------- sections ---------- */

/** Who starts topics in a section: everyone, moderators, or nobody because it only holds other sections. */
const STARTERS = [['all', () => tr('Everyone the roles allow')], ['staff', () => tr('Only moderators, for announcements')], ['none', () => tr('Nobody, it only holds other sections')]];
function BoardDialog({ c, now, board, parent = null }) {
  const level = board ? pathTo(now.boards, board.id).length : pathTo(now.boards, parent).length + 1, kind = kindOf(now.setup, level), usual = now.setup.styles[level] ?? null, [style, setStyle] = useState(board?.style ?? null), [name, setName] = useState(board?.name ?? '');
  const starts = board ? (!board.topicsHere ? 'none' : board.staffOnly ? 'staff' : 'all') : level < now.setup.levels.length ? 'none' : 'all';
  const save = async (f) => {
    const start = f.get('start');
    await api(board ? 'PATCH' : 'POST', `/channels/${c.id}/boards${board ? `/${board.id}` : ''}`, { name: f.get('name'), about: f.get('about'), staffOnly: start === 'staff', topicsHere: start !== 'none', style, ...(!board && { parent }) });
    closeModal();
  };
  return html`<${Dialog} wide title=${board ? tr`Change ${board.name}` : tr`Add ${kind.one}`}><${Form} action="Save" onSubmit=${save}>
    <${Field} label="Name" name="name" required maxlength="60" autofocus defaultValue=${board?.name} onInput=${(e) => setName(e.target.value)} hint="Names of sections are visible to whoever runs the server. Titles of topics and posts are not." />
    <${Field} label="Description" name="about" maxlength="200" defaultValue=${board?.about} />
    <${Field} label="Who starts topics here"><select name="start">${STARTERS.filter(([k]) => k !== 'none' || !now.setup.old).map(([k, say]) => html`<option value=${k} selected=${k === starts}>${say()}</option>`)}</select><//>
    ${!now.setup.old && html`<label class="toggle"><span>A title style of its own<small>Off, it looks like the others on its level.</small></span><input type="checkbox" role="switch" checked=${!!style} onChange=${(e) => setStyle(e.target.checked ? { ...usual } : null)} /></label>
    ${style && html`<${StyleEditor} value=${style} onChange=${setStyle} sample=${name || kind.one} />`}`}<//><//>`;
}
const pathName = (boards, b) => pathTo(boards, b.id).map((x) => x.name).join(' › ');
/** Sections in the order in which they stand in the forum. */
const BoardOptions = ({ boards, chosen, fits = (b) => b.topicsHere }) => within(boards, null).filter(fits).map((b) => html`<option value=${b.id} selected=${b.id === chosen}>${pathName(boards, b)}</option>`);
function RemoveBoard({ c, now, board }) {
  const others = now.boards.filter((b) => b.id !== board.id && b.topicsHere);
  return html`<${Dialog} title=${tr`Delete ${board.name}?`}>${inside(now.boards, board.id).length > 0 && html`<p>The sections inside it stay. They move up a level.</p>`}
    <${Form} danger action="Delete" onSubmit=${async (f) => { await api('POST', `/channels/${c.id}/boards/${board.id}/remove`, { to: f.get('to') ?? undefined }); closeModal(); if (placeIn(state.at).board === board.id) here(c); }}>
    ${board.topics > 0 && html`<${Field} label="Move its topics to"><select name="to" required>${html`<${BoardOptions} boards=${now.boards} fits=${(b) => others.includes(b)} />`}</select><//>`}<//><//>`;
}
/** Where a section can go: to the top, or into another one that leaves room for everything inside it. */
function placesFor(now, board) {
  const own = within(now.boards, board.id), start = pathTo(now.boards, board.id).length, height = Math.max(start, ...own.map((b) => pathTo(now.boards, b.id).length)) - start + 1;
  return now.boards.filter((b) => b !== board && !own.includes(b) && pathTo(now.boards, b.id).length + height <= now.setup.levels.length);
}
function MoveBoard({ c, now, board }) {
  const places = placesFor(now, board);
  return html`<${Dialog} title=${tr`Move ${board.name}`}><${Form} action="Move" onSubmit=${async (f) => { await api('PATCH', `/channels/${c.id}/boards/${board.id}`, { parent: f.get('parent') || null }); closeModal(); }}>
    <${Field} label="Into"><select name="parent"><option value="" selected=${!board.parent}>${tr('The top of the forum')}</option><${BoardOptions} boards=${now.boards} chosen=${board.parent} fits=${(b) => places.includes(b)} /></select><//><//><//>`;
}
const addTo = (c, now, parent) => () => openModal(BoardDialog, { c, now, parent });
function boardItems(c, now, b) {
  const list = inside(now.boards, b.parent), i = list.indexOf(b), level = pathTo(now.boards, b.id).length, place = (n) => () => attempt(api('PATCH', `/channels/${c.id}/boards/${b.id}`, { place: n }));
  return [[tr('Change'), () => openModal(BoardDialog, { c, now, board: b }), { icon: 'edit' }], level < now.setup.levels.length && [tr`Add ${kindOf(now.setup, level + 1).one}`, addTo(c, now, b.id), { icon: 'plus' }],
    i > 0 && [tr('Move up'), place(i - 1), { icon: 'up' }], i < list.length - 1 && [tr('Move down'), place(i + 1), { icon: 'arrowdown' }], (b.parent || placesFor(now, b).length > 0) && [tr('Move into…'), () => openModal(MoveBoard, { c, now, board: b }), { icon: 'into' }],
    now.boards.length > 1 && [tr('Delete'), () => openModal(RemoveBoard, { c, now, board: b }), { icon: 'trash', danger: true }]];
}
const readAll = (c) => attempt(api('POST', `/channels/${c.id}/forum/read`, {})).then(() => changed(c.id));
const count = (n, word) => html`<span class="count"><b>${n}</b><small>${n === 1 ? word.one : word.many}</small></span>`;

/** One section in a list. It counts what is in the sections inside it as well. */
function BoardRow({ c, g, now, b }) {
  const kids = inside(now.boards, b.id), all = [b, ...within(now.boards, b.id)], fresh = all.some((x) => x.fresh), newest = all.map((x) => x.latest).filter(Boolean).sort((x, y) => (x.topic.last.id < y.topic.last.id ? 1 : -1))[0], latest = newest && now.list.find((m) => m.id === newest.id), sum = (k) => all.reduce((n, x) => n + x[k], 0);
  return html`<li class=${fresh ? 'fresh' : ''}><span class="mark" title=${fresh ? tr('New posts') : tr('Nothing new')}><${Icon} name=${!b.topicsHere ? 'folder' : b.staffOnly ? 'shield' : 'forum'} size=${22} /></span>
    <div class="what"><button type="button" class="topic" style=${styleOf(now, b)} onClick=${() => here(c, `b${b.id}`)}>${b.name}</button>${b.about && html`<small>${b.about}</small>`}
      ${kids.length > 0 && html`<small class="kids">${kids.map((k) => html`<button type="button" class="link" onClick=${() => here(c, `b${k.id}`)}><${Icon} name=${k.topicsHere ? 'forum' : 'folder'} size=${13} /> ${k.name}</button>`)}</small>`}</div>
    ${count(sum('topics'), kindOf(now.setup, 'topic'))}${count(sum('posts'), kindOf(now.setup, 'post'))}
    ${latest ? html`<${Last} c=${c} g=${g} m=${{ ...latest, topic: newest.topic }} />` : html`<span class="last"><small>Nothing here yet</small></span>`}
    ${may(c, 'boards') && html`<${IconButton} icon="more" size=${18} label=${tr`Actions for ${b.name}`} onClick=${(e) => openMenu(e, boardItems(c, now, b))} />`}</li>`;
}
const BoardList = ({ list, ...rest }) => html`<ul class="forum-list">${list.map((b) => html`<${BoardRow} key=${b.id} b=${b} ...${rest} />`)}</ul>`;
/** A section at the top that holds others: its title as a bar, with the others below it. */
function Group({ c, g, now, b }) {
  const kids = inside(now.boards, b.id), style = b.style ?? now.setup.styles[1], manage = may(c, 'boards');
  return html`<section class="forum-group" aria-label=${b.name}><header style=${barStyle(style)}><div><h3><button type="button" class="topic" style=${titleStyle(style, true)} onClick=${() => here(c, `b${b.id}`)}>${b.name}</button></h3>${b.about && html`<p>${b.about}</p>`}</div>
      ${manage && html`<${IconButton} icon="more" size=${18} label=${tr`Actions for ${b.name}`} onClick=${(e) => openMenu(e, boardItems(c, now, b))} />`}</header>
    ${b.topicsHere && b.topics > 0 && html`<p class="own-topics"><button type="button" class="link" onClick=${() => here(c, `b${b.id}`)}>${b.topics} ${b.topics === 1 ? kindOf(now.setup, 'topic').one : kindOf(now.setup, 'topic').many}</button></p>`}
    ${kids.length ? html`<${BoardList} list=${kids} c=${c} g=${g} now=${now} />` : html`<p class="none">${tr('Nothing here yet')}${manage && now.setup.levels.length > 1 && html` <button type="button" class="link" onClick=${addTo(c, now, b.id)}>${tr`Add ${kindOf(now.setup, 2).one}`}</button>`}</p>`}</section>`;
}
const AddButton = ({ c, now, parent = null }) => { const level = pathTo(now.boards, parent).length + 1; return may(c, 'boards') && level <= now.setup.levels.length && html`<button type="button" class="btn quiet" onClick=${addTo(c, now, parent)}><${Icon} name="plus" size=${17} /> ${tr`Add ${kindOf(now.setup, level).one}`}</button>`; };

function Index({ c, g, now }) {
  // Sections that stand at the top on their own share one list with their neighbours.
  const blocks = [];
  for (const b of inside(now.boards, null)) {
    if (!b.topicsHere || inside(now.boards, b.id).length) blocks.push(b);
    else if (Array.isArray(blocks.at(-1))) blocks.at(-1).push(b);
    else blocks.push([b]);
  }
  return html`<div class=${`forum-head ${now.setup.styles.forum?.align ? 'aligned' : ''}`}><div><h2 style=${titleStyle(now.setup.styles.forum)}>${c.name}</h2>${c.topic && html`<p>${c.topic}</p>`}</div>
      <div class="buttons">${now.boards.some((b) => b.fresh) && html`<button type="button" class="btn quiet" onClick=${() => readAll(c)}><${Icon} name="check" size=${17} /> Mark all as read</button>`}<${AddButton} c=${c} now=${now} />
        ${may(c, 'boards') && !now.setup.old && html`<button type="button" class="btn" onClick=${() => openModal(CustomiseForum, { c, setup: now.setup })}><${Icon} name="sliders" size=${17} /> Customise forum</button>`}</div></div>
    ${blocks.map((x) => (Array.isArray(x) ? html`<${BoardList} key=${x[0].id} list=${x} c=${c} g=${g} now=${now} />` : html`<${Group} key=${x.id} b=${x} c=${c} g=${g} now=${now} />`))}`;
}

/* ---------- one board ---------- */

function Board({ c, g, now, place }) {
  const [writing, setWriting] = useState(false), b = now.boards.find((x) => x.id === place.board), start = b?.topicsHere && may(c, 'topics') && (!b.staffOnly || may(c, 'moderate')), draft = `${c.id}/new/${place.board}`;
  if (!b) return null;
  const send = async ({ body, title, files, places, poll }) => {
    const m = await api('POST', `/channels/${c.id}/topics`, { board: b.id, sealed: await seal(c, 'message', { title, body, ...(await withPreviews(c, body)), ...inMessage(poll), ...attached(files, places) }), attachments: files.map((f) => f.id), mentions: mentionsIn(body), ...forServer(poll) });
    here(c, `t${m.id}`);
  };
  const topics = now.shown.map((id) => now.list.find((m) => m.id === id)).filter(Boolean), kids = inside(now.boards, b.id), topic = kindOf(now.setup, 'topic');
  return html`<${Crumbs} c=${c} now=${now} board=${b} /><div class=${`forum-head ${(b.style ?? now.setup.styles[pathTo(now.boards, b.id).length])?.align ? 'aligned' : ''}`}><div><small class="kind">${kindOf(now.setup, pathTo(now.boards, b.id).length).one}</small><h2 style=${styleOf(now, b)}>${b.name}</h2>${b.about && html`<p>${b.about}</p>`}</div>
      <div class="buttons"><${AddButton} c=${c} now=${now} parent=${b.id} />${start && !writing && html`<button type="button" class="btn" onClick=${() => setWriting(true)}><${Icon} name="newtopic" size=${17} /> ${topic.own ? tr`New: ${topic.one}` : tr('New topic')}</button>`}</div></div>
    ${kids.length > 0 && html`<${BoardList} list=${kids} c=${c} g=${g} now=${now} />`}
    ${writing && html`<div class="card"><h3>${topic.own ? tr`New: ${topic.one}` : tr('New topic')}</h3><${Writer} c=${c} g=${g} draft=${draft} title="" label="Your post" action=${topic.own ? tr('Post::verb') : tr('Post topic')} send=${send} cancel=${() => setWriting(false)} focus /></div>`}
    ${topics.length ? html`<ul class="forum-list topics">${topics.map((m) => { const t = m.topic, blocked = relation(m.author.id) === 'blocked'; return html`<li key=${m.id} class=${`${t.fresh ? 'fresh' : ''} ${t.pinned ? 'pinned' : ''}`}><span class="mark" title=${t.pinned ? tr('Pinned') : t.locked ? tr('Locked') : t.fresh ? tr('New posts') : tr('Nothing new')}><${Icon} name=${t.pinned ? 'pin' : t.locked ? 'lock' : 'chat'} size=${20} /></span>
        <div class="what"><button type="button" class="topic" style=${titleStyle(now.setup.styles.topic)} onClick=${() => here(c, `t${m.id}`)}>${blocked ? tr('Topic from someone you blocked') : titleOf(m)}</button>${t.mentions > 0 && html`<span class="badge">${t.mentions}</span>`}<small>${nameIn(g, m.author)}, <time title=${fullTime(m.created)}>${when(m.created)}</time>${t.pinned && t.locked && html` <${Icon} name="lock" size=${12} />`}</small></div>
        <span class="count"><b>${t.replies}</b><small>${t.replies === 1 ? tr('reply') : tr('replies')}</small></span>
        <span class="last"><button type="button" class="link" onClick=${() => here(c, `t${m.id}-p${t.last.id}`)}>${when(t.last.at)}</button><small>${nameIn(g, t.last.by)}</small></span></li>`; })}</ul>`
    : !writing && (b.topicsHere || !kids.length) && html`<div class="empty"><h2>${b.topicsHere && !topic.own ? tr('No topics yet') : tr('Nothing here yet')}</h2><p>${start ? tr('Start the first one.') : b.topicsHere ? tr('Nobody has started a topic in this section.') : tr('This section only holds other sections.')}</p></div>`}
    <${Pages} page=${now.page} pages=${now.pages} to=${(n) => here(c, `b${b.id}-${n}`)} />`;
}

/* ---------- one topic ---------- */

function MoveDialog({ c, m, boards }) {
  return html`<${Dialog} title="Move topic"><${Form} action="Move" onSubmit=${async (f) => { await api('PATCH', `/channels/${c.id}/topics/${m.id}`, { board: f.get('board') }); closeModal(); }}>
    <${Field} label="Section"><select name="board"><${BoardOptions} boards=${boards} chosen=${m.topic.board} fits=${(b) => b.topicsHere || b.id === m.topic.board} /></select><//><//><//>`;
}
const linkTo = (c, m) => `${server}/c/${c.guildId}/${c.id}/t${m.topicId}-p${m.id}`;
const removeTopic = (c, m) => confirm({ title: tr('Delete this topic?'), text: tr("All posts in it are deleted too. This can't be undone."), action: tr('Delete'), onYes: () => attempt(api('DELETE', `/channels/${c.id}/topics/${m.id}`)) });

function Post({ c, g, m, first, n, count, fresh, target, locked, onReply, word }) {
  const [editing, setEditing] = useState(false), [shown, setShown] = useState(false), mine = m.author.id === state.me.id, staff = may(c, 'moderate'), member = memberOf(g, m.author.id), user = state.users.get(m.author.id) ?? m.author;
  const speak = may(c, 'replies') && (!locked || staff), url = `/channels/${c.id}/messages/${m.id}`, look = m.content && lookIn(m.content), starts = m.id === m.topicId, places = m.locked ? [] : placesOf(m), below = m.attachments.filter((f) => !places.some((p) => p.file === f.id));
  if (relation(m.author.id) === 'blocked' && !shown) return html`<li class="post" data-id=${m.id}><p class="hidden"><button type="button" class="link" onClick=${() => setShown(true)}>Post from someone you blocked. Show it</button></p></li>`;
  const save = async ({ body, title, files, places }) => {
    await api('PATCH', url, { sealed: await seal(c, 'message', { ...(starts && { title }), body, ...(await withPreviews(c, body, m.previews)), edits: m.id, ...(m.ask && { poll: m.ask }), ...(!starts && { topic: m.topicId }), ...attached(files, places), ...(m.replyTo && { replyTo: m.replyTo.id }) }), ...(state.info?.api >= 8 && { attachments: files.map((f) => f.id) }) });
    setEditing(false);
  };
  const canDelete = starts ? staff || (mine && !locked && first.topic.replies === 0) : mine ? !locked || staff : staff;
  const remove = () => (starts ? removeTopic(c, m) : confirm({ title: tr('Delete this post?'), text: tr("This can't be undone."), action: tr('Delete'), onYes: () => attempt(api('DELETE', url)) }));
  const items = [
    m.content && [tr('Copy text'), () => copy(decode(m.content, g)), { icon: 'copy' }], [tr('Copy link'), () => copy(linkTo(c, m)), { icon: 'link' }],
    !mine && [tr('Report'), () => openModal(ReportDialog, { m }), { icon: 'shield', danger: true }], canDelete && [tr('Delete'), remove, { icon: 'trash', danger: true }],
  ];
  return html`${fresh && html`<li class="divider new"><span>New posts</span></li>`}
  <li class=${`post ${target ? 'target' : ''} ${prefs.forumAuthor === 'top' ? 'top-author' : ''}`} data-id=${m.id}>
    <aside><button type="button" tabindex="-1" aria-hidden="true" onClick=${(e) => openProfile(e, m.author, g)}><${Avatar} user=${user} size=${prefs.forumAuthor === 'top' ? 40 : 64} status /></button>
      <div><${Name} user=${m.author} g=${g} /><small class=${`rank ${standingIn(g, user).cls}`}>${standingIn(g, user).label}</small><small>${word.own ? `${count} ${count === 1 ? word.one : word.many}` : count === 1 ? tr('1 post') : tr`${count} posts`}</small>${member && html`<small>${tr`Since ${dayOf(member.joined)}`}</small>`}</div></aside>
    <article>
      <header><time title=${fullTime(m.created)}>${when(m.created)}</time>${m.edited && html`<small title=${fullTime(m.edited)}>edited</small>`}<button type="button" class="link number" title="Copy link" onClick=${() => copy(linkTo(c, m))}>#${n}</button></header>
      ${m.replyTo && !editing && html`<blockquote class="quoted">${m.replyTo.deleted ? html`<i>Original message was deleted</i>` : html`<button type="button" class="link" onClick=${() => here(c, `t${m.topicId}-p${m.replyTo.id}`)}>${tr`${nameIn(g, m.replyTo.author)} wrote`}</button><p>${m.replyTo.locked ? tr('Message you can’t open') : said(m.replyTo, g).slice(0, 400) || tr('Attachment')}</p>`}</blockquote>`}
      ${m.locked ? html`<p class="locked"><${Icon} name="lock" size=${14} /> ${tr(LOCKED[m.locked])}</p>`
      : editing ? html`<${Writer} c=${c} g=${g} title=${starts ? m.title ?? '' : undefined} text=${decode(addSpots(m.content, places), g)} files=${m.attachments} places=${places} poll=${m.ask} label="Edit post" action="Save" send=${save} cancel=${() => setEditing(false)} focus />`
        : look ? html`<${LookCard} look=${look} files=${m.attachments} />` : places.length ? html`<${Markdown} text=${addSpots(m.content, places)} guild=${g} everyone=${m.everyone} picture=${(i) => places[i] && html`<${Placed} key=${places[i].file} file=${m.attachments.find((f) => f.id === places[i].file)} ...${{ side: places[i].side, width: places[i].width }} />`} />` : m.content && html`<${Markdown} text=${m.content} guild=${g} everyone=${m.everyone} />`}
      ${m.ask && !m.locked && html`<${PollCard} m=${m} c=${c} />`}
      ${!editing && html`<${Previews} m=${m} />`}
      ${!editing && below.length > 0 && html`<div class="attachments">${below.map((f) => html`<${Attachment} key=${f.id} file=${f} />`)}</div>`}
      <${Reactions} m=${m} g=${g} readonly=${!(c.perms & P.REACT)} />
      ${!editing && html`<footer>${speak && html`<button type="button" class="quiet-btn" onClick=${() => onReply(m)}><${Icon} name="quote" size=${15} /> Quote</button>`}
        ${(c.perms & P.REACT) !== 0 && html`<button type="button" class="quiet-btn" onClick=${() => pickEmoji((e) => react(m, e))}><${Icon} name="smile" size=${15} /> React</button>`}
        ${mine && !m.locked && speak && html`<button type="button" class="quiet-btn" onClick=${() => setEditing(true)}><${Icon} name="edit" size=${15} /> Edit</button>`}
        <${IconButton} icon="more" size=${17} label="More actions" onClick=${(e) => openMenu(e, items)} /></footer>`}
    </article></li>`;
}
function Topic({ c, g, now, place }) {
  const [reply, setReply] = useState(null), box = useRef(), first = now.list.find((m) => m.id === place.topic), posts = now.shown.map((id) => now.list.find((m) => m.id === id)).filter(Boolean);
  useLayoutEffect(() => {
    if (!now.target) return;
    box.current.querySelector(`[data-id="${now.target}"]`)?.scrollIntoView({ block: 'center' });
    const at = now.target, t = setTimeout(() => { if (chat(c.id).target === at) setChat(c.id, { target: null }); }, 2500);
    return () => clearTimeout(t);
  }, [now.target]);
  const newest = posts.at(-1)?.id, seen = () => {
    if (!focused() || !newest || newest <= (now.seen ?? now.readTo ?? '')) return;
    setChat(c.id, { seen: newest });
    api('POST', `/channels/${c.id}/forum/read`, { topic: place.topic, post: newest }).catch(() => {});
  };
  useEffect(() => { seen(); addEventListener('focus', seen); return () => removeEventListener('focus', seen); }, [newest, now.seen]);
  if (!first) return null;
  const t = first.topic, b = now.boards.find((x) => x.id === t.board), staff = may(c, 'moderate'), speak = may(c, 'replies') && (!t.locked || staff), to = (n) => here(c, `t${first.id}-${n}`);
  const change = (patch, said) => attempt(api('PATCH', `/channels/${c.id}/topics/${first.id}`, patch).then(() => toast(said)));
  const send = async ({ body, files, places, poll }) => {
    const replyTo = reply?.id, m = await api('POST', `/channels/${c.id}/messages`, { topic: first.id, sealed: await seal(c, 'message', { topic: first.id, body, ...(await withPreviews(c, body)), ...inMessage(poll), ...attached(files, places), ...(replyTo && { replyTo }) }), attachments: files.map((f) => f.id), replyTo, mentions: mentionsIn(body), ...forServer(poll) });
    setReply(null);
    here(c, `t${first.id}-p${m.id}`);
  };
  const fresh = now.readTo && posts.find((m) => m.id > now.readTo && m.author.id !== state.me.id)?.id;
  return html`<div ref=${box}><${Crumbs} c=${c} now=${now} board=${b} title=${titleOf(first)} /><div class=${`forum-head ${now.setup.styles.topic?.align ? 'aligned' : ''}`}><div><h2 style=${titleStyle(now.setup.styles.topic)}>${titleOf(first)}</h2>${(t.pinned || t.locked) && html`<p class="flags">${t.pinned && html`<span><${Icon} name="pin" size=${14} /> Pinned</span>`}${t.locked && html`<span><${Icon} name="lock" size=${14} /> Locked</span>`}</p>`}</div>
      ${staff && html`<div class="buttons" role="group" aria-label="Moderate"><button type="button" class="btn quiet" onClick=${() => change({ pinned: !t.pinned }, t.pinned ? tr('The topic is no longer pinned') : tr('The topic is pinned'))}><${Icon} name="pin" size=${16} /> ${t.pinned ? tr('Unpin') : tr('Pin')}</button>
        <button type="button" class="btn quiet" onClick=${() => change({ locked: !t.locked }, t.locked ? tr('People can reply again') : tr('The topic is locked'))}><${Icon} name="lock" size=${16} /> ${t.locked ? tr('Unlock::topic') : tr('Lock')}</button>
        ${now.boards.some((x) => x.topicsHere && x.id !== t.board) && html`<button type="button" class="btn quiet" onClick=${() => openModal(MoveDialog, { c, m: first, boards: now.boards })}><${Icon} name="move" size=${16} /> Move</button>`}
        <button type="button" class="btn quiet" onClick=${() => removeTopic(c, first)}><${Icon} name="trash" size=${16} /> Delete</button></div>`}</div>
    <${Pages} page=${now.page} pages=${now.pages} to=${to} />
    <ol class="posts">${posts.map((m, i) => html`<${Post} key=${m.id} c=${c} g=${g} m=${m} first=${first} n=${now.start + i + 1} count=${now.written[m.author.id] ?? 1} fresh=${m.id === fresh && now.start + i > 0} target=${now.target === m.id} locked=${t.locked} onReply=${setReply} word=${kindOf(now.setup, 'post')} lang=${language()} />`)}</ol>
    <${Pages} page=${now.page} pages=${now.pages} to=${to} />
    ${speak ? html`<div class="card"><${Writer} key=${`w${first.id}`} c=${c} g=${g} draft=${`${c.id}/${first.id}`} label="Write a reply" action="Reply" send=${send} reply=${reply} clearReply=${() => setReply(null)} />${t.locked && html`<p class="muted">The topic is locked. Only moderators can reply.</p>`}</div>`
      : html`<p class="card muted">${t.locked ? tr('The topic is locked, so nobody can reply.') : tr("You can't reply in this forum.")}</p>`}</div>`;
}

/* ---------- the whole pane ---------- */

export function ForumPane({ c }) {
  const g = guild(), now = chat(c.id), place = placeIn(state.at), box = useRef(), kind = place.topic ? Topic : place.board ? Board : Index, ready = now.loaded && now.at === state.at && now.boards;
  useEffect(() => { if (state.connected) { load(c, state.at); box.current.scrollTop = 0; } }, [state.at, state.connected]);
  const seen = () => { if (focused()) markRead(c, c.lastMessageId); };
  useEffect(() => { seen(); addEventListener('focus', seen); return () => removeEventListener('focus', seen); }, [c.lastMessageId]);
  return html`<section class="pane" aria-label=${c.name}><header class="top"><${IconButton} icon="menu" label="Open channel list" onClick=${() => set({ drawer: true })} />
      <div class="title"><${Icon} name="forum" /><h1>${c.name}</h1><${Sealed} c=${c} />${c.topic && html`<p title=${c.topic}>${c.topic}</p>`}</div>
      <div class="actions"><${Extras} items=${[{ icon: 'palette', label: tr('Look of the forum'), on: state.styling === 'forum', onClick: () => set({ styling: state.styling === 'forum' ? false : 'forum' }) }, muteItem(c)]} /><${MembersButton} /><${SearchBox} /></div></header>
    <div class="columns"><div class="forum scroll" ref=${box} tabindex="0"><div class="forum-in">
      ${now.error ? html`<div class="empty"><h2>The forum didn't load</h2><p>${now.error}</p><button type="button" class="btn" onClick=${() => load(c, state.at)}>Try again</button></div>` : !ready ? html`<p class="muted" role="status">Loading…</p>` : html`${now.setup.banner && html`<img class="forum-banner" src=${`/files/${now.setup.banner.id}`} width=${now.setup.banner.width} height=${now.setup.banner.height} alt="" />`}<${kind} key=${state.at} c=${c} g=${g} now=${now} place=${place} />`}</div></div>
      ${state.search ? html`<${SearchPanel} c=${c} g=${g} />` : html`<${SideMembers} />`}</div></section>`;
}
