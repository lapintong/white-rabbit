// The settings page for keyboard shortcuts.
import { tr } from './i18n.js';
import { desktop, prefs, setPrefs, toast } from './store.js';
import { Icon, IconButton, confirm, html, openModal, useEffect, useLayoutEffect, useState } from './ui.js';
import { ACTIONS, pauseKeys, refused, soundActions } from './actions.js';
import { loadSounds } from './soundboard.js';
import { deck } from './deck.js';
import { DeckDialog } from './deckpage.js';
import { allBound, bound, DEFAULTS, keyOf, parts, problem } from './keys.js';

const PROBLEMS = { taken: 'The app or your system already uses these keys for something else.', plain: 'Add Ctrl, Alt or Cmd, so that it stays apart from typing. F1 to F24 work alone.' };
export const Keys = ({ keys }) => html`<span class="keys">${parts(keys).map((p) => html`<kbd>${tr(p)}</kbd>`)}</span>`;
const nameOf = (id) => (ACTIONS[id] ? tr(ACTIONS[id][1]) : soundActions().find(([x]) => x === id)?.[1].name ?? tr('A sound from another server'));
const save = (id, patch) => setPrefs({ keys: { ...prefs.keys, [id]: { ...prefs.keys[id], ...patch } } });

/** Waits for the next combination. Calls back with null after Escape. */
function useChoosing(done) {
  const [id, setId] = useState(null), [note, setNote] = useState('');
  useLayoutEffect(() => {
    if (!id) return;
    pauseKeys(true);
    const key = (e) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === 'Escape') return setId(null);
      const keys = keyOf(e);
      if (!keys || e.repeat) return;
      const wrong = problem(keys);
      if (wrong) return setNote(tr(PROBLEMS[wrong]));
      setId(null);
      done(id, keys);
    };
    const away = () => setId(null);
    addEventListener('keydown', key, true);
    addEventListener('blur', away);
    addEventListener('pointerdown', away, true);
    return () => { removeEventListener('keydown', key, true); removeEventListener('blur', away); removeEventListener('pointerdown', away, true); pauseKeys(false); };
  }, [id]);
  return [id, note, (next) => { setNote(''); setId(next); }];
}

export function ShortcutsTab() {
  const [q, setQ] = useState(''), wanted = q.trim().toLowerCase();
  useEffect(() => { loadSounds(); }, []);
  const choose = (id, key) => {
    const other = allBound(prefs.keys).find((b) => b.key === key && b.id !== id);
    if (!other) return save(id, { key });
    confirm({ title: tr`Use these keys for “${nameOf(id)}”?`, text: tr`They belong to “${nameOf(other.id)}”, which would then have none.`, action: tr('Use them here'), onYes: () => setPrefs({ keys: { ...prefs.keys, [other.id]: { ...prefs.keys[other.id], key: '' }, [id]: { ...prefs.keys[id], key } } }) });
  };
  const [choosing, note, start] = useChoosing(choose);
  const row = (id, icon, name) => {
    const b = bound(id, prefs.keys), now = choosing === id;
    return html`<li key=${id} class="shortcut"><span class="shortcut-icon">${icon}</span><span class="shortcut-name">${name}${now && html`<small role="status">${note || tr('Press the keys together. Escape cancels.')}</small>`}${!now && b.key && b.everywhere && refused.includes(id) && html`<small class="bad">Another program uses these keys, so they only work inside White Rabbit.</small>`}</span>
      <button type="button" class=${`shortcut-key ${now ? 'on' : ''}`} aria-label=${tr`Change the keys for ${name}`} title="Change" onClick=${() => start(now ? null : id)}>${now ? html`<span>Press keys…</span>` : b.key ? html`<${Keys} keys=${b.key} />` : html`<span class="muted">None</span>`}</button>
      ${desktop?.shortcuts && html`<label class="shortcut-far" title="Also while another program is in front"><input type="checkbox" role="switch" aria-label=${tr`${name}: also while another program is in front`} checked=${b.everywhere} disabled=${!b.key} onChange=${(e) => save(id, { everywhere: e.target.checked })} /></label>`}
      <${IconButton} icon="x" size=${15} label=${tr`Remove the keys for ${name}`} disabled=${!b.key} onClick=${() => save(id, { key: '' })} /></li>`;
  };
  const groups = new Map();
  for (const [id, [group, name, icon]] of Object.entries(ACTIONS)) if (id !== 'open' || desktop) groups.set(group, [...(groups.get(group) ?? []), [id, html`<${Icon} name=${icon} size=${18} />`, tr(name)]]);
  for (const [id, s] of soundActions()) groups.get('Soundboard').push([id, s.emoji, tr`Play: ${s.name}`]);
  const shown = [...groups].map(([group, list]) => [group, list.filter(([, , name]) => name.toLowerCase().includes(wanted))]).filter(([, list]) => list.length);
  const changed = Object.entries(prefs.keys).some(([id, v]) => (v.key ?? DEFAULTS[id]?.key ?? '') !== (DEFAULTS[id]?.key ?? '') || (v.everywhere ?? !!DEFAULTS[id]?.everywhere) !== !!DEFAULTS[id]?.everywhere);
  return html`<p class="muted">${desktop ? tr('Click the keys of an action to change them. The switch makes them work while another program is in front, such as a game. Only these keys are registered with your system, so White Rabbit never sees what else you type.') : tr('Click the keys of an action to change them. In a browser they work while this tab is in front. In the desktop app they can work everywhere.')}</p>
    ${deck.found && html`<div class="deck-offer"><span><b>Stream Deck</b><small>${deck.on ? tr('Connected. Choose what each key and dial does.') : tr('Put these actions on its keys and dials, with their names and levels.')}</small></span><button type="button" class="btn" onClick=${() => openModal(DeckDialog)}>${deck.on ? tr('Set up') : tr('Send to Stream Deck')}</button></div>`}
    <div class="shortcut-tools"><input type="search" placeholder="Search actions" aria-label="Search actions" value=${q} onInput=${(e) => setQ(e.target.value)} /><button type="button" class="btn quiet" disabled=${!changed} onClick=${() => confirm({ title: tr('Reset all shortcuts?'), text: tr('Every action gets back the keys it had at first.'), action: tr('Reset'), onYes: () => { setPrefs({ keys: {} }); toast(tr('Shortcuts reset')); } })}>Reset all</button></div>
    ${shown.map(([group, list]) => html`<h3>${tr(group)}</h3><ul class="shortcuts">${list.map((x) => row(...x))}</ul>`)}
    ${!shown.length && html`<p class="muted">No action has that name.</p>`}`;
}
