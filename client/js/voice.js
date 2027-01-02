// Calls. Every participant connects straight to every other one, and the server only passes on the setup messages.
import { heard, tr } from './i18n.js';
import { openSignal, sealSignal } from './crypto.js';
import { audioContext, openMic, recordMic } from './mic.js';
import { SCALES, adjust, screenBitrate, steady } from './steady.js';
import { P } from './perms.js';
import { notify } from './ui.js';
import { desktop, emit, findChannel, getToken, go, nameIn, on, prefs, sendLive, server, set, setPrefs, state, toast, update } from './store.js';

const LIMIT = 8; // each person uploads once per listener, so larger calls strain home connections
export const call = {
  channelId: null, joining: false, mute: false, deaf: false, cam: null, screen: null, speaking: new Set(), problem: null,
  dialing: false, live: null, starting: false, // calling someone who hasn't answered, and how the screen stream is doing
};
let webcam = null; // from webcam.js. call.cam is its stream
let input = null, mic = null, testing = null, board = null; // input: the open microphone, mic: what others hear of it, board: what the soundboard sends, once it was opened in this call
/** Soundboard streams have a light of their own beside the person's voice. */
export const boardOf = (userId) => `${userId}|board`;
export { audioContext, screenBitrate };
const peers = new Map(); // userId -> { pc, streams, element, polite, making, ignoring, queue }

/* ---------- speaking lights ---------- */

const meters = new Map();
function meter(userId, stream) {
  meters.get(userId)?.source.disconnect();
  if (!stream.getAudioTracks().length) return;
  const audio = audioContext(), source = audio.createMediaStreamSource(stream), analyser = audio.createAnalyser();
  analyser.fftSize = 4096;
  source.connect(analyser);
  meters.set(userId, { source, analyser, data: new Float32Array(4096), until: 0 });
}
setInterval(() => {
  if (!call.channelId) return;
  let changed = false;
  for (const [id, m] of meters) {
    m.analyser.getFloatTimeDomainData(m.data);
    const level = Math.sqrt(m.data.reduce((a, x) => a + x * x, 0) / m.data.length);
    const silent = id === state.me?.id ? call.mute : state.voice.get(id)?.mute || state.voice.get(id)?.canSpeak === false;
    if (level > 0.012 && !silent) m.until = Date.now() + 300;
    const on = m.until > Date.now();
    if (on && id === state.me?.id) spoke = Date.now();
    if (on !== call.speaking.has(id)) { on ? call.speaking.add(id) : call.speaking.delete(id); changed = true; }
  }
  if (changed) { lamp(); update(); }
}, 100);
/** The icon of the desktop app beside the clock turns green while the others can hear this person's own voice. */
let lit = false;
function lamp() {
  const on = call.speaking.has(state.me?.id) && maySpeak();
  if (on !== lit) { lit = on; desktop?.speaking?.(on); }
}

/* ---------- away ---------- */

// Each app measures the silence of its own person and moves them by itself, so the server doesn't learn when someone speaks.
let spoke = 0;
const watches = () => !!call.screen || findChannel(state.channelId)?.type === 'watch' || [...state.voice.values()].some((v) => v.channelId === call.channelId && v.userId !== state.me.id && v.screen && isWatching(v.userId));
setInterval(() => {
  const c = call.channelId && !call.joining && findChannel(call.channelId), g = c?.guildId && state.guilds.get(c.guildId), away = g?.afk && findChannel(g.afk.channelId);
  if (!away || away.id === c.id || watches()) spoke = Date.now(); // the time starts again after a stream
  else if (Date.now() - spoke >= g.afk.minutes * 60_000 && away.perms & P.CONNECT) {
    spoke = Date.now();
    if (state.channelId === c.id) go(g.id, away.id);
    join(away.id);
    const text = tr`You were moved to ${away.name}, because you haven't spoken for ${g.afk.minutes} min.`;
    toast(text);
    notify(away.name, text, 'afk', () => go(g.id, away.id));
  }
}, 2000);

/* ---------- joining and leaving ---------- */

const mediaProblem = (e, what) =>
  !window.isSecureContext ? tr`Your browser only allows the ${what} on https:// or localhost.`
    : e.name === 'NotAllowedError' ? tr`Your browser is blocking the ${what}. Allow it in the site settings.`
      : e.name === 'NotFoundError' ? tr`No ${what} was found.` : tr`The ${what} couldn't start: ${e.message}`;

export async function join(channelId, { video = false } = {}) {
  if (call.channelId === channelId || call.joining) return;
  const answering = state.ring?.channelId === channelId;
  const there = [...state.voice.values()].filter((v) => v.channelId === channelId).length;
  if (there >= LIMIT) toast(tr`This call has ${there} people. Calls work best with up to ${LIMIT}.`);
  leave();
  Object.assign(call, { joining: true, problem: null });
  update();
  try {
    input = await openMic();
    mic = input.stream;
  } catch (e) {
    input = mic = null;
    call.problem = mediaProblem(navigator.mediaDevices ? e : {}, tr('microphone'));
    toast(tr`${call.problem} You can still listen.`, true);
  }
  call.joining = false;
  call.channelId = channelId;
  spoke = Date.now();
  call.mute ||= !mic;
  applyMute();
  if (mic) meter(state.me.id, mic);
  call.dialing = !!findChannel(channelId)?.recipients && !there;
  if (call.dialing) setTimeout(() => { if (call.channelId === channelId && call.dialing) { call.dialing = false; update(); } }, 60_000);
  state.ring = null;
  sendLive('voice.join', { channelId, video, mute: call.mute, deaf: call.deaf, movable: true });
  if (answering) emit('call.answered');
  update();
  if (video) emit('call.video');
}
export function leave() {
  if (!call.channelId) return;
  sendLive('voice.leave');
  cleanup();
}
function cleanup() {
  for (const id of [...peers.keys()]) drop(id);
  entered = false;
  input?.close();
  webcam?.stop();
  webcam = null;
  call.screen?.getTracks().forEach((t) => t.stop());
  for (const m of meters.values()) m.source.disconnect();
  meters.clear();
  input = mic = null;
  board?.stream.getTracks().forEach((t) => t.stop());
  board = null;
  emit('call.left');
  if (call.problem) call.mute = false; // it was only muted for lack of a microphone
  Object.assign(call, { channelId: null, cam: null, screen: null, problem: null, dialing: false, live: null });
  call.speaking.clear();
  lamp();
  left.clear();
  update();
}

/* ---------- own controls ---------- */

/** Whether a moderator lets this person speak here. */
export const maySpeak = () => state.voice.get(state.me?.id)?.canSpeak !== false;
const applyMute = () => input?.mute(call.mute || !!testing || !maySpeak()); // nobody hears a microphone test
function announce() {
  applyMute();
  if (call.channelId) sendLive('voice.update', { mute: call.mute, deaf: call.deaf, cam: call.cam?.id, screen: call.screen?.id });
  applyOutput();
  update();
}
export function toggleMute() {
  if (call.channelId && !mic) return toast(call.problem ?? tr('No microphone.'), true);
  call.mute = !call.mute;
  if (call.deaf) call.mutedBefore = call.mute; // the microphone can be open while the sound stays off
  announce();
}
/** Switching the sound off closes the microphone too. Both come back together. */
export function toggleDeaf() {
  if (state.quiet && call.deaf) return desktop.quiet(false); // it was switched off for the whole app, and comes back for all of it
  if (!call.deaf) call.mutedBefore = call.mute;
  call.deaf = !call.deaf;
  call.mute = call.deaf || call.mutedBefore;
  announce();
}
/** The sound of the whole desktop app was switched off or on: every server, Watch2Gether, ringing and notifications. */
export function takeQuiet(on) {
  state.quiet = false;
  if (call.deaf !== on) toggleDeaf();
  set({ quiet: on });
}
async function toggleVideo(kind, open) {
  if (call[kind]) {
    const stream = call[kind];
    call[kind] = null;
    if (kind === 'screen') call.live = null;
    for (const p of peers.values()) {
      for (const s of p.pc.getSenders()) if (stream.getTracks().includes(p.paused.get(s) ?? s.track)) { p.pc.removeTrack(s); p.paused.delete(s); }
    }
    stream.getTracks().forEach((t) => t.stop());
    if (kind === 'cam') { webcam.stop(); webcam = null; }
    return announce();
  }
  try {
    const stream = await open();
    if (!call.channelId) return stream.getTracks().forEach((t) => t.stop());
    call[kind] = stream;
    // Keep text sharp or movement smooth, whichever matters more.
    if (kind === 'screen') stream.getVideoTracks()[0].contentHint = shared.style;
    if (kind === 'screen') stream.getVideoTracks()[0].addEventListener('ended', () => call[kind] === stream && toggleVideo(kind));
    announce(); // peers learn what the stream is before it arrives
    for (const p of peers.values()) stream.getTracks().forEach((t) => p.pc.addTrack(t, stream));
    return true;
  } catch (e) {
    if (kind === 'screen' && e.name === 'NotAllowedError') return; // the person closed the picker
    toast(e.constructor === Error ? e.message : mediaProblem(navigator.mediaDevices ? e : {}, kind === 'cam' ? tr('camera') : tr('screen share')), true);
  }
}
/** `open` resolves to a camera from webcam.js. Resolves to true once it is on, or undefined when it isn't. */
export async function toggleCam(open) {
  if (call.cam) return toggleVideo('cam');
  if (call.starting) return;
  const { channelId } = call;
  call.starting = true;
  update();
  try {
    return await toggleVideo('cam', async () => {
      const cam = await open();
      if (call.channelId !== channelId || !state.config.camera) { cam.stop(); throw new Error(tr('The camera stays off, because the call ended or cameras were turned off.')); }
      webcam = cam;
      cam.onEnd = () => webcam === cam && toggleCam();
      cam.onProblem = (e) => { if (webcam === cam) { toggleCam(); toast(e.message, true); } };
      cam.onTrack = (track, old) => { for (const p of peers.values()) for (const s of p.pc.getSenders()) if (s.track === old) s.replaceTrack(track).then(() => tune(p)).catch((e) => console.warn('camera change', e)); };
      return cam.stream;
    });
  } finally { call.starting = false; update(); }
}
/** Another camera, quality or background in the middle of a call. If it can't be shown, the camera goes off. */
export async function changeCam(wanted) {
  const cam = webcam;
  try { await cam?.change(wanted); } catch (e) { if (webcam === cam) toggleCam(); throw e; }
  await Promise.all([...peers.values()].map(tune));
}

/* ---------- streaming the screen ---------- */

const MAX = { width: 3840, height: 2160, fps: 240 }; // 4K, at whatever rate the screen and browser reach
let shared = prefs.share;
/** How the screen is being streamed. */
export const current = () => shared;
const allowedCodec = (type) => state.config.codecs.includes(type.slice(6).toUpperCase());
const screenRules = ({ height, fps }) => ({ width: { max: Math.round(height * 16 / 9) }, height: { max: height }, frameRate: { ideal: fps || MAX.fps, max: fps || MAX.fps } });
/** Whether this device has a video chip that can encode at this quality. Undefined when the browser won't say. */
export async function canEncode({ height, fps }) {
  if (!navigator.mediaCapabilities) return undefined;
  return (await findHardware({ height, fps: fps || 60 })).some(allowedCodec);
}
/** Resolves to true once the stream runs, or undefined when the person changed their mind. */
export async function shareScreen(options) {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error(tr("This browser can't share a screen. Phones don't allow it. Use a computer."));
  shared = options;
  const audio = options.sound && { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2, restrictOwnAudio: true };
  const started = await toggleVideo('screen', () => navigator.mediaDevices.getDisplayMedia({ video: screenRules(options), audio, systemAudio: options.sound ? 'include' : 'exclude' }));
  if (!started) return;
  if (options.mic && !mic) await restartMic();
  // Without the microphone it stays off after the stream too, so nobody is heard when they don't expect it.
  call.mute = !options.mic || !mic;
  if (call.deaf) call.mutedBefore = call.mute;
  announce();
  for (const [id, p] of peers) offerDirect(p, id);
  return true;
}
export const stopScreen = () => call.screen && toggleVideo('screen');
export async function changeScreen(options) {
  const before = shared.direct;
  shared = options;
  if (hidden && call.screen && !!options.direct !== !!before) for (const [id, p] of peers) options.direct ? offerDirect(p, id) : signal(id, { direct: 'end' });
  const track = call.screen?.getVideoTracks()[0];
  if (!track) return;
  await track.applyConstraints(screenRules(options));
  track.contentHint = options.style;
  await Promise.all([...peers.values()].map(tune));
}
/**
 * A connection that was slow for a moment leaves the stream small long after it recovered, because browsers sharpen it in slow steps.
 * Asking for the full size once there is room for it skips them.
 */
async function sharpen(track) {
  const { width, height, frameRate } = track.getSettings();
  await Promise.all([...peers.values()].map(async (p) => {
    if (p.steadyFor === track && p.steady.at) return; // it is small on purpose, to stay smooth
    const sender = p.pc.getSenders().find((s) => s.track === track), stats = sender && [...(await p.pc.getStats()).values()];
    const small = stats?.some((s) => s.type === 'outbound-rtp' && s.kind === 'video' && s.qualityLimitationReason === 'bandwidth' && s.frameWidth < width && stats.some((m) => m.id === s.mediaSourceId && m.trackIdentifier === track.id));
    const room = stats?.find((s) => s.type === 'candidate-pair' && s.nominated && s.availableOutgoingBitrate)?.availableOutgoingBitrate ?? 0;
    if (!small || room < Math.max(1e6, width * height * Math.min(60, frameRate) * 0.08)) return;
    const params = sender.getParameters();
    params.degradationPreference = 'maintain-resolution';
    await sender.setParameters(params).catch(() => {});
    await new Promise((r) => setTimeout(r, 1000));
    if (sender.track === track) await tune(p);
  }));
}
// Shows what is really being sent, and says so once if this device or its connection can't keep up.
let strained = 0;
setInterval(async () => {
  const track = call.screen?.getVideoTracks()[0];
  if (!track) return;
  for (const p of [...peers.values()]) {
    const sender = p.pc.getSenders().find((s) => s.track === track);
    if (!sender) continue;
    const stats = [...(await sender.getStats()).values()], sent = stats.find((s) => s.type === 'outbound-rtp'), source = stats.find((s) => s.type === 'media-source');
    if (!sent?.framesPerSecond && !sent?.framesSent) continue; // it hasn't begun
    if (p.steadyFor !== track) { p.steadyFor = track; p.steady = steady(); }
    if (shared.style === 'motion' && adjust(p.steady, { source: Math.min(source?.framesPerSecond ?? 0, shared.fps || MAX.fps), fps: sent.framesPerSecond, height: source?.height ?? shared.height, sent: sent.frameHeight, limited: sent.qualityLimitationReason })) await tune(p);
  }
}, 1000);
setInterval(async () => {
  const { screen } = call, track = screen?.getVideoTracks()[0];
  if (!track) { strained = 0; return; }
  const sent = (await sending()).filter((s) => s.track === track.id && s.width), slow = sent.find((s) => ['cpu', 'bandwidth'].includes(s.limited)), small = shared.style === 'detail' || [...peers.values()].some((p) => p.steadyFor === track && p.steady.at > 1);
  if (call.screen !== screen) return;
  const { width, height, frameRate } = track.getSettings();
  const chip = sent.length && sent.every((s) => s.chip !== undefined) ? sent.some((s) => s.chip) : undefined;
  call.live = sent.length ? { chip, width: Math.min(...sent.map((s) => s.width)), height: Math.min(...sent.map((s) => s.height)), fps: Math.min(...sent.map((s) => s.fps ?? 0)) } : { width, height, fps: Math.round(frameRate) };
  if (slow?.limited === 'bandwidth') sharpen(track).catch((e) => console.info('stream size kept', e.message));
  strained = slow && small ? strained + 1 : 0;
  if (strained === 4) toast(tr`${slow.limited === 'cpu' ? tr('This device') : tr('The connection')} can't keep up with this quality, so viewers get a ${shared.style === 'detail' ? tr('jerky picture') : tr('smaller picture that stays smooth')}. A lower resolution may look better. The speed test under Stream quality finds one.`, true);
  update();
}, 2500);

/** Pictures of fast scenes are larger and arrive less evenly. A short buffer evens that out, and the stream's sound waits with them. */
function buffer(p, id) {
  const tracks = streamOf(id, 'screen').getTracks();
  for (const r of p.pc.getReceivers()) if (tracks.includes(r.track) && r.jitterBufferTarget === null) r.jitterBufferTarget = BUFFER;
}
const BUFFER = 120; // milliseconds
/** How many pictures a second arrive from each stream that is being watched. */
export const watched = new Map();
setInterval(async () => {
  const before = JSON.stringify([...watched]), seen = new Map();
  for (const [id, p] of [...peers]) {
    const track = streamOf(id, 'screen')?.getVideoTracks()[0], receiver = track && p.pc.getReceivers().find((r) => r.track === track);
    if (receiver) buffer(p, id);
    if (receiver) for (const s of (await receiver.getStats()).values()) if (s.type === 'inbound-rtp') seen.set(id, Math.round(s.framesPerSecond ?? 0));
  }
  watched.clear();
  for (const [id, fps] of seen) watched.set(id, fps);
  if (JSON.stringify([...watched]) !== before) update();
}, 1000);

let switching = Promise.resolve();
/** Switch microphone, or open it with other settings, in the middle of a call or a test. */
export const restartMic = () => (switching = switching.then(reopenMic));
on('mic.reopen', () => restartMic());
async function reopenMic() {
  if (testing && testing.kind !== 'record') { const again = testing.kind === 'play' ? playTake : testMic; stopTest(); await again(); }
  if (!call.channelId) return;
  const { channelId } = call;
  let next;
  try {
    next = await openMic();
    if (call.channelId !== channelId) return next.close();
    const track = next.stream.getAudioTracks()[0];
    next.mute(call.mute || !!testing || !maySpeak());
    for (const p of peers.values()) {
      if (mic) await p.micSender.replaceTrack(track);
      else p.micSender = p.pc.addTrack(track, next.stream);
    }
    if (call.channelId !== channelId) return next.close();
    input?.close();
    input = next;
    mic = next.stream;
    call.problem = null;
    applyMute();
    meter(state.me.id, mic);
  } catch (e) {
    next?.close();
    toast(mediaProblem(navigator.mediaDevices ? e : {}, tr('microphone')), true);
  }
}

/** Plays the microphone back to its owner, just as others would hear it. */
export const testMic = () => hearSelf('live');
async function hearSelf(kind) {
  if (testing) return;
  const turn = testing = { kind, el: new Audio() };
  applyMute();
  update();
  try {
    const own = await openMic(kind === 'play' ? take.blob : undefined);
    if (testing !== turn) return own.close();
    turn.input = own;
    turn.el.srcObject = own.stream;
    applyOutput();
    await turn.el.play();
  } catch (e) {
    if (testing !== turn) return; // it was stopped before it began
    stopTest();
    toast(kind === 'play' ? tr("The recording can't be played.") : mediaProblem(navigator.mediaDevices ? e : {}, tr('microphone')), true);
  }
}
/* A recording to compare settings with. It is kept in memory only, until the voice settings are closed. */
const LONGEST = 60; // seconds
let take = null;
export const currentTake = () => take;
export const recorded = () => (testing?.since ? Math.min(LONGEST, Math.floor((performance.now() - testing.since) / 1000)) : 0);
export async function recordTake() {
  stopTest();
  take = null;
  const turn = testing = { kind: 'record', el: new Audio() }, { noise, denoise } = prefs;
  applyMute();
  update();
  try {
    const recorder = await recordMic();
    if (testing !== turn) return recorder.close();
    Object.assign(turn, { input: recorder, recorder, since: performance.now(), light: noise && !denoise, ticking: setInterval(() => (recorded() >= LONGEST ? finishTake() : update()), 250) });
    update();
  } catch (e) {
    if (testing !== turn) return;
    stopTest();
    toast(mediaProblem(navigator.mediaDevices ? e : {}, tr('microphone')), true);
  }
}
/** Ends the recording and plays it. */
export async function finishTake() {
  const turn = testing;
  if (!turn?.recorder || turn.ending) return;
  turn.ending = true;
  clearInterval(turn.ticking);
  const blob = await turn.recorder.finish();
  if (testing !== turn) return; // the settings were closed
  stopTest();
  take = { blob, light: turn.light };
  await playTake();
}
export const playTake = () => take && hearSelf('play');
export function deleteTake() { stopTest(); take = null; update(); }
export function stopTest() {
  if (!testing) return;
  const { el, input: own, ticking } = testing;
  clearInterval(ticking);
  testing = null;
  el.srcObject = null;
  own?.close();
  applyMute();
  update();
}
/** 'live', 'record' or 'play', or null. */
export const isTesting = () => testing?.kind ?? null;
/** Whether there is an open microphone whose level can be shown. */
export const listening = () => (testing ? testing.kind !== 'record' : !!mic && !call.mute);

/* ---------- leaving a stream ---------- */

const left = new Set(); // the streams this person doesn't want to watch
export const isWatching = (userId) => !left.has(state.voice.get(userId)?.screen);
/** Stops or continues watching someone's stream while staying in the call. The other side stops sending it, which saves both connections. */
export function watch(userId, on) {
  const stream = state.voice.get(userId)?.screen;
  if (!stream) return;
  on ? left.delete(stream) : left.add(stream);
  signal(userId, { watch: on, stream }); // apps before 0.6.1 go on sending, but it is neither shown nor heard
  applyOutput();
  update();
}
/** Someone stopped or continued watching this person's stream. */
async function setWatched(p, on, stream) {
  if (call.screen?.id !== stream) return;
  emit('stream.watched', on);
  const tracks = call.screen.getTracks();
  for (const s of p.pc.getSenders()) {
    const paused = p.paused.get(s);
    if (on && tracks.includes(paused)) { await s.replaceTrack(paused); p.paused.delete(s); }
    else if (!on && tracks.includes(s.track)) { p.paused.set(s, s.track); await s.replaceTrack(null); }
  }
  if (on) await tune(p);
}

/* ---------- streaming without the relay ---------- */

// A direct connection shows both people's internet addresses to each other. So the one who streams chooses it for that
// stream, every viewer is asked, and only then do both sides look for a direct way. It lasts until one of them leaves the
// call: browsers don't let go of a working direct way, and by then the two know each other's address anyway.
const offerDirect = (p, userId) => { if (hidden && call.screen && shared.direct && !p.direct) signal(userId, { direct: 'offer', stream: call.screen.id }); };
function goDirect(p) {
  p.direct = true;
  p.offer = null;
  p.pc.setConfiguration(connection(false));
}
/** Whether this person offers a direct connection that hasn't been answered yet. */
export const isOffered = (userId) => { const p = peers.get(userId); return !!p?.offer && !p.direct && p.offer === state.voice.get(userId)?.screen; };
export const isDirect = (userId) => hidden && !!peers.get(userId)?.direct;
export function answerDirect(userId, yes) {
  const p = peers.get(userId);
  if (!p || !isOffered(userId)) return;
  if (yes) { signal(userId, { direct: 'yes', stream: p.offer }); goDirect(p); }
  p.offer = null;
  update();
}
function heardDirect(p, what, stream) {
  if (what === 'offer') p.offer = hidden ? stream : null;
  else if (what === 'end') p.offer = null;
  // Only for a stream that this person did offer directly. Nobody else can ask for the address.
  else if (what === 'yes' && hidden && !p.direct && shared.direct && call.screen && call.screen.id === stream) { goDirect(p); p.pc.restartIce(); }
  update();
}

/* ---------- soundboard ---------- */

/** Prepares the stream for sounds, which stays silent until one is played. Returns null outside a call. */
export function openBoard() {
  if (!call.channelId) return null;
  if (!board) {
    const out = audioContext().createMediaStreamDestination();
    board = { out, stream: out.stream };
    for (const p of peers.values()) { p.pc.addTrack(board.stream.getAudioTracks()[0], board.stream); openNotes(p); }
    meter(boardOf(state.me.id), board.stream);
  }
  return board;
}
/** Tells the others which sound comes next, so that each can hear it at their own volume. It goes straight to them, encrypted, and not through the server's messages, which would show when someone plays a sound. */
function openNotes(p) {
  p.notes = p.pc.createDataChannel('board');
  p.notes.onopen = () => { if (board?.sound) p.notes.send(board.sound); };
}
export function announceSound(id) {
  if (!board) return;
  board.sound = id;
  for (const { notes } of peers.values()) if (notes?.readyState === 'open') notes.send(id);
}
/** How loud this person wants a sound, whoever plays it. Ids come from others, so anything unknown counts as normal. */
export const soundVolume = (id) => (typeof prefs.soundVolumes[id] === 'number' ? prefs.soundVolumes[id] : 1);
/** Waits a moment until the others are ready to hear it, so that a sound isn't cut off at the start. */
export async function boardReady() {
  const track = board?.stream.getAudioTracks()[0];
  const open = ({ pc, notes }) => pc.connectionState !== 'connected' || (notes?.readyState === 'open' && pc.getTransceivers().some((t) => t.sender.track === track && t.currentDirection?.includes('send')));
  for (let i = 0; i < 20 && board && ![...peers.values()].every(open); i++) await new Promise((r) => setTimeout(r, 100));
}

/* ---------- playback ---------- */

const speakTo = (el) => { if (el.setSinkId && (el.sinkId || '') !== prefs.speaker) el.setSinkId(prefs.speaker).catch(() => {}); };
/** People this person doesn't want to hear. It covers their voice and their sounds, not a stream, which has a button of its own.
 *  It stays on this device: neither they nor the server learn about it. */
export const isHushed = (id) => prefs.hushed.includes(id);
export function toggleHush(id) { setPrefs({ hushed: isHushed(id) ? prefs.hushed.filter((x) => x !== id) : [...prefs.hushed, id] }); applyOutput(); }
export function applyOutput() {
  for (const [id, p] of peers) {
    for (const [sid, el] of p.elements) {
      const isScreen = sid === state.voice.get(id)?.screen;
      const v = state.voice.get(id);
      el.muted = call.deaf || (isScreen ? left.has(sid) || !!v?.silenced : isHushed(id) || v?.canSpeak === false);
      // A stream has a volume of its own, apart from the voice of the person who shows it.
      setVolume(p, sid, prefs.output * (isScreen ? prefs.streams[id] ?? 1 : (prefs.volumes[id] ?? 1) * (sid === p.board ? prefs.board * soundVolume(p.sound) : 1)));
      speakTo(el);
    }
  }
  if (testing) { testing.el.volume = Math.min(1, prefs.output); speakTo(testing.el); }
}
/** Players stop at 100%, so anything louder goes through an amplifier first. It stays until the stream ends, to avoid gaps. */
function setVolume(p, sid, volume) {
  const el = p.elements.get(sid), stream = p.streams.get(sid);
  let amp = p.amps.get(sid);
  if (!amp && volume > 1 && stream) {
    const c = audioContext(), source = c.createMediaStreamSource(stream), gain = c.createGain(), out = c.createMediaStreamDestination();
    source.connect(gain).connect(out);
    amp = { source, gain, carrier: Object.assign(new Audio(), { muted: true, srcObject: stream }) }; // Chromium only delivers sound that some player uses
    amp.carrier.play().catch(() => {});
    p.amps.set(sid, amp);
    el.srcObject = out.stream;
  }
  if (amp) amp.gain.gain.value = volume;
  el.volume = amp ? 1 : volume;
}
function silence(p, sid) {
  const amp = p.amps.get(sid), el = p.elements.get(sid);
  if (amp) { amp.source.disconnect(); amp.carrier.srcObject = null; }
  if (el) el.srcObject = null;
  p.amps.delete(sid);
  p.elements.delete(sid);
}
export function streamOf(userId, kind) {
  if (userId === state.me.id) return call[kind];
  const id = state.voice.get(userId)?.[kind];
  return id && peers.get(userId)?.streams.get(id);
}

/* ---------- codecs ---------- */

// Voice is Opus, the best codec browsers have for it, at full bandwidth and with loss correction.
// Video uses the most efficient codec this device can encode in hardware. Without hardware support it takes
// the best one the processor can manage, because every listener costs another encode.
const VIDEO_CODECS = ['video/AV1', 'video/H265', 'video/VP9', 'video/H264', 'video/VP8'];
const LIMITS = { mic: 96_000, board: 128_000, screenAudio: 256_000, cam: ({ height = 720, frameRate = 30 }) => (height > 720 ? 5_000_000 : height > 480 ? 3_000_000 : 1_200_000) * (frameRate > 30 ? 1.4 : 1) };
const hardware = new Map();
function findHardware({ height, fps }) {
  const key = `${height}/${fps}`;
  if (!hardware.has(key)) hardware.set(key, Promise.all(VIDEO_CODECS.map(async (contentType) => {
    const info = await navigator.mediaCapabilities?.encodingInfo({ type: 'webrtc', video: { contentType, width: Math.round(height * 16 / 9), height, bitrate: screenBitrate({ height, fps, style: 'motion' }), framerate: fps } }).catch(() => null);
    return info?.supported && info.powerEfficient ? contentType : null;
  })).then((list) => list.filter(Boolean)));
  return hardware.get(key);
}
/** `chip` is whether to use the video chip, and `cheap` asks for the codec that is easiest on the processor. */
async function rankCodecs(quality, { chip = true, cheap = false } = {}) {
  // A chip that doesn't promise the full rate still beats the processor, which a game needs for itself.
  const found = [...new Set([...await findHardware(quality), ...await findHardware({ ...quality, fps: Math.min(30, quality.fps) })])];
  const hw = chip ? found : [], cores = navigator.hardwareConcurrency || 4, heavy = quality.height * quality.height * quality.fps > 1080 * 1080 * 30;
  const software = cheap ? ['video/VP8'] : heavy ? (cores >= 8 ? ['video/VP9', 'video/VP8'] : ['video/VP8']) : cores >= 8 && peers.size <= 2 ? ['video/AV1', 'video/VP9', 'video/VP8'] : cores >= 4 ? ['video/VP9', 'video/VP8'] : ['video/VP8'];
  const rest = [...software, ...VIDEO_CODECS];
  // Browsers offer no switch for the chip. Without it, codecs that it can't encode come first.
  return [...new Set([...hw, ...(chip ? rest : rest.filter((c) => !found.includes(c))), ...rest])].filter(allowedCodec);
}
/** Pick the codec and limits for everything being sent to one person. */
async function tune(p) {
  const orders = { cam: await rankCodecs({ height: prefs.cam.height, fps: prefs.cam.fps }), screen: await rankCodecs({ height: shared.height, fps: shared.fps || 60 }, { chip: shared.hardware !== false, cheap: p.steady?.cheap }) };
  for (const sender of p.pc.getSenders()) {
    const { track } = sender;
    if (!track) continue;
    const params = sender.getParameters(), encoding = params.encodings?.[0];
    if (!encoding) continue;
    const isScreen = !!call.screen?.getTracks().includes(track);
    if (track.kind === 'video') {
      const codecs = params.codecs ?? [];
      const best = orders[isScreen ? 'screen' : 'cam'].map((type) => codecs.find((c) => c.mimeType.toLowerCase() === type.toLowerCase())).find(Boolean);
      if (best) encoding.codec = best; // browsers that can't choose per sender ignore this
      params.degradationPreference = !isScreen ? 'balanced' : shared.style === 'detail' ? 'maintain-resolution' : 'maintain-framerate';
      if (isScreen) {
        encoding.maxFramerate = shared.fps || MAX.fps;
        encoding.scaleResolutionDownBy = shared.style === 'motion' && p.steadyFor === track ? SCALES[p.steady.at] : 1;
      }
    }
    encoding.maxBitrate = track.kind === 'video' ? (isScreen ? screenBitrate(shared) : LIMITS.cam(track.getSettings())) : isScreen ? LIMITS.screenAudio : board?.stream.getTracks().includes(track) ? LIMITS.board : LIMITS.mic;
    encoding.networkPriority = encoding.priority = track.kind === 'audio' ? 'high' : 'medium';
    await sender.setParameters(params).catch((e) => console.info('kept the default codec settings', e.message));
  }
}
/** Ask for stereo, which Opus leaves off by default, so shared music and films sound right. */
const withStereo = (d) => ({ type: d.type, sdp: d.sdp.replace(/(a=fmtp:\d+ [^\r\n]*useinbandfec=1)(?![^\r\n]*;stereo=)/g, '$1;stereo=1') });

/** What is being sent right now, for tests and troubleshooting. */
export async function sending() {
  const out = [];
  for (const p of peers.values()) {
    const stats = await p.pc.getStats();
    for (const s of stats.values()) if (s.type === 'outbound-rtp' && s.bytesSent) out.push({ kind: s.kind, codec: stats.get(s.codecId)?.mimeType, format: stats.get(s.codecId)?.sdpFmtpLine, width: s.frameWidth, height: s.frameHeight, fps: s.framesPerSecond, limited: s.qualityLimitationReason, chip: s.powerEfficientEncoder, track: stats.get(s.mediaSourceId)?.trackIdentifier, encoder: s.encoderImplementation });
  }
  return out;
}

/** What this device knows about where the others are. The tests check that it gives nothing away. */
export async function remoteAddresses() {
  const all = await Promise.all([...peers.values()].map(async ({ pc }) => [...(await pc.getStats()).values()].filter((s) => s.type === 'remote-candidate')));
  return all.flat().map((s) => ({ address: s.address, type: s.candidateType }));
}
/** Which way each connection takes: 'relay', or 'host', 'srflx' and 'prflx' for direct ones. */
export const way = () => Promise.all([...peers.values()].map(async ({ pc }) => {
  const stats = await pc.getStats(), pair = [...stats.values()].find((s) => s.type === 'transport')?.selectedCandidatePairId;
  return stats.get(stats.get(pair)?.localCandidateId)?.candidateType;
}));
export const remoteCandidates = () => [...peers.values()].flatMap(({ pc }) => pc.remoteDescription.sdp.split('\r\n').filter((l) => l.startsWith('a=candidate:')));
/** How loud someone's soundboard is for this person right now. */
export const soundLevel = (userId) => { const p = peers.get(userId); return p.amps.get(p.board)?.gain.gain.value ?? p.elements.get(p.board).volume; };
export const playing = () => [...peers.values()].flatMap((p) => [...p.elements].map(([sid, el]) => (el.muted ? 0 : p.amps.get(sid)?.gain.gain.value ?? el.volume)));
/** How much of all streams has arrived so far. */
export async function screenBytes() {
  let sum = 0;
  for (const [id, p] of peers) for (const t of streamOf(id, 'screen')?.getTracks() ?? []) for (const s of (await p.pc.getReceivers().find((r) => r.track === t).getStats()).values()) if (s.type === 'inbound-rtp') sum += s.bytesReceived;
  return sum;
}
/** How loud the sound of watched streams really is, after the volume. */
export async function streamLoudness() {
  const c = audioContext(), probe = c.createAnalyser(), data = new Float32Array(probe.fftSize = 8192);
  for (const [id, p] of peers) {
    const el = p.elements.get(state.voice.get(id)?.screen);
    if (!el) continue;
    const gain = c.createGain();
    gain.gain.value = el.volume;
    c.createMediaStreamSource(el.srcObject).connect(gain).connect(probe);
  }
  await new Promise((r) => setTimeout(r, 400));
  probe.getFloatTimeDomainData(data);
  return Math.sqrt(data.reduce((a, x) => a + x * x, 0) / data.length);
}
export const screenLimits = () => [...peers.values()].flatMap((p) => p.pc.getSenders()).filter((s) => s.track?.kind === 'video' && call.screen?.getTracks().includes(s.track)).map((s) => s.getParameters().encodings[0]);

/* ---------- connections between participants ---------- */

// Sealing takes a moment, so a queue keeps setup messages in the order they were made.
let outbox = Promise.resolve();
function signal(to, data) {
  const { channelId } = call;
  data = JSON.parse(JSON.stringify(data));
  outbox = outbox.then(async () => {
    if (call.channelId === channelId) sendLive('voice.signal', { to, sealed: await sealSignal(channelId, to, data) });
  }).catch((e) => toast(e.users ? tr("Someone's security keys changed, so this call can't connect to them. Send a message here to review it.") : tr`Call setup failed: ${e.message}`, true));
}

/**
 * Calls go through the server's relay, so people in a call don't learn each other's internet address.
 * The SuperAdmin can allow direct connections, which then use the relay only when nothing else works.
 */
let relay = {}, hidden = true, entered = false; // entered: the server has let this person in and said how to reach the others
function connection(hidden) {
  const { iceServers: chosen, stunPort } = state.config, { near, ...access } = relay, { hostname } = new URL(server);
  const at = `${['localhost', '127.0.0.1'].includes(hostname) && near ? near : hostname}:${stunPort}`;
  const own = stunPort ? [{ urls: `turn:${at}?transport=udp`, ...access }, ...(hidden ? [] : [{ urls: `stun:${at}` }])] : [];
  const isRelay = (x) => /^turns?:/.test(x.urls);
  const iceServers = !chosen ? own : hidden ? (chosen.some(isRelay) ? chosen.filter(isRelay) : own) : chosen;
  return { iceServers, iceTransportPolicy: hidden ? 'relay' : 'all' };
}
/** Browsers may note their own address beside a relayed one, so that is taken out before anything is sent. */
function withoutAddresses(line, p) {
  if (!hidden || p.direct) return line;
  return / typ relay( |$)/.test(line) ? line.replace(/ raddr \S+ rport \d+/, ' raddr 0.0.0.0 rport 0') : null;
}
const cleanSdp = (sdp, p) => sdp.split('\r\n').map((l) => (l.startsWith('a=candidate:') ? withoutAddresses(l, p) : l)).filter((l) => l !== null).join('\r\n');
/** Says which stream is the soundboard as well. It is sealed like the rest, so the server doesn't learn who plays sounds. */
const describe = ({ type, sdp }, p) => ({ description: { type, sdp: cleanSdp(sdp, p) }, board: board?.stream.id, turns: true });

/** Leave out codecs that the SuperAdmin turned off, before both sides agree on what to use. */
function limitCodecs(pc) {
  const all = RTCRtpReceiver.getCapabilities?.('video')?.codecs;
  if (!all || state.config.codecs.length === VIDEO_CODECS.length) return;
  const helpers = /\/(rtx|red|ulpfec|flexfec-03)$/i, list = all.filter((c) => helpers.test(c.mimeType) || allowedCodec(c.mimeType));
  for (const t of pc.getTransceivers()) if (t.receiver.track.kind === 'video' && !t.stopped) try { t.setCodecPreferences(list); } catch (e) { console.info('codec choice kept', e.message); }
}

function peer(userId) {
  if (peers.has(userId)) return peers.get(userId);
  const pc = new RTCPeerConnection(connection(hidden));
  const p = { pc, streams: new Map(), elements: new Map(), amps: new Map(), paused: new Map(), direct: false, offer: null, polite: state.me.id < userId, making: false, ignoring: false, work: Promise.resolve() };
  peers.set(userId, p);
  pc.onnegotiationneeded = () => {
    // The first offer comes from the other side. With two at once, the polite side takes its own back, and Chromium then
    // sometimes finds no way to connect any more: both stay on “Connecting…”. The wait ends in case nothing arrives.
    if (p.polite && !pc.remoteDescription) { p.first ??= setTimeout(() => { if (!pc.remoteDescription) offer(p, userId); }, 4000); return; }
    // Once connected, the polite side asks before it offers, and the other one waits meanwhile. See below.
    // Apps before 0.6.1 don't know about turns.
    if (p.polite && p.turns && pc.currentRemoteDescription) {
      if (p.asked) return;
      p.asked = setTimeout(() => { p.asked = null; offer(p, userId); }, 10_000); // in case the answer never comes
      signal(userId, { ask: true });
    } else if (p.lent) p.later = true;
    else offer(p, userId);
  };
  pc.onicecandidate = ({ candidate }) => {
    const line = candidate?.candidate && withoutAddresses(candidate.candidate, p);
    if (line) signal(userId, { candidate: { ...candidate.toJSON(), candidate: line } });
  };
  pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') { tune(p); lend(p, userId); } };
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') pc.restartIce(); update(); };
  pc.ontrack = ({ track, streams: [stream] }) => {
    if (!stream) return;
    p.streams.set(stream.id, stream);
    if (track.kind === 'audio') {
      if (!p.elements.has(stream.id)) {
        const el = new Audio();
        el.autoplay = true;
        p.elements.set(stream.id, el);
      }
      if (!p.amps.has(stream.id)) p.elements.get(stream.id).srcObject = stream;
      if (stream.id !== state.voice.get(userId)?.screen) meter(stream.id === p.board ? boardOf(userId) : userId, stream);
      applyOutput();
    }
    stream.onremovetrack = () => { if (!stream.getTracks().length) { p.streams.delete(stream.id); silence(p, stream.id); } update(); };
    update();
  };
  pc.ondatachannel = ({ channel }) => {
    if (channel.label !== 'board') return;
    p.heard = channel;
    channel.onmessage = ({ data }) => { if (typeof data === 'string' && data.length <= 64) { p.sound = data; applyOutput(); } };
  };
  if (mic) p.micSender = pc.addTrack(mic.getAudioTracks()[0], mic);
  else p.micSender = pc.addTransceiver('audio', { direction: 'recvonly' }).sender;
  for (const s of [call.cam, call.screen, board?.stream]) s?.getTracks().forEach((t) => pc.addTrack(t, s));
  if (board) openNotes(p);
  offerDirect(p, userId);
  return p;
}
function drop(userId) {
  const p = peers.get(userId);
  if (!p) return;
  peers.delete(userId);
  p.pc.close();
  clearTimeout(p.first);
  clearTimeout(p.asked);
  clearTimeout(p.lent);
  for (const sid of [...p.elements.keys()]) silence(p, sid);
  for (const id of [userId, boardOf(userId)]) {
    meters.get(id)?.source.disconnect();
    meters.delete(id);
    call.speaking.delete(id);
    lamp();
  }
}
export const connectionTo = (userId) => peers.get(userId)?.pc.connectionState;

async function offer(p, userId) {
  if (p.pc.signalingState !== 'stable') return; // a second offer would make the answer to the first one useless. The browser asks again.
  try {
    p.making = true;
    limitCodecs(p.pc);
    await p.pc.setLocalDescription();
    signal(userId, describe(p.pc.localDescription, p));
  } catch (e) {
    console.warn('offer failed', e);
  } finally {
    p.making = false;
    lend(p, userId);
  }
}
/** Lets the polite side make the next offer, as soon as nothing else is going on. */
function lend(p, userId) {
  if (!p.wanted || p.lent || p.making || p.pc.signalingState !== 'stable') return;
  p.wanted = false;
  p.lent = setTimeout(() => takeBack(p, userId), 10_000);
  signal(userId, { go: true });
}
function takeBack(p, userId) {
  clearTimeout(p.lent);
  p.lent = null;
  if (p.later) { p.later = false; offer(p, userId); } else lend(p, userId);
}

// Perfect negotiation: when both sides offer at once, the polite one gives way. In Chromium that can silence the other
// person's voice for the rest of the call or keep the two from connecting, so the impolite side makes the first offer, and
// after that the two take turns. It still happens with apps before 0.7.2.
async function receive(from, { description, candidate, board: theirs, ask, go, turns, watch: on, stream, direct }) {
  const p = peer(from), { pc } = p;
  if (turns) p.turns = true;
  if (ask) { p.wanted = true; lend(p, from); }
  if (go) { clearTimeout(p.asked); p.asked = null; await offer(p, from); } // always, because the other side waits for it
  if (typeof theirs === 'string') p.board = theirs;
  if (direct) heardDirect(p, direct, stream);
  if (typeof on === 'boolean') await setWatched(p, on, stream);
  if (description) {
    const collision = description.type === 'offer' && (p.making || pc.signalingState !== 'stable');
    p.ignoring = !p.polite && collision;
    if (p.ignoring) return;
    await pc.setRemoteDescription(withStereo(description));
    if (description.type === 'offer') {
      limitCodecs(pc);
      await pc.setLocalDescription();
      signal(from, describe(pc.localDescription, p));
      if (p.lent) takeBack(p, from);
    }
  } else if (candidate) {
    try { await pc.addIceCandidate(candidate); } catch (e) { if (!p.ignoring) throw e; }
  }
}

on('voice.joined', ({ channelId, peers: ids, relay: access }) => {
  if (channelId !== call.channelId) return;
  relay = access;
  hidden = state.config.hideAddresses;
  entered = true;
  ids.forEach(peer);
});
/** Someone moved this person. The microphone stays as it was, open or muted. Camera and stream end, as the people there are others. */
on('voice.move', async ({ from, channelId, by }) => {
  const c = findChannel(channelId), g = c && state.guilds.get(c.guildId);
  if (call.channelId !== from || !c) return;
  if (state.channelId === from) go(g.id, c.id);
  await join(c.id);
  const user = state.users.get(by), text = tr`${user ? nameIn(g, user) : tr('Someone')} moved you to ${c.name}.`;
  emit('call.moved');
  toast(text);
  notify(c.name, text, 'moved', () => go(g.id, c.id));
});
on('guild.sync', () => { if (call.channelId) { applyMute(); applyOutput(); } }); // someone may have been silenced
on('voice.state', (v) => {
  if (call.channelId && v.userId === state.me.id) applyMute();
  if (!call.channelId || v.userId === state.me.id) return;
  if (v.channelId === call.channelId && !v.left) {
    if (entered) peer(v.userId); // someone who came in before is in the list that follows
    if (call.dialing) { call.dialing = false; emit('call.answered'); }
  }
  else if (v.left && v.channelId === call.channelId) drop(v.userId);
  applyOutput();
});
on('voice.signal', async ({ from, channelId = call.channelId, sealed }) => {
  if (!call.channelId || channelId !== call.channelId) return; // right after a change of channel, some are still on their way from the one before
  let data;
  try { data = await openSignal(call.channelId, from, sealed); } catch (e) { return console.warn('ignored a call message', e); }
  const p = peer(from);
  p.work = p.work.then(() => receive(from, data)).catch((e) => console.warn('signal failed', e));
});
on('config', ({ camera, screen }) => { if (!camera && call.cam) toggleCam(); if (!screen && call.screen) stopScreen(); });
on('voice.left', ({ channelId }) => { if (channelId === call.channelId) { cleanup(); toast(tr('You left the call.')); } });
on('voice.error', ({ message }) => { cleanup(); toast(heard(message), true); });

let rejoin = null;
on('offline', () => { if (call.channelId) { rejoin = getToken() && call.channelId; cleanup(); } });
on('ready', () => { if (rejoin) { const id = rejoin; rejoin = null; join(id); } });
addEventListener('pagehide', leave);
