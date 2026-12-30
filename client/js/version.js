// The version of the app. Raise it with every release that changes client/ or desktop/, here and in desktop/package.json.
export const VERSION = '0.10.0';
/** The interface between app and server. Raise it when one of them starts to rely on something new in the other. */
export const API = 5;
/** The oldest server interface this app still works with. */
const OLDEST_SERVER = 1;
/** Whether this app and a server understand each other: null if they do, or which of the two is too old. */
export function tooOld({ api = 1, oldestApp = 1 }) {
  if (API < oldestApp) return 'app';
  return api < OLDEST_SERVER ? 'server' : null;
}
