// The windows for the Stream Deck: installing its plugin, choosing what the keys and dials do, and which sounds go there.
import { tr } from './i18n.js';
import { attempt, desktop, prefs, setPrefs, toast } from './store.js';
import { Dialog, Form, Toggle, closeModal, confirm, html, onPhone, openModal, useEffect, useState } from './ui.js';
import { boardSounds, loadSounds } from './soundboard.js';
import { changeLayout, choices, deck, deckSounds, dialFace, keyFace, layoutOf, modelOf, picture, resetLayout, showDeck } from './deck.js';

const install = async () => { const wrong = await attempt(desktop.deck('install')); if (wrong) toast(wrong, true); };
/** What to do until the plugin is there. The window changes by itself when it has connected. */
const Install = () => html`<p>White Rabbit needs its plugin in the Stream Deck software. It only talks to this app on this computer.</p>
  ${!deck.software && html`<p class="bad" role="status">The Stream Deck software wasn't found on this computer. If the button below does nothing, install it from Elgato's website, start it once and try again.</p>`}
  <ol class="deck-steps"><li>Click the button below. The Stream Deck software opens and asks whether to install the plugin.</li><li>Come back here and allow the Stream Deck when White Rabbit asks.</li><li>The Stream Deck software offers the White Rabbit profile. Install it, and the keys appear.</li></ol>
  <footer><button type="button" class="btn" onClick=${install}>Install the plugin</button></footer>
  <p class="muted">Already installed? Press a White Rabbit key on the Stream Deck, and White Rabbit asks again.</p>`;

export function DeckDialog() {
  const [id, setId] = useState(null), [chosen, setChosen] = useState(null);
  useEffect(() => { desktop.deck('info'); loadSounds(); }, []);
  if (!deck.on) return html`<${Dialog} title="Stream Deck"><${Install} /><//>`;
  const d = deck.devices.find((x) => x.id === id) ?? deck.devices[0];
  if (!d) return html`<${Dialog} title="Stream Deck"><p role="status">The plugin is connected, but no Stream Deck is plugged in.</p><//>`;
  const { keys, dials } = layoutOf(d), now = chosen && (chosen.kind === 'dials' ? dials : keys)[chosen.n] !== undefined ? chosen : null, does = now && (now.kind === 'dials' ? dials : keys)[now.n];
  const own = deck.layouts[modelOf(d)], changed = Object.keys({ ...own?.keys, ...own?.dials }).length > 0;
  const cell = (kind, n, label, inside) => html`<button type="button" key=${kind + n} class=${now?.kind === kind && now.n === n ? 'on' : ''} aria-pressed=${now?.kind === kind && now.n === n} aria-label=${label} title=${label} onClick=${() => setChosen({ kind, n })}>${inside}</button>`;
  const key = (x, n) => { const face = keyFace(x), [row, col] = [Math.floor(n / d.columns) + 1, n % d.columns + 1]; return cell('keys', n, tr`Key ${col} in row ${row}: ${face.text || tr('Empty')}`, html`<img src=${picture(face)} alt="" />`); };
  const dial = (x, n) => { const face = dialFace(x, { id: `${d.id}-${n}` }); return cell('dials', n, tr`Dial ${n + 1}: ${face.title || tr('Empty')}`, html`<b>${face.title}</b><span>${face.value}</span><i style=${{ width: `${face.level ?? 0}%` }}></i>`); };
  return html`<${Dialog} title="Stream Deck" wide>
    ${deck.devices.length > 1 && html`<div class="pills" role="group" aria-label="Stream Deck">${deck.devices.map((x) => html`<button type="button" key=${x.id} aria-pressed=${x === d} onClick=${() => { setId(x.id); setChosen(null); }}>${x.name || 'Stream Deck'}</button>`)}</div>`}
    ${deck.old && html`<p class="callout" role="status">A newer version of the plugin comes with this app. <button type="button" class="link" onClick=${install}>Update the plugin</button></p>`}
    <p class="muted">${onPhone() ? tr('Choose a key or a dial to change what it does.') : tr('Click a key or a dial to change what it does. The Stream Deck changes at once.')}</p>
    <div class="deck" style=${{ '--columns': d.columns }}><div class="deck-keys">${keys.map(key)}</div>${dials.length > 0 && html`<div class="deck-dials" style=${{ '--columns': dials.length }}>${dials.map(dial)}</div>`}</div>
    <label class="field"><span>${now ? (now.kind === 'dials' ? tr`Dial ${now.n + 1}` : tr`Key ${now.n + 1}`) : tr('What it does')}</span><select disabled=${!now} value=${does ?? ''} onChange=${(e) => changeLayout(d, now.kind, now.n, e.target.value)}><option value="">${now ? tr('Nothing') : tr('Choose a key first')}</option>
      ${choices(now?.kind === 'dials').map(([group, list]) => html`<optgroup label=${group}>${list.map(([x, name]) => html`<option key=${x} value=${x}>${name}</option>`)}</optgroup>`)}</select>
      ${now?.kind === 'dials' && html`<small>Turn for the volume. Press to mute, for the next person, or to stop a sound.</small>`}</label>
    <footer class="deck-foot"><button type="button" class="btn quiet" onClick=${() => confirm({ title: tr('Disconnect the Stream Deck?'), text: tr('Its keys stop working until you allow it again.'), action: tr('Disconnect'), onYes: () => desktop.deck('forget') })}>Disconnect</button>
      <button type="button" class="btn quiet" disabled=${!changed} onClick=${() => confirm({ title: tr('Reset this layout?'), text: tr('Every key and dial does again what it did at first.'), action: tr('Reset'), onYes: () => resetLayout(d) })}>Reset</button>
      <button type="button" class="btn" onClick=${() => { showDeck(); toast(tr('Look at your Stream Deck')); }}>Show on the Stream Deck</button></footer><//>`;
}

/** Which sounds get a key. */
export function DeckSounds() {
  const all = boardSounds(), [wanted, setWanted] = useState(() => new Set(deckSounds().map(([id]) => id.slice(6))));
  useEffect(() => { loadSounds(); }, []);
  const every = all.every((s) => wanted.has(s.id)), toggle = (id, on) => setWanted((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; });
  const send = () => {
    setPrefs({ deckSounds: every ? null : all.filter((s) => wanted.has(s.id)).map((s) => s.id) });
    closeModal();
    if (!deck.on) return openModal(DeckDialog);
    showDeck(true);
    toast(tr('Your sounds are on the Stream Deck'));
  };
  return html`<${Dialog} title="Sounds on the Stream Deck"><p>Each sound gets a key with its name and picture. If there are more sounds than keys, the last key shows the next ones. They play while you are in a voice channel.</p>
    <${Form} action=${deck.on ? tr('Send') : tr('Next')} onSubmit=${send}>
      <${Toggle} label="All sounds, also new ones" checked=${every} onChange=${(on) => setWanted(new Set(on ? all.map((s) => s.id) : []))} />
      <ul class="pick-list">${all.map((s) => html`<li key=${s.id}><label><i class="sound-sign" aria-hidden="true">${s.emoji}</i><span>${s.name}</span><input type="checkbox" checked=${wanted.has(s.id)} onChange=${(e) => toggle(s.id, e.target.checked)} /></label></li>`)}</ul><//><//>`;
}
