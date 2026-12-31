// The dates of calendar events: time zones, summer time, repeats and the file for other calendars.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarFile, cleanEvent, datesOf, toLocal, toTime } from '../client/js/dates.js';

const iso = (t) => new Date(t).toISOString().slice(0, 16);
const event = (more) => cleanEvent({ title: 'Raid', start: '2026-03-01T20:00', end: '2026-03-01T22:00', zone: 'Europe/Paris', ...more });
const starts = (e, from, to, zone = 'UTC') => datesOf(e, Date.parse(from), Date.parse(to), zone).map((x) => iso(x.start));

test('a local time becomes the right moment in every zone', () => {
  assert.equal(iso(toTime('2026-01-15T20:00', 'Europe/Paris')), '2026-01-15T19:00');
  assert.equal(iso(toTime('2026-07-15T20:00', 'Europe/Paris')), '2026-07-15T18:00');
  assert.equal(iso(toTime('2026-07-15T20:00', 'America/New_York')), '2026-07-16T00:00');
  assert.equal(iso(toTime('2026-01-15T00:00', 'Asia/Kolkata')), '2026-01-14T18:30');
  assert.equal(iso(toTime('2026-03-29T12:00', 'Europe/Paris')), '2026-03-29T10:00'); // the day the clocks change
  assert.equal(toLocal(toTime('2026-03-29T02:30', 'Europe/Paris'), 'Europe/Paris'), '2026-03-29T03:30'); // this hour doesn't exist
  for (const zone of ['Europe/Paris', 'America/New_York', 'Australia/Sydney', 'UTC']) for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 11 * 3_600_000) {
    const l = toLocal(t, zone); assert.equal(toLocal(toTime(l, zone), zone), l);
  }
});
test('an event that repeats keeps its hour when the clocks change', () => {
  const weekly = event({ repeat: 'week' });
  assert.deepEqual(starts(weekly, '2026-03-20', '2026-04-10'), ['2026-03-22T19:00', '2026-03-29T18:00', '2026-04-05T18:00']);
  assert.deepEqual(starts(event({ repeat: 'week', skip: ['2026-03-29'], until: '2026-04-05' }), '2026-03-20', '2026-05-10'), ['2026-03-22T19:00', '2026-04-05T18:00']);
  assert.equal(starts(event({ repeat: 'day' }), '2036-01-01', '2036-02-01').length, 31);
  assert.deepEqual(starts(event({ repeat: '2weeks' }), '2026-03-02', '2026-04-01'), ['2026-03-15T19:00', '2026-03-29T18:00']);
});
test('months and years without that day are left out', () => {
  assert.deepEqual(starts(event({ start: '2026-01-31T12:00', end: '2026-01-31T13:00', zone: 'UTC', repeat: 'month' }), '2026-01-01', '2026-06-30'), ['2026-01-31T12:00', '2026-03-31T12:00', '2026-05-31T12:00']);
  assert.deepEqual(starts(event({ start: '2024-02-29T12:00', end: '2024-02-29T13:00', zone: 'UTC', repeat: 'year' }), '2025-01-01', '2033-01-01'), ['2028-02-29T12:00', '2032-02-29T12:00']);
  assert.deepEqual(starts(event({ start: '2020-01-15T12:00', end: '2020-01-15T13:00', zone: 'UTC', repeat: 'month' }), '2060-01-01', '2060-02-01'), ['2060-01-15T12:00']);
  assert.deepEqual(starts(event({ start: '1970-06-15T12:00', end: '1970-06-15T13:00', zone: 'UTC', repeat: 'year' }), '2060-01-01', '2061-01-01'), ['2060-06-15T12:00']);
});
test('a whole day is the same day everywhere, and long events show on each of their days', () => {
  const day = cleanEvent({ title: 'Party', allDay: true, start: '2026-05-01', end: '2026-05-03', zone: 'Asia/Tokyo' });
  const [paris] = datesOf(day, Date.parse('2026-05-03T10:00Z'), Date.parse('2026-05-03T11:00Z'), 'Europe/Paris');
  assert.deepEqual([iso(paris.start), iso(paris.end)], ['2026-04-30T22:00', '2026-05-03T22:00']);
  assert.equal(datesOf(day, Date.parse('2026-05-03T22:00Z'), Date.parse('2026-05-04T22:00Z'), 'Europe/Paris').length, 0);
});
test('what someone sealed is checked before it is used', () => {
  assert.equal(cleanEvent({ title: 'x', start: '2026-02-31T10:00', end: '2026-03-01T10:00' }), null);
  assert.equal(cleanEvent({ start: '2026-02-01T10:00', end: '2026-03-01T10:00' }), null);
  assert.equal(cleanEvent('x'), null);
  const e = cleanEvent({ title: ' x ', start: '2026-02-01T10:00', end: '2026-01-01T10:00', zone: 'Mars/Base', repeat: 'hour', color: 99, guests: ['1', '<b>', null], key: 'short', skip: ['x'] });
  assert.deepEqual([e.title, e.end, e.zone, e.repeat, e.color, e.guests, e.key, e.skip], ['x', e.start, 'UTC', '', 0, ['1'], '', []]);
});
test('the file for other calendars', () => {
  const file = calendarFile('7', event({ title: 'Raid; night, one', about: 'Line 1\nLine 2', repeat: 'week', until: '2026-04-05', skip: ['2026-03-29'], place: 'é'.repeat(80) }), Date.UTC(2026, 0, 1));
  assert.match(file, /DTSTART;TZID=Europe\/Paris:20260301T200000\r\n/);
  assert.match(file, /RRULE:FREQ=WEEKLY;UNTIL=20260405T215900Z\r\n/);
  assert.match(file, /EXDATE;TZID=Europe\/Paris:20260329T200000\r\n/);
  assert.match(file, /SUMMARY:Raid\\; night\\, one\r\n/); assert.match(file, /DESCRIPTION:Line 1\\nLine 2\r\n/);
  assert.ok(file.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.match(calendarFile('8', event()), /DTSTART:20260301T190000Z\r\nDTEND:20260301T210000Z/);
  assert.match(calendarFile('9', cleanEvent({ title: 'x', allDay: true, start: '2026-05-01', end: '2026-05-03' })), /DTSTART;VALUE=DATE:20260501\r\nDTEND;VALUE=DATE:20260504/);
});
