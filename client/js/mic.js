// The microphone, from the device to what others hear: its volume, voice detection and push to talk.
import { heard, tr } from './i18n.js';
import { desktop, on, prefs, toast, update } from './store.js';

let audio = null, loaded = null;
export const audioContext = () => { audio ??= new AudioContext(); audio.resume(); return audio; };

const rules = () => ({ deviceId: prefs.mic || undefined, echoCancellation: prefs.echo, noiseSuppression: prefs.noise, autoGainControl: prefs.agc });
const inputs = new Set(), watchers = new Set();
let held = false;
const settings = () => ({ volume: prefs.micVolume, mode: prefs.inputMode, auto: prefs.autoSense, sense: prefs.sense, delay: prefs.talkDelay / 1000, held });

/** Opens the microphone. `stream` is what others should hear. Fails like getUserMedia does. */
export async function openMic() {
  const raw = await navigator.mediaDevices.getUserMedia({ audio: rules() }), track = raw.getAudioTracks()[0];
  let source, node, out;
  try {
    const c = audioContext();
    await (loaded ??= c.audioWorklet.addModule('/js/gate-worklet.js'));
    source = c.createMediaStreamSource(raw);
    node = new AudioWorkletNode(c, 'gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    out = new MediaStreamAudioDestinationNode(c, { channelCount: 1 });
    source.connect(node).connect(out);
  } catch (e) {
    console.info('the microphone is used as it is', e);
    loaded = node = null;
    toast(tr("This browser can't change the microphone's volume or detect your voice. Push to talk still works."), true);
  }
  let muted = false;
  const input = {
    stream: node ? out.stream : raw,
    apply() {
      node?.port.postMessage(settings());
      // Without the gate, push to talk has to switch the microphone itself.
      track.enabled = !muted && (!!node || prefs.inputMode !== 'push' || held);
      if (node) out.stream.getAudioTracks()[0].enabled = !muted;
    },
    mute(value) { muted = value; input.apply(); },
    close() {
      inputs.delete(input);
      listen();
      node?.port.postMessage('stop');
      source?.disconnect();
      for (const t of [track, ...input.stream.getTracks()]) t.stop();
    },
  };
  if (node) node.port.onmessage = ({ data }) => { if ([...inputs].at(-1) === input) for (const fn of watchers) fn(data); };
  inputs.add(input);
  input.apply();
  listen();
  return input;
}
/** Uses changed settings right away. Those of the device itself, like noise reduction, need the microphone to be opened again. */
export const applyInput = () => { inputs.forEach((i) => i.apply()); listen(); };
/** Follows how loud the open microphone is, and whether others hear it. Returns a function that ends it. */
export const watchLevel = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };

/* ---------- push to talk ---------- */

export const talking = () => held;
export function hold(value) {
  if (held === value) return;
  held = value;
  applyInput();
  update();
}
/** In the desktop app the key also works while another program is in front, but only as long as it is needed. */
let listening = null;
export const canListen = !!desktop?.talkKey;
async function listen() {
  const code = canListen && prefs.talkAnywhere && inUse() ? prefs.talkKey.code : null;
  if (code === listening) return;
  listening = code;
  const problem = await desktop.talkKey(code);
  if (problem) toast(heard(problem), true);
}
// With the app in front, its own events are used, because they know whether someone is typing.
if (canListen) desktop.listen((d) => { if (d.type === 'talk' && (!d.down || (inUse() && !document.hasFocus()))) hold(d.down); });
const SIDES = { Control: 'Ctrl', Meta: /Mac/.test(navigator.platform) ? 'Cmd' : 'Win', Alt: 'Alt', Shift: 'Shift' };
function keyName({ code, key }) {
  const side = /^(Control|Meta|Alt|Shift)(Left|Right)$/.exec(code);
  if (side) return `${side[2]} ${SIDES[side[1]]}`;
  if (code === 'Space') return 'Space';
  return key.length === 1 ? key.toUpperCase() : code.replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}
const BUTTONS = { 1: 'Middle mouse button', 3: 'Mouse button 4', 4: 'Mouse button 5' };
const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

let choosing = null;
/** Resolves to the next key or extra mouse button that is pressed, or to null after Escape. */
export function chooseKey() {
  choosing?.(null);
  hold(false);
  return new Promise((resolve) => { choosing = (key) => { choosing = null; resolve(key); }; });
}
export const stopChoosing = () => choosing?.(null);

const inUse = () => prefs.inputMode === 'push' && inputs.size > 0;
const typing = (e) => e.key?.length === 1 && !!e.target.closest?.('input:not([type=checkbox], [type=radio], [type=range]), textarea, select, [contenteditable]');
function press(e, code, name) {
  if (choosing) { stop(e); if (!e.repeat) choosing(code === 'Escape' ? null : { code, name }); return; }
  // A letter that is being typed stays a letter. Everything else counts, also while writing.
  if (!inUse() || code !== prefs.talkKey.code || (!held && typing(e))) return;
  if (e.key?.length === 1 || !e.key) stop(e);
  hold(true);
}
function release(e, code) {
  if (!held || code !== prefs.talkKey.code) return;
  if (!e.key) stop(e); // the extra mouse buttons would go back a page
  hold(false);
}
addEventListener('keydown', (e) => press(e, e.code || e.key, keyName(e)), true);
addEventListener('keyup', (e) => release(e, e.code || e.key), true);
addEventListener('mousedown', (e) => BUTTONS[e.button] && press(e, `Mouse${e.button}`, BUTTONS[e.button]), true);
addEventListener('mouseup', (e) => BUTTONS[e.button] && release(e, `Mouse${e.button}`), true);
addEventListener('blur', () => { if (!listening) hold(false); }); // the key's release wouldn't arrive here
on('call.left', () => hold(false));
