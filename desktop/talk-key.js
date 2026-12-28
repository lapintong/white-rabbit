// Push to talk while another program is in front. The system can only report every key and mouse button, so this
// listens as briefly as possible: during a call with push to talk on. Anything but the chosen key is dropped at once.
import { app, powerMonitor, systemPreferences } from 'electron';

const NAMES = { ControlLeft: 'Ctrl', ControlRight: 'CtrlRight', AltLeft: 'Alt', ShiftLeft: 'Shift', MetaLeft: 'Meta' }; // where they differ from the browser's
const BUTTONS = { Mouse1: 3, Mouse3: 4, Mouse4: 5 };
let hook = null, running = false, wanted = null; // wanted: { contents, key, button }

const tell = (down) => { if (wanted && !wanted.contents.isDestroyed()) wanted.contents.send('event', { type: 'talk', down }); };
async function load() {
  const { UiohookKey, uIOhook } = (await import('uiohook-napi')).default;
  uIOhook.on('keydown', (e) => { if (e.keycode === wanted?.key) tell(true); });
  uIOhook.on('keyup', (e) => { if (e.keycode === wanted?.key) tell(false); });
  uIOhook.on('mousedown', (e) => { if (e.button === wanted?.button) tell(true); });
  uIOhook.on('mouseup', (e) => { if (e.button === wanted?.button) tell(false); });
  for (const what of ['lock-screen', 'suspend']) powerMonitor.on(what, () => tell(false)); // the release of the key wouldn't be seen
  return { uIOhook, keys: UiohookKey };
}
function stop() {
  tell(false);
  wanted = null;
  if (running) { running = false; hook.uIOhook.stop(); }
}
/** Listens for one key on behalf of a page, or stops with null. Resolves to what went wrong, if anything. */
export async function talkKey(contents, code) {
  if (!code) { if (wanted?.contents === contents) stop(); return null; }
  if (process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(true)) return 'To use your talk key in other apps, allow White Rabbit under System Settings, Privacy & Security, Accessibility. Then join the call again.';
  try {
    hook ??= await load();
    const key = hook.keys[NAMES[code] ?? code.replace(/^(Key|Digit)/, '')], button = BUTTONS[code];
    if (!key && !button) { stop(); return "That key only works while White Rabbit is in front. Choose another one to use it in other apps."; }
    stop();
    wanted = { contents, key, button };
    hook.uIOhook.start();
    running = true;
    return null;
  } catch (e) {
    console.error('talk key', e);
    wanted = null;
    return 'Your talk key only works while White Rabbit is in front, because this system does not allow more.';
  }
}
/** A page that is closed or reloaded has left its call. */
export function forget(contents) { if (wanted?.contents === contents) stop(); }
app.on('will-quit', stop);
