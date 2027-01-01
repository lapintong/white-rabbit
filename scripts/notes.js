// Writes the patch notes for the release page on GitHub: the same text as in the app. Stops if they belong to another version.
//   node scripts/notes.js [--pre] [--without-mac]
import { NOTES } from '../client/js/notes.js';
import { VERSION as app } from '../client/js/version.js';
import { VERSION as server } from '../server/version.js';

if (NOTES.version !== app) { console.error(`client/js/notes.js has the notes of ${NOTES.version}, but the app is ${app}. Write the new ones first.`); process.exit(1); }
const pre = process.argv.includes('--pre'), part = (n) => `${n.intro}\n\n${n.parts.map(([name, list]) => `### ${name}\n\n${list.map((x) => `- ${x}`).join('\n')}`).join('\n\n')}`;
console.log(`${pre ? '**This is a pre-release, for those who want to try it early.** Servers and apps of earlier versions are not offered it. / **Ceci est une préversion, pour celles et ceux qui veulent l\'essayer en avance.** Elle n\'est pas proposée aux serveurs et applications des versions précédentes.\n\n' : ''}*[Français plus bas](#fr)*

## ${NOTES.en.title}

${part(NOTES.en)}

<a id="fr"></a>

## ${NOTES.fr.title}

${part(NOTES.fr)}

---

Server ${server} and app ${app} belong together and were tested with each other. Pick the files for your system: white-rabbit-server is for the computer that runs the server, white-rabbit-app for everyone who uses it. Browsers need no download.${process.argv.includes('--without-mac') ? ' The Mac files follow on this page.' : ''} SHA256SUMS.txt lets you check that a file arrived unchanged.

Le serveur ${server} et l'application ${app} vont ensemble. Choisissez les fichiers de votre système : white-rabbit-server pour l'ordinateur qui fait tourner le serveur, white-rabbit-app pour chaque personne qui l'utilise. Un navigateur n'a besoin d'aucun téléchargement.`);
