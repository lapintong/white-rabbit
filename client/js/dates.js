// Dates of events: when an event happens in the time zone it was made in, and every date of one that repeats.
// A local time is written as '2026-12-31T20:00', a day as '2026-12-31'.

const MINUTE = 60_000, DAY = 86_400_000;
const formats = new Map();
/** What a clock in a time zone shows at a moment, counted as if it were UTC. */
function wall(t, zone) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  const p = Object.fromEntries(formats.get(zone).formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}
export const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const isZone = (zone) => { try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; } };

/** The moment at which clocks in a zone show a local time. In the hour that is skipped in spring, it is the moment right after. */
export function toTime(local, zone) {
  const want = Date.parse(`${local.length === 10 ? `${local}T00:00` : local}Z`), first = want - (wall(want, zone) - want), t = want - (wall(first, zone) - first);
  if (wall(t, zone) === want || wall(first, zone) !== want) return t;
  return first;
}
export const toLocal = (t, zone) => new Date(wall(t, zone)).toISOString().slice(0, 16);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00Z`) - Date.parse(`${a}T00:00Z`)) / DAY);
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && new Date(`${d}T00:00Z`).toJSON()?.startsWith(d);
const isLocal = (d) => typeof d === 'string' && isDay(d.slice(0, 10)) && /^T([01]\d|2[0-3]):[0-5]\d$/.test(d.slice(10));

export const REPEATS = ['day', 'week', '2weeks', 'month', 'year'];
/** The day on which an event happens for the nth time. Null in months and years that don't have that day. */
function nth(day, repeat, n) {
  if (repeat === 'day') return addDays(day, n);
  if (repeat === 'week') return addDays(day, 7 * n);
  if (repeat === '2weeks') return addDays(day, 14 * n);
  const [y, m, d] = day.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + (repeat === 'month' ? n : 12 * n), d));
  return t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}
const LENGTH = { day: 1, week: 7, '2weeks': 14, month: 31, year: 366 }; // at most this many days apart

/** Every date of an event that touches the time between two moments: { key, start, end }. The key tells the dates of one event apart. */
export function datesOf(e, from, to, mine = here()) {
  const first = e.start.slice(0, 10), out = [], zone = e.allDay ? mine : e.zone; // a whole day is that day wherever one is
  const length = e.allDay ? daysBetween(first, e.end) + 1 : toTime(e.end, zone) - toTime(e.start, zone);
  const add = (day) => {
    const start = toTime(e.allDay ? day : day + e.start.slice(10), zone), end = e.allDay ? toTime(addDays(day, length), zone) : start + length;
    if (start < to && (end > from || (end === start && start >= from))) out.push({ key: e.repeat ? day : '', start, end });
    return start < to;
  };
  if (!e.repeat) { add(first); return out; }
  const back = from - (e.allDay ? length * DAY : length) - 2 * DAY, apart = LENGTH[e.repeat] * DAY;
  let n = Math.max(0, Math.floor((back - Date.parse(`${first}T00:00Z`)) / apart));
  for (let tries = 0; tries < 5000; n++, tries++) {
    const day = nth(first, e.repeat, n);
    if (day && e.until && day > e.until) break;
    if (day && !e.skip.includes(day) && !add(day)) break;
    if (!day && Date.parse(`${addDays(first, LENGTH[e.repeat] * n)}T00:00Z`) > to + 2 * apart) break;
    if (day && e.skip.includes(day) && Date.parse(`${day}T00:00Z`) > to + 2 * DAY) break;
  }
  return out;
}

/** An event as its author sealed it, with anything unusable left out. Null when it isn't an event at all. */
export function cleanEvent(e) {
  const text = (v, most) => (typeof v === 'string' ? v.trim().slice(0, most) : '');
  if (!e || typeof e !== 'object' || !text(e.title, 100)) return null;
  const allDay = e.allDay === true, ok = allDay ? isDay : isLocal, zone = typeof e.zone === 'string' && isZone(e.zone) ? e.zone : 'UTC';
  if (!ok(e.start) || !ok(e.end)) return null;
  return {
    title: text(e.title, 100), about: text(e.about, 2000), place: text(e.place, 200), allDay, zone, start: e.start, end: e.end < e.start ? e.start : e.end,
    repeat: REPEATS.includes(e.repeat) ? e.repeat : '', until: isDay(e.until) ? e.until : '', skip: (Array.isArray(e.skip) ? e.skip : []).filter(isDay).slice(0, 500),
    color: [0, 1, 2, 3, 4, 5].includes(e.color) ? e.color : 0, guests: e.guests === 'all' ? 'all' : (Array.isArray(e.guests) ? e.guests : []).filter((x) => /^\d{1,24}$/.test(x)).slice(0, 100),
    key: typeof e.key === 'string' && /^[\w-]{43}$/.test(e.key) ? e.key : '',
  };
}

/* ---------- a file for other calendars ---------- */

const plain = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
const fold = (line) => { let out = '', size = 0; for (const c of line) { const n = new TextEncoder().encode(c).length; if (size + n > 73) { out += '\r\n '; size = 1; } out += c; size += n; } return out; };
const digits = (s) => s.replace(/[-:]/g, ''), utc = (t) => `${digits(new Date(t).toISOString().slice(0, 19))}Z`;
const RULES = { day: 'DAILY', week: 'WEEKLY', '2weeks': 'WEEKLY;INTERVAL=2', month: 'MONTHLY', year: 'YEARLY' };
export function calendarFile(id, e, now = Date.now()) {
  const day = (d) => `VALUE=DATE:${digits(d)}`, local = (l) => `TZID=${e.zone}:${digits(l)}00`;
  const at = (l) => (e.allDay ? `;${day(l)}` : e.repeat ? `;${local(l)}` : `:${utc(toTime(l, e.zone))}`);
  const until = e.until && (e.allDay ? digits(e.until) : utc(toTime(`${e.until}T23:59`, e.zone)));
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//White Rabbit//Calendar//EN', 'BEGIN:VEVENT', `UID:${id}@white-rabbit`, `DTSTAMP:${utc(now)}`,
    `DTSTART${at(e.start)}`, `DTEND${at(e.allDay ? addDays(e.end, 1) : e.end)}`, e.repeat && `RRULE:FREQ=${RULES[e.repeat]}${until ? `;UNTIL=${until}` : ''}`,
    ...(e.repeat ? e.skip.map((d) => `EXDATE${at(e.allDay ? d : d + e.start.slice(10))}`) : []),
    `SUMMARY:${plain(e.title)}`, e.place && `LOCATION:${plain(e.place)}`, e.about && `DESCRIPTION:${plain(e.about)}`, 'END:VEVENT', 'END:VCALENDAR', ''].filter((x) => x !== '' && x !== false).map(fold).join('\r\n') + '\r\n';
}
export { DAY, MINUTE };
