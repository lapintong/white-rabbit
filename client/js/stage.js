// The call view: a tile for each person, camera and shared screen.
import { tr } from './i18n.js';
import { colorIn, findChannel, guild, inVoice, nameIn, prefs, setPrefs, state, update } from './store.js';
import { Avatar, Icon, IconButton, html, openModal, percent, useEffect, useRef, useState } from './ui.js';
import { hold, isPreparing, talking } from './mic.js';
import { answerDirect, applyOutput, boardOf, call, connectionTo, isDirect, isHushed, isOffered, isWatching, join, leave, maySpeak, restartMic, streamOf, toggleDeaf, toggleMute, stopScreen, watch, watched } from './voice.js';
import { CameraDialog, camButton } from './camera.js';
import { memberMenu, openProfile } from './members.js';
import { ShareDialog } from './share.js';
import { openSoundboard } from './soundboard.js';

function Video({ stream, mirror, contain }) {
  const ref = useRef();
  useEffect(() => { ref.current.srcObject = stream; }, [stream]);
  return html`<video ref=${ref} class=${`${mirror ? 'mirror' : ''} ${contain ? 'contain' : ''}`} autoplay playsinline muted></video>`;
}
/* In full screen, the buttons step aside while the mouse rests. */
let resting;
function rest(tile) { clearTimeout(resting); tile.classList.remove('resting'); resting = setTimeout(() => tile.classList.add('resting'), 3000); }
const stayAwake = (e) => rest(e.currentTarget);
const fullScreen = () => document.fullscreenElement?.dataset.tile;
addEventListener('fullscreenchange', () => { clearTimeout(resting); document.querySelectorAll('.resting').forEach((t) => t.classList.remove('resting')); if (document.fullscreenElement?.dataset.tile) rest(document.fullscreenElement); update(); });
const before = new Map(); // how loud a stream was before it was silenced
/** How loud a stream is for the person watching it. Nobody else is affected. */
function StreamVolume({ userId, name, stream }) {
  if (!stream.getAudioTracks().length) return html`<span class="no-sound" title="This stream has no sound"><${Icon} name="volumeoff" size=${16} /> No sound</span>`;
  const now = prefs.streams[userId] ?? 1, set = (v) => { setPrefs({ streams: { ...prefs.streams, [userId]: v } }); applyOutput(); };
  const toggle = () => { if (now) before.set(userId, now); set(now ? 0 : before.get(userId) ?? 1); };
  return html`<span class="stream-volume"><${IconButton} icon=${now ? 'volume' : 'volumeoff'} size=${16} label=${now ? tr('Silence this stream, only for you') : tr('Hear this stream again')} onClick=${toggle} />
    <input type="range" min="0" max="2" step="0.05" value=${now} aria-label=${tr`Volume of ${name}’s stream, only for you`} aria-valuetext=${percent(now)} title="Volume, only for you" onInput=${(e) => set(Number(e.target.value))} /><output>${percent(now)}</output></span>`;
}
/** Nobody's address is given away without a yes from that person. */
const DirectOffer = ({ userId, name }) => html`<div class="direct-offer" role="alertdialog" aria-label="Direct connection" onDblClick=${(e) => e.stopPropagation()}><b>Watch over a direct connection?</b>
  <p>It can be smoother, but ${name} would see your internet (IP) address. It shows your provider and rough location, and can be used to attack your connection. A VPN may not hide it. The direct connection lasts until one of you leaves the call.</p>
  <div><button type="button" class="btn quiet" onClick=${() => answerDirect(userId, true)}>Show my address, go direct</button><button type="button" class="btn" onClick=${() => answerDirect(userId, false)}>Stay private</button></div></div>`;
/** Held with a finger or the mouse. The key does the same. */
function TalkButton() {
  const on = talking() && !call.mute, up = () => hold(false);
  return html`<button type="button" class=${`btn talk ${on ? 'on' : 'quiet'}`} aria-pressed=${on} disabled=${call.mute} onContextMenu=${(e) => e.preventDefault()}
    onPointerDown=${(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); hold(true); }} onPointerUp=${up} onPointerCancel=${up} onLostPointerCapture=${up}>${call.mute ? tr('You are muted') : on ? tr('Talking') : tr`Hold to talk (${tr(prefs.talkKey.name)})`}</button>`;
}
export function Controls() {
  return html`<div class="controls">
    ${!maySpeak() && html`<p class="no-voice" role="status">${state.voice.get(state.me.id)?.silenced ? tr('A moderator silenced you. Nobody hears you here.') : state.guilds.get(findChannel(call.channelId)?.guildId)?.afk?.channelId === call.channelId ? tr('This is the AFK channel. Nobody\'s microphone works here. Join another channel to speak.') : tr("You can't speak in this channel.")}</p>`}
    ${prefs.inputMode === 'push' && html`<${TalkButton} />`}
    <${IconButton} icon=${call.mute ? 'micoff' : 'mic'} label=${call.mute ? tr('Unmute') : tr('Mute')} danger=${call.mute} onClick=${toggleMute} />
    <${IconButton} icon="audiolines" label=${isPreparing() ? tr('Noise reduction is starting…') : tr('Reduce background noise')} on=${prefs.noise} disabled=${isPreparing()} onClick=${() => { setPrefs({ noise: !prefs.noise }); restartMic(); }} />
    <${IconButton} icon=${call.deaf ? 'deaf' : 'ear'} label=${call.deaf ? tr('Undeafen') : tr('Deafen')} danger=${call.deaf} onClick=${toggleDeaf} />
    ${state.config.camera && html`<${IconButton} icon=${call.cam ? 'cam' : 'camoff'} label=${call.starting ? tr('Starting camera…') : call.cam ? tr('Turn camera off') : tr('Turn camera on')} on=${!!call.cam} disabled=${call.starting} onClick=${camButton} /><${IconButton} icon="image" label="Camera and background" onClick=${() => openModal(CameraDialog)} />`}
    ${state.config.screen && html`<${IconButton} icon=${call.screen ? 'screenoff' : 'screen'} label=${call.screen ? tr('Stop sharing') : tr('Stream your screen')} on=${!!call.screen} onClick=${() => (call.screen ? stopScreen() : openModal(ShareDialog))} />`}
    <${IconButton} icon="music" label="Soundboard" onClick=${openSoundboard} />
    <button type="button" class="btn danger" onClick=${leave}><${Icon} name="hangup" size=${18} /> Leave</button></div>`;
}
export function Stage({ channelId, small }) {
  const people = inVoice(channelId), here = call.channelId === channelId, g = guild();
  const [big, setBig] = useState(null);
  const tiles = people.flatMap((v) => {
    const u = state.users.get(v.userId);
    if (!u) return [];
    const mine = v.userId === state.me.id, trouble = here && !mine && connectionTo(v.userId);
    const note = trouble && trouble !== 'connected' ? (trouble === 'failed' || trouble === 'disconnected' ? tr('Reconnecting…') : tr('Connecting…')) : null;
    const cam = here && v.cam && streamOf(v.userId, 'cam'), screen = here && v.screen && streamOf(v.userId, 'screen');
    const tag = html`<footer><b style=${{ color: colorIn(g, u.id) }}>${nameIn(g, u)}</b>${(v.mute || !v.canSpeak) && html`<${Icon} name="micoff" size=${14} />`}${v.deaf && html`<${Icon} name="deaf" size=${14} />`}${isHushed(v.userId) && html`<span class="hushed" title="You muted this person for yourself"><${Icon} name="volumeoff" size=${14} /></span>`}${v.silenced && html`<small>silenced</small>`}${call.speaking.has(boardOf(v.userId)) && html`<span class="sounding" title="Playing a sound"><${Icon} name="music" size=${14} /></span>`}${note && html`<small>${note}</small>`}</footer>`;
    const out = [{ id: v.userId, el: html`<div class=${`tile ${call.speaking.has(v.userId) ? 'speaking' : ''}`} key=${v.userId} onDblClick=${() => cam && setBig(big === v.userId ? null : v.userId)} onContextMenu=${(e) => memberMenu(e, u, g)}>
      ${cam ? html`<${Video} stream=${cam} mirror=${mine && prefs.cam.mirror} />` : html`<button type="button" class="tile-face" onClick=${(e) => openProfile(e, u, g)}><${Avatar} user=${u} size=${small ? 64 : 96} /></button>`}${tag}${here && v.screen && !mine && !isWatching(v.userId) && html`<div class="tile-tools"><button type="button" class="btn" onClick=${() => watch(v.userId, true)}><${Icon} name="screen" size=${16} /> Watch stream</button></div>`}</div>` }];
    if (v.screen && (mine || isWatching(v.userId))) {
      const id = `${v.userId}-screen`;
      const full = fullScreen() === id;
      out.unshift({ id, el: html`<div class="tile screen" key=${id} data-tile=${id} onPointerMove=${full && stayAwake} onDblClick=${() => (full ? document.exitFullscreen() : setBig(big === id ? null : id))}>${screen ? html`<${Video} stream=${screen} contain />` : html`<p>${nameIn(g, u)} is sharing their screen</p>`}<footer><b>${nameIn(g, u)}’s screen</b>${mine && call.live && html`<span>${call.live.width}×${call.live.height}, ${Math.round(call.live.fps)} fps${call.live.chip === undefined ? '' : call.live.chip ? tr(', graphics card') : tr(', processor')}</span>`}${!mine && screen && watched.has(v.userId) && html`<span>${watched.get(v.userId)} fps</span>`}${!mine && isDirect(v.userId) && html`<span title="You two can see each other's internet address until one of you leaves the call.">direct</span>`}</footer>
        ${!mine && isOffered(v.userId) && html`<${DirectOffer} userId=${v.userId} name=${nameIn(g, u)} />`}
        ${screen && html`<div class="tile-tools" onDblClick=${(e) => e.stopPropagation()}>${!mine && html`<${StreamVolume} userId=${v.userId} name=${nameIn(g, u)} stream=${screen} />`}${mine && html`<${IconButton} icon="gear" size=${16} label="Stream quality" onClick=${() => openModal(ShareDialog, { live: true })} />`}${full ? html`<button type="button" class="btn quiet" onClick=${() => document.exitFullscreen()}><${Icon} name="shrink" size=${16} /> Reduce</button>${!mine && html`<button type="button" class="btn danger" onClick=${async () => { await document.exitFullscreen().catch(() => {}); watch(v.userId, false); }}><${Icon} name="x" size=${16} /> Leave the stream</button>`}`
          : html`<${IconButton} icon="expand" size=${16} label="Full screen" onClick=${(e) => { const tile = e.currentTarget.closest('.tile'); tile.requestFullscreen().then(() => rest(tile), () => {}); }} />${!mine && html`<${IconButton} icon="x" size=${16} label="Stop watching" onClick=${() => watch(v.userId, false)} />`}`}</div>`}</div>` });
    }
    return out;
  });
  const shown = tiles.some((t) => t.id === big) ? tiles.filter((t) => t.id === big) : tiles;
  return html`<div class=${`stage ${small ? 'small' : ''}`}>
    ${tiles.length ? html`<div class="tiles" data-n=${Math.min(shown.length, 9)}>${shown.map((t) => t.el)}</div>` : html`<div class="empty"><h2>Nobody is here yet</h2><p>Join and others will see you in the channel list.</p></div>`}
    ${here ? html`<${Controls} />` : html`<div class="controls"><button type="button" class="btn" disabled=${call.joining} onClick=${() => join(channelId)}>${call.joining ? tr('Joining…') : tr('Join voice')}</button></div>`}
  </div>`;
}
