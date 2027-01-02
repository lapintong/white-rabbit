// The browser for Watch2Gether channels. It shows w2g.tv in a view of its own over the middle of the page, with cookies and
// storage of its own, without any of the app's functions, and without a way to the servers, messages or keys. There is one at a time.
import { WebContentsView, app, session, shell } from 'electron';

const HOME = new URL((!app.isPackaged && process.env.WHITE_RABBIT_WATCH) || 'https://w2g.tv/en/'); // the tests bring a page of their own
const ALLOWED = ['fullscreen', 'clipboard-sanitized-write']; // no camera, microphone, screen, location or notifications

let wide = false; // whether a video, and not the person, put the window in full screen
let win = null, view = null, owner = null, frame = null, full = false, touched = 0, failed = '';
const store = () => session.fromPartition('persist:watch');
export const isWatch = (contents) => contents.session === store();
/** The site itself with its subdomains, such as the one for communities. */
function belongs(text) {
  try { const u = new URL(text); return u.protocol === HOME.protocol && u.port === HOME.port && (u.hostname === HOME.hostname || u.hostname.endsWith(`.${HOME.hostname}`)); } catch { return false; }
}
/** Everything else opens in the person's own browser, and only when they have just clicked. */
function outside(url) {
  if (/^https:\/\//.test(url) && Date.now() - touched < 2000) { touched = 0; shell.openExternal(url); }
}

function prepare() {
  const s = store();
  s.setSpellCheckerEnabled(false);
  s.setPermissionRequestHandler((_, permission, done) => done(ALLOWED.includes(permission)));
  s.setPermissionCheckHandler((_, permission) => ALLOWED.includes(permission));
  s.on('will-download', (e) => e.preventDefault());
  s.setUserAgent(app.userAgentFallback.replace(/ (Electron|White ?Rabbit|white-rabbit-desktop)\/\S+/gi, '')); // an ordinary browser, so the site doesn't learn about this app
}
let prepared = false;

function tell() {
  if (!owner) return;
  const c = view?.webContents;
  owner.webContents.send('event', { type: 'watch', state: c && { url: c.getURL(), title: c.getTitle(), loading: c.isLoadingMainFrame(), back: c.navigationHistory.canGoBack(), forward: c.navigationHistory.canGoForward(), failed } });
}
/** Puts the view where the page has left room for it. In full screen a video gets the whole window. */
export function placeWatch(shown) {
  if (!view) return;
  const visible = !!frame && owner === shown;
  if (visible) {
    const { width, height } = win.contentView.getBounds();
    view.setBounds(full ? { x: 0, y: 0, width, height } : frame);
  }
  view.setVisible(visible);
}
let hushed = false;
export const hushWatch = (on) => { hushed = on; view?.webContents.setAudioMuted(on); };
export const isWatchView = (v) => v === view;
export const watchFocused = () => (view?.getVisible() && view.webContents.isFocused() ? view.webContents : null);

/** The whole screen for a video. Electron would do it by itself, which gets in the way of this (disableHtmlFullscreenWindowResize). macOS would move the window to a space of its own, and ignores calls until that animation ends, so there it's the plain kind. */
function screen(on) {
  if (win.isDestroyed() || (on ? win.isFullScreen() : !wide)) return;
  wide = on;
  if (process.platform === 'darwin') win.setSimpleFullScreen(on); else win.setFullScreen(on);
}
function open(window, by, shown) {
  if (view) closeWatch();
  if (!prepared) { prepare(); prepared = true; }
  win = window; owner = by; failed = ''; frame = null; full = false;
  view = new WebContentsView({ webPreferences: { session: store(), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, disableHtmlFullscreenWindowResize: true } });
  const c = view.webContents, mine = view;
  view.setBackgroundColor('#ffffff');
  c.setAudioMuted(hushed);
  view.setVisible(false);
  c.setWebRTCIPHandlingPolicy('default_public_interface_only'); // doesn't show the site the addresses inside the home network
  const stay = (e) => { if (e.isMainFrame !== false && !belongs(e.url)) { e.preventDefault(); outside(e.url); } };
  c.on('will-navigate', stay);
  c.on('will-redirect', stay);
  c.on('will-attach-webview', (e) => e.preventDefault());
  c.setWindowOpenHandler(({ url }) => {
    if (belongs(url)) setImmediate(() => mine === view && c.loadURL(url)); else outside(url);
    return { action: 'deny' };
  });
  c.on('input-event', (_, input) => { if (/Down|TapUnconfirmed|GestureTap/i.test(input.type)) touched = Date.now(); });
  c.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) failed = ''; });
  c.on('did-fail-load', (_, code, text, url, main) => { if (main && code !== -3) { failed = text || String(code); tell(); } });
  for (const change of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) c.on(change, () => mine === view && tell());
  c.on('render-process-gone', () => mine === view && closeWatch());
  const fill = (on) => () => { if (mine !== view) return; full = on; screen(on); placeWatch(owner); };
  c.on('enter-html-full-screen', fill(true));
  c.on('leave-html-full-screen', fill(false));
  win.contentView.addChildView(view);
  c.loadURL(HOME.href).catch(() => {}); // did-fail-load tells the page
  placeWatch(shown);
  tell();
}
export function closeWatch() {
  if (!view) return;
  const old = view, by = owner;
  screen(false);
  view = owner = frame = null; full = false;
  if (!win.isDestroyed()) win.contentView.removeChildView(old);
  old.webContents.close();
  if (!by.webContents?.isDestroyed()) by.webContents?.send('event', { type: 'watch', state: null });
}
/** The view it belongs to was reloaded or is gone. */
export const leaveWatch = (by) => { if (by === owner) closeWatch(); };

/** What the pages ask for. Only the page that opened it can steer it. */
export function askWatch(window, by, shown, action, value) {
  if (action === 'open') return open(window, by, shown);
  if (by !== owner || !view) return;
  const c = view.webContents;
  if (action === 'place') {
    const zoom = by.webContents.getZoomFactor(), n = (v) => Math.max(0, Math.round(Number(v) * zoom) || 0);
    frame = value ? { x: n(value.x), y: n(value.y), width: n(value.width), height: n(value.height) } : null;
    placeWatch(shown);
  } else if (action === 'back') c.navigationHistory.goBack();
  else if (action === 'forward') c.navigationHistory.goForward();
  else if (action === 'reload') failed && !belongs(c.getURL()) ? c.loadURL(HOME.href).catch(() => {}) : c.reload();
  else if (action === 'home') c.loadURL(HOME.href).catch(() => {});
  else if (action === 'go') { if (belongs(value)) c.loadURL(value).catch(() => {}); }
  else if (action === 'close') closeWatch();
}
