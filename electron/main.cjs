const { app, BrowserWindow, protocol } = require('electron');
const { readFile } = require('node:fs/promises');
const path = require('node:path');

// This Windows environment terminates Electron's renderer sandbox before a
// BrowserWindow is created. Keep the app's web isolation boundaries, but use
// the same launch flags that were verified to load the packaged game.
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');

// A standard origin lets the game load its relative JSON and GLB assets in
// packaged builds without depending on file:// fetch permissions.
protocol.registerSchemesAsPrivileged([{
  scheme: 'assault',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
}]);

// Keep test/development saves separate from the clean player profile used by
// packaged builds. localStorage is stored in Electron's session data directory,
// which otherwise may reuse progress from earlier development runs.
const profileName = app.isPackaged ? 'Aerial Assault Player' : 'Aerial Assault Dev';
const profilePath = path.join(app.getPath('appData'), profileName);
app.setPath('userData', profilePath);
app.setPath('sessionData', profilePath);

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
        // The packaged app is distributed from C:\\dev on Windows systems where
        // Chromium's renderer sandbox cannot traverse the parent ACL. Keep the
        // stronger isolation boundaries above while allowing the renderer to
        // start reliably in the portable build.
        sandbox: false
    }
  });

  window.loadURL('assault://game/index.html');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};

app.whenReady().then(() => {
  const distRoot = path.resolve(__dirname, '..', 'dist');
  protocol.handle('assault', async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'game') return new Response('Not found', { status: 404 });
    const filename = path.resolve(distRoot, '.' + decodeURIComponent(url.pathname));
    const relative = path.relative(distRoot, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      const body = await readFile(filename);
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': MIME_TYPES[path.extname(filename).toLowerCase()] || 'application/octet-stream' },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
