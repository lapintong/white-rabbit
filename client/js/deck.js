// What a Stream Deck shows and does. This page draws every key and dial, and the desktop app passes the pictures on.
import { tr } from './i18n.js';
import { desktop, findChannel, inVoice, nameIn, prefs, setPrefs, state, update } from './store.js';
import { ACTIONS, VOLUMES, act, canDo, isOn, soundActions, turn } from './actions.js';
import { applyOutput, call, isHushed, toggleHush } from './voice.js';
import { loadSounds, playingSound, stopSound } from './soundboard.js';
import { icons, percent } from './ui.js';

/** What the app told about it: { found: this computer can have one, software: its software was seen, on: the plugin is connected, old: it is an older version, devices, layouts, slots }. */
export const deck = { found: false, software: false, on: false, old: false, devices: [], layouts: {}, slots: [] };

/* ---------- layouts ---------- */

/** Short names, because a key has little room: [while off, while on]. */
const NAMES = {
  mute: ['Mic on', 'Mic off'], quiet: ['Sound on', 'Sound off'], leave: ['Leave'], answer: ['Answer'], cam: ['Camera'], screen: ['Screen'], noise: ['Noise filter'], board: ['Soundboard'], stop: ['Stop sound'], open: ['White Rabbit'],
  louder: ['Louder'], softer: ['Quieter'], miclouder: ['Mic louder'], micsofter: ['Mic quieter'], search: ['Search'], up: ['Channel up'], down: ['Channel down'], home: ['Messages'], members: ['Members'], settings: ['Settings'],
};
const DIALS = { mic: ['Microphone', 'mic'], sound: ['White Rabbit', 'volume'], person: ['Person in the channel', 'user'], board: ['Soundboard', 'music'] };
const DIAL_ORDER = Object.keys(DIALS);
/** The keys at first, for each number of keys. “sounds” opens the soundboard on the Stream Deck itself, “next” is the next sound of the person's choice. */
const FIRST = {
  3: ['mute', 'quiet', 'leave'],
  6: ['mute', 'quiet', 'leave', 'cam', 'screen', 'sounds'],
  8: ['mute', 'quiet', 'leave', 'sounds', 'screen', 'cam', 'open', ''],
  15: ['mute', 'quiet', 'leave', 'answer', 'open', 'screen', 'cam', 'softer', 'louder', 'sounds', 'next', 'next', 'next', 'next', 'next'],
  32: ['mute', 'quiet', 'leave', 'answer', 'screen', 'cam', 'noise', 'open', 'softer', 'louder', 'micsofter', 'miclouder', 'up', 'down', 'home', 'sounds', ...Array(15).fill('next'), 'stop'],
};
/** The name under which a layout is kept. Stream Decks of the same size share it. */
export const modelOf = (d) => `${d.columns}x${d.rows}`;
export function layoutOf(d) {
  const own = deck.layouts[modelOf(d)] ?? {}, count = d.columns * d.rows, sounds = deckSounds();
  const base = FIRST[count] ?? (count > 15 ? [...FIRST[32].slice(0, 16), ...Array(count - 17).fill('next'), 'stop'] : FIRST[Object.keys(FIRST).findLast((n) => n <= count)] ?? []);
  let i = 0;
  const first = base.map((does) => (does === 'next' ? (sounds[i] ? sounds[i++][0] : '') : does));
  return { keys: Array.from({ length: count }, (_, n) => own.keys?.[n] ?? first[n] ?? ''), dials: Array.from({ length: [7, 13].includes(d.type) ? d.columns === 4 ? 4 : 6 : 0 }, (_, n) => own.dials?.[n] ?? DIAL_ORDER[n] ?? '') };
}
/** Changes one key or dial. Undefined gives it back what it had at first. */
export function changeLayout(d, kind, n, does) {
  const model = modelOf(d), own = deck.layouts[model] ?? {}, part = { ...own[kind], [n]: does };
  if (does === undefined) delete part[n];
  desktop.deck('layout', { ...deck.layouts, [model]: { ...own, [kind]: part } });
}
export const resetLayout = (d) => { const { [modelOf(d)]: _, ...rest } = deck.layouts; desktop.deck('layout', rest); };
let known = null; // all sounds, looked up once while many keys are drawn
const everySound = () => known ?? soundActions();
/** The sounds that this person put on the Stream Deck, or all of them at first. */
export const deckSounds = () => { const all = everySound(); return Array.isArray(prefs.deckSounds) ? prefs.deckSounds.map((id) => all.find(([x]) => x === `sound:${id}`)).filter(Boolean) : all; };
/** Everything that a key or a dial can do, in groups. */
export function choices(dial) {
  if (dial) return [[tr('Volume'), DIAL_ORDER.map((id) => [id, tr(DIALS[id][0])])]];
  const groups = new Map();
  for (const [id, [group, name]] of Object.entries(ACTIONS)) groups.set(group, [...(groups.get(group) ?? []), [id, tr(name)]]);
  groups.get('Soundboard').unshift(['sounds', tr('Show the sounds on the Stream Deck')]);
  for (const [id, s] of soundActions()) groups.get('Soundboard').push([id, tr`Play: ${s.name}`]);
  return [...groups].map(([group, list]) => [tr(group), list]);
}

/* ---------- what a key shows ---------- */

const pages = new Map(), people = new Map(); // which page of sounds a Stream Deck shows, and whose volume a dial changes
/** The sounds on one page: the first key leads back, and the last one to the next page if there is one. */
function pageOf(d, page) {
  const sounds = deckSounds(), count = d.columns * d.rows, each = sounds.length <= count - 1 ? count - 1 : count - 2, last = Math.max(0, Math.ceil(sounds.length / each) - 1), at = Math.min(page, last);
  return ['back', ...sounds.slice(at * each, (at + 1) * each).map(([id]) => id), ...Array(count).fill('')].slice(0, count).map((does, n) => (last && n === count - 1 ? 'more' : does));
}
const deviceOf = (slot) => deck.devices.find((d) => d.id === slot.device);
/** What a place on the Stream Deck stands for right now. */
function doesOf(slot) {
  const d = deviceOf(slot);
  if (!slot.auto || !d) return slot.does || 'choose';
  const n = slot.row * d.columns + slot.col;
  if (slot.dial) return layoutOf(d).dials[slot.col] ?? '';
  return (pages.has(d.id) ? pageOf(d, pages.get(d.id)) : layoutOf(d).keys)[n] ?? '';
}
const others = () => (call.channelId ? inVoice(call.channelId).filter((v) => v.userId !== state.me?.id).map((v) => state.users.get(v.userId)).filter(Boolean) : []);
/** The person whose volume a dial changes. If they left, it is the next one. */
const personAt = (slot) => { const list = others(); return list.find((u) => u.id === people.get(slot.id)) ?? list[0]; };
const nameOf = (u) => nameIn(state.guilds.find((g) => g.id === findChannel(call.channelId)?.guildId), u);

/** A key as a plain description: { icon or emoji, text, tone, dim }. */
export function keyFace(does) {
  if (!does) return {};
  if (does === 'choose') return { icon: 'help', text: tr('Choose what it does') };
  if (does === 'back') return { icon: 'arrowleft', text: tr('Back') };
  if (does === 'more') return { icon: 'arrowright', text: tr('More') };
  if (does === 'sounds') return { icon: 'music', text: tr('Sounds') };
  const sound = does.startsWith('sound:') && everySound().find(([id]) => id === does)?.[1];
  if (sound) return { emoji: sound.emoji, text: sound.name, tone: playingSound() === sound.id ? 'on' : '', dim: !canDo(does) };
  if (!ACTIONS[does]) return { icon: 'music', text: tr('A sound from another server'), dim: true };
  const on = isOn(does), [off, other] = NAMES[does], muted = does === 'mute' || does === 'quiet';
  const icon = { mute: on ? 'micoff' : 'mic', quiet: on ? 'volumeoff' : 'volume', cam: on ? 'cam' : 'camoff' }[does] ?? ACTIONS[does][2];
  return { icon, text: tr(on ? other ?? off : off), tone: on ? (muted ? 'bad' : 'on') : does === 'leave' && canDo(does) ? 'bad' : does === 'answer' && canDo(does) ? 'on' : '', dim: !canDo(does) };
}
/** A dial: { icon, title, value, level, tone }. */
export function dialFace(does, slot) {
  if (!DIALS[does]) return { title: does === 'choose' ? tr('Choose what it does') : '', value: '' };
  const [title, icon] = DIALS[does];
  if (does === 'person') {
    const u = personAt(slot);
    if (!u) return { icon, title: call.channelId ? tr('Nobody else is here') : tr('Not in a call'), value: '', dim: true };
    const v = prefs.volumes[u.id] ?? 1, off = isHushed(u.id);
    return { icon, title: nameOf(u), value: off ? tr('Muted') : percent(v), level: off ? 0 : v * 100, tone: off ? 'bad' : '' };
  }
  const [now, top] = VOLUMES[does], off = does === 'mic' ? call.mute : does === 'sound' ? call.deaf : false;
  return { icon: off ? { mic: 'micoff', sound: 'volumeoff' }[does] : icon, title: tr(title), value: off ? tr('Muted') : percent(now()), level: off ? 0 : now() / top * 100, tone: off ? 'bad' : does === 'board' && playingSound() ? 'on' : '' };
}

/* ---------- pictures ---------- */

const TONES = { '': ['#1b2f2d', '#eef4f2'], on: ['#1d7a4f', '#ffffff'], bad: ['#a3302f', '#ffffff'] }; // a key has no light or dark mode, and has to be readable from the side
const pictures = new Map();
function lines(c, text, width) {
  const out = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && c.measureText(longer).width > width) { out.push(line); line = word; } else line = longer;
  }
  return [...out, line];
}
/** A key of 144 points, which is what the largest keys have, or the `bare` icon of a dial with 48. The same description gives the same picture, so it is kept. */
export function picture({ icon, emoji, text = '', tone = '', dim = false }, bare = false) {
  const key = JSON.stringify([icon, emoji, text, tone, dim, bare]);
  if (pictures.has(key)) return pictures.get(key);
  const wide = bare ? 48 : 144, canvas = Object.assign(document.createElement('canvas'), { width: wide, height: wide }), c = canvas.getContext('2d'), [back, front] = TONES[tone], font = getComputedStyle(document.body).fontFamily;
  if (bare) c.scale(1 / 3, 1 / 3);
  else { c.fillStyle = icon || emoji ? back : '#000000'; c.fillRect(0, 0, 144, 144); }
  c.globalAlpha = dim ? 0.45 : 1;
  c.textAlign = 'center';
  c.fillStyle = bare && tone === 'bad' ? '#ff8a80' : bare && tone === 'on' ? '#6fe0a8' : front;
  let size = 23, rows = [];
  c.font = `600 ${size}px ${font}`;
  if (text) for (rows = lines(c, text, 132); size > 15 && (rows.length > 2 || rows.some((r) => c.measureText(r).width > 132)); rows = lines(c, text, 132)) c.font = `600 ${--size}px ${font}`;
  rows = rows.slice(0, 2);
  rows.forEach((row, i) => c.fillText(row, 72, 130 - (rows.length - 1 - i) * (size + 2), 138));
  const middle = bare ? 72 : rows.length > 1 ? 46 : 56;
  if (emoji) { c.font = '58px sans-serif'; c.textBaseline = 'middle'; c.fillText(emoji, 72, middle + 3); }
  if (icon) {
    const scale = bare ? 5 : rows.length > 1 ? 2.7 : 3.1;
    c.translate(72 - 12 * scale, middle - 12 * scale);
    c.scale(scale, scale);
    Object.assign(c, { strokeStyle: c.fillStyle, lineWidth: 2, lineCap: 'round', lineJoin: 'round' });
    for (const [tag, a] of icons[icon]) c.stroke(new Path2D(shape(tag, a)));
  }
  const url = canvas.toDataURL('image/png');
  pictures.set(key, url);
  if (pictures.size > 300) pictures.delete(pictures.keys().next().value);
  return url;
}
/** The pieces of an icon as the text of a path. */
function shape(tag, a) {
  const n = (k) => Number(a[k] ?? 0);
  if (tag === 'path') return a.d;
  if (tag === 'line') return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`;
  if (tag === 'polyline' || tag === 'polygon') return `M${a.points}${tag === 'polygon' ? 'Z' : ''}`;
  if (tag === 'rect') { const r = n('rx'), w = n('width') - 2 * r, h = n('height') - 2 * r; return `M${n('x') + r} ${n('y')}h${w}a${r} ${r} 0 0 1 ${r} ${r}v${h}a${r} ${r} 0 0 1 ${-r} ${r}h${-w}a${r} ${r} 0 0 1 ${-r} ${-r}v${-h}a${r} ${r} 0 0 1 ${r} ${-r}z`; }
  const rx = n(tag === 'circle' ? 'r' : 'rx'), ry = n(tag === 'circle' ? 'r' : 'ry');
  return `M${n('cx') - rx} ${n('cy')}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`;
}

/* ---------- to and from the Stream Deck ---------- */

const sent = new Map(); // what each place shows already
/** Called after every change in the app. Sends only the keys and dials that look different now. */
export function drawDeck() {
  if (!deck.on || !deck.slots.length) return;
  const faces = {};
  known = soundActions();
  for (const slot of deck.slots) {
    const does = doesOf(slot), face = slot.dial ? dialFace(does, slot) : keyFace(does), text = JSON.stringify(face);
    if (sent.get(slot.id) === text) continue;
    sent.set(slot.id, text);
    faces[slot.id] = slot.dial ? { title: face.title, value: face.value, level: face.level, image: face.icon ? picture({ icon: face.icon, tone: face.tone, dim: face.dim }, true) : undefined } : { image: picture(face) };
  }
  known = null;
  if (Object.keys(faces).length) desktop.deck('faces', faces);
}
function press(slot) {
  const does = doesOf(slot), { device } = slot;
  if (does === 'choose') return;
  if (slot.dial) {
    if (does === 'mic') return desktop.deck('mute');
    if (does === 'sound') return act('quiet');
    if (does === 'board') return stopSound();
    const list = others(), i = list.findIndex((u) => u === personAt(slot));
    if (list.length > 1) people.set(slot.id, list[(i + 1) % list.length].id);
    else if (list.length) toggleHush(list[0].id); // nobody else to go to
  } else if (does === 'sounds') { loadSounds(); pages.set(device, 0); }
  else if (does === 'back') pages.delete(device);
  else if (does === 'more') { const d = deviceOf(slot), next = pages.get(device) + 1; pages.set(device, pageOf(d, next).join() === pageOf(d, next - 1).join() ? 0 : next); }
  else if (does === 'mute') return desktop.deck('mute'); // on every server, like the icon beside the clock
  else return act(does);
  update();
}
function rotate(slot, by) {
  const does = doesOf(slot), u = does === 'person' && personAt(slot);
  if (VOLUMES[does]) turn(does, by * 0.05);
  if (!u) return;
  setPrefs({ volumes: { ...prefs.volumes, [u.id]: Math.round(Math.max(0, Math.min(1, (prefs.volumes[u.id] ?? 1) + by * 0.05)) * 100) / 100 } });
  applyOutput();
}
/** Messages of the desktop app about the Stream Deck. */
export function takeDeck(d) {
  if (d.type === 'deck-press') return press(d.slot);
  if (d.type === 'deck-turn') return rotate(d.slot, d.by);
  if (d.type === 'deck-choices') return desktop.deck('choices', choices(d.dial));
  const { found, software, on, old = false, devices, layouts, slots } = d;
  const before = new Map(deck.slots.map((s) => [s.id, JSON.stringify(s)]));
  Object.assign(deck, { found, software, on, old, devices, layouts, slots });
  for (const id of [...sent.keys()]) if (!slots.some((s) => s.id === id && before.get(id) === JSON.stringify(s))) sent.delete(id); // a key that comes back starts empty
  for (const id of [...pages.keys()]) if (!devices.some((x) => x.id === id)) pages.delete(id);
  if (on && slots.length && state.connected) loadSounds();
  update();
}
/** Brings the White Rabbit keys up on every Stream Deck, if wanted with the sounds. */
export function showDeck(sounds = false) {
  pages.clear();
  if (sounds) for (const d of deck.devices) pages.set(d.id, 0);
  desktop.deck('show');
  update();
}
