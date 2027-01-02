// The editor beside the app: templates, colors, shapes, and a person's own templates. Every change shows at once and is kept.
import { tr } from './i18n.js';
import { api, attempt, channelName, desktop, findChannel, go, on, prefs, set, state, setPrefs, setWallpaper, applyTheme, toast, update, uploadSealed } from './store.js';
import { Dialog, Field, Form, Icon, IconButton, Toggle, closeModal, confirm, copy, html, openModal, pickFile, useEffect, useRef, useState } from './ui.js';
import { CHOICES, FONTS, FONT_NOTE, RANGES, TEMPLATES, cleanAt, cleanLook, isDark, lookMessage, lookText, ownLook, readLook, shades, showsBackground } from './look.js';
import { openBlob, seal } from './crypto.js';
import { OwnPicture, choosePicture, keepPicture, ownPicture, picked, sendPicture, store } from './above.js';
import { level } from './staff.js';
import { report } from './chat.js';
import { P } from './perms.js';

/* ---------- a person's own background picture ---------- */

// Kept in the browser's own storage. It isn't uploaded, and it isn't part of a template. // There is one for the app, and `forumWallpaper` for the forums.
export async function loadWallpaper(which = 'wallpaper') {
  const file = prefs[which] && (await store('readonly', (s) => s.get(which)).catch(() => null));
  setWallpaper(file ? URL.createObjectURL(file) : null, which);
  applyTheme();
}
async function chooseWallpaper(which) {
  const file = await pickFile('image/png,image/jpeg,image/gif,image/webp');
  if (!file) return;
  if (file.size > 20 * 1048576) return toast(tr('Choose a picture under 20 MB.'), true);
  try { (await createImageBitmap(file)).close(); } catch { return toast(tr("This device can't show that picture."), true); }
  await store('readwrite', (s) => s.put(file, which));
  setPrefs({ [which]: true });
  await loadWallpaper(which);
}
async function removeWallpaper(which) {
  if (!prefs[which]) return;
  setPrefs({ [which]: false });
  await loadWallpaper(which);
  await store('readwrite', (s) => s.delete(which));
}

/* ---------- pieces ---------- */

/** A small drawing of a template in its own colors. */
function Mini({ look, mode }) {
  const c = shades(look[mode], look.layout), float = look.layout === 'float', gap = float ? 5 : 0, round = Math.min(7, look.round / 3), face = look.avatars === 'square' ? 1 : look.avatars === 'soft' ? 4 : 6.5;
  return html`<svg class="mini" viewBox="0 0 140 88" aria-hidden="true"><rect width="140" height="88" fill=${c['--ground']} />
    <rect x=${gap} y=${gap} width="40" height=${88 - 2 * gap} rx=${float ? Math.min(9, look.round / 3) : 0} fill=${c['--side']} />
    ${[0, 1, 2].map((i) => html`<rect x=${gap + 6} y=${16 + i * 15} width=${28 - (i % 2) * 7} height="8" rx=${Math.min(4, round)} fill=${i ? c['--raised'] : c['--accent']} />`)}
    ${look.messages === 'bubbles' ? [[54, 12, 52, '--side'], [78, 35, 52, '--accent'], [54, 58, 40, '--side']].map(([x, y, w, k]) => html`<rect x=${x} y=${y} width=${w} height="17" rx=${round} fill=${c[k]} />`)
    : [0, 1, 2].map((i) => html`<rect x="50" y=${12 + i * 23} width="13" height="13" rx=${face} fill=${i === 1 ? c['--accent'] : c['--soft']} /><rect x="69" y=${13 + i * 23} width=${56 - i * 9} height="5" rx="2" fill=${c['--soft']} /><rect x="69" y=${21 + i * 23} width=${38 + i * 6} height="4" rx="2" fill=${c['--raised']} />`)}</svg>`;
}
const NAMES = { float: 'Floating', flat: 'Flat', retro: 'Old Windows', bubbles: 'Bubbles', lines: 'Lines', circle: 'Circle', soft: 'Soft', square: 'Square', roomy: 'Roomy', compact: 'Compact', plain: 'Plain', dots: 'Dots', rabbits: 'Rabbits', waves: 'Waves', critters: 'Pixel rabbits', swords: 'Swords', hexagons: 'Hexagons', bricks: 'Bricks', checkers: 'Checkers', letters: 'Letters', hills: 'Hills', arcade: 'Arcade', castle: 'Castle', space: 'Space', flames: 'Flames', scanner: 'Scanner', ladder: 'Flight display', palms: 'Palms', camo: 'Camouflage', balls: 'Basketballs', halftone: 'Comic dots', germs: 'Germs', claws: 'Claw marks', leaves: 'Leaves', contours: 'Map lines', yards: 'Yard lines', diamonds: 'Diamonds', hedgehogs: 'Hedgehogs', daisies: 'Daisies', girih: 'Eight-pointed stars', pines: 'Snow and pines', lures: 'Fish and hooks', campfire: 'Campfire', van: 'Old van', minarets: 'Minarets', papertown: 'Paper town', rainbow: 'Lake with a rainbow', crypt: 'Dark cathedral', cockpit: 'Ship cockpit', jets: 'Fighter jets', beach: 'Beach at sunset', ruins: 'Ruined city', court: 'Basketball hoop', mesas: 'Desert rocks', mansion: 'Old mansion', bones: 'Giant bones', forest: 'Forest', patrol: 'Night patrol', stadium: 'Stadium', riviera: 'Yacht by the coast', off: 'None', auto: 'Automatic', light: 'Light', dark: 'Dark', side: 'Beside the post', top: 'Above the post' };
const Pick = ({ label, hidden, options, value, onPick, disabled }) => html`<div class="setting" role="group" aria-label=${label}>${!hidden && html`<span>${label}</span>`}
  <div class="seg">${options.map((v) => html`<button type="button" aria-pressed=${v === value} disabled=${disabled} onClick=${() => onPick(v)}>${tr(NAMES[v])}</button>`)}</div></div>`;

const Choose = ({ label, options, value, onPick, disabled, none }) => html`<label class="setting"><span>${label}</span><select value=${value ?? ''} disabled=${disabled} onChange=${(e) => onPick(e.target.value)}>${none && html`<option value="" disabled>${none}</option>`}${options.map((v) => html`<option value=${v}>${tr(NAMES[v])}</option>`)}</select></label>`;

/* ---------- sharing ---------- */

/** Adds a template to a person's own ones, unless the same one is there already. */
async function adopt(look, file) {
  if (file) { const own = ownLook({ ...look, id: `own-${crypto.randomUUID()}`, picture: await keepPicture(await openBlob(file, file.mime), look.at ?? null) }); return { own, looks: [...prefs.looks, own] }; }
  const known = [...TEMPLATES, ...prefs.looks].find((t) => lookText(t) === lookText(look)), own = known ?? cleanLook({ ...look, id: `own-${crypto.randomUUID()}` });
  return { own, looks: known ? prefs.looks : [...prefs.looks, own] };
}
/** A template that someone sent in a message. */
export function LookCard({ look, files = [] }) {
  const file = files.find((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.mime) && f.size <= 6 * 1048576); // the picture above the channels, if it came along
  const use = async () => {
    const before = { look: prefs.look, looks: prefs.looks, theme: prefs.theme }, { own, looks } = await adopt(look, file);
    setPrefs({ looks, look: structuredClone(own) });
    set({ styling: true, before });
  };
  return html`<div class="look-card"><${Mini} look=${look} mode=${isDark(prefs.theme) ? 'dark' : 'light'} /><div><b>${look.name}</b><small>A look for White Rabbit</small><button type="button" class="btn" onClick=${() => attempt(use())}>Use this look</button></div></div>`;
}
const canPost = (c) => (c.perms & (P.VIEW | P.SEND)) === (P.VIEW | P.SEND);
function ShareLook({ look }) {
  const guilds = [...state.guilds.values()].map((g) => [g.name, g.channels.filter((c) => c.type === 'text' && canPost(c))]).filter(([, l]) => l.length), dms = [...state.dms.values()];
  const all = [...guilds.flatMap(([, l]) => l), ...dms], here = all.find((c) => c.id === state.channelId) ?? all[0];
  const option = (c) => html`<option value=${c.id} selected=${c.id === here?.id}>${c.guildId ? `#${c.name}` : channelName(c)}</option>`;
  const canAdd = state.info?.api >= 9, [to, setTo] = useState(here ? 'channel' : 'server'), [along, setAlong] = useState(false), mine = (shared?.looks ?? []).filter((l) => l.mine), old = mine.find((l) => l.look.name === look.name);
  useEffect(() => { loadShared(); }, []);
  const picture = async () => { const blob = await ownPicture(look.picture.id); if (!blob) throw new Error(tr("Your picture isn't on this device any more.")); return blob; };
  const send = async (f) => {
    if (to === 'server') {
      const body = { look: JSON.parse(lookText(look)), ...(along && { picture: await sendPicture(await picture(), look.picture.at) }) };
      await (old ? api('PUT', `/looks/${old.id}`, body) : api('POST', '/looks', body));
      closeModal();
      return toast(tr`${look.name} is on this server now`);
    }
    const c = findChannel(f.get('where'));
    try {
      const blob = along && (await picture()), files = blob ? [await uploadSealed(new File([blob], `picture.${blob.type.slice(6)}`, { type: blob.type }))] : [];
      await api('POST', `/channels/${c.id}/messages`, { sealed: await seal(c, 'message', { body: lookMessage(look, along ? look.picture.at : null), ...(along && { files }) }), attachments: files.map((x) => x.id), mentions: { users: [], roles: [], everyone: null } });
    } catch (e) { if (e.users) { closeModal(); return report(e); } throw e; }
    closeModal();
    go(c.guildId ?? null, c.id);
    toast(tr`${look.name} was shared`);
  };
  if (!here && !canAdd) return html`<${Dialog} title="Share this look"><p>There is no channel or conversation you can write in yet.</p><//>`;
  const choice = (value, name, hint) => html`<label class="choice"><input type="radio" name="to" checked=${to === value} onChange=${() => setTo(value)} /><span>${name}<small>${hint}</small></span></label>`;
  return html`<${Dialog} title="Share this look"><div class="look-card"><${Mini} look=${look} mode=${isDark(prefs.theme) ? 'dark' : 'light'} /><div><b>${look.name}</b></div></div>
    <${Form} action=${to === 'server' ? (old ? tr('Replace it on this server') : tr('Add to this server')) : tr('Share')} onSubmit=${send}>
      <div class="kinds-of" role="radiogroup" aria-label="How to share it">${here && choice('channel', tr('Send in a channel'), tr("An encrypted message with a button to use it. The server can't see it."))}
        ${canAdd && choice('server', tr('Add to this server'), tr`Everyone on ${state.config.name} finds it in their look editor. Not encrypted: whoever runs the server can see it, and who added it.`)}</div>
      ${to === 'channel' && here && html`<${Field} label="Where"><select name="where">${guilds.map(([name, l]) => html`<optgroup label=${name}>${l.map(option)}</optgroup>`)}${dms.length > 0 && html`<optgroup label="Direct messages">${dms.map(option)}</optgroup>`}</select><//>`}
      ${look.picture && html`<${Toggle} label="Include my own picture" hint=${to === 'server' ? tr('Off at first. Whoever runs the server can then see the picture, and others can keep it.') : tr('Off at first. Everyone who can read the channel can then see the picture and keep it.')} checked=${along} onChange=${setAlong} />`}
      ${to === 'server' && shared && html`<p class="muted">${old ? tr('You have added a template with this name already. This one takes its place.') : tr`You have added ${mine.length} of ${shared.each}.`}</p>`}<//><//>`;
}

/* ---------- templates on this server ---------- */

let shared = null; // { each, looks } once the editor has been open
async function loadShared() {
  if (!(state.info?.api >= 9)) return;
  const r = await attempt(api('GET', '/looks'));
  if (r) shared = { each: r.each, looks: r.looks.flatMap((l) => { try { return [{ ...l, look: { ...readLook(JSON.stringify(l.look)), id: `shared-${l.id}` } }]; } catch { return []; } }) };
  update();
}
on('looks', () => { if (shared) return loadShared(); });
on('offline', () => { shared = null; });
/** Brings a picture from this server to this device, so that the look stays as it is when someone removes it here. */
async function bring({ id, at }) {
  const r = await fetch(`/files/${id}`);
  if (!r.ok) throw new Error(tr("The picture of this template can't be loaded."));
  return keepPicture(await r.blob(), cleanAt(at));
}
function removeShared(l) {
  const gone = () => attempt(api('DELETE', `/looks/${l.id}`));
  confirm({ title: tr`Remove ${l.look.name} from this server?`, text: l.mine ? tr('People who use it keep their copy.') : tr`${l.by} added it. People who use it keep their copy.`, action: tr('Remove'), onYes: gone });
}

/* ---------- the editor ---------- */

const KEPT = ['theme', 'look', 'looks', 'forumLook', 'forumAuthor'];
/** For the app, or with `forum` for the forums, which look like the app until someone gives them a look of their own. */
export function LookPanel({ forum = false }) {
  const past = useRef([]).current, last = useRef({ key: null, at: 0 }).current, text = useRef();
  if (state.before) { past.push(state.before); state.before = null; } // how it was before a look from a message
  const [name, setName] = useState('');
  useEffect(() => { loadShared(); }, []);
  const key = forum ? 'forumLook' : 'look', picture = forum ? 'forumWallpaper' : 'wallpaper', apart = !forum || !!prefs.forumLook;
  const look = prefs[key] ?? prefs.look, mode = isDark(prefs.theme) ? 'dark' : 'light', from = shared?.looks ?? [], all = [...TEMPLATES, ...prefs.looks, ...from.map((l) => l.look)], base = all.find((t) => t.id === look.id), mine = prefs.looks.some((t) => t.id === look.id);
  /** Dragging a slider or picking a color is one step for Undo, not hundreds. */
  const change = (patch, key = null) => {
    if (!key || key !== last.key || Date.now() - last.at > 1000) past.push(Object.fromEntries(KEPT.map((k) => [k, prefs[k]])));
    if (past.length > 60) past.shift();
    Object.assign(last, { key, at: Date.now() });
    setPrefs(patch);
  };
  const isShared = look.id.startsWith('shared-'), asBase = !!base && lookText(base) === lookText(look) && (isShared || base.picture?.id === look.picture?.id);
  const tune = (patch, by) => change({ [key]: { ...look, ...patch } }, by);
  const wear = (t) => { change({ [key]: { ...structuredClone(t), group: undefined } }); attempt(removeWallpaper(picture)); };
  const wearShared = async (l) => { const picture = l.picture && !forum ? await bring(l.picture) : undefined; wear({ ...l.look, picture }); };
  const separate = (on) => { change({ forumLook: on ? cleanLook({ ...prefs.look, background: prefs.look.background }) : null }); if (!on) attempt(removeWallpaper(picture)); };
  const replace = (own) => { change({ [key]: own, looks: prefs.looks.map((t) => (t.id === own.id ? structuredClone(own) : t)) }); toast(tr`${own.name} was updated`); };
  const tiles = (some) => html`<ul class="templates">${some.map((t) => html`<li key=${t.id}><button type="button" aria-pressed=${t.id === look.id} onClick=${() => wear(t)}><${Mini} look=${t.id === look.id ? look : t} mode=${mode} /><b>${TEMPLATES.includes(t) ? tr(t.name) : t.name}</b><small>${tr(t.about)}</small></button>
        ${prefs.looks.includes(t) && html`<${IconButton} icon="x" size=${15} label=${tr`Delete ${t.name}`} onClick=${() => drop(t)} />`}</li>`)}</ul>`;
  const keep = (t) => { const own = ownLook({ ...t, id: `own-${crypto.randomUUID()}` }); change({ looks: [...prefs.looks, own], [key]: structuredClone(own) }); toast(tr`${own.name} is in your templates`); };
  const drop = (t) => { change({ looks: prefs.looks.filter((x) => x.id !== t.id), ...(look.id === t.id && { [key]: TEMPLATES[0] }) }); toast(tr`${t.name} was deleted. Undo brings it back.`); };
  const sharedTiles = html`<h3>From this server</h3><ul class="templates">${from.map((l) => html`<li key=${l.id}><button type="button" aria-pressed=${l.look.id === look.id} onClick=${() => attempt(wearShared(l))}><${Mini} look=${l.look.id === look.id ? look : l.look} mode=${mode} /><b>${l.look.name}</b><small>${l.picture ? tr('With a picture') : tr('Colors only')}${l.by && ` · @${l.by}`}</small></button>
        ${(l.mine || level() > 0) && html`<${IconButton} icon="x" size=${15} label=${tr`Remove ${l.look.name}`} onClick=${() => removeShared(l)} />`}</li>`)}</ul>
      <p><small>${level() > 0 ? tr('Added by people here. You help run the server, so you can remove any of them.') : tr('Added by people here. You can remove your own.')}</small></p>`;
  const theirs = forum ? null : picked(), undo = () => { last.key = null; setPrefs(past.pop()); };
  const pick = (k, label) => html`<${Pick} label=${label} options=${CHOICES[k]} value=${look[k]} onPick=${(v) => tune({ [k]: v })} />`;
  const slide = (k, label) => html`<label class="setting"><span>${label}</span><input type="range" min=${RANGES[k][0]} max=${RANGES[k][1]} value=${look[k]} onInput=${(e) => tune({ [k]: Number(e.target.value) }, k)} /></label>`;
  const seen = forum || showsBackground(look);
  return html`<aside class="look" aria-label=${forum ? tr('Look of the forum') : tr('Your look')}><header><h2>${forum ? tr('Look of the forum') : tr('Your look')}</h2><${IconButton} icon="undo" label="Undo" disabled=${!past.length} onClick=${undo} />
      <${IconButton} icon="reset" label="Put this template back as it was" disabled=${!base || asBase} onClick=${() => change({ [key]: { ...structuredClone(base), ...(isShared && { picture: look.picture }) } })} /><${IconButton} icon="x" label="Close the look editor" onClick=${() => set({ styling: false })} /></header>
    <div class="scroll">
      ${forum && html`<${Toggle} label="A look of its own" hint="Off, the forums follow the look of the app. Only you see your choice." checked=${apart} onChange=${separate} />
        <${Pick} label="Who wrote it" options=${['side', 'top']} value=${prefs.forumAuthor} onPick=${(forumAuthor) => change({ forumAuthor })} />`}
      ${apart && html`${prefs.looks.length > 0 && html`<h3>My templates</h3>${tiles(prefs.looks)}`}${from.length > 0 && sharedTiles}
      <h3>Templates</h3>${tiles(TEMPLATES.filter((t) => !t.group))}
      <p><small>Old School isn't made or approved by the makers of TeamSpeak, who own that name.</small></p>
      <h3>Inspired by games you know</h3>${tiles(TEMPLATES.filter((t) => t.group === 'titles'))}
      <p><small>Made by White Rabbit with its own drawings. Not made or approved by the makers of these games, who own their names. You can add a picture you like under Background.</small></p>
      <h3>Video game styles</h3>${tiles(TEMPLATES.filter((t) => t.group === 'games'))}<h3>Light or dark</h3>
      <${Pick} label="Light or dark" hidden options=${['auto', 'light', 'dark']} value=${prefs.theme} onPick=${(theme) => change({ theme })} />${forum && html`<p><small>This one goes for the whole app.</small></p>`}
      <h3>Colors in ${tr(mode)} mode</h3><div class="swatches">${[['ground', tr('Background')], ['panel', tr('Panels')], ['accent', tr('Highlight')]].map(([k, label]) => html`<label>${label}<input type="color" value=${look[mode][k]} onInput=${(e) => tune({ [mode]: { ...look[mode], [k]: e.target.value } }, `${mode} ${k}`)} /></label>`)}</div>
      <p><small>The shades for text are chosen for you, so words stay readable.</small></p>
      <h3>Shape and text</h3>${slide('round', tr('Roundness'))}${!forum && html`${pick('layout', tr('Panels'))}${pick('messages', tr('Messages'))}`}${pick('spacing', tr('Spacing'))}
      <label class="setting"><span>Font</span><select value=${look.font} onChange=${(e) => tune({ font: e.target.value })}>${FONTS.map((f) => html`<option value=${f}>${f}${FONT_NOTE[f] && ` (${tr(FONT_NOTE[f])})`}</option>`)}</select></label>${slide('size', tr('Text size'))}
      <h3>Pictures</h3>${pick('avatars', tr('Shape'))}${!forum && html`${pick('faces', tr('People without a picture'))}<${Choose} label="Scene above the channels" none=${look.picture && tr('My own picture')} options=${CHOICES.banner} value=${look.picture ? null : look.banner} onPick=${(banner) => tune({ banner, picture: undefined })} />
        ${look.picture && html`<${OwnPicture} picture=${look.picture} />`}
        <button type="button" class="btn quiet" aria-label="Use my own picture above the channels" onClick=${() => choosePicture(async (blob, at) => tune({ picture: await keepPicture(blob, at) }))}><${Icon} name="image" size=${18} /> Use my own picture</button>
        ${theirs && html`<p class="callout">${theirs.whose === 'community' ? tr("This community has its own picture, so your choice doesn't show here. It shows where no other picture is set.") : tr("This server has its own picture, so your choice doesn't show here. It shows where no other picture is set.")}</p>`}
        <p><small>${desktop ? tr('The desktop app shows your picture on all your servers.') : tr('In a browser, your picture only shows on this server. The desktop app shows it on all your servers.')} ${tr('PNG, JPEG or WebP up to 20 MB, moving GIFs up to 5 MB.')} ${tr('It stays on this device unless you include it when you share your look.')}</small></p>`}
      <h3>Background</h3><${Choose} label="Pattern" none=${prefs[picture] && tr('My own picture')} options=${CHOICES.background} value=${prefs[picture] ? null : look.background} disabled=${!seen} onPick=${(background) => { attempt(removeWallpaper(picture)); tune({ background }); }} />
      <button type="button" class="btn quiet" disabled=${!seen} onClick=${() => attempt(chooseWallpaper(picture))}><${Icon} name="image" size=${18} /> Use my own picture</button>
      <p><small>${seen ? tr("Your picture stays on this device. It isn't sent to the server, and it isn't part of a template.") : tr('A background shows with floating panels or message bubbles.')}</small></p>
      ${mine && html`<h3>Change this template</h3><${Form} key=${look.id} action="Save changes" onSubmit=${(f) => replace(ownLook({ ...look, name: f.get('rename') }))}><${Field} label="Name of this template" name="rename" required maxlength="24" autocomplete="off" defaultValue=${look.name} /><//>`}
      <h3>${mine ? tr('Keep it as a new template') : tr('Keep it as my template')}</h3><${Form} action="Save" onSubmit=${() => { keep({ ...look, name }); setName(''); }}><${Field} label="Name" name="template" required maxlength="24" autocomplete="off" value=${name} onInput=${(e) => setName(e.target.value)} /><//>
      <h3>Share it</h3><button type="button" class="btn" onClick=${() => openModal(ShareLook, { look })}><${Icon} name="send" size=${17} /> Share with people here</button>
      <details><summary>Copy or edit as text</summary><p><small>For a friend on another server. A template only holds colors and choices. It can't run code or load anything.</small></p>
        <textarea ref=${text} rows="9" spellcheck=${false} aria-label="Template as text" key=${lookText(look)} defaultValue=${lookText(look)}></textarea>
        <footer class="copy-row"><button type="button" class="btn quiet" onClick=${() => copy(text.current.value, tr('Template copied'))}>Copy</button><button type="button" class="btn quiet" onClick=${() => { try { keep(readLook(text.current.value)); } catch (e) { toast(e.message, true); } }}>Use this text</button></footer></details>`}
    </div><footer><button type="button" class="btn" onClick=${() => set({ styling: false })}>Done</button></footer></aside>`;
}
