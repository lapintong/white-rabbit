// Writes the manuals of the app as Markdown, for a website: the user manual in English and French, and the admin manual in English.
//   node scripts/manual.js <folder>
import fs from 'node:fs';
import path from 'node:path';
import { words } from '../client/js/lang/fr.js';
import { TOPICS } from '../client/js/manual/places.js';
import { VERSION } from '../client/js/version.js';

const folder = process.argv[2];
if (!folder) { console.error('Say in which folder: node scripts/manual.js <folder>'); process.exit(1); }
const plain = (key) => key.replace(/::.*$/, ''), french = (key) => plain(words[key] ?? key);
const LANG = {
  en: { title: 'White Rabbit manual', about: `For everyone who uses White Rabbit. It describes version ${VERSION}. In the app, the same manual has a search and buttons that show you where things are.`, related: 'Related topics', name: plain },
  fr: { title: 'Manuel de White Rabbit', about: `Pour toutes les personnes qui utilisent White Rabbit. Il décrit la version ${VERSION}. Dans l'app, ce même manuel a une recherche et des boutons qui vous montrent où se trouvent les choses.`, related: 'Voir aussi ', name: french },
  admin: { title: 'White Rabbit admin manual', about: `For the people who run a White Rabbit server. It describes version ${VERSION}. Names of buttons are in English, with the French ones beside them. In the app, the same manual has a search and buttons that show you where things are.`, related: 'Related topics', name: (key) => (french(key) === plain(key) ? plain(key) : `${plain(key)} (${french(key)})`) },
};
fs.mkdirSync(folder, { recursive: true });
for (const [id, { title, about, related, name }] of Object.entries(LANG)) {
  const { CHAPTERS } = await import(`../client/js/manual/${id}.js`), topics = CHAPTERS.flatMap((c) => c.topics), titles = new Map(topics.map((t) => [t.id, t.title]));
  const text = (s) => s.split(/(`.+?`)/).map((p) => (p.startsWith('`') ? p : p.replace(/</g, '&lt;').replace(/\[\[(.+?)\]\]/g, (_, key) => `**${name(key)}**`))).join('');
  const topic = (t) => [`<a id="${t.id}"></a>`, `### ${t.title}`, t.about && text(t.about), t.steps?.map((s, i) => `${i + 1}. ${text(s)}`).join('\n'), ...(t.more ?? []).map(text), `${related}: ${TOPICS[t.id].related.map((r) => `[${titles.get(r)}](#${r})`).join(', ')}`].filter(Boolean).join('\n\n');
  const file = path.join(folder, id === 'admin' ? 'admin-manual.en.md' : `user-manual.${id}.md`);
  fs.writeFileSync(file, `${[`# ${title}`, about, CHAPTERS.map((c) => `- ${c.name}\n${c.topics.map((t) => `  - [${t.title}](#${t.id})`).join('\n')}`).join('\n'), ...CHAPTERS.flatMap((c) => [`## ${c.name}`, ...c.topics.map(topic)])].join('\n\n')}\n`);
  console.log(`${file}: ${topics.length} topics`);
}
