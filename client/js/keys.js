// Keyboard shortcuts: which keys stand for which action, how they are written, and what the operating system calls them.

export const MAC = /Mac/.test(globalThis.navigator?.platform ?? globalThis.process?.platform?.replace('darwin', 'Mac') ?? '');
const MODS = ['Ctrl', 'Cmd', 'Win', 'Alt', 'Shift'], MAIN = MAC ? 'Cmd' : 'Ctrl';
/** The keys at first. Ctrl+Alt is never used, because it types characters on French and many other keyboards. */
export const DEFAULTS = {
  mute: { key: `${MAIN}+Shift+F9`, everywhere: true }, quiet: { key: `${MAIN}+Shift+F10`, everywhere: true }, open: { key: `${MAIN}+Shift+F11`, everywhere: true },
  leave: { key: `${MAIN}+Shift+F12` }, cam: { key: `${MAIN}+Shift+F6` }, screen: { key: `${MAIN}+Shift+F7` }, board: { key: `${MAIN}+Shift+F8` },
  search: { key: `${MAIN}+K` }, up: { key: 'Alt+Up' }, down: { key: 'Alt+Down' }, settings: { key: `${MAIN}+,` },
};
/** Keys that the app or the system needs for something else. */
const TAKEN = new Set([...'ACVXZYR0+-='].map((k) => `${MAIN}+${k}`).concat(`${MAIN}+Shift+Z`, 'Alt+F4', 'Alt+Tab', 'Alt+Space', 'Cmd+Q', 'Cmd+W', 'Cmd+H', 'Cmd+M', 'Cmd+Tab', 'Cmd+Space', 'Ctrl+Alt+Delete', 'Shift+Insert', 'Win+L'));
const NAMED = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Insert: 'Insert', Delete: 'Delete', Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Pause: 'Pause' };

/** What was pressed, such as “Ctrl+Shift+F9”, or '' while only Ctrl, Alt and the like are held. */
export function keyOf(e) {
  const { code = '', key = '' } = e;
  let main = NAMED[code];
  if (!main && /^F([1-9]|1\d|2[0-4])$/.test(key)) main = key;
  if (!main && /^Numpad\d$/.test(code)) main = `Num${code.at(-1)}`;
  if (!main && /^Digit\d$/.test(code)) main = code.at(-1); // French keyboards need Shift for the digit itself
  if (!main && /^[a-z]$/i.test(key)) main = key.toUpperCase();
  if (!main && /^Key[A-Z]$/.test(code)) main = code.at(-1); // another alphabet, or a character typed with Alt
  if (!main && key.length === 1 && /[!-~]/.test(key)) main = key;
  if (!main) return '';
  return [e.ctrlKey && 'Ctrl', e.metaKey && (MAC ? 'Cmd' : 'Win'), e.altKey && 'Alt', e.shiftKey && 'Shift', main].filter(Boolean).join('+');
}
const split = (key) => { const parts = key.split(/\+(?!$)/); return { mods: parts.slice(0, -1), main: parts.at(-1) }; };
const isKey = (key) => typeof key === 'string' && key.length < 40 && (() => { const { mods, main } = split(key); return !!main && mods.every((m, i) => MODS.includes(m) && mods.indexOf(m) === i) && /^([!-~]|F\d{1,2}|Num\d|[A-Z][a-zA-Z]{1,9})$/.test(main); })();
/** Why a combination can't be used: 'plain' would stop ordinary typing, 'taken' belongs to something else. */
export function problem(key) {
  const { mods, main } = split(key), strong = mods.some((m) => m !== 'Shift');
  if (TAKEN.has(key)) return 'taken';
  return strong || /^(F\d+|Pause|Num\d)$/.test(main) ? null : 'plain';
}
/** The parts as they stand on the keyboard. */
const SIGNS = { Up: '↑', Down: '↓', Left: '←', Right: '→', Cmd: MAC ? '⌘' : 'Cmd' };
export const parts = (key) => { const { mods, main } = split(key); return [...mods, main].map((p) => SIGNS[p] ?? p); };
/** The same for the operating system, in the words of Electron. */
export function accelerator(key) {
  const { mods, main } = split(key), names = { Ctrl: 'Control', Cmd: 'Command', Win: 'Super' };
  return [...mods.map((m) => names[m] ?? m), main === '+' ? 'Plus' : main.replace(/^Num/, 'num')].join('+');
}

/** Saved choices come from the disk or from another server's page, so only what fits is kept. */
export function checkedKeys(saved) {
  const out = {};
  for (const [id, v] of Object.entries(saved && typeof saved === 'object' ? saved : {}).slice(0, 500)) {
    if (!/^[\w:-]{1,60}$/.test(id) || !v || typeof v !== 'object') continue;
    out[id] = { ...(v.key === '' || isKey(v.key) ? { key: v.key } : {}), ...(typeof v.everywhere === 'boolean' && { everywhere: v.everywhere }) };
  }
  return out;
}
/** What counts for an action: the person's own choice, or else the one at first. */
export const bound = (id, own) => ({ key: '', everywhere: false, ...DEFAULTS[id], ...own[id] });
/** Every key that is in use, with its action. */
export const allBound = (own) => [...new Set([...Object.keys(DEFAULTS), ...Object.keys(own)])].map((id) => ({ id, ...bound(id, own) })).filter((b) => b.key);
