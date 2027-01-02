// Every sound the app makes. They are drawn from scratch here rather than recorded. Each can be turned off or
// replaced with a person's own file, which stays on their device.
import { tr } from './i18n.js';
import { attempt, emit, inVoice, on, prefs, setPrefs, state, toast } from './store.js';
import { talking } from './mic.js';
import { call } from './voice.js';

let ctx;
const ready = async () => {
  ctx ??= new AudioContext();
  if (ctx.setSinkId && ctx.sinkId !== prefs.speaker) await ctx.setSinkId(prefs.speaker).catch(() => {}); // the same speaker as calls
  if (ctx.state === 'suspended') await ctx.resume();
  return ctx;
};

/* ---------- a cartoon snail's voice ---------- */

const noise = (c, seconds) => {
  const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * seconds), c.sampleRate), data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return Object.assign(c.createBufferSource(), { buffer });
};
const param = (p, t, points) => { p.setValueAtTime(points[0][1], t); for (const [dt, v] of points.slice(1)) p.linearRampToValueAtTime(v, t + dt); };
/** A buzz shaped by resonances, which is how a mouth makes a vowel. */
function vowel(c, out, t, { length, pitch, formants, level }) {
  const voice = c.createOscillator(), wobble = c.createOscillator(), depth = c.createGain(), envelope = c.createGain();
  voice.type = 'sawtooth';
  param(voice.frequency, t, pitch);
  wobble.frequency.value = 27;
  depth.gain.value = 9;
  wobble.connect(depth).connect(voice.frequency);
  param(envelope.gain, t, level);
  for (const [frequency, Q, amount] of formants) {
    const filter = Object.assign(c.createBiquadFilter(), { type: 'bandpass' }), gain = c.createGain();
    filter.frequency.value = frequency; filter.Q.value = Q; gain.gain.value = amount;
    voice.connect(filter).connect(gain).connect(envelope);
  }
  envelope.connect(out);
  for (const o of [voice, wobble]) { o.start(t); o.stop(t + length); }
}
function burst(c, out, t, { length, frequency, Q = 1, level }) {
  const source = noise(c, length), filter = Object.assign(c.createBiquadFilter(), { type: 'bandpass' }), gain = c.createGain();
  filter.frequency.value = frequency; filter.Q.value = Q;
  param(gain.gain, t, [[0, level], [length, 0]]);
  source.connect(filter).connect(gain).connect(out);
  source.start(t);
}
const OO = [[340, 5, 1.5], [900, 7, 0.7], [2300, 9, 0.15]], AH = [[780, 5, 1.3], [1250, 6, 0.9], [2600, 9, 0.2]];
export const RING_LENGTH = 2.9;
/** “Puru puru puru”, then a breath. The r is a quick tap that nearly closes the sound. */
export function puru(c, out, t) {
  for (let i = 0; i < 3; i++) {
    const at = t + i * 0.52;
    burst(c, out, at, { length: 0.025, frequency: 700, level: 0.5 });
    vowel(c, out, at + 0.015, {
      length: 0.42, formants: OO, pitch: [[0, 330], [0.12, 372], [0.2, 350], [0.4, 300]],
      level: [[0, 0], [0.02, 0.5], [0.14, 0.45], [0.165, 0.04], [0.19, 0.04], [0.215, 0.5], [0.33, 0.35], [0.41, 0]],
    });
  }
}
/** “Gatcha”: the receiver comes off the shell. */
export function gatcha(c, out, t) {
  burst(c, out, t, { length: 0.03, frequency: 1500, level: 0.9 });
  vowel(c, out, t + 0.01, { length: 0.13, formants: AH, pitch: [[0, 260], [0.12, 230]], level: [[0, 0], [0.015, 0.5], [0.08, 0.35], [0.12, 0]] });
  burst(c, out, t + 0.19, { length: 0.07, frequency: 3600, Q: 0.8, level: 0.7 });
  vowel(c, out, t + 0.23, { length: 0.22, formants: AH, pitch: [[0, 290], [0.2, 215]], level: [[0, 0], [0.02, 0.5], [0.1, 0.35], [0.21, 0]] });
  burst(c, out, t + 0.46, { length: 0.04, frequency: 420, level: 0.9 });
}

/* ---------- short tones ---------- */

/** Plays notes of [start, frequency, length]. Rising ones mean that something begins, falling ones that it ends. */
const tones = (notes, { type = 'sine', level = 0.1 } = {}) => (c, out, t) => {
  for (const [at, frequency, length] of notes) {
    const osc = Object.assign(c.createOscillator(), { type }), gain = c.createGain(), from = t + at;
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(level, from + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + length);
    osc.connect(gain).connect(out);
    osc.start(from); osc.stop(from + length + 0.02);
  }
};
const soft = { type: 'triangle', level: 0.13 }, small = { type: 'triangle', level: 0.09 };

/* ---------- the list of sounds ---------- */

/** Everything that has a sound, grouped as the settings show it: [kind, label, what it sounds like, how it is made]. */
export const SOUNDS = {
  Calls: [
    ['ring', 'Ringing', 'Puru puru puru', puru],
    ['answer', 'Answering', 'Gatcha', gatcha],
    ['join', 'Someone joins your call', 'Also when you join', tones([[0, 523, 0.16], [0.1, 784, 0.3]], soft)],
    ['leave', 'Someone leaves your call', 'Two falling notes', tones([[0, 659, 0.16], [0.1, 440, 0.3]], soft)],
    ['moved', 'Someone moves you to another channel', 'Up, down and up', tones([[0, 523, 0.13], [0.1, 392, 0.13], [0.2, 659, 0.32]], soft)],
    ['disconnect', 'You leave or lose the call', 'Three falling notes', tones([[0, 587, 0.14], [0.1, 440, 0.14], [0.2, 294, 0.34]], soft)],
  ],
  'Your microphone and sound': [
    ['mute', 'Mute', 'A short low note', tones([[0, 440, 0.08], [0.06, 330, 0.14]], small)],
    ['unmute', 'Unmute', 'A short high note', tones([[0, 330, 0.08], [0.06, 440, 0.14]], small)],
    ['deafen', 'Deafen', 'Low and falling', tones([[0, 392, 0.09], [0.07, 294, 0.09], [0.14, 196, 0.2]], soft)],
    ['undeafen', 'Undeafen', 'Low and rising', tones([[0, 196, 0.09], [0.07, 294, 0.09], [0.14, 392, 0.2]], soft)],
    ['talk', 'Push to talk, key pressed', 'A high tick', tones([[0, 988, 0.06]], small)],
    ['untalk', 'Push to talk, key let go', 'A lower tick', tones([[0, 659, 0.06]], small)],
  ],
  Streams: [
    ['stream', 'A stream starts', 'Four rising notes', tones([[0, 523, 0.14], [0.08, 659, 0.14], [0.16, 784, 0.14], [0.24, 1047, 0.36]])],
    ['unstream', 'A stream ends', 'Three falling notes', tones([[0, 1047, 0.14], [0.08, 784, 0.14], [0.16, 523, 0.32]])],
    ['unwatch', 'Someone stops watching your stream', 'One falling step', tones([[0, 1175, 0.08], [0.07, 880, 0.18]], small)],
    ['watch', 'Someone watches your stream again', 'One rising step', tones([[0, 880, 0.08], [0.07, 1175, 0.18]], small)],
  ],
  Messages: [['message', 'Mentions and direct messages', 'Two bright notes', tones([[0, 660, 0.22], [0.13, 880, 0.22]], { level: 0.09 })]],
};
const BUILT_IN = Object.fromEntries(Object.values(SOUNDS).flat().map(([kind, , , make]) => [kind, make]));
/** Own files for everything but calling are cut here, because nobody wants a whole song when someone joins. */
export const LONGEST = 5;

/* ---------- a person's own files ---------- */

const store = (mode, fn) => new Promise((resolve, reject) => {
  const open = indexedDB.open('sounds', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('files');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const r = fn(open.result.transaction('files', mode).objectStore('files'));
    r.onsuccess = () => { open.result.close(); resolve(r.result); };
    r.onerror = () => { open.result.close(); reject(r.error); };
  };
});
const decoded = new Map();
async function own(kind) {
  if (!prefs.ownSounds[kind]) return null;
  if (!decoded.has(kind)) {
    const file = await store('readonly', (s) => s.get(kind)).catch(() => null);
    decoded.set(kind, file ? await (await ready()).decodeAudioData(await file.arrayBuffer()).catch(() => null) : null);
  }
  return decoded.get(kind);
}
export async function setOwn(kind, file) {
  if (file) {
    if (file.size > 10 * 1048576) return toast(tr('Choose a sound file under 10 MB.'), true);
    try { await (await ready()).decodeAudioData(await file.arrayBuffer()); } catch { return toast(tr("This device can't play that file. Try an MP3, OGG or WAV file."), true); }
    await store('readwrite', (s) => s.put(file, kind));
  } else await store('readwrite', (s) => s.delete(kind));
  decoded.delete(kind);
  setPrefs({ ownSounds: { ...prefs.ownSounds, [kind]: file ? file.name : null } });
}

/* ---------- playing ---------- */

/** Plays a sound and returns a function that stops it. */
function play(kind, { loop = false } = {}) {
  let stopped = false, out, timer;
  attempt((async () => {
    const c = await ready(), buffer = await own(kind);
    if (stopped) return;
    out = c.createGain();
    out.gain.value = buffer ? 0.6 : ['ring', 'answer'].includes(kind) ? 0.9 : 1;
    out.connect(c.destination);
    if (buffer) {
      const source = Object.assign(c.createBufferSource(), { buffer, loop });
      source.connect(out);
      return ['ring', 'answer'].includes(kind) ? source.start() : source.start(0, 0, LONGEST);
    }
    BUILT_IN[kind](c, out, c.currentTime + 0.02);
    if (loop) timer = setInterval(() => BUILT_IN[kind](c, out, c.currentTime + 0.02), RING_LENGTH * 1000);
  })());
  return () => { stopped = true; clearInterval(timer); out?.disconnect(); };
}
let preview = null;
export function tryOut(kind) {
  preview?.();
  preview = play(kind);
  const mine = preview;
  setTimeout(mine, 8000);
}
const wanted = (kind) => prefs.sounds && !prefs.silent.includes(kind);
/** Plays a sound for something that happened, unless the person turned it off. */
export function sound(kind) {
  if (!wanted(kind)) return;
  play(kind);
  emit('sound', kind); // for the tests, which can't hear it
}
export const setWanted = (kind, yes) => setPrefs({ silent: yes ? prefs.silent.filter((k) => k !== kind) : [...prefs.silent, kind] });

let stopRing = null;
/** Rings for the person being called, and for the caller until someone answers. */
export function ringing() {
  const should = wanted('ring') && !!(state.ring || call.dialing);
  if (should && !stopRing) stopRing = play('ring', { loop: true });
  else if (!should && stopRing) { stopRing(); stopRing = null; }
}
let answered = false;
on('call.answered', () => { answered = true; ringing(); sound('answer'); });

let moved = false;
on('call.moved', () => { moved = true; listenToCall(); });

/* ---------- what happens in a call ---------- */

const look = () => ({
  id: call.channelId, mute: call.mute, deaf: call.deaf, talk: talking() && !call.mute,
  // Who is there, and which stream each of them shows. The person's own is known first by the app itself.
  people: new Map(call.channelId ? [...inVoice(call.channelId).filter((v) => v.userId !== state.me.id).map((v) => [v.userId, v.screen]), ['me', call.screen?.id]] : []),
});
/** The sounds for what changed from one moment to the next. */
export function changes(old, now) {
  const heard = new Set();
  if (old.id !== now.id) return heard.add(now.id ? 'join' : 'disconnect'); // whoever was there already makes no sound
  if (old.deaf !== now.deaf) heard.add(now.deaf ? 'deafen' : 'undeafen'); // this changes the microphone too, but is one step
  else if (old.mute !== now.mute) heard.add(now.mute ? 'mute' : 'unmute');
  if (!now.id) return heard;
  if (old.talk !== now.talk && old.mute === now.mute) heard.add(now.talk ? 'talk' : 'untalk');
  for (const [who, stream] of now.people) {
    if (!old.people.has(who)) heard.add('join');
    else if (!old.people.get(who) !== !stream) heard.add(stream ? 'stream' : 'unstream');
  }
  for (const who of old.people.keys()) if (!now.people.has(who)) heard.add('leave');
  return heard;
}
let last = look();
/** Compares the call with how it was, and plays what is new. Runs with every change, so nothing has to announce itself. */
export function listenToCall() {
  if (call.joining) return; // between two channels, which is one step for the person
  const now = look(), heard = changes(last, now);
  last = now;
  // Calling and answering have sounds of their own.
  if (answered || call.dialing) heard.delete('join');
  answered = false;
  if (moved) { heard.delete('join'); heard.add('moved'); moved = false; }
  heard.forEach(sound);
}
on('voice.state', listenToCall);
on('stream.watched', (yes) => sound(yes ? 'watch' : 'unwatch'));
