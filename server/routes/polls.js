// Polls. The question and the answers travel sealed inside the message, so the server only counts codes. It stores who has voted,
// so that nobody votes twice, and the votes. It never stores or tells which vote is whose, not even to the person who asked.
import crypto from 'node:crypto';
import { get, run, tx } from '../db.js';
import { toChannel } from '../gateway.js';
import { fail, int, limit, route } from '../http.js';
import { P } from '../perms.js';
import { needChannel } from './channels.js';
import * as view from '../views.js';

const codes = (v, least, most) => (Array.isArray(v) && v.length >= least && v.length <= most && new Set(v).size === v.length && v.every((x) => typeof x === 'string' && /^[\w-]{8,24}$/.test(x)) ? [...v].sort() : fail(400, 'The answers of the poll are not valid.'));

/** The poll that comes with a new message, if there is one. */
export function pollFrom({ poll }, perms) {
  if (poll === undefined || poll === null) return null;
  if (!(perms & P.POLLS)) fail(403, "You don't have permission to create polls here.");
  const hours = int(poll.hours ?? 0, 'Hours', 0, 24 * 90);
  return { options: codes(poll.options, 2, 10), multiple: poll.multiple === true, ends: hours ? Date.now() + hours * 3600_000 : null };
}
export const storePoll = (id, { options, multiple, ends }) => run('INSERT INTO polls VALUES (?, ?, ?, ?)', id, JSON.stringify(options), multiple, ends);

function find({ c: channelId, m }, userId) {
  const c = needChannel(channelId, userId);
  const p = get('SELECT p.*, m.author_id FROM polls p JOIN messages m ON m.id = p.message_id WHERE p.message_id = ? AND m.channel_id = ?', m, c.id) ?? fail(404, 'That poll is gone.');
  return { c, p };
}
const hasVoted = (p, userId) => !!get('SELECT 1 FROM poll_voters WHERE message_id = ? AND user_id = ?', p.message_id, userId);
const ended = (p) => p.ends !== null && p.ends <= Date.now();
const changed = (c, id) => toChannel(c, 'poll', { channelId: c.id, messageId: id, poll: view.poll(get('SELECT * FROM polls WHERE message_id = ?', id)) });

/** Only whether this person has voted. What they chose is known to nobody but the device they voted with. */
route('GET /api/channels/:c/messages/:m/poll', ({ userId, params }) => ({ voted: hasVoted(find(params, userId).p, userId) }));

/** The receipt is a secret that the voter's device made up for this poll. No choices at all takes the vote back. */
route('PUT /api/channels/:c/messages/:m/vote', ({ userId, params, body }) => {
  const { c, p } = find(params, userId);
  limit(`vote:${userId}`, 30, 60_000);
  if (ended(p)) fail(403, 'This poll is closed.');
  const choices = codes(body.choices, 0, p.multiple ? 10 : 1), known = JSON.parse(p.options);
  if (choices.some((x) => !known.includes(x))) fail(400, 'The answers of the poll are not valid.');
  if (typeof body.receipt !== 'string' || !/^[\w-]{40,64}$/.test(body.receipt)) fail(400, 'The answers of the poll are not valid.');
  const receipt = crypto.createHash('sha256').update(body.receipt).digest('base64url'), voted = hasVoted(p, userId);
  if (voted !== !!get('SELECT 1 FROM ballots WHERE message_id = ? AND receipt_hash = ?', p.message_id, receipt)) fail(409, 'You have already voted on another device. Only that device can change your vote.');
  tx(() => {
    run('DELETE FROM ballots WHERE message_id = ? AND receipt_hash = ?', p.message_id, receipt);
    if (choices.length) {
      run('INSERT INTO ballots VALUES (?, ?, ?)', p.message_id, receipt, JSON.stringify(choices));
      run('INSERT OR IGNORE INTO poll_voters VALUES (?, ?)', p.message_id, userId);
    } else run('DELETE FROM poll_voters WHERE message_id = ? AND user_id = ?', p.message_id, userId);
  });
  changed(c, p.message_id);
});

route('POST /api/channels/:c/messages/:m/poll/close', ({ userId, params }) => {
  const { c, p } = find(params, userId);
  if (p.author_id !== userId) needChannel(c.id, userId, P.MANAGE_MESSAGES);
  if (!ended(p)) run('UPDATE polls SET ends = ? WHERE message_id = ?', Date.now(), p.message_id);
  changed(c, p.message_id);
});
