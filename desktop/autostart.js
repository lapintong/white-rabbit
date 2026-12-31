// Starting the app together with the computer, once this person signs in to it. Off until they turn it on.
// Windows and Mac keep their own list of such programs. On Linux it is a small file in the folder for that.
import { app } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const linux = process.platform === 'linux';
const file = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'white-rabbit.desktop');
/** An AppImage runs from a temporary place, so the file itself has to be started. */
const program = () => process.env.APPIMAGE || process.execPath;
const args = app.isPackaged ? [] : [app.getAppPath()];
const quote = (s) => `"${s.replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;
const entry = () => `[Desktop Entry]\nType=Application\nName=White Rabbit\nExec=${[program(), ...args].map(quote).join(' ')}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`;
const item = () => (process.platform === 'win32' ? { path: program(), args } : {});

export function autostart() {
  if (!linux) return app.getLoginItemSettings(item()).openAtLogin;
  // Desktops switch an entry off by writing Hidden or their own key into it.
  try { const text = fs.readFileSync(file(), 'utf8'); return !/^Hidden=true|^X-GNOME-Autostart-enabled=false/m.test(text); } catch { return false; }
}
export function setAutostart(on) {
  if (!linux) app.setLoginItemSettings({ ...item(), openAtLogin: on });
  else if (on) { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), entry()); }
  else fs.rmSync(file(), { force: true });
  return autostart();
}
/** The app may have been moved or updated under another name since. */
export function refreshAutostart() {
  try { if (linux && autostart() && fs.readFileSync(file(), 'utf8') !== entry()) fs.writeFileSync(file(), entry()); } catch (e) { console.warn('autostart', e.message); }
}
