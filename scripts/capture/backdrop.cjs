// A neutral solid window behind the popover for real screenshots: npx electron backdrop.cjs <x> <y> <w> <h> <hex>
const { app, BrowserWindow } = require('electron');
app.dock?.hide?.();
app.whenReady().then(() => {
  const [x, y, w, h] = process.argv.slice(-5, -1).map(Number);
  const bg = process.argv[process.argv.length - 1];
  const win = new BrowserWindow({ x, y, width: w, height: h, frame: false, show: false, focusable: false, hasShadow: false, resizable: false, backgroundColor: bg, enableLargerThanScreen: true });
  win.setAlwaysOnTop(true, 'floating');
  win.loadURL('data:text/html,<body style="margin:0;background:' + encodeURIComponent(bg) + '"></body>');
  win.once('ready-to-show', () => win.showInactive());
});
