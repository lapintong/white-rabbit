// What can be done without the mouse. The keyboard shortcuts, the icon beside the clock and the Stream Deck all use this one list.
import { attempt, channel, desktop, findChannel, go, guild, prefs, set, setPrefs, state, togglePeople } from './store.js';
import { closeModal, openModal } from './ui.js';
import { applyOutput, call, join, leave, restartMic, stopScreen, toggleDeaf, toggleMute } from './voice.js';
import { accelerator, allBound, keyOf } from './keys.js';
import { CameraDialog, camButton } from './camera.js';
import { applyInput } from './mic.js';
import { ShareDialog } from './share.js';
import { UserSettings } from './settings.js';
import { startSearch } from './chat.js';
import { Soundboard, boardSound, boardSounds, setBoardVolume, stopSound } from './soundboard.js';
import { sortedDms } from './dms.js';
import { P, isPlace, topOrder } from './perms.js';

const ready = () => state.phase === 'ready', inCall = () => ready() && !!call.channelId;
const shows = (Component) => state.modals.some((m) => m.Component === Component);
/** Opens a window of the app, or closes it if it is the one on top. From outside the app, the app comes to the front first. */
const pane = (which) => (far) => {
  const Component = which(); // these files need each other, so it is looked up when it's used
  if (state.modals.at(-1)?.Component === Component) return far ? desktop.come() : closeModal();
  if (far) desktop.come();
  if (!shows(Component)) openModal(Component);
};
/** The channels in the order of the list, as far as this person can open them. */
function neighbourChannel(by) {
  const g = guild(), at = state.channelId;
  const list = g ? topOrder(g.channels).flatMap((c) => (c.type === 'category' ? g.channels.filter((x) => x.parentId === c.id && x.type !== 'thread') : [c])).filter((c) => isPlace(c) && c.perms & P.VIEW) : sortedDms();
  if (!list.length) return;
  const here = channel()?.type === 'thread' ? channel().parentId : at, i = list.findIndex((c) => c.id === here);
  go(g?.id ?? null, list[i < 0 ? (by > 0 ? 0 : list.length - 1) : (i + by + list.length) % list.length].id);
}

const between = (v, top) => Math.round(Math.max(0, Math.min(top, v)) * 100) / 100;
/** The volumes that keys and dials change: what it is now, its highest value, and how to set it. */
export const VOLUMES = {
  mic: [() => prefs.micVolume, 2, (v) => { setPrefs({ micVolume: v }); applyInput(); }],
  sound: [() => prefs.output, 2, (v) => { setPrefs({ output: v }); applyOutput(); }],
  board: [() => prefs.board, 1, (v) => setBoardVolume(v)],
};
export const turn = (which, by) => { const [now, top, change] = VOLUMES[which]; change(between(now() + by, top)); };

/** id: [group, name, icon, what it does, whether it works right now, whether it is on]. */
export const ACTIONS = {
  mute: ['In a call', 'Microphone on or off', 'mic', toggleMute, ready, () => call.mute],
  quiet: ['In a call', "White Rabbit's sound on or off", 'ear', () => (desktop?.quiet ? desktop.quiet(!state.quiet) : toggleDeaf()), ready, () => call.deaf],
  leave: ['In a call', 'Leave the voice channel', 'hangup', leave, inCall],
  answer: ['In a call', 'Answer a call', 'phone', () => { const { channelId } = state.ring; go(null, channelId); join(channelId); }, () => ready() && !!state.ring],
  cam: ['In a call', 'Camera on or off', 'cam', (far) => { if (far && !call.cam && prefs.cam.preview) desktop.come(); if (!shows(CameraDialog)) camButton(); }, () => inCall() && state.config.camera, () => !!call.cam],
  screen: ['In a call', 'Share your screen or stop', 'screen', (far) => (call.screen ? stopScreen() : pane(() => ShareDialog)(far)), () => inCall() && state.config.screen, () => !!call.screen],
  noise: ['In a call', 'Noise reduction on or off', 'audiolines', () => { setPrefs({ noise: !prefs.noise }); restartMic(); }, ready, () => prefs.noise],
  louder: ['In a call', 'White Rabbit louder', 'volume', () => turn('sound', 0.1), ready],
  softer: ['In a call', 'White Rabbit quieter', 'minus', () => turn('sound', -0.1), ready],
  miclouder: ['In a call', 'Microphone louder', 'plus', () => turn('mic', 0.1), ready],
  micsofter: ['In a call', 'Microphone quieter', 'minus', () => turn('mic', -0.1), ready],
  board: ['Soundboard', 'Open the soundboard', 'music', pane(() => Soundboard), ready],
  stop: ['Soundboard', 'Stop the sound', 'x', stopSound, ready],
  open: ['Getting around', 'Open White Rabbit', 'expand', () => desktop?.come(), () => !!desktop],
  search: ['Getting around', 'Search messages', 'search', startSearch, () => ready() && !state.modals.length],
  up: ['Getting around', 'Previous channel', 'up', () => neighbourChannel(-1), () => ready() && !state.modals.length],
  down: ['Getting around', 'Next channel', 'arrowdown', () => neighbourChannel(1), () => ready() && !state.modals.length],
  home: ['Getting around', 'Friends and messages', 'chat', () => go(null), ready],
  members: ['Getting around', 'Show or hide the members', 'users', () => togglePeople(), () => ready() && !state.modals.length],
  settings: ['Getting around', 'Settings', 'gear', pane(() => UserSettings), ready],
};
/** Each sound of the soundboard is an action too: “sound:” and its id. */
export const soundActions = () => boardSounds().map((s) => [`sound:${s.id}`, s]);
export const isOn = (id) => !!ACTIONS[id]?.[5]?.();
export const canDo = (id) => (id.startsWith('sound:') ? inCall() : !!ACTIONS[id]?.[4]());

/** Does it. `far` says that it was asked from outside the window, `on` what it should be afterwards, for those that are on or off. */
export function act(id, { far = true, on } = {}) {
  if (typeof id !== 'string' || !canDo(id) || (on !== undefined && isOn(id) === on)) return;
  if (id.startsWith('sound:')) return boardSound(id.slice(6));
  return attempt(ACTIONS[id][3](far));
}

/* ---------- keys ---------- */

let pausing = false;
/** While a new key is being chosen, the old ones rest. */
export function pauseKeys(on) { pausing = on; tellKeys(); }
/** Runs the action of a key. Returns whether there was one. */
export function pressed(e) {
  if (pausing || e.defaultPrevented) return false;
  const key = keyOf(e), b = key && allBound(prefs.keys).find((x) => x.key === key);
  if (!b || !canDo(b.id)) return false;
  e.preventDefault();
  if (!e.repeat || ['up', 'down', 'louder', 'softer', 'miclouder', 'micsofter'].includes(b.id)) act(b.id, { far: false });
  return true;
}
let asked = '';
export let refused = []; // actions whose keys another program holds
/** The keys that should also work while another program is in front. Only these are registered with the system, so the app never sees what else is typed. */
export async function tellKeys() {
  if (!desktop?.shortcuts) return;
  const list = pausing ? [] : allBound(prefs.keys).filter((b) => b.everywhere).map(({ id, key }) => ({ id, keys: accelerator(key) })), text = JSON.stringify(list);
  if (text === asked) return;
  asked = text;
  refused = (await desktop.shortcuts(list)) ?? [];
  set({});
}

/* ---------- what the desktop app shows ---------- */

let told = '';
/** Tells the icon beside the clock what is on. */
export function tellState() {
  if (!desktop?.status) return;
  const now = { mute: call.mute, deaf: call.deaf, call: inCall(), name: inCall() ? findChannel(call.channelId)?.name ?? '' : '' }, text = JSON.stringify(now);
  tellKeys();
  if (text !== told) { told = text; desktop.status(now); }
}
