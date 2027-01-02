// Link previews for channels of communities. They are fetched when someone sends a message with links, and passed straight back.
import { fail, limit, route } from '../http.js';
import { P } from '../perms.js';
import { preview } from '../preview.js';
import { settings } from '../settings.js';
import { needChannel } from './channels.js';

let running = 0;
route('POST /api/channels/:c/previews', async ({ userId, params, body }) => {
  const c = needChannel(params.c, userId, P.SEND), { urls } = body;
  if (!c.guild_id) fail(400, 'Direct messages have no link previews.'); // so the server never learns what is linked there
  if (!settings.linkPreviews) return { previews: [] };
  if (!Array.isArray(urls) || !urls.length || urls.length > 3 || urls.some((u) => typeof u !== 'string' || u.length > 2000 || !/^https?:\/\//i.test(u))) fail(400, 'Up to 3 web addresses can have a preview.');
  limit(`preview:${userId}`, 20, 60_000);
  if (running >= 30) return { previews: urls.map(() => null) };
  running++;
  try { return { previews: await Promise.all(urls.map(preview)) }; } finally { running--; }
});
