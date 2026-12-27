const { app, BrowserWindow, ipcMain, dialog, protocol, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Readable } = require('stream');
const ff = require('./ffmpeg');
const captions = require('./captions');
const updater = require('./updater');

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
]);

const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' };

let win;
const cacheDir = () => { const d = path.join(app.getPath('userData'), 'cache'); fs.mkdirSync(d, { recursive: true }); return d; };
const tempDir = () => { const d = path.join(os.tmpdir(), 'lumacut-export'); fs.mkdirSync(d, { recursive: true }); return d; };

/** media://local/<encoded absolute path> with HTTP range support so <video> can seek. */
function registerMediaProtocol() {
  protocol.handle('media', async (request) => {
    const url = new URL(request.url);
    const file = decodeURIComponent(url.pathname.slice(1));
    let stat;
    try { stat = fs.statSync(file); } catch (_) { return new Response('Not found', { status: 404 }); }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
    const range = request.headers.get('range');
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? parseInt(m[1], 10) : 0;
      let end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
      if (start >= stat.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
      end = Math.min(end, stat.size - 1);
      const stream = fs.createReadStream(file, { start, end });
      return new Response(Readable.toWeb(stream), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': String(end - start + 1) } });
    }
    return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(stat.size) } });
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 700,
    backgroundColor: '#141518', title: 'LumaCut',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  Menu.setApplicationMenu(null);
  if (process.env.VITE_DEV_SERVER_URL) win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.on('close', (e) => {
    if (win.__forceClose) return;
    e.preventDefault();
    win.webContents.send('app:before-close');
  });
}

const MEDIA_FILTERS = [
  { name: 'Media', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mxf', 'mts', 'm2ts', 'flv', 'wmv', 'mpg', 'mpeg', '3gp', 'mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'wma', 'png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif', 'tif', 'tiff'] },
  { name: 'All files', extensions: ['*'] },
];

function setupIpc() {
  ipcMain.handle('dialog:openMedia', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import media', properties: ['openFile', 'multiSelections'], filters: MEDIA_FILTERS });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('media:probe', async (_e, file) => {
    const info = await ff.probe(file);
    try { info.thumb = info.kind === 'audio' ? null : await ff.thumbnail(file, cacheDir(), info.kind, info.duration); } catch (_) { info.thumb = null; }
    if (info.hasAudio) { try { info.wave = await ff.waveform(file, cacheDir()); } catch (_) { info.wave = null; } }
    return info;
  });
  ipcMain.handle('media:proxy', async (e, file, duration, hdr) => ff.proxy(file, cacheDir(), (p) => e.sender.send('media:proxy-progress', file, p), duration, hdr));
  ipcMain.handle('media:pcm', async (_e, file, rate) => ff.pcm(file, rate));
  ipcMain.handle('media:strip', async (_e, file, duration) => ff.strip(file, cacheDir(), duration));
  ipcMain.handle('media:exists', (_e, file) => fs.existsSync(file));

  ipcMain.handle('project:save', async (_e, json, currentPath, saveAs) => {
    let file = currentPath;
    if (!file || saveAs) {
      const r = await dialog.showSaveDialog(win, { title: 'Save project', defaultPath: file || 'Untitled.lumacut', filters: [{ name: 'LumaCut Project', extensions: ['lumacut'] }] });
      if (r.canceled) return null;
      file = r.filePath;
    }
    fs.writeFileSync(file, json, 'utf8');
    return file;
  });
  ipcMain.handle('project:open', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Open project', properties: ['openFile'], filters: [{ name: 'LumaCut Project', extensions: ['lumacut', 'json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return { path: r.filePaths[0], json: fs.readFileSync(r.filePaths[0], 'utf8') };
  });
  ipcMain.handle('project:autosave', (_e, json) => { fs.writeFileSync(path.join(app.getPath('userData'), 'autosave.lumacut'), json, 'utf8'); return true; });
  ipcMain.handle('project:loadAutosave', () => { const f = path.join(app.getPath('userData'), 'autosave.lumacut'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; });

  ipcMain.handle('export:chooseFile', async (_e, defaultName, ext) => {
    if (process.env.LUMACUT_E2E_OUT) return process.env.LUMACUT_E2E_OUT + '.' + ext; // automated tests
    const r = await dialog.showSaveDialog(win, { title: 'Export', defaultPath: path.join(app.getPath('videos'), defaultName), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    return r.canceled ? null : r.filePath;
  });
  // Write job files (text PNGs, masks, LUTs, graph, commands) into one folder; FFmpeg runs with it as cwd.
  ipcMain.handle('export:writeTemp', async (_e, files, dir) => {
    if (!dir) dir = fs.mkdtempSync(path.join(tempDir(), 'job-'));
    const paths = files.map((f) => {
      const p = path.join(dir, path.basename(f.name));
      if (f.dataUrl) fs.writeFileSync(p, Buffer.from(f.dataUrl.split(',')[1], 'base64'));
      else fs.writeFileSync(p, f.content, 'utf8');
      return p;
    });
    return { dir, paths };
  });
  ipcMain.handle('export:run', async (e, args, duration, cwd) => ff.exportVideo(args, duration, (p) => e.sender.send('export:progress', p), cwd));
  ipcMain.handle('file:readText', (_e, file) => fs.readFileSync(file, 'utf8'));
  ipcMain.handle('dialog:openFile', async (_e, title, filters) => {
    const r = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('file:saveText', async (_e, defaultName, text, filters) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), defaultName), filters });
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, text, 'utf8');
    return r.filePath;
  });
  captions.setup(ipcMain, () => win, tempDir);
  updater.setup(ipcMain, () => win, () => { if (win) win.__forceClose = true; });
  ipcMain.handle('export:cancel', () => { ff.cancelExport(); return true; });
  ipcMain.handle('shell:showItem', (_e, file) => shell.showItemInFolder(file));
  ipcMain.handle('file:saveDataUrl', async (_e, dataUrl, defaultName) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('pictures'), defaultName), filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
    return r.filePath;
  });
  ipcMain.handle('app:confirmClose', () => { if (win) { win.__forceClose = true; win.close(); } });
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), ffmpeg: ff.ffmpegPath(), platform: process.platform }));
}

// Open .lumacut files passed on the command line (file association / "Open with")
const projectArg = (argv) => argv.slice(1).find((a) => /\.lumacut$/i.test(a) && fs.existsSync(a));
function sendOpenFile(file) {
  if (!file || !win) return;
  const send = () => win.webContents.send('app:open-file', { path: file, json: fs.readFileSync(file, 'utf8') });
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
}
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); sendOpenFile(projectArg(argv)); }
});

app.whenReady().then(() => {
  registerMediaProtocol();
  setupIpc();
  createWindow();
  sendOpenFile(projectArg(process.argv));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
