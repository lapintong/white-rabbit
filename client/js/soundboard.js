// The soundboard. A sound goes into the call as a stream of its own, encrypted like the voice, so it also works while muted.
import { tr } from './i18n.js';
import { api, attempt, on, prefs, setPrefs, state, toast, update, uploadSound } from './store.js';
import { Dialog, Field, Form, Icon, IconButton, closeModal, confirm, html, openModal, percent, pickFile, useEffect, useRef, useState } from './ui.js';
import { Trim, cut, isWhole, wholeOrShort } from './trim.js';
import { announceSound, applyOutput, audioContext, boardReady, call, openBoard, soundVolume } from './voice.js';
import { pickEmoji } from './chat.js';
import { deck } from './deck.js';
import { DeckSounds } from './deckpage.js';

const starter = (id, emoji, name) => ({ id, emoji, name, url: `/sounds/${id}.mp3` });
/** What every soundboard starts with. Where they come from is in vendor/LICENSES.txt. */
export const STARTERS = [
  starter('airhorn', '📢', 'Air horn'), starter('boom', '💥', 'Deep boom'), starter('badumtss', '🥁', 'Ba dum tss'), starter('trombone', '🎺', 'Sad trombone'),
  starter('crickets', '🦗', 'Crickets'), starter('applause', '👏', 'Applause'), starter('laughter', '😂', 'Laughter'), starter('drumroll', '🪘', 'Drum roll'),
  starter('wrong', '❌', 'Wrong'), starter('correct', '✅', 'Correct'), starter('scratch', '💿', 'Record scratch'), starter('quack', '🦆', 'Quack'),
];
const MAX = 2 * 1048576;
const MAX_SOURCE = 10 * 1048576; // a longer file to cut a part from. Opened sounds take a lot of memory

/* ---------- the server's sounds ---------- */

let added = null; // null until loaded
/** Servers before version 0.5.0 have no place for sounds. The starters work there too. */
const canAdd = () => state.info?.api >= 2;
async function load() {
  if (!canAdd()) return;
  const list = await attempt(api('GET', '/sounds'));
  if (list) {
    added = list;
    // Volumes of sounds that are gone aren't needed any more.
    const there = new Set([...STARTERS, ...added].map((s) => s.id)), kept = Object.entries(prefs.soundVolumes).filter(([id]) => there.has(id));
    if (kept.length < Object.keys(prefs.soundVolumes).length) setPrefs({ soundVolumes: Object.fromEntries(kept) });
  }
  update();
}
on('sounds', () => { if (added) return load(); });
on('offline', () => { added = null; });

/* ---------- playing ---------- */

const decoded = new Map();
/** `from` is an address, or a file that was just chosen. */
function samples(from) {
  if (!decoded.has(from)) {
    const job = (async () => {
      const res = from instanceof Blob ? from : await fetch(from);
      if (res.ok === false) throw new Error(tr("This sound can't be loaded right now."));
      return audioContext().decodeAudioData(await res.arrayBuffer()).catch(() => { throw new Error(tr("This device can't play that sound.")); });
    })();
    job.catch(() => decoded.delete(from));
    decoded.set(from, job);
    if (decoded.size > 40) decoded.delete(decoded.keys().next().value); // opened sounds are large
  }
  return decoded.get(from);
}
/** Turns loud files down, so that nobody's ears hurt. Quiet ones stay as they are. */
function loudness(buffer, from = 0, to = buffer.duration) {
  const data = buffer.getChannelData(0).subarray(Math.floor(from * buffer.sampleRate), Math.ceil(to * buffer.sampleRate)), part = Math.ceil(buffer.sampleRate / 20);
  let top = 0;
  for (let at = 0; at < data.length; at += part) {
    let sum = 0;
    const end = Math.min(data.length, at + part);
    for (let i = at; i < end; i++) sum += data[i] * data[i];
    top = Math.max(top, Math.sqrt(sum / (end - at)));
  }
  return Math.min(1, 0.3 / (top || 1));
}

let now = null, speaker = null;
/** What this person hears of their own sounds. */
function ownSpeaker(c) {
  if (speaker?.out.context !== c) {
    speaker = { out: c.createMediaStreamDestination(), el: new Audio() };
    speaker.el.srcObject = speaker.out.stream;
  }
  speaker.el.volume = prefs.board * Math.min(1, prefs.output);
  if (speaker.el.setSinkId && (speaker.el.sinkId || '') !== prefs.speaker) speaker.el.setSinkId(prefs.speaker).catch(() => {});
  speaker.el.play().catch(() => {});
  return speaker.out;
}
/** The sound that this person is playing right now. */
export const playingSound = () => now?.id ?? null;
export function stopSound() {
  const old = now;
  now = null;
  old?.source?.stop();
  update();
}
/** One sound at a time for each person. Pressing a button again stops it. With `alone`, nobody else hears it. `part` plays only from one second to another. */
export async function playSound(id, from, { alone = false, part = null } = {}) {
  if (now?.id === id) return stopSound();
  stopSound();
  const live = !!call.channelId && !alone;
  if (live && call.deaf) return toast(tr('Undeafen yourself to play sounds.'), true);
  if (live && state.voice.get(state.me.id)?.canSpeak === false) return toast(tr("You can't speak in this channel, so you can't play sounds either."), true);
  const turn = now = { id };
  update();
  try {
    const board = live ? openBoard() : null, buffer = await samples(from), c = audioContext();
    if (board) await boardReady();
    if (now !== turn) return;
    const source = Object.assign(c.createBufferSource(), { buffer }), gain = c.createGain(), own = c.createGain();
    gain.gain.value = loudness(buffer, part?.from, part?.to);
    own.gain.value = soundVolume(id); // changes only what this person hears
    source.connect(gain).connect(own).connect(ownSpeaker(c));
    if (board) { announceSound(id); gain.connect(board.out); }
    source.onended = () => { gain.disconnect(); own.disconnect(); if (now === turn) { now = null; update(); } };
    Object.assign(turn, { source, own, started: Date.now() });
    if (part) source.start(0, part.from, part.to - part.from);
    else source.start();
    update();
  } catch (e) {
    if (now === turn) now = null;
    toast(e.message, true);
  }
}
on('call.left', stopSound);

/** Every sound with its name in this person's language, for shortcuts and the Stream Deck. */
export const boardSounds = () => [...STARTERS.map((s) => ({ ...s, name: tr(s.name) })), ...(added ?? []).map((s) => ({ ...s, url: `/files/${s.file}` }))];
export const loadSounds = () => (added || !state.connected ? null : load());
export async function boardSound(id) {
  if (!added) await load();
  const s = boardSounds().find((x) => x.id === id);
  if (s) return playSound(s.id, s.url);
}

/* ---------- volumes, only for this person ---------- */

export function setBoardVolume(v) {
  setPrefs({ board: v });
  applyOutput();
  if (speaker) speaker.el.volume = prefs.board * Math.min(1, prefs.output);
}
function setSoundVolume(id, v) {
  const { [id]: _, ...rest } = prefs.soundVolumes;
  setPrefs({ soundVolumes: v === 1 ? rest : { ...rest, [id]: v } });
  applyOutput();
  if (now?.id === id && now.own) now.own.gain.value = v;
}

/* ---------- the board ---------- */

function AddSound() {
  const [picked, setPicked] = useState(null), [emoji, setEmoji] = useState('🔊'), [name, setName] = useState(''), [opening, setOpening] = useState(false);
  const latest = useRef(null); // Enter in a field sends the form before the change is drawn
  latest.current = picked;
  const listening = now?.id === 'new', put = (next) => { latest.current = next; setPicked(next); };
  const choose = async () => {
    const file = await pickFile('audio/*,.mp3,.m4a,.ogg,.opus,.wav,.webm');
    if (!file) return;
    if (file.size > MAX_SOURCE) return toast(tr`${file.name} is over the 10 MB limit.`, true);
    if (now?.id === 'new') stopSound();
    setOpening(true);
    const buffer = await attempt(samples(file)); // a file that can't be played shouldn't end up on everyone's board
    setOpening(false);
    if (!buffer) return;
    if (latest.current) decoded.delete(latest.current.file);
    put({ file, buffer, part: wholeOrShort(buffer) });
    setName((old) => old || file.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 24));
  };
  useEffect(() => () => { if (now?.id === 'new') stopSound(); if (latest.current) decoded.delete(latest.current.file); }, []);
  const change = (move) => { if (now?.id === 'new') stopSound(); put({ ...latest.current, part: move(latest.current.part) }); };
  const submit = async () => {
    if (!latest.current) throw new Error(tr('Choose a sound file first.'));
    const { file, buffer, part } = latest.current, whole = isWhole(buffer, part) && file.size <= MAX;
    const { id } = await (whole ? uploadSound(file) : uploadSound(await cut(buffer, part, MAX), { made: true }));
    await api('POST', '/sounds', { file: id, name, emoji });
    await load();
    closeModal();
    toast(tr('Added for everyone on this server'));
  };
  return html`<${Dialog} title="Add a sound"><${Form} action="Add sound" onSubmit=${submit}>
    <div class="sound-file"><button type="button" class="btn quiet" disabled=${opening} onClick=${choose}>${picked ? tr('Choose another file') : tr('Choose a sound file')}</button>
      ${picked ? html`<${IconButton} icon=${listening ? 'x' : 'play'} label=${listening ? tr('Stop') : tr('Listen. Only you hear it')} onClick=${() => playSound('new', picked.file, { alone: true, part: picked.part })} /><span>${picked.file.name}</span>`
        : html`<span class="muted">${opening ? tr('Opening…') : tr('MP3, M4A, OGG, WAV or WebM, up to 10 MB')}</span>`}</div>
    ${picked && html`<${Trim} buffer=${picked.buffer} part=${picked.part} onChange=${change} playing=${listening ? now.started : null} />`}
    <div class="sound-name"><button type="button" class="sound-emoji" title="Choose an emoji" aria-label="Choose an emoji" onClick=${() => pickEmoji((e) => (e.startsWith('<') ? toast(tr('Choose one of the standard emoji.'), true) : setEmoji(e)))}>${emoji}</button>
      <${Field} label="Name" required maxlength="24" value=${name} onInput=${(e) => setName(e.target.value)} autocomplete="off" /></div>
    <p class="muted">Everyone on this server can play it. Only the part you choose is uploaded, up to 2 MB. Sounds are stored without end-to-end encryption, so whoever runs the server can listen to them too.</p><//><//>`;
}
export function Soundboard() {
  useEffect(() => { openBoard(); }, [call.channelId]); // so that the first sound doesn't have to wait
  useEffect(() => { if (state.connected && !added) load(); }, [state.connected, state.info]);
  const [q, setQ] = useState(''), wanted = q.trim().toLowerCase(), hits = (list) => list.filter((s) => s.name.toLowerCase().includes(wanted));
  const own = hits(added ?? []), starters = hits(STARTERS.map((s) => ({ ...s, name: tr(s.name) }))), remove = (s) => confirm({ title: tr`Delete ${s.name}?`, text: tr('It disappears for everyone on this server.'), action: tr('Delete'), onYes: () => attempt(api('DELETE', `/sounds/${s.id}`)) });
  const button = (s, url) => html`<div class="sound" key=${s.id}><button type="button" class=${now?.id === s.id ? 'on' : ''} aria-pressed=${now?.id === s.id} title=${s.by ? tr`${s.name}, added by @${s.by}` : s.name} onClick=${() => playSound(s.id, url)}><span aria-hidden="true">${s.emoji}</span><b>${s.name}</b></button>
    ${(s.mine || s.by) && html`<${IconButton} icon="x" size=${14} label=${tr`Delete ${s.name}`} onClick=${() => remove(s)} />`}
    <label class="sound-volume" title="Volume, only for you"><input type="range" min="0" max="2" step="0.05" value=${soundVolume(s.id)} aria-label=${tr`Volume of ${s.name}, only for you`} aria-valuetext=${percent(soundVolume(s.id))} onInput=${(e) => setSoundVolume(s.id, Number(e.target.value))} /><output>${percent(soundVolume(s.id))}</output></label></div>`;
  return html`<${Dialog} title="Soundboard" wide>
    <p>${call.channelId ? tr('Everyone in the call hears what you play. Press again to stop.') : tr("You aren't in a call, so only you hear this.")}</p>
    <label class="field board-volume"><span>Volume of all sounds, only for you<b class="value">${percent(prefs.board)}</b></span><input type="range" min="0" max="1" step="0.05" value=${prefs.board} aria-valuetext=${percent(prefs.board)} onInput=${(e) => setBoardVolume(Number(e.target.value))} /><small>The slider under a sound changes only that one. Nobody else notices.</small></label>
    ${deck.found && html`<button type="button" class="btn quiet to-deck" onClick=${() => openModal(DeckSounds)}>Send to Stream Deck</button>`}
    ${(added?.length ?? 0) > 12 && html`<input type="search" placeholder="Search sounds" aria-label="Search sounds" value=${q} onInput=${(e) => setQ(e.target.value)} />`}
    <div class="board">${starters.map((s) => button(s, s.url))}</div>
    ${canAdd() ? html`<h3>Added by people here</h3>
      <div class="board">${own.map((s) => button(s, `/files/${s.file}`))}<div class="sound"><button type="button" class="add" onClick=${() => openModal(AddSound)}><${Icon} name="plus" size=${22} /><b>Add a sound</b></button></div></div>`
      : html`<p class="muted">To add sounds of your own, this server needs version 0.5.0 or newer.</p>`}<//>`;
}
export const openSoundboard = () => openModal(Soundboard);
