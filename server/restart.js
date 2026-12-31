// Tells everyone that this server is about to restart for an update: five minutes before, one minute before, and for the last ten seconds.
// It is a notice from the server on everyone's screen, in their own language. It can't be a message in a channel, because the server
// can't write there: channels are end-to-end encrypted.
import { broadcast } from './gateway.js';
import { launched, onManager, tellManager } from './reach.js';

const AGAIN = [300_000, 60_000, 10_000];
let notice = null, timers = []; // { version, at }

/** What people's apps show. The time is counted from now, because clocks differ. */
export const restartNotice = () => notice && { version: notice.version, in: Math.max(0, notice.at - Date.now()) };
const tell = () => broadcast('restart', restartNotice());
function warn(version, ms) {
  timers.forEach(clearTimeout);
  notice = { version, at: Date.now() + ms };
  tell();
  timers = AGAIN.filter((t) => t < ms).map((t) => setTimeout(tell, ms - t));
}
/** Other servers in the same folder run on the same files, so they restart as well and warn their own people. */
const share = () => { if (launched) tellManager({ restart: restartNotice() }); };

/** Warns everyone and calls `then` when the time is up. */
export function planRestart(version, ms, then) {
  warn(version, ms);
  share();
  timers.push(setTimeout(then, ms));
}
function clear() {
  timers.forEach(clearTimeout);
  timers = [];
  if (!notice) return;
  notice = null;
  tell();
}
export function cancelRestart() { clear(); share(); }
onManager('restart', (n) => (n ? warn(n.version, n.in) : clear()));
