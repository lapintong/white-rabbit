// Choosing how to stream a screen, and what that costs.
import { decimal, tr } from './i18n.js';
import { findChannel, getToken, inVoice, prefs, server, setPrefs, state } from './store.js';
import { Dialog, Field, Form, Icon, closeModal, html, openModal, useEffect, useRef, useState } from './ui.js';
import { perViewer, recommend, speedTest } from './speed.js';
import { StaffDialog, level } from './staff.js';
import { call, canEncode, changeScreen, current, isDirect, screenBitrate, shareScreen } from './voice.js';

export const SIZES = { 2160: '4K (2160p)', 1440: '2K (1440p)', 1080: '1080p', 720: '720p' };
export const RATES = { 0: 'Highest possible', 60: '60 per second', 30: '30 per second', 15: '15 per second' };

/** What to tell someone before they stream like this. `hardware` is whether the device has an encoder for it. */
export function warnings({ height, fps, style, hardware: wanted, direct }, viewers, hardware, speed) {
  const heavy = height * height * (fps || 120) > 1440 * 1440 * 50, out = [];
  const each = screenBitrate({ height, fps, style }) / 1e6, total = each * Math.max(1, viewers);
  if (heavy) out.push(tr('This needs a powerful computer, both here and for everyone watching. Games and calls may stutter.'));
  if (hardware === false) out.push(tr('This device has no video chip for this quality, so its processor has to do the work. Expect heat, noise and dropped frames.'));
  else if (wanted === false && heavy) out.push(tr('Without hardware encoding, the processor has to do the work. Expect dropped frames, above all during games.'));
  if (speed) { if (each > perViewer(speed, viewers, direct)) out.push(tr`This can need ${Math.round(total)} Mbit/s, more than the speed test found room for. Viewers get a smaller picture when it gets tight.`); } else if (total >= 20) out.push(tr`Your connection needs to upload up to ${Math.round(total)} Mbit/s${viewers > 1 ? tr`, because the video is sent to each of the ${viewers} people separately` : ''}. Few home connections can do that.`);
  return out;
}

/** The most that this server and the community of the call allow. f is 0 without a limit. */
export function most() {
  const { streamHeight, streamFps } = state.config, { height, fps } = state.guilds.get(findChannel(call.channelId)?.guildId)?.limits ?? {};
  return { h: Math.min(streamHeight, height ?? Infinity), f: Math.min(streamFps || Infinity, fps ?? Infinity) % Infinity || 0 };
}
/** The choice, cut down to what is allowed. */
export const within = (o) => {
  const { h, f } = most();
  return { ...o, height: Math.min(o.height, h), fps: f ? Math.min(o.fps || f, f) : o.fps };
};
const NEAR = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
/** Measures the way to the server and fills in what fits. Everything can still be changed by hand. */
function SpeedTest({ o, viewers, speed, onDone }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(null), [best, setBest] = useState(null), there = useRef(true);
  useEffect(() => () => { there.current = false; }, []);
  const start = async () => {
    setBusy(true); setProblem(null);
    try {
      const { h: top, f: topRate } = most(), chips = [];
      for (const height of [2160, 1440, 1080, 720]) for (const fps of [60, 30, 15]) if (o.hardware !== false && await canEncode({ height, fps })) chips.push(`${height}/${fps}`);
      const s = await speedTest(getToken());
      if (!there.current) return;
      const found = recommend(s, { viewers, direct: o.direct, style: o.style, screen: Math.round(Math.min(screen.width, screen.height) * devicePixelRatio), top, topRate, chips });
      setBest(found);
      onDone(s, { height: found.height, fps: found.fps });
    } catch (e) { if (there.current) setProblem(e.message); } finally { if (there.current) setBusy(false); }
  };
  const mbit = (n) => (n >= 10 ? Math.round(n) : decimal(n)), near = NEAR.test(new URL(server).hostname);
  return html`<div class="speed"><button type="button" class="btn quiet" disabled=${busy} onClick=${start}>${busy ? tr('Testing for about 6 seconds…') : speed ? tr('Test again') : tr('Find the best settings')}</button>
    <small role="status">${problem ? html`<span class="error">${problem}</span>` : busy ? tr('Calls may stutter meanwhile.') : speed && best ? html`You send ${mbit(speed.up)} Mbit/s to the server, and it sends ${mbit(speed.down)} Mbit/s back. For ${viewers > 1 ? tr`${viewers} viewers` : tr('one viewer')}, <b>${best.height}p at ${best.fps} frames</b> ${best.tight ? tr('is the least demanding choice, but may still be too much') : tr('fits')}. You can change it.${near ? tr(" You are close to the server, so this doesn't show how fast its internet connection is.") : ''}` : tr('Tests your connection to this server only, and fills in the resolution and frames.')}</small></div>`;
}
export function ShareDialog({ live }) {
  const { h: top, f: rateLimit } = most();
  const [o, setO] = useState({ ...within(prefs.share), direct: !!live && !!current().direct }), [hardware, setHardware] = useState(), [speed, setSpeed] = useState(null);
  const put = (patch) => setO({ ...o, ...patch }), viewers = Math.max(0, inVoice(call.channelId).length - 1);
  useEffect(() => { let on = true; setHardware(undefined); canEncode(o).then((v) => on && setHardware(v)); return () => { on = false; }; }, [o.height, o.fps]);
  const notes = warnings(o, viewers, hardware, speed), rate = Math.round(screenBitrate(o) / 1e6);
  const submit = async () => { const { direct, ...kept } = o; setPrefs({ share: kept }); // a direct connection is chosen anew for each stream
    if (live) await changeScreen(o); else if (!(await shareScreen(o))) return; closeModal(); };
  const radio = (name, value, current, icon, label) => html`<label><input type="radio" name=${name} checked=${current === value} onChange=${() => put({ [name]: value })} />${icon && html`<${Icon} name=${icon} />`} ${label}</label>`;
  return html`<${Dialog} title=${live ? tr('Stream quality') : tr('Stream your screen')}><${Form} action=${live ? tr('Apply') : tr('Choose what to share')} onSubmit=${submit}>
    ${!live && html`<fieldset class="choice"><legend>Your voice</legend>${radio('mic', true, o.mic, 'mic', tr('With my microphone'))}${radio('mic', false, o.mic, 'micoff', tr('Without my microphone'))}</fieldset>
    <label class="toggle"><span>Share the computer's sound too<small>For films, games and music. It depends on your system and on what you share.</small></span><input type="checkbox" role="switch" checked=${o.sound} onChange=${(e) => put({ sound: e.target.checked })} /></label>`}
    <div class="two"><${Field} label="Resolution"><select value=${o.height} onChange=${(e) => put({ height: Number(e.target.value) })}>${Object.entries(SIZES).reverse().map(([v, l]) => html`<option value=${v} disabled=${v > top}>${l}${v > top ? tr(', off on this server') : ''}</option>`)}</select><//>
    <${Field} label="Frames"><select value=${o.fps} onChange=${(e) => put({ fps: Number(e.target.value) })}>${[0, 60, 30, 15].filter((v) => !rateLimit || (v && v <= rateLimit)).map((v) => html`<option value=${v}>${tr(RATES[v])}</option>`)}</select><//></div>
    ${top < 2160 && html`<p class="muted">${top < state.config.streamHeight ? tr`This community allows up to ${SIZES[top]}.` : level() === 3 ? html`This server allows up to ${SIZES[top]}. <button type="button" class="link" onClick=${() => { closeModal(); openModal(StaffDialog, { open: 'Streaming' }); }}>Allow more</button>` : tr`This server allows up to ${SIZES[top]}. Its owner can change that.`}</p>`}
    <${SpeedTest} o=${o} viewers=${viewers} speed=${speed} onDone=${(s, best) => { setSpeed(s); put(best); }} />
    <fieldset class="choice"><legend>Best for</legend>${radio('style', 'motion', o.style, null, tr('Games and video'))}${radio('style', 'detail', o.style, null, tr('Text and detail'))}</fieldset>
    <label class="toggle"><span>Hardware encoding<small>${hardware === false ? tr("This device's graphics card can't do it at this quality, so the processor does.") : tr('Your graphics card prepares the video, which leaves the processor to your game. Best left on.')}</small></span><input type="checkbox" role="switch" checked=${o.hardware !== false} onChange=${(e) => put({ hardware: e.target.checked })} /></label>
    ${state.config.hideAddresses && html`<fieldset class="choice"><legend>Connection</legend>${radio('direct', false, o.direct, null, tr('Private, through the server'))}${radio('direct', true, o.direct, null, tr('Direct to viewers'))}</fieldset>
      ${!o.direct && inVoice(call.channelId).some((v) => isDirect(v.userId)) && html`<p class="muted">You are still directly connected to a viewer from before. Leave the call and join again to end that.</p>`}
      ${o.direct && html`<div class="warning" role="status"><b>This gives up some of your privacy</b><p>Viewers who accept can see your internet (IP) address, and you see theirs. It shows your provider and rough location, and can be used to attack your connection. A VPN may not hide it. They keep knowing it afterwards.</p>
        <p>The stream stays end-to-end encrypted. It skips the server, so it can be faster. Viewers who decline stay on the server. With those who accept, it lasts until one of you leaves the call. You are asked again for every stream.</p>
        <label class="toggle"><span>I understand, show my address to viewers who accept</span><input type="checkbox" required defaultChecked=${!!live && !!current().direct} /></label></div>`}`}
    ${notes.length ? html`<div class="warning" role="status"><b>This is demanding</b>${notes.map((n) => html`<p>${n}</p>`)}</div>` : html`<p class="muted">Uploads up to ${rate} Mbit/s for each person watching.</p>`}<//><//>`;
}
