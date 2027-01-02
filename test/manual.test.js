// The manual: both languages hold the same topics, every button it names exists, every page of the settings has a topic, and the search finds things.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { words } from '../client/js/lang/fr.js';
import { CHAPTERS as EN } from '../client/js/manual/en.js';
import { CHAPTERS as FR } from '../client/js/manual/fr.js';
import { CHAPTERS as ADMIN } from '../client/js/manual/admin.js';
import { PLACES, TOPICS } from '../client/js/manual/places.js';
import { marked, near, search, sentence } from '../client/js/find.js';

const all = (chapters) => chapters.flatMap((c) => c.topics), texts = (t) => [t.about, ...(t.steps ?? []), ...(t.more ?? [])].filter(Boolean);
const names = (t) => texts(t).flatMap((x) => [...x.matchAll(/\[\[(.+?)\]\]/g)].map((m) => m[1]));
const source = (file) => fs.readFileSync(new URL(`../client/js/${file}`, import.meta.url), 'utf8');

test('English and French hold the same topics, with the same steps and buttons', () => {
  const shape = (chapters) => chapters.map((c) => c.topics.map((t) => [t.id, t.steps?.length ?? 0, t.more?.length ?? 0]));
  assert.deepEqual(shape(FR), shape(EN));
  all(EN).forEach((t, i) => assert.deepEqual([...new Set(names(all(FR)[i]))].sort(), [...new Set(names(t))].sort(), t.id));
});
test('everything the manual names is in the app', () => {
  for (const t of [...all(EN), ...all(FR), ...all(ADMIN)]) for (const name of names(t)) assert.ok(words[name], `${t.id}: ${name}`);
  for (const p of PLACES) assert.ok(words[p.on], `${p.at}: ${p.on}`);
  const used = [...all(EN), ...all(ADMIN)], ids = used.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(Object.keys(TOPICS).filter((id) => !ids.includes(id)), []);
  for (const t of used) {
    const { related, show = [] } = TOPICS[t.id];
    for (const r of related) assert.ok(ids.includes(r) && r !== t.id && r.startsWith('a-') === t.id.startsWith('a-'), `${t.id} > ${r}`);
    for (const [step, , on] of show) assert.ok(t.steps[step - 1] && (!on || on.startsWith('.') || words[on]), `${t.id}: step ${step}, ${on}`);
  }
});
test('the question mark of every page of the settings has a topic', () => {
  const pages = (file, from, area) => { const at = source(file).indexOf(`export ${from}`), part = source(file).slice(at, source(file).indexOf('.filter(Boolean)', at)); return [...part.matchAll(/\['([A-Z][\w ]+)', /g)].map((m) => `${area}/${m[1]}`); };
  const list = [...pages('settings.js', 'const userTabs', 'settings'), ...pages('settings.js', 'function guildTabs', 'community'), ...pages('settings.js', 'function channelTabs', 'channel'), ...pages('staff.js', 'const staffTabs', 'server')];
  assert.equal(list.length, 29);
  const known = Object.values(TOPICS).flatMap((t) => t.for ?? []);
  assert.deepEqual(known.toSorted(), list.toSorted());
  for (const p of [...PLACES.map((x) => x.at), ...Object.values(TOPICS).flatMap((t) => (t.show ?? []).map((s) => s[1]))]) assert.ok(['look', 'page'].includes(p) || list.includes(p), p);
});
test('the search forgives accents, typos and the order of words', () => {
  const first = (chapters, q) => search(all(chapters).map((t) => ({ ...t, text: texts(t).join(' ') })), q)[0]?.id;
  for (const [q, id] of [['microphone', 'mic'], ['microhpone', 'mic'], ['push talk', 'push'], ['how do I change my avatar', 'profile'], ['why does nobody hear me', 'nohear'], ['ban', 'members'], ['lost account number', 'number'], ['dark mode', 'look'], ['share screen', 'screen']]) assert.equal(first(EN, q), id, q);
  for (const [q, id] of [['camera', 'camera'], ['caméra', 'camera'], ['reduire bruit', 'noise'], ['comment inviter quelqu’un', 'invite'], ['raccourci', 'shortcuts'], ['mot de passe', 'number'], ['personne ne m’entend', 'nohear'], ['sondage', 'polls']]) assert.equal(first(FR, q), id, q);
  for (const [q, id] of [['update', 'a-update'], ['bakcup', 'a-backup'], ['router ports', 'a-ports'], ['https certificate', 'a-certificate']]) assert.equal(first(ADMIN, q), id, q);
  assert.deepEqual(search(all(EN), 'zzzz'), []);
  assert.deepEqual(search(all(EN), '  '), []);
});
test('hits are marked in the text as it is written', () => {
  assert.deepEqual(marked('Régler la caméra', 'camera'), [['Régler la ', false], ['caméra', true]]);
  assert.deepEqual(marked('Set up your microphone', 'micro'), [['Set up your ', false], ['micro', true], ['phone', false]]);
  assert.equal(marked('Cœur et 🎣 sœur', 'soeur').map((x) => x[0]).join(''), 'Cœur et 🎣 sœur');
  assert.equal(sentence('One thing. Another with a microphone. Last.', 'micro'), 'Another with a microphone.');
  assert.ok(near('teh', 'the', 1) && !near('cat', 'dog', 1));
});
