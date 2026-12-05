// A hidden Perch test copy: every window opacity 0, click-through, unfocusable and muted (re-applied every 200 ms),
// so it never covers or takes clicks from the desktop it runs on. Then Perch's own main (PERCH_ROOT/out/main).
const { app, BrowserWindow } = require('electron');
const ROOT = process.env.PERCH_ROOT;
function hide(w) {
  try {
    if (w.isDestroyed()) return;
    if (w.getOpacity() !== 0) w.setOpacity(0);
    w.setIgnoreMouseEvents(true);
    if (w.isFocusable()) w.setFocusable(false);
    if (!w.webContents.isAudioMuted()) w.webContents.setAudioMuted(true);
  } catch {}
}
const P = BrowserWindow.prototype;
P.focus = function () {};
P.moveTop = function () {};
P.show = function () { this.showInactive(); };
app.focus = () => {};
app.on('browser-window-created', (_e, w) => {
  try { w.setFocusable(false); } catch {}
  hide(w);
  const t = setInterval(() => (w.isDestroyed() ? clearInterval(t) : hide(w)), 200);
});
app.getAppPath = () => ROOT;
// main's cursor follows the posted test events (they never move the real cursor): the check sets globalThis.__vcursor
app.whenReady().then(() => {
  try { app.dock && app.dock.hide(); } catch {}
  const { screen } = require('electron');
  globalThis.__vcursor = { x: 5, y: 5 };
  screen.getCursorScreenPoint = () => ({ ...globalThis.__vcursor });
});
require(ROOT + '/out/main/index.js');
