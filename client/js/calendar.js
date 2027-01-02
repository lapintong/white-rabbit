// Calendars: a month or a list of events, invitations with answers, and reminders. An event is an end-to-end encrypted message,
// so the server knows who added one and who is invited, but not what, when or where. That is why this app reminds people itself.
import { tr, locale } from './i18n.js';
import { api, attempt, colorIn, findChannel, go, guild, isMuted, markRead, nameIn, on, prefs, relation, setChat, setPrefs, set, state, toast, update } from './store.js';
import { Avatar, Dialog, Field, Form, Icon, IconButton, Toggle, closeModal, confirm, dayOf, html, notify, openModal, timeOf, useEffect, useMemo, useState, when, Extras } from './ui.js';
import { openAll, seal, wantHistory } from './crypto.js';
import { SearchPanel, muteItem, Sealed, report } from './chat.js';
import { SearchBox } from './manual.js';
import { MembersButton, SideMembers, openProfile } from './members.js';
import { Markdown } from './md.js';
import { ReportDialog } from './staff.js';
import { P, viewersOf } from './perms.js';
import { sound } from './sounds.js';
import { MINUTE, addDays, calendarFile, datesOf, daysBetween, here, toLocal, toTime } from './dates.js';

const can = (c, p) => (c.perms & p) === p;
const base = (m) => `/channels/${m.channelId}/messages/${m.id}`;
const DATE = 86_400_000;

/* ---------- loading ---------- */

/** Calendars are read whole, because a repeating event from long ago can fall on today. */
const loading = new Set();
async function load(c) {
  const now = state.chats.get(c.id);
  if (now?.loaded || loading.has(c.id)) return;
  loading.add(c.id);
  for (const [id, m] of known) if (m.channelId === c.id) known.delete(id);
  try {
    let list = [], before = '';
    do {
      const r = await api('GET', `/channels/${c.id}/messages?limit=100${before}`);
      list = [...await openAll(r.messages), ...list];
      before = r.before && r.messages.length ? `&before=${r.messages[0].id}` : '';
    } while (before);
    const have = new Set(list.map((m) => m.id));
    list = [...list, ...[...known.values()].filter((m) => m.channelId === c.id && !have.has(m.id))]; // added while this was loading
    setChat(c.id, { list, before: false, after: false, loaded: true, error: null });
    list.forEach(remember);
    if (list.some((m) => m.locked === 'key')) wantHistory(c);
  } catch (e) { setChat(c.id, { error: e.message }); } finally { loading.delete(c.id); }
}
const calendars = () => [...state.guilds.values()].flatMap((g) => g.channels.filter((c) => c.type === 'calendar'));
/** One after the other and not at once, so that a start stays light. */
let soon;
on('ready', () => { clearTimeout(soon); soon = setTimeout(loadAll, 1500); });
on('guild.sync', () => { clearTimeout(soon); soon = setTimeout(loadAll, 1500); });
async function loadAll() { for (const c of calendars()) await load(c); remind(); }

/* ---------- answers ---------- */

const text = new TextEncoder(), words = new TextDecoder();
const toB64 = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''), fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const newKey = () => toB64(crypto.getRandomValues(new Uint8Array(32)));
const cipher = (e) => crypto.subtle.importKey('raw', fromB64(e.key), 'AES-GCM', false, ['encrypt', 'decrypt']);
/** The server can't pass one person's answer off as someone else's, or as one to another event. */
const bound = (m, userId) => text.encode(`${m.id}/${userId}`);
async function closeAnswer(m, dates) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(m, state.me.id) }, await cipher(m.event), text.encode(JSON.stringify(dates)));
  return toB64(new Uint8Array([...iv, ...new Uint8Array(data)]));
}
const answers = new Map(); // what was sealed -> its dates, or null while it is being opened
function openAnswer(m, a) {
  const key = `${m.id}/${a.userId}/${a.sealed}`;
  if (!answers.has(key)) {
    answers.set(key, {});
    (async () => {
      const u8 = fromB64(a.sealed), dates = JSON.parse(words.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(0, 12), additionalData: bound(m, a.userId) }, await cipher(m.event), u8.slice(12))));
      answers.set(key, Object.fromEntries(Object.entries(dates).filter(([, v]) => ['y', 'm', 'n'].includes(v))));
      update();
    })().catch((e) => console.warn('answer not shown', e));
  }
  return answers.get(key);
}
const answersTo = (m, key) => new Map((m.event.key ? m.answers ?? [] : []).map((a) => [a.userId, openAnswer(m, a)[key]]).filter(([, v]) => v));
async function answer(m, key, value) {
  const mine = (m.answers ?? []).find((a) => a.userId === state.me.id), dates = { ...(mine && openAnswer(m, mine)) };
  if (value) dates[key] = value; else delete dates[key];
  for (const old of Object.keys(dates).filter((d) => d && d !== key).sort().slice(0, -150)) delete dates[old]; // those of long ago
  await api('PUT', `${base(m)}/answer`, { sealed: Object.keys(dates).length ? await closeAnswer(m, dates) : null });
}
const invited = (m, userId = state.me.id) => m.author.id === userId || m.event.guests === 'all' || m.event.guests.includes(userId);
const CHOICES = [['y', 'check', () => tr('Going')], ['m', 'help', () => tr('Maybe')], ['n', 'x', () => tr("Can't go")]];

/* ---------- reminders and news ---------- */

export const REMIND = () => [[-1, tr('Never')], [0, tr('When it starts')], [5, tr('5 minutes before')], [15, tr('15 minutes before')], [30, tr('30 minutes before')], [60, tr('1 hour before')], [1440, tr('1 day before')]];
const reminded = new Map(Object.entries(JSON.parse(localStorage.getItem('reminded') ?? '{}')));
function remind() {
  const lead = prefs.remind, now = Date.now();
  if (state.phase !== 'ready' || lead < 0) return;
  for (const c of calendars()) {
    if (isMuted(c)) continue;
    for (const m of state.chats.get(c.id)?.list ?? []) {
      if (!m.event || relation(m.author.id) === 'blocked') continue;
      for (const d of datesOf(m.event, now, now + (lead + 1) * MINUTE + DATE)) {
        const start = d.start + (m.event.allDay ? 9 * 60 * MINUTE : 0), due = start - (m.event.allDay && lead < 1440 ? 0 : lead * MINUTE), id = `${m.id}/${d.start}`;
        if (now < due || now > Math.max(start, due) + 5 * MINUTE || reminded.has(id)) continue;
        const said = answersTo(m, d.key).get(state.me.id);
        if (said === 'n' || (!said && !invited(m))) continue;
        reminded.set(id, now);
        for (const [k, t] of reminded) if (now - t > 3 * DATE) reminded.delete(k);
        localStorage.setItem('reminded', JSON.stringify(Object.fromEntries(reminded)));
        tell(c, m, m.event.title, m.event.allDay ? tr('Today') : start <= now ? tr('It starts now.') : tr`It starts at ${when(start)}.`);
      }
    }
  }
}
setInterval(remind, 15_000);
function tell(c, m, title, body) {
  if (state.me.chosenStatus === 'dnd') return;
  sound('message');
  toast(`${title}: ${body}`);
  notify(title, body, `event ${m.id}`, () => { go(c.guildId, c.id); show(m.id); });
}
const known = new Map(); // events as they were last seen, to tell what changed
const remember = (m) => m.event && known.set(m.id, m);
const place = (e) => [e.start, e.end, e.zone, e.allDay, e.repeat, e.until, e.skip.join(), e.place].join('|');
on('message.create', remember);
on('message.update', ({ id, channelId }) => {
  const m = state.chats.get(channelId)?.list.find((x) => x.id === id), old = known.get(id);
  if (!m?.event) return;
  remember(m);
  const c = findChannel(channelId), fresh = !old || !invited(old);
  if (!c || !invited(m) || m.author.id === state.me.id || isMuted(c) || relation(m.author.id) === 'blocked' || answersTo(m, '').get(state.me.id) === 'n') return;
  if (old && fresh) tell(c, m, m.event.title, tr('You are invited to this event.'));
  else if (old && place(old.event) !== place(m.event)) tell(c, m, m.event.title, tr('The date, the time or the place of this event changed.'));
});
on('message.delete', ({ id, channelId }) => {
  const m = known.get(id), c = findChannel(channelId);
  known.delete(id);
  if (m && c && invited(m) && m.author.id !== state.me.id && !isMuted(c) && datesOf(m.event, Date.now(), Date.now() + 366 * DATE).length) tell(c, m, m.event.title, tr('This event was cancelled.'));
});

/* ---------- words for dates ---------- */

const named = (options) => (t) => new Intl.DateTimeFormat(locale(), options).format(t);
const monthName = (day) => { const s = named({ month: 'long', year: 'numeric', timeZone: 'UTC' })(Date.parse(`${day}T00:00Z`)); return s[0].toUpperCase() + s.slice(1); };
const weekday = (day) => named({ weekday: 'short', timeZone: 'UTC' })(Date.parse(`${day}T00:00Z`));
const longDay = (t) => { const s = named({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })(t); return s[0].toUpperCase() + s.slice(1); };
const today = () => toLocal(Date.now(), here()).slice(0, 10);
const dayAt = (t) => toLocal(t, here()).slice(0, 10);
const noon = (day) => toTime(`${day}T12:00`, here());
/** Weeks begin on Monday or Sunday, as is usual where someone lives. */
const firstDay = () => { try { const l = new Intl.Locale(locale() ?? navigator.language); return (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1; } catch { return 1; } };
function span(e, d) {
  const last = d.end - (e.allDay ? 1 : 0), same = dayAt(d.start) === dayAt(last) || (!e.allDay && d.end - d.start < DATE);
  if (e.allDay) return same ? `${longDay(d.start)}, ${tr('all day')}` : tr`${longDay(d.start)} to ${longDay(last)}`;
  if (d.end === d.start) return tr`${longDay(d.start)} at ${timeOf(d.start)}`;
  return same ? tr`${longDay(d.start)}, ${timeOf(d.start)} to ${timeOf(d.end)}` : tr`${longDay(d.start)} at ${timeOf(d.start)} to ${longDay(d.end)} at ${timeOf(d.end)}`;
}
const REPEAT = () => [['', tr("Doesn't repeat")], ['day', tr('Every day')], ['week', tr('Every week')], ['2weeks', tr('Every two weeks')], ['month', tr('Every month')], ['year', tr('Every year')]];
const COLORS = () => [tr('Yellow'), tr('Green'), tr('Blue'), tr('Purple'), tr('Red'), tr('Grey')];

/* ---------- one event ---------- */

const show = (id, key) => { const c = state.chats, at = [...c.entries()].find(([, x]) => x.list.some((m) => m.id === id)); if (at) openModal(EventDialog, { id, channelId: at[0], at: key }); };
function save(name, content) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([content], { type: 'text/calendar' })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
const Person = ({ g, id, children }) => { const u = state.users.get(id); return u ? html`<li><button type="button" class="who" data-user=${id} onClick=${(e) => openProfile(e, u, g)}><${Avatar} user=${u} size=${26} status /><span style=${{ color: colorIn(g, u) }}>${nameIn(g, u)}</span></button>${children}</li>` : null; };

function EventDialog({ id, channelId, at }) {
  const m = state.chats.get(channelId)?.list.find((x) => x.id === id), c = findChannel(channelId), e = m?.event;
  const gone = !e || !c;
  useEffect(() => { if (gone) { closeModal(); toast(tr('That event is gone.')); } }, [gone]);
  if (gone) return null;
  const g = state.guilds.get(c.guildId), mine = m.author.id === state.me.id, open = datesOf(e, Date.now(), Date.now() + 800 * DATE);
  // The date someone clicked on, or else the next one.
  const d = (at && datesOf(e, noon(at) - 2 * DATE, noon(at) + 2 * DATE).find((x) => x.key === at)) ?? open[0] ?? datesOf(e, toTime(e.start, e.zone) - DATE, toTime(e.start, e.zone) + 2 * DATE)[0];
  if (!d) return html`<${Dialog} title=${e.title}><p>This event has no dates left.</p>${mine && html`<footer><button type="button" class="btn danger" onClick=${() => attempt(api('DELETE', base(m)))}>Delete</button></footer>`}<//>`;
  const said = answersTo(m, d.key), me = said.get(state.me.id), over = d.end < Date.now();
  const guests = (e.guests === 'all' ? viewersOf(g, c) : e.guests).filter((x) => x !== m.author.id && !said.has(x) && state.users.has(x));
  const list = (v) => [...said].filter(([, x]) => x === v).map(([u]) => u);
  const skip = () => confirm({ title: tr('Cancel this date?'), text: tr`Only ${longDay(d.start)} is taken out. The other dates stay.`, action: tr('Cancel this date'), onYes: () => put(c, m, { ...e, skip: [...e.skip, d.key] }).then(closeModal, report) });
  const remove = () => confirm({ title: tr('Delete event?'), text: e.repeat ? tr("All of its dates are deleted. This can't be undone.") : tr("This can't be undone."), action: tr('Delete'), onYes: () => attempt(api('DELETE', base(m))) });
  return html`<${Dialog} title=${e.title}><div class=${`event-page c${e.color}`}>
    <p class="event-when"><b>${span(e, d)}</b>${e.repeat && html`<small><${Icon} name="repeat" size=${13} /> ${REPEAT().find(([k]) => k === e.repeat)[1]}${e.until ? `, ${tr`until ${dayOf(noon(e.until))}`}` : ''}</small>`}${over && html`<small>This date is over.</small>`}</p>
    ${e.place && html`<p class="event-place"><${Icon} name="pinplace" size=${16} /><span><${Markdown} text=${e.place} guild=${g} /></span></p>`}
    ${e.about && html`<div class="event-about"><${Markdown} text=${e.about} guild=${g} /></div>`}
    ${e.key && html`<div class="answers" role="group" aria-label="Your answer">${CHOICES.map(([v, icon, label]) => html`<button type="button" key=${v} class=${`a-${v}`} aria-pressed=${me === v} disabled=${over} onClick=${() => attempt(answer(m, d.key, me === v ? null : v))}><${Icon} name=${icon} size=${16} /> ${label()}</button>`)}</div>`}
    ${CHOICES.map(([v, , label]) => list(v).length > 0 && html`<h3>${label()} · ${list(v).length}</h3><ul class="people">${list(v).map((u) => html`<${Person} key=${u} g=${g} id=${u} />`)}</ul>`)}
    ${guests.length > 0 && html`<h3>${e.guests === 'all' ? tr('Everyone is invited. No answer yet') : tr('Invited, no answer yet')} · ${guests.length}</h3><ul class="people">${guests.slice(0, 60).map((u) => html`<${Person} key=${u} g=${g} id=${u} />`)}</ul>`}
    <p class="muted">Added by ${nameIn(g, m.author)}.</p></div>
    <footer class="wrap">${!mine && html`<button type="button" class="btn quiet" onClick=${() => openModal(ReportDialog, { m })}>Report</button>`}<button type="button" class="btn quiet" title="A file that other calendar programs open. It is not encrypted." onClick=${() => save(`${e.title.replace(/[^\p{L}\p{N} _-]/gu, '') || 'event'}.ics`, calendarFile(m.id, e))}>Save as a file</button>
      ${mine && e.repeat && can(c, P.SEND) && html`<button type="button" class="btn quiet" onClick=${skip}>Cancel this date</button>`}${(mine || can(c, P.MANAGE_MESSAGES)) && html`<button type="button" class="btn danger" onClick=${remove}>Delete</button>`}${mine && can(c, P.SEND) && html`<button type="button" class="btn" onClick=${() => openModal(EditDialog, { c, m })}>Edit</button>`}</footer><//>`;
}

/** Who is invited is inside the event. The server is told only whom to notify. */
async function put(c, m, e) {
  const mentions = { users: e.guests === 'all' ? [] : e.guests, roles: [], everyone: e.guests === 'all' && can(c, P.MENTION_EVERYONE) ? 'everyone' : null };
  const sealed = await seal(c, 'message', { body: '', event: e, ...(m && { edits: m.id }) });
  return m ? api('PATCH', base(m), { sealed, mentions }) : api('POST', `/channels/${c.id}/messages`, { event: true, sealed, mentions });
}
/** Also for changing one. Times are entered in the time zone the event was made in. */
function EditDialog({ c, m, day }) {
  const g = state.guilds.get(c.guildId), old = m?.event, zone = old && !old.allDay ? old.zone : here(), next = toLocal(Date.now() + 3_600_000, zone);
  const [allDay, setAllDay] = useState(!!old?.allDay), [repeat, setRepeat] = useState(old?.repeat ?? ''), [guests, setGuests] = useState(old?.guests ?? []), [q, setQ] = useState('');
  const [start, setStart] = useState(old ? old.start.slice(0, 10) : day ?? next.slice(0, 10)), [end, setEnd] = useState(old ? old.end.slice(0, 10) : day ?? next.slice(0, 10));
  const [from, setFrom] = useState(old && !old.allDay ? old.start.slice(11) : `${next.slice(11, 13)}:00`);
  const later = (t, minutes) => { const n = (Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) + minutes + 1440) % 1440; return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
  const [to, setTo] = useState(old && !old.allDay ? old.end.slice(11) : later(from, 60));
  // The end moves along with the start.
  const moveStart = (d) => { if (d) { setEnd(addDays(d, Math.max(0, daysBetween(start, end)))); setStart(d); } };
  const moveFrom = (t) => { if (!t) return; const minutes = (n) => Number(n.slice(0, 2)) * 60 + Number(n.slice(3)); setTo(later(t, minutes(to) - minutes(from))); setFrom(t); };
  useEffect(() => { if (!old && to < from && start === end) setEnd(addDays(start, 1)); }, [from]);
  const people = useMemo(() => viewersOf(g, c).filter((x) => x !== state.me.id).map((x) => state.users.get(x)).filter(Boolean).sort((a, b) => nameIn(g, a).localeCompare(nameIn(g, b))), [g.members.length]);
  const needle = q.trim().toLowerCase(), shown = people.filter((u) => !needle || nameIn(g, u).toLowerCase().includes(needle) || u.username.toLowerCase().includes(needle));
  const submit = async (f) => {
    const e = { title: f.get('title').trim(), about: f.get('about').trim(), place: f.get('place').trim(), allDay, zone, start: allDay ? start : `${start}T${from}`, end: allDay ? end : `${end}T${to}`, repeat, until: repeat ? f.get('until') ?? '' : '', skip: repeat && old?.repeat === repeat ? old.skip : [], color: Number(f.get('color')), guests, key: old?.key || newKey() };
    if (!e.title) throw new Error(tr('Give the event a title.'));
    if (e.end < e.start) throw new Error(tr('The event ends before it starts.'));
    if (e.until && e.until < start) throw new Error(tr('The last date is before the first one.'));
    if (repeat === 'day' && daysBetween(start, end) > 1) throw new Error(tr('An event of several days can only repeat every week or less often.'));
    try { await put(c, m, e); } catch (x) { if (x.users) { report(x); throw new Error(tr('It was not saved.')); } throw x; }
    closeModal();
  };
  return html`<${Dialog} wide title=${m ? tr('Edit event') : tr('New event')}><${Form} action=${m ? tr('Save') : tr('Add event')} onSubmit=${submit} quiet=${html`<button type="button" class="btn quiet" onClick=${closeModal}>Cancel</button>`}>
    <${Field} label="Title" name="title" maxlength="100" required autofocus autocomplete="off" defaultValue=${old?.title ?? ''} />
    <${Toggle} label="All day" checked=${allDay} onChange=${setAllDay} />
    <div class="pair"><${Field} label="Starts"><div class="date-time"><input type="date" name="start" aria-label="First day" required value=${start} max="2199-12-31" onChange=${(e) => moveStart(e.target.value)} />${!allDay && html`<input type="time" name="from" aria-label="Start time" required value=${from} onChange=${(e) => moveFrom(e.target.value)} />`}</div><//>
      <${Field} label="Ends"><div class="date-time"><input type="date" name="end" aria-label="Last day" required min=${start} max="2199-12-31" value=${end} onChange=${(e) => e.target.value && setEnd(e.target.value)} />${!allDay && html`<input type="time" name="to" aria-label="End time" required value=${to} onChange=${(e) => e.target.value && setTo(e.target.value)} />`}</div><//></div>
    ${!allDay && html`<p class="muted">${zone === here() ? tr`In your time zone, ${zone}. Everyone sees it in their own.` : tr`In the time zone ${zone}, where the event was made. Everyone sees it in their own.`}</p>`}
    <div class="pair"><${Field} label="Repeats"><select name="repeat" value=${repeat} onChange=${(e) => setRepeat(e.target.value)}>${REPEAT().map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select><//>
      ${repeat && html`<${Field} label="Last date (optional)"><input type="date" name="until" min=${start} max="2199-12-31" defaultValue=${old?.until ?? ''} /><//>`}</div>
    <${Field} label="Place (optional)" name="place" maxlength="200" autocomplete="off" placeholder="A channel, a game server, an address…" defaultValue=${old?.place ?? ''} />
    <${Field} label="Description (optional)"><textarea name="about" rows="3" maxlength="2000">${old?.about ?? ''}</textarea><//>
    <fieldset class="choice colors"><legend>Colour</legend>${COLORS().map((l, i) => html`<label title=${l}><input type="radio" name="color" value=${i} defaultChecked=${i === (old?.color ?? 0)} aria-label=${l} /><i class=${`c${i}`}></i></label>`)}</fieldset>
    <h3>Who is invited</h3>
    <${Toggle} label="Everyone who sees this calendar" hint=${can(c, P.MENTION_EVERYONE) ? tr('Everyone gets a notification.') : tr("They see it in the calendar. You can't notify everyone at once here.")} checked=${guests === 'all'} onChange=${(v) => setGuests(v ? 'all' : [])} />
    ${guests !== 'all' && html`${people.length > 8 && html`<input type="search" placeholder="Search people" aria-label="Search people" value=${q} onInput=${(e) => setQ(e.target.value)} />`}
      <ul class="pick-list guests">${shown.slice(0, 200).map((u) => html`<li key=${u.id}><label><${Avatar} user=${u} size=${28} /><span>${nameIn(g, u)} <small>@${u.username}</small></span><input type="checkbox" checked=${guests.includes(u.id)} disabled=${!guests.includes(u.id) && guests.length >= 100} onChange=${(e) => setGuests(e.target.checked ? [...guests, u.id] : guests.filter((x) => x !== u.id))} /></label></li>`)}</ul>
      <p class="muted">${guests.length ? tr`${guests.length} invited. ` : ''}Everyone who sees this calendar can read the event and answer, invited or not.</p>`}<//><//>`;
}

/* ---------- the pane ---------- */

const view = { at: null, mode: null };
const Chip = ({ m, d, day }) => html`<button type="button" class=${`event c${m.event.color} ${d.end < Date.now() ? 'past' : ''} ${answersTo(m, d.key).get(state.me.id) === 'n' ? 'declined' : ''}`} title=${m.event.title} onClick=${(e) => { e.stopPropagation(); show(m.id, d.key); }}>${!m.event.allDay && dayAt(d.start) === day && html`<time>${timeOf(d.start)}</time>`}<span>${m.event.title}</span></button>`;

/** All dates between two days, and which of them fall on each day. */
function byDay(list, first, last) {
  const from = toTime(first, here()), to = toTime(addDays(last, 1), here()), days = new Map();
  for (const m of list) {
    if (!m.event || relation(m.author.id) === 'blocked') continue;
    for (const d of datesOf(m.event, from, to)) {
      const end = dayAt(Math.max(d.start, d.end - 1));
      for (let day = dayAt(Math.max(d.start, from)); day <= end && day <= last; day = addDays(day, 1)) days.set(day, [...(days.get(day) ?? []), { m, d }]);
    }
  }
  for (const x of days.values()) x.sort((a, b) => b.m.event.allDay - a.m.event.allDay || a.d.start - b.d.start);
  return days;
}
function DayDialog({ channelId, day }) {
  const c = findChannel(channelId), list = byDay(state.chats.get(channelId)?.list ?? [], day, day).get(day) ?? [];
  return html`<${Dialog} title=${longDay(noon(day))}><div class="day-events">${list.map(({ m, d }) => html`<${Chip} key=${m.id + d.key} m=${m} d=${d} day=${day} />`)}</div>${c && can(c, P.SEND) && html`<footer><button type="button" class="btn" onClick=${() => { closeModal(); openModal(EditDialog, { c, day }); }}>New event</button></footer>`}<//>`;
}
function Month({ c, list, at }) {
  const first = `${at}-01`, back = (new Date(`${first}T00:00Z`).getUTCDay() - (firstDay() % 7) + 7) % 7, start = addDays(first, -back), next = addDays(first, 31).slice(0, 7);
  const weeks = Math.ceil((back + daysBetween(first, `${next}-01`)) / 7), all = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i)), days = byDay(list, start, all.at(-1)), now = today();
  return html`<div class="month" role="grid" aria-label=${monthName(first)}><div class="week-names" role="row">${all.slice(0, 7).map((d) => html`<span role="columnheader">${weekday(d)}</span>`)}</div>
    ${Array.from({ length: weeks }, (_, w) => html`<div class="week" role="row" key=${all[w * 7]}>${all.slice(w * 7, w * 7 + 7).map((day) => { const events = days.get(day) ?? [], most = events.length > 3 ? 2 : 3; return html`<div role="gridcell" key=${day} class=${`day ${day.slice(0, 7) === at ? '' : 'other'} ${day === now ? 'today' : ''}`} onDblClick=${() => can(c, P.SEND) && openModal(EditDialog, { c, day })}>
      <button type="button" class="number" aria-label=${longDay(noon(day))} onClick=${() => (events.length || !can(c, P.SEND) ? openModal(DayDialog, { channelId: c.id, day }) : openModal(EditDialog, { c, day }))}>${Number(day.slice(8))}</button>
      ${events.slice(0, most).map(({ m, d }) => html`<${Chip} key=${m.id + d.key} m=${m} d=${d} day=${day} />`)}${events.length > most && html`<button type="button" class="more" onClick=${() => openModal(DayDialog, { channelId: c.id, day })}>${tr`${events.length - most} more`}</button>`}</div>`; })}</div>`)}</div>`;
}
/** What comes in the next three months, or in three months from another one. */
function Agenda({ c, list, at }) {
  const g = guild(), start = at === today().slice(0, 7) ? today() : `${at}-01`, last = addDays(`${addDays(`${at}-01`, 95).slice(0, 7)}-01`, -1), days = [...byDay(list, start, last)].sort(([a], [b]) => (a < b ? -1 : 1));
  return html`<div class="agenda">${!days.length && html`<div class="empty"><h2>Nothing planned</h2><p>${tr`There is no event until ${dayOf(noon(last))}.`}</p>${can(c, P.SEND) && html`<button type="button" class="btn" onClick=${() => openModal(EditDialog, { c })}>New event</button>`}</div>`}
    ${days.map(([day, events]) => html`<section key=${day}><h3>${day === today() ? `${tr('Today')} · ` : ''}${longDay(noon(day))}</h3>${events.map(({ m, d }) => { const said = answersTo(m, d.key), going = [...said.values()].filter((v) => v === 'y').length, me = said.get(state.me.id);
      return html`<button type="button" key=${m.id + d.key} class=${`agenda-row c${m.event.color} ${d.end < Date.now() ? 'past' : ''}`} onClick=${() => show(m.id, d.key)}><time>${m.event.allDay || dayAt(d.start) !== day ? tr('all day') : timeOf(d.start)}</time><span><b>${m.event.title}</b><small>${[m.event.place, nameIn(g, m.author), going && tr`${going} going`, me && CHOICES.find(([v]) => v === me)[2](), !me && invited(m) && m.author.id !== state.me.id && tr('You are invited')].filter(Boolean).join(' · ')}</small></span></button>`; })}</section>`)}</div>`;
}
export function CalendarPane({ c }) {
  const now = state.chats.get(c.id), [at, setAt] = useState(view.at ?? today().slice(0, 7)), [mode, setMode] = useState(view.mode ?? (matchMedia('(max-width: 800px)').matches ? 'list' : 'month'));
  view.at = at; view.mode = mode;
  useEffect(() => { if (state.connected && !now?.loaded) load(c); }, [state.connected, now?.loaded]);
  const seen = () => { if (document.hasFocus() && document.visibilityState === 'visible') markRead(c, c.lastMessageId); };
  useEffect(() => { seen(); addEventListener('focus', seen); return () => removeEventListener('focus', seen); }, [c.lastMessageId]);
  const turn = (n) => setAt(n > 0 ? addDays(`${at}-01`, 31).slice(0, 7) : addDays(`${at}-01`, -1).slice(0, 7)), locked = now?.list.filter((m) => m.locked).length ?? 0;
  return html`<section class="pane" aria-label=${c.name}><header class="top"><${IconButton} icon="menu" label="Open channel list" onClick=${() => set({ drawer: true })} />
      <div class="title"><${Icon} name="calendar" /><h1>${c.name}</h1><${Sealed} c=${c} />${c.topic && html`<p title=${c.topic}>${c.topic}</p>`}</div>
      <div class="actions"><${Extras} items=${[{ icon: 'clock', label: tr('Calendar reminders'), onClick: () => openModal(RemindDialog) }, muteItem(c)]} /><${MembersButton} /><${SearchBox} /></div></header>
    <div class="columns"><div class="calendar scroll">
      <div class="calendar-bar"><h2 aria-live="polite">${monthName(`${at}-01`)}</h2><div class="turn"><${IconButton} icon="arrowleft" label="Previous month" onClick=${() => turn(-1)} /><button type="button" class="btn quiet" onClick=${() => setAt(today().slice(0, 7))}>Today</button><${IconButton} icon="arrowright" label="Next month" onClick=${() => turn(1)} /></div>
        <div class="seg">${[['month', tr('Month')], ['list', tr('List')]].map(([k, l]) => html`<button type="button" aria-pressed=${mode === k} onClick=${() => setMode(k)}>${l}</button>`)}</div>${can(c, P.SEND) && html`<button type="button" class="btn" onClick=${() => openModal(EditDialog, { c, day: at === today().slice(0, 7) ? undefined : `${at}-01` })}><${Icon} name="plus" size=${16} /> New event</button>`}</div>
      ${now?.error && !now.loaded ? html`<div class="empty"><h2>The calendar didn't load</h2><p>${now.error}</p><button type="button" class="btn" onClick=${() => load(c)}>Try again</button></div>` : !now?.loaded ? html`<p class="muted" role="status">Loading…</p>` : html`<${mode === 'month' ? Month : Agenda} c=${c} list=${now.list} at=${at} />`}
      ${locked > 0 && html`<p class="muted">${locked === 1 ? tr("1 event can't be shown, because it was added before you could read this calendar or its keys are missing.") : tr`${locked} events can't be shown, because they were added before you could read this calendar or their keys are missing.`}</p>`}
    </div>${state.search ? html`<${SearchPanel} c=${c} g=${guild()} />` : html`<${SideMembers} />`}</div></section>`;
}
function RemindDialog() {
  return html`<${Dialog} title="Calendar reminders"><${Field} label="Remind me of events" hint="For events you are invited to, or that you said you go to. It covers all calendars on this device, and only works while White Rabbit is open, because the server can't read when events take place."><select value=${prefs.remind} onChange=${(e) => { setPrefs({ remind: Number(e.target.value) }); remind(); }}>${REMIND().map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select><//>
    <p class="muted">Whole-day events are announced at 9:00.</p><//>`;
}
