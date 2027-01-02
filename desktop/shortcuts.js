// Keyboard shortcuts that work while another program is in front. Each combination is registered with the operating system,
// which then tells the app about exactly these. Nothing else that is typed reaches the app.
import { app, globalShortcut } from 'electron';

const KEYS = /^((Control|Command|Super|Alt|Shift)\+){0,5}([!-~]|Plus|F\d{1,2}|num\d|[A-Z][a-zA-Z]{1,9})$/;
/** Registers this list instead of the one before. Returns the actions whose keys another program has. */
export function registerKeys(list, act) {
  globalShortcut.unregisterAll();
  const refused = [];
  for (const { id, keys } of Array.isArray(list) ? list.slice(0, 200) : []) {
    if (typeof id !== 'string' || !/^[\w:-]{1,60}$/.test(id) || !KEYS.test(keys)) continue;
    let there = false;
    try { there = globalShortcut.register(keys, () => act(id)); } catch { /* the system doesn't know these keys */ }
    if (!there) refused.push(id);
  }
  return refused;
}
app.on('will-quit', () => globalShortcut.unregisterAll());
