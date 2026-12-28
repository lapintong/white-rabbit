// The speed test for people who want to stream. It only runs between them and this server, and nothing about it is kept.
import crypto from 'node:crypto';
import { fail, int, limit, route } from '../http.js';

const MAX = 16 << 20;
let noise = null; // random, so that nothing on the way can compress it
const rate = (userId) => limit(`speed:${userId}`, 300, 600_000);

route('POST /api/speed', async ({ req, userId }) => {
  rate(userId);
  let bytes = 0;
  for await (const chunk of req) if ((bytes += chunk.length) > MAX) fail(413, 'Request too large.');
  return { bytes };
}, { raw: true });
route('GET /api/speed', ({ userId, query }) => {
  rate(userId);
  return (noise ??= crypto.randomBytes(MAX)).subarray(0, int(Number(query.get('bytes')), 'bytes', 1, MAX));
});
