// The icon beside the clock, and what the cross of the window does.
import { Menu, Tray, app, nativeImage } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tr } from './client/js/i18n.js';

const here = path.dirname(fileURLToPath(import.meta.url)), CHOICES = ['quit', 'taskbar', 'tray'];
let choice = 'quit', quitting = false, tray = null;
export const closing = () => choice;
export const readClosing = (v) => { choice = CHOICES.includes(v) ? v : 'quit'; };
export const setClosing = readClosing;
app.on('before-quit', () => { quitting = true; });

/** Keeps the window when its cross is used, if the person chose so. Quitting from a menu, or for an update, still closes it. */
export function keepOpen(event, win) {
  if (quitting || choice === 'quit' || (choice === 'tray' && !tray)) return false;
  event.preventDefault();
  if (choice === 'tray') win.hide(); else win.minimize();
  return true;
}
export function comeBack(win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

/* ---------- the icon ---------- */

// tray.png has 16 points, tray@2x.png twice as many for sharp screens. Linux panels are higher and get the large one.
const picture = (name) => nativeImage.createFromPath(path.join(here, `${name}${process.platform === 'linux' ? '-large' : ''}.png`));
const loud = new Set(); // the views in whose call this person's own voice is being sent
let pictures = null, shown = 'calm', listed = '';
/** What the menu can do, from main.js: { open, act(id), now() → { mute, deaf, call } of the server in use and `quiet` for the whole app }. */
let works = null;
export function makeTray(own = works) {
  works = own;
  try {
    pictures ??= { calm: picture('tray'), green: picture('tray-green'), muted: picture('tray-muted') };
    if (!tray) { tray = new Tray(pictures[shown]); tray.on('click', works.open); }
    listed = '';
    drawTray();
  } catch (e) { console.error('tray', e); tray = null; }
}
const line = { type: 'separator' };
/** Shows what is muted: with ticks in the menu, with the picture, and with a line of text under the mouse. */
export function drawTray() {
  const now = works.now(), picture = loud.size ? 'green' : now.mute || now.quiet ? 'muted' : 'calm';
  if (picture !== shown) { shown = picture; tray?.setImage(pictures[picture]); }
  const text = JSON.stringify(now);
  if (!tray || text === listed) return;
  listed = text;
  tray.setToolTip(['White Rabbit', now.mute && tr('Microphone muted'), now.quiet && tr('Sound muted')].filter(Boolean).join('\n'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tr('Open White Rabbit'), click: works.open }, line,
    { label: tr('Mute microphone'), type: 'checkbox', checked: now.mute, click: () => works.act('mute') },
    { label: tr("Mute White Rabbit's sound"), type: 'checkbox', checked: now.quiet, click: () => works.act('quiet') }, line,
    { label: tr('Leave the voice channel'), enabled: now.call, click: () => works.act('leave') }, line,
    { label: tr('Quit'), click: () => app.quit() },
  ]));
}
/** Green while the others can hear this person's own voice. */
export function lightTray(view, on) {
  if (on) loud.add(view); else loud.delete(view);
  drawTray();
}
