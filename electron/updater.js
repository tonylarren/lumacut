// In-app updates from GitHub Releases.
//  - Installed (NSIS) builds: electron-updater (latest.yml manifest, SHA-512 verified, installs on restart).
//  - Portable .exe: downloads the new portable build, verifies it against the release's SHA256SUMS.txt,
//    then a tiny script swaps the file once the app has quit and relaunches it.
const { app, net } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const pkg = require('../package.json');
const SOURCE = pkg.lumacutUpdates || { owner: 'tonylarren', repo: 'lumacut' };
const API = process.env.LUMACUT_UPDATE_API || 'https://api.github.com';

function mode() {
  if (process.env.LUMACUT_UPDATE_MODE) return process.env.LUMACUT_UPDATE_MODE; // tests
  if (process.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
  if (!app.isPackaged) return 'dev';
  if (process.platform === 'win32') return 'installer';
  if (process.platform === 'linux' && process.env.APPIMAGE) return 'installer';
  return 'unsupported';
}

/** Compare dotted versions (1.10.0 > 1.9.3). Pre-release suffixes are ignored. */
function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}
function parseSums(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) { const m = /^([a-f0-9]{64})\s+\*?(.+?)\s*$/i.exec(line.trim()); if (m) out[path.basename(m[2])] = m[1].toLowerCase(); }
  return out;
}

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() { try { return { autoCheckUpdates: true, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { return { autoCheckUpdates: true }; } }
function writeSettings(patch) { const s = { ...readSettings(), ...patch }; fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 1)); return s; }

class Updater {
  constructor(getWin) {
    this.getWin = getWin;
    this.state = { status: 'idle', mode: mode(), current: app.getVersion(), source: `${SOURCE.owner}/${SOURCE.repo}` };
    this.release = null; // portable: { version, asset, sums }
    this.downloaded = null;
    if (this.state.mode === 'installer') this.initElectronUpdater();
  }
  set(patch) { this.state = { ...this.state, ...patch }; const w = this.getWin(); if (w && !w.isDestroyed()) w.webContents.send('update:state', this.state); return this.state; }

  initElectronUpdater() {
    const { autoUpdater } = require('electron-updater');
    this.au = autoUpdater;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => this.set({ status: 'checking', error: null }));
    autoUpdater.on('update-available', (info) => this.set({ status: 'available', version: info.version, notes: notesText(info.releaseNotes), date: info.releaseDate }));
    autoUpdater.on('update-not-available', () => this.set({ status: 'none', checkedAt: Date.now() }));
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', progress: p.percent / 100, bytes: p.transferred, total: p.total }));
    autoUpdater.on('update-downloaded', (info) => this.set({ status: 'ready', version: info.version, progress: 1 }));
    autoUpdater.on('error', (e) => { if (noRelease(e)) this.set({ status: 'none', checkedAt: Date.now(), note: 'No update has been published yet.' }); else this.set({ status: 'error', error: friendly(e) }); });
  }

  async check() {
    const m = this.state.mode;
    if (m === 'dev') return this.set({ status: 'error', error: 'Updates are available in the installed or portable app, not in development builds.' });
    if (m === 'unsupported') return this.set({ status: 'error', error: 'Automatic updates are not supported on this platform build.' });
    if (m === 'installer') { try { await this.au.checkForUpdates(); } catch (e) { if (noRelease(e)) this.set({ status: 'none', checkedAt: Date.now(), note: 'No update has been published yet.' }); else this.set({ status: 'error', error: friendly(e) }); } return this.state; }
    // portable
    this.set({ status: 'checking', error: null });
    try {
      const res = await net.fetch(`${API}/repos/${SOURCE.owner}/${SOURCE.repo}/releases/latest`, { headers: { 'User-Agent': 'LumaCut-Updater', Accept: 'application/vnd.github+json' } });
      if (res.status === 404) return this.set({ status: 'none', checkedAt: Date.now(), note: 'No update has been published yet.' });
      if (!res.ok) throw new Error(`Update server answered HTTP ${res.status}`);
      const rel = await res.json();
      const version = String(rel.tag_name || '').replace(/^v/, '');
      if (!newer(version, app.getVersion())) return this.set({ status: 'none', checkedAt: Date.now(), latest: version });
      const asset = (rel.assets || []).find((a) => /Portable\.exe$/i.test(a.name));
      const sums = (rel.assets || []).find((a) => /^SHA256SUMS(\.txt)?$/i.test(a.name));
      if (!asset) throw new Error(`Release ${version} has no portable build.`);
      if (!sums) throw new Error(`Release ${version} has no SHA256SUMS.txt, so the download can't be verified.`);
      this.release = { version, asset, sums };
      return this.set({ status: 'available', version, notes: rel.body || '', date: rel.published_at, size: asset.size });
    } catch (e) { return this.set({ status: 'error', error: friendly(e) }); }
  }

  async download() {
    if (this.state.mode === 'installer') { try { this.set({ status: 'downloading', progress: 0 }); await this.au.downloadUpdate(); } catch (e) { this.set({ status: 'error', error: friendly(e) }); } return this.state; }
    if (!this.release) return this.set({ status: 'error', error: 'Check for updates first.' });
    const { asset, sums, version } = this.release;
    try {
      const sumsRes = await net.fetch(sums.browser_download_url, { headers: { 'User-Agent': 'LumaCut-Updater' } });
      if (!sumsRes.ok) throw new Error(`Could not download checksums (HTTP ${sumsRes.status})`);
      const expected = parseSums(await sumsRes.text())[asset.name];
      if (!expected) throw new Error(`No checksum listed for ${asset.name}`);
      const target = this.portableTarget();
      const dir = canWrite(path.dirname(target)) ? path.dirname(target) : os.tmpdir();
      const part = path.join(dir, `.LumaCut-${version}.download`);
      this.set({ status: 'downloading', progress: 0, version });
      const res = await net.fetch(asset.browser_download_url, { headers: { 'User-Agent': 'LumaCut-Updater', Accept: 'application/octet-stream' } });
      if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
      const total = Number(res.headers.get('content-length')) || asset.size || 0;
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(part);
      let got = 0, last = 0;
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value); hash.update(buf); got += buf.length;
          if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
          if (Date.now() - last > 150) { last = Date.now(); this.set({ status: 'downloading', progress: total ? got / total : 0, bytes: got, total }); }
        }
      } finally { await new Promise((r) => out.end(r)); }
      const actual = hash.digest('hex');
      if (actual !== expected) { fs.rmSync(part, { force: true }); throw new Error('The downloaded file failed verification (checksum mismatch) and was discarded.'); }
      this.downloaded = { file: part, target, version };
      return this.set({ status: 'ready', progress: 1, version });
    } catch (e) { return this.set({ status: 'error', error: friendly(e) }); }
  }

  portableTarget() { return process.env.PORTABLE_EXECUTABLE_FILE || process.env.LUMACUT_UPDATE_TARGET || process.execPath; }

  /** Quit and install. beforeQuit() must allow the window to close. */
  install(beforeQuit) {
    if (this.state.status !== 'ready') return false;
    beforeQuit();
    if (this.state.mode === 'installer') { setImmediate(() => this.au.quitAndInstall(true, true)); return true; }
    const { file, target } = this.downloaded;
    const script = path.join(os.tmpdir(), `lumacut-update-${Date.now()}.cmd`);
    // Retries until the old .exe is unlocked (the portable launcher exits after the app), then relaunches it.
    fs.writeFileSync(script, [
      '@echo off', 'setlocal',
      `set "SRC=${file}"`, `set "DST=${target}"`,
      'for /L %%i in (1,1,120) do (',
      '  move /Y "%SRC%" "%DST%" >nul 2>&1 && goto done',
      '  timeout /t 1 /nobreak >nul',
      ')', 'exit /b 1', ':done', 'start "" "%DST%"', '(goto) 2>nul & del "%~f0"', '',
    ].join('\r\n'));
    if (this.state.mode === 'portable-test') { this.set({ status: 'installing', script }); return script; }
    spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    setTimeout(() => app.quit(), 200);
    return true;
  }
}

/** "No published versions" / no release yet: not an error, the user is simply on the newest build. */
const noRelease = (e) => /No published versions|Unable to find latest version|latest\.yml.*404|HttpError: 404/i.test(String((e && e.message) || e));
function canWrite(dir) { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } }
function notesText(n) { if (!n) return ''; if (Array.isArray(n)) return n.map((x) => x.note || '').join('\n\n'); return String(n); }
function friendly(e) {
  const s = String((e && e.message) || e);
  if (/404|Not Found/i.test(s)) return 'No published release was found. If the release repository is private, the app cannot see it.';
  if (/ENOTFOUND|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|net::/i.test(s)) return 'Could not reach the update server. Check your internet connection.';
  return s.split('\n')[0].slice(0, 300);
}

function setup(ipcMain, getWin, allowClose) {
  const u = new Updater(getWin);
  ipcMain.handle('update:state', () => u.state);
  ipcMain.handle('update:check', () => u.check());
  ipcMain.handle('update:download', () => u.download());
  ipcMain.handle('update:install', () => u.install(allowClose));
  ipcMain.handle('settings:get', () => readSettings());
  ipcMain.handle('settings:set', (_e, patch) => writeSettings(patch));
  // silent check shortly after start-up (at most every 6 hours)
  const s = readSettings();
  if (s.autoCheckUpdates && ['installer', 'portable'].includes(u.state.mode) && Date.now() - (s.lastUpdateCheck || 0) > 6 * 3600 * 1000) {
    setTimeout(async () => { await u.check(); writeSettings({ lastUpdateCheck: Date.now() }); }, 6000);
  }
  return u;
}

module.exports = { setup, newer, parseSums };
