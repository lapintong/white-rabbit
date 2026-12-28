// The languages of the app. The English text in the code is the key, and a file for each other language holds the translations.
//   tr('Save')  tr`Delete ${name}?`  → a text in the person's language. {0}, {1}… stand for the values in the translation.
//   html`<p>Hello ${name}</p>`       → ui.js passes every template through localize(), which translates the text written in it.
//   heard(text)                      → a text that came ready-made from the server or the desktop app.
// A word with two meanings says which one it is after two colons: tr('Mute::channel'). Values are never translated by themselves,
// so what people write stays as it is. test/language.test.js finds texts that have no translation yet.

export const LANGUAGES = { en: 'English', fr: 'Français' };
/** The attributes whose text people see or hear. */
const SEEN = /^(label|hint|title|action|placeholder|aria-label|alt|empty)$/;

let current = 'en', turn = 0, words = null, phrases = [], cache = new WeakMap();
export const language = () => current;
/** For dates. Keeps the person's own region, such as fr-CH, if they have one for this language. */
export const locale = () => { const own = globalThis.navigator?.languages ?? []; return current === 'en' && !own.some((l) => l.startsWith('en')) ? undefined : own.find((l) => l.startsWith(current)) ?? current; };
export const decimal = (n) => n.toLocaleString(current, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** The language to use for a choice in the settings. "auto" follows the browser or the system. */
export const choose = (choice, wished = globalThis.navigator?.languages ?? []) => (choice in LANGUAGES ? choice : wished.map((l) => l.slice(0, 2)).find((l) => l in LANGUAGES) ?? 'en');
/** Uses a language from now on. Resolves to whether anything changed. */
export async function setLanguage(choice) {
  const next = choose(choice), mine = ++turn;
  if (next === current) return false;
  const file = next === 'en' ? null : await import(`./lang/${next}.js`);
  if (mine !== turn) return false; // another choice was made meanwhile
  words = file && prepare(file.words);
  const sent = file ? Object.entries(prepare(file.sent)) : [];
  phrases = [...sent.filter(([k]) => !/\{\d\}/.test(k)), ...sent.filter(([k]) => /\{\d\}/.test(k)).sort((a, b) => b[0].length - a[0].length)
    .map(([k, v]) => [new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+?)')}$`, 's'), v])];
  cache = new WeakMap();
  current = next;
  if (globalThis.document) document.documentElement.lang = next;
  return true;
}
/** French puts a space before some signs, which must not end up at the start of a line. */
const prepare = (list) => Object.fromEntries(Object.entries(list).map(([k, v]) => [k, v.replace(/(^| )([?!:;»%])/g, '\u00a0$2').replace(/« /g, '«\u00a0')]));

const plain = (key) => key.replace(/::.*$/, '');
/** Spaces around a text belong to the place it stands in, not to the text. */
function find(text) {
  const [, before, key, after] = /^(\s*)([^]*?)(\s*)$/.exec(text);
  return before + (words?.[key.replace(/\s+/g, ' ')] ?? plain(key)) + after;
}
const fill = (text, values) => text.replace(/\{(\d)\}/g, (_, n) => values[n]);
export function tr(text, ...values) {
  if (typeof text === 'string') return find(text);
  return fill(find(text.reduce((all, part, i) => `${all}{${i - 1}}${part}`)), values);
}
export function heard(text) {
  if (!words || typeof text !== 'string') return text;
  for (const [key, value] of phrases) {
    if (typeof key === 'string') { if (key === text) return value; continue; }
    const m = key.exec(text);
    if (m) return fill(value, m.slice(1).map(heard));
  }
  return words[text] ?? text;
}

/* ---------- templates ---------- */

// While a template is worked on, each value is one character of the private use area.
const mark = (i) => String.fromCharCode(0xe000 + i), MARK = /[\ue000-\uf8ff]/g;
/** Finds the texts in a template: [start, end, key]. Used by the test as well. */
export function texts(strings) {
  const all = strings.reduce((a, s, i) => a + mark(i - 1) + s), found = [];
  const add = (from, to) => {
    const inside = all.slice(from, to), text = inside.trim(), start = from + inside.indexOf(text);
    let n = 0;
    const key = text.replace(MARK, () => `{${n++}}`).replace(/\s+/g, ' ');
    if (/\p{L}/u.test(key)) found.push([start, start + text.length, key]);
  };
  let at = 0;
  while (at < all.length) {
    const open = all.indexOf('<', at), end = open < 0 ? all.length : open;
    add(at, end);
    for (at = end + 1; at < all.length && all[at] !== '>'; at++) {
      const quote = all[at];
      if (quote !== '"' && quote !== "'") continue;
      const close = all.indexOf(quote, at + 1), [, name] = /([\w-]+)=$/.exec(all.slice(open, at)) ?? [];
      if (SEEN.test(name)) add(at + 1, close);
      at = close;
    }
    at++;
  }
  return { all, found };
}
function translate(strings) {
  const { all, found } = texts(strings);
  let out = '', at = 0;
  for (const [start, end, key] of found) {
    const inside = all.slice(start, end).match(MARK) ?? [];
    out += all.slice(at, start) + (words[key] === undefined ? all.slice(start, end) : words[key].replace(/\{(\d)\}/g, (_, n) => inside[n]));
    at = end;
  }
  out += all.slice(at);
  // htm keeps what it has parsed for each list of strings, so the same list has to come back every time.
  return { strings: out.split(MARK), order: (out.match(MARK) ?? []).map((c) => c.charCodeAt(0) - 0xe000) };
}
/** A template and its values in the person's language, where the values may stand in another order. */
export function localize(strings, values) {
  if (!words) return [strings, ...values];
  if (!cache.has(strings)) cache.set(strings, translate(strings));
  const t = cache.get(strings);
  return [t.strings, ...t.order.map((i) => values[i])];
}
