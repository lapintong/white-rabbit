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
const loud = new Set(); // the views in whose call someone speaks
let pictures = null, green = false;
export function makeTray(open) {
  try {
    pictures ??= { calm: picture('tray'), green: picture('tray-green') };
    if (!tray) { tray = new Tray(green ? pictures.green : pictures.calm); tray.on('click', open); }
    tray.setToolTip('White Rabbit');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: tr('Open White Rabbit'), click: open }, { type: 'separator' }, { label: tr('Quit'), click: () => app.quit() }]));
  } catch (e) { console.error('tray', e); tray = null; }
}
/** Green while someone in the call speaks. */
export function lightTray(view, on) {
  if (on) loud.add(view); else loud.delete(view);
  if (green === loud.size > 0) return;
  green = loud.size > 0;
  tray?.setImage(green ? pictures.green : pictures.calm);
}
export const trayState = () => ({ there: !!tray, green });
