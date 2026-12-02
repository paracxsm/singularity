// Singularity desktop: a thin window around the web app, like the iPhone shell.
// It uses castLabs Electron, which ships Google's Widevine DRM, so Spotify plays inside the app.
// The app itself loads from GitHub Pages, so web updates reach it without a rebuild.
const { app, BrowserWindow, components, shell, nativeTheme, Menu } = require('electron');
const pkg = require('./package.json');

// --url=... (or SINGULARITY_URL) points the window somewhere else, e.g. the local dev server.
const arg = process.argv.find((a) => a.startsWith('--url='));
const APP_URL = arg ? arg.slice(6) : process.env.SINGULARITY_URL || pkg.singularity.url;
const home = new URL(APP_URL);

// Hosts allowed to load inside the window: the app, Spotify sign-in and player, SoundCloud's widget.
const inside = (u) => u.host === home.host || /(^|\.)(spotify\.com|scdn\.co|soundcloud\.com|sndcdn\.com)$/.test(u.hostname);

let win = null;

// One window only: launching it again focuses the open one.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function offline(err) {
  const page = `<!doctype html><meta charset="utf-8"><title>Singularity</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#08080B;color:#A5A5B0;font:15px system-ui">
<div style="text-align:center;max-width:360px"><p style="color:#ECECF2;font-size:18px;margin:0 0 8px">Can't reach Singularity</p>
<p style="margin:0 0 20px">${String(err).replace(/[<>&]/g, '')}</p>
<button onclick="location.href='${APP_URL}'" style="height:40px;padding:0 18px;border:0;border-radius:10px;background:#ECECF2;color:#08080B;font:500 14px system-ui;cursor:pointer">Try again</button></div>`;
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
}

function createWindow() {
  nativeTheme.themeSource = 'dark'; // dark native title bar on Windows 11 and macOS
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 380, minHeight: 600,
    backgroundColor: '#08080B',
    title: 'Singularity',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => win.show());

  // Links to anywhere else (e.g. "Listen on SoundCloud") open in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const u = new URL(url);
    if (u.protocol === 'spotify:') { e.preventDefault(); shell.openExternal(url); return; }
    if (/^https?:$/.test(u.protocol) && !inside(u)) { e.preventDefault(); shell.openExternal(url); }
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (isMain && code !== -3) offline(`${desc} (${url})`); // -3 is an aborted load, e.g. a redirect
  });

  win.loadURL(APP_URL);
}

// macOS keeps the standard app menu (Cmd+Q, copy/paste); Windows gets none.
Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);

app.whenReady().then(async () => {
  // Widevine is fetched by castLabs Electron on first launch; wait so Spotify can play right away.
  try { await components.whenReady(); } catch (e) { console.warn('Widevine unavailable:', e); }
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
