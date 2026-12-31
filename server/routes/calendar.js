// Calendars. A calendar is a channel, and an event in it is an ordinary end-to-end encrypted message with the title, the time, the
// place and the guests sealed inside. So the server can't remind anyone: people's own apps do that.
import { get, run } from '../db.js';
import { toChannel } from '../gateway.js';
import { fail, limit, route } from '../http.js';
import { channelPerms } from '../perms.js';
import { needChannel } from './channels.js';
import { findMentions, insert, needPace, sealedText } from './messages.js';
import * as view from '../views.js';

const MOST = 2000;

/** Called for messages that are sent to a calendar. */
export function addEvent(c, userId, body) {
  if (body.event !== true) fail(400, 'This app is too old for calendars. Update it to take part.');
  const perms = channelPerms(c, userId), content = sealedText(body.sealed);
  if (get('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ?', c.id).n >= MOST) fail(400, 'This calendar is full. Delete old events first.');
  limit(`event:${userId}`, 20, 60_000);
  needPace(c, userId, perms);
  return insert(c, userId, { content, ...findMentions(c, userId, body.mentions, [], perms) });
}

/** What someone answered, sealed with a key that is inside the event. Null takes the answer back. */
route('PUT /api/channels/:c/messages/:m/answer', ({ userId, params, body }) => {
  const c = needChannel(params.c, userId);
  if (c.type !== 'calendar') fail(400, 'This channel is not a calendar.');
  const id = get('SELECT id FROM messages WHERE id = ? AND channel_id = ?', params.m, c.id)?.id ?? fail(404, 'That event is gone.');
  limit(`answer:${userId}`, 60, 60_000);
  if (body.sealed === null) run('DELETE FROM event_replies WHERE message_id = ? AND user_id = ?', id, userId);
  else {
    if (typeof body.sealed !== 'string' || !/^[\w-]{30,6000}$/.test(body.sealed)) fail(400, 'Answers must be end-to-end encrypted.');
    run('INSERT OR REPLACE INTO event_replies VALUES (?, ?, ?)', id, userId, body.sealed);
  }
  toChannel(c, 'answers', { channelId: c.id, messageId: id, answers: view.answers(id) });
});
