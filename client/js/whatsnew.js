// The patch notes, shown once after each update. The same text stands on the release page on GitHub, see scripts/notes.js.
import { language } from './i18n.js';
import { prefs, setPrefs, state } from './store.js';
import { Dialog, closeModal, html, openModal } from './ui.js';
import { NOTES } from './notes.js';
import { VERSION } from './version.js';

export function WhatsNew() {
  const n = NOTES[language()] ?? NOTES.en;
  return html`<${Dialog} wide title=${n.title}><div class="whats-new"><p>${n.intro}</p>${n.parts.map(([name, list]) => html`<section key=${name}><h3>${name}</h3><ul>${list.map((x) => html`<li>${x}</li>`)}</ul></section>`)}</div>
    <footer><button type="button" class="btn" onClick=${closeModal}>Close</button></footer><//>`;
}
/** Someone who has just arrived on this device has seen no earlier version, so for them nothing is new. */
const before = prefs.seenNotes ?? (localStorage.getItem('token') ? 'before 1.1' : VERSION);
if (!prefs.seenNotes && before === VERSION) setPrefs({ seenNotes: VERSION });
/** Once for each version. In the desktop app the servers share this, and only the one on screen shows it. */
export function showWhatsNew() {
  if (state.phase !== 'ready' || document.visibilityState === 'hidden' || (prefs.seenNotes ?? before) === VERSION || NOTES.version !== VERSION) return;
  setPrefs({ seenNotes: VERSION });
  openModal(WhatsNew);
}
document.addEventListener('visibilitychange', showWhatsNew);
