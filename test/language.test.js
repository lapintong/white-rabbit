// Every text of the app needs a translation. The texts are found in the code itself, so a new one can't be forgotten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'acorn';
import { LANGUAGES, choose, heard, language, localize, setLanguage, texts, tr } from '../client/js/i18n.js';

const root = new URL('../', import.meta.url), read = (file) => fs.readFileSync(new URL(file, root), 'utf8');
const files = (dir) => fs.readdirSync(new URL(dir, root)).filter((f) => f.endsWith('.js')).map((f) => `${dir}${f}`);
/** Lists of names and explanations at the top of a file, which are translated where they are shown. */
const LISTS = { ui: ['STATUS_LABEL'], actions: ['ACTIONS'], shortcuts: ['PROBLEMS'], deck: ['NAMES', 'DIALS'], camera: ['THEMES', 'SIZES', 'RATES'], chat: ['LOCKED'], look: ['TEMPLATES', 'FONT_NOTE'], lookpanel: ['NAMES'], mic: ['BUTTONS'], perms: ['PERM_GROUPS'], settings: ['FORUM_LABELS', 'CALENDAR_LABELS'], share: ['RATES'],
  sounds: ['SOUNDS'], soundboard: ['STARTERS'], communities: ['FORUM_RULES', 'STANDING_NEEDED'], members: ['STANDING'], staff: ['RANK', 'REASONS', 'STANDING', 'CADDY_TROUBLE', 'STEPS'], updates: ['STEPS', 'HOW'] };
/** Texts that reach a list or tr() in a way that the code doesn't show, and names that stay the same. */
const MORE = ['Nothing on the server itself', 'Lets newcomers in', 'Handles reports and bans from the server', 'Looks after people, their server roles and communities', 'Everything on the server', 'Profile', 'Voice', 'Video', 'Sounds', 'App', 'Account', 'Overview', 'Roles', 'Emoji', 'Invites', 'Bans', 'Audit log', 'Permissions', 'Requests', 'Reports', 'People', 'Address', 'Server check', 'General', 'Streaming', 'Network', 'Updates', 'Forum', 'Limits',
  'Pseudonym', 'Username', 'Rank', 'State', 'Invited by', 'Approved by', 'Account created', 'Approved', 'People invited', 'Communities', 'Ban reason', 'When', 'By', 'Action', 'Person', 'Detail', 'Community',
  'All', 'Online', 'Blocked', 'light', 'dark', 'Made by you', 'Your microphone and sound', 'Streams', 'Space', 'Left Ctrl', 'Right Ctrl', 'Left Alt', 'Right Alt', 'Left Shift', 'Right Shift', 'Left Win', 'Right Win', 'Left Cmd', 'Right Cmd', 'Shift', 'Delete', 'Insert', 'PageUp', 'PageDown', 'End', 'Enter', 'Backspace', 'Home', 'Shortcuts',
  ...JSON.parse(read('client/vendor/emoji.json')).map(([group]) => group)];
const SAME = /^[A-Z_]+$|^\.[a-z]|^(480|720|1080)p$|^git |^docker |^[a-z-]+$|^#|^var\(|Mono$|Next$|^(Figtree|Rubik|Nunito|Onest|Oxanium|Texturina|VT323|Sofia Sans Condensed|Shantell Sans|Tahoma|Diablo IV|Elite Dangerous|DCS World|Grand Theft Auto VI)$/;

function* walk(node) {
  if (Array.isArray(node)) { for (const n of node) yield* walk(n); return; }
  if (!node || typeof node.type !== 'string') return;
  yield node;
  for (const [key, child] of Object.entries(node)) if (child && typeof child === 'object' && !(node.type === 'Property' && key === 'key')) yield* walk(child);
}
const nodes = (file) => [...walk(parse(read(file), { ecmaVersion: 'latest', sourceType: 'module' }))];
const pattern = (quasis) => quasis.map((q) => q.value.cooked).reduce((all, part, i) => `${all}{${i - 1}}${part}`);
/** The texts that an expression can be, such as both sides of a condition. */
const options = (n) => (n.type === 'Literal' ? [n.value] : n.type === 'TemplateLiteral' ? [pattern(n.quasis)] : n.type === 'ConditionalExpression' ? [...options(n.consequent), ...options(n.alternate)] : n.type === 'LogicalExpression' ? options(n.right) : []).filter((x) => typeof x === 'string');
const tidy = (text) => text.trim().replace(/\s+/g, ' ');

export function shown() {
  const found = new Map(MORE.map((k) => [k, 'MORE']));
  for (const file of files('client/js/')) {
    const lists = LISTS[file.slice(10, -3)] ?? [];
    for (const n of nodes(file)) {
      const add = (text) => /\p{L}/u.test(text) && !found.has(tidy(text)) && found.set(tidy(text), file);
      if (n.type === 'TaggedTemplateExpression' && n.tag.name === 'html') for (const [,, key] of texts(n.quasi.quasis.map((q) => q.value.cooked)).found) add(key);
      if (n.type === 'TaggedTemplateExpression' && n.tag.name === 'tr') add(pattern(n.quasi.quasis));
      if (n.type === 'CallExpression' && n.callee.name === 'tr') options(n.arguments[0]).forEach(add);
      if (n.type === 'VariableDeclarator' && lists.includes(n.id.name)) for (const x of walk(n.init)) if (x.type === 'Literal' && typeof x.value === 'string' && !SAME.test(x.value) && /[A-Za-z]{2}/.test(x.value)) add(x.value);
    }
  }
  for (const file of ['desktop/main.js', 'desktop/tray.js', 'desktop/textmenu.js', 'desktop/deck.js']) for (const n of nodes(file)) {
    if (n.type === 'TaggedTemplateExpression' && n.tag.name === 'tr') found.set(pattern(n.quasi.quasis), file);
    if (n.type === 'CallExpression' && n.callee.name === 'tr') for (const text of options(n.arguments[0])) if (!found.has(text)) found.set(text, file);
  }
  for (const file of ['desktop/setup.html', 'desktop/picker.html']) for (const [, text] of read(file).matchAll(/>([^<>]*\p{L}[^<>]*)</gu)) if (!found.has(text) && text !== 'White Rabbit') found.set(text, file);
  return found;
}
export function sentTexts() {
  const found = new Map();
  for (const file of [...files('server/').filter((f) => !/config|relay-worker|preview/.test(f)), ...files('server/routes/'), 'desktop/updater.js', 'desktop/talk-key.js', 'desktop/main.js']) {
    for (const n of nodes(file)) {
      const call = n.type === 'CallExpression' && (n.callee.name ?? n.callee.property?.name), at = { fail: 1, log: 1, audit: 2, note: 0 }[call];
      if (call === 'log' && n.callee.type !== 'Identifier') continue;
      const list = at !== undefined && n.arguments[at] ? options(n.arguments[at]) : n.type === 'NewExpression' && n.callee.name === 'Error' && n.arguments[0] ? options(n.arguments[0]) : [];
      for (const text of list) if (/[A-Za-z]{2}/.test(text)) found.set(text, file);
    }
  }
  return found;
}
if (process.argv.includes('--list')) { console.log(JSON.stringify([[...shown()], [...sentTexts()]])); process.exit(); }

for (const code of Object.keys(LANGUAGES).filter((c) => c !== 'en')) {
  const { words, sent } = await import(`../client/js/lang/${code}.js`);
  const holes = (text) => [...new Set(text.match(/\{\d\}/g))].sort().join();
  test(`${code}: every text of the app is translated`, () => {
    const texts = shown();
    assert.deepEqual([...texts].filter(([k]) => !words[k]).map(([k, file]) => `${file}: ${k}`), []);
    assert.deepEqual(Object.keys(words).filter((k) => k !== ':' && !texts.has(k)), [], 'these are not in the app any more');
  });
  test(`${code}: every text of the server and the desktop app is translated`, () => assert.deepEqual([...sentTexts()].filter(([k]) => !sent[k]).map(([k, file]) => `${file}: ${k}`), []));
  test(`${code}: translations fit into their places`, () => {
    for (const [k, v] of [...Object.entries(words), ...Object.entries(sent)]) {
      assert.equal(holes(v), holes(k), k);
      assert.equal(v, v.trim(), k);
    }
    // They are put into templates, where these would end a text.
    for (const [k, v] of Object.entries(words)) assert.doesNotMatch(v, /[<>"]/, k);
  });
}

test('the language follows the choice or else the device', () => {
  assert.equal(choose('fr', ['en-US']), 'fr');
  assert.equal(choose('auto', ['fr-CA', 'en']), 'fr');
  assert.equal(choose('auto', ['de-DE', 'fr-CH', 'en']), 'fr');
  assert.equal(choose('auto', ['de-DE']), 'en');
  assert.equal(choose('../x', ['en']), 'en');
});

test('texts are translated, values are not', async () => {
  const html = (strings, ...values) => { const [s, ...v] = localize(strings, values); return s.reduce((all, part, i) => all + v[i - 1] + part); };
  const page = (name) => html`<button title="Delete message">Cancel</button> <b class="Cancel">${name}</b><p>Invited by ${name}.</p>`;
  assert.equal(page('Cancel'), '<button title="Delete message">Cancel</button> <b class="Cancel">Cancel</b><p>Invited by Cancel.</p>');
  assert.equal(tr('Mute::channel'), 'Mute');
  assert.equal(heard('Too many requests. Try again in 5s.'), 'Too many requests. Try again in 5s.');

  assert.equal(await setLanguage('fr'), true);
  assert.equal(await setLanguage('fr'), false);
  assert.equal(language(), 'fr');
  assert.equal(page('Cancel'), '<button title="Supprimer le message">Annuler</button> <b class="Cancel">Cancel</b><p>Invités par Cancel.</p>');
  assert.equal(tr`Delete ${'Cancel'}?`, 'Supprimer Cancel\u00a0?');
  assert.equal(tr(' Cancel '), ' Annuler ');
  assert.equal(tr('Mute::channel'), 'Couper les notifications');
  assert.equal(tr('Mute'), 'Couper le micro');
  assert.equal(`GitHub${tr(': ')}`, 'GitHub\u00a0: ');
  assert.equal(heard('Too many requests. Try again in 5s.'), 'Trop de demandes. Réessayez dans 5 s.');
  assert.equal(heard('Slow mode must be a whole number from 0 to 21600.'), 'Un nombre entier de 0 à 21600 est nécessaire pour ce champ\u00a0: Mode lent.');
  assert.equal(heard('something nobody translated'), 'something nobody translated');
  // A template whose values come in another order in French.
  const swapped = localize(Object.assign(['<p>', ' of ', '</p>'], { raw: [] }), ['a', 'b']);
  assert.deepEqual(swapped.slice(1), ['a', 'b']);

  // Choices made quickly after each other: the last one counts.
  const first = setLanguage('en'), second = setLanguage('fr');
  await Promise.all([first, second]);
  await setLanguage('en');
  assert.equal(tr('Cancel'), 'Cancel');
});
