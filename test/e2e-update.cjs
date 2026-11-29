// In-app update flow (portable path) against a local mock of the GitHub Releases API.
//   npm run build && xvfb-run node test/e2e-update.cjs
const { _electron: electron } = require('playwright');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const shots = process.env.SHOTS || path.join(root, 'test', 'out');
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`); if (!ok) failures++; };

function mockServer({ version, corrupt }) {
  const exe = crypto.randomBytes(3 * 1024 * 1024); // fake portable build
  const name = `LumaCut-${version}-Portable.exe`;
  const sum = crypto.createHash('sha256').update(corrupt ? Buffer.from('other') : exe).digest('hex');
  const srv = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${srv.address().port}`;
    if (req.url === '/repos/tonylarren/lumacut/releases/latest') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ tag_name: 'v' + version, published_at: new Date().toISOString(), body: '### What\'s new\n- Faster timeline\n- Bug fixes',
        assets: [{ name, size: exe.length, browser_download_url: `${base}/dl/${name}` }, { name: 'SHA256SUMS.txt', size: 100, browser_download_url: `${base}/dl/SHA256SUMS.txt` }] }));
    }
    if (req.url === `/dl/${name}`) { res.setHeader('Content-Length', exe.length); return res.end(exe); }
    if (req.url === '/dl/SHA256SUMS.txt') return res.end(`${sum}  ${name}\n`);
    res.statusCode = 404; res.end('nope');
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, exe, port: srv.address().port })));
}

async function run(label, server, expect) {
  const target = path.join(os.tmpdir(), `lumacut-target-${Date.now()}.exe`);
  fs.writeFileSync(target, 'old build');
  const app = await electron.launch({ executablePath: require(path.join(root, 'node_modules', 'electron')), args: [root, '--no-sandbox'],
    env: { ...process.env, LUMACUT_UPDATE_API: `http://127.0.0.1:${server.port}`, LUMACUT_UPDATE_MODE: 'portable-test', LUMACUT_UPDATE_TARGET: target, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await win.setViewportSize({ width: 1600, height: 960 }).catch(() => {});
  await win.waitForSelector('.topbar');
  await win.click('.icon-btn[title^="App settings"], .icon-btn[title^="Update"]');
  await win.waitForSelector('.update-card');
  await win.click('.update-card button:has-text("Check for updates")');
  await win.waitForSelector('.update-msg:not(:has-text("Looking"))', { timeout: 20000 });
  const msg = await win.textContent('.update-card');
  await expect(win, msg, target, app);
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.__forceClose = true; w.close(); });
  await app.close().catch(() => {});
}

(async () => {
  console.log('Update available → download → verify → install');
  let s = await mockServer({ version: '9.9.9' });
  await run('available', s, async (win, msg, target) => {
    check(/Version 9\.9\.9 is available/.test(msg) && /Faster timeline/.test(msg), 'newer release found, release notes shown');
    await win.screenshot({ path: path.join(shots, 'ui_update_available.png') });
    await win.click('.update-card button:has-text("Download")');
    await win.waitForSelector('.update-msg.ok:has-text("downloaded and verified")', { timeout: 30000 });
    check(true, 'download completed and SHA-256 verified');
    const dl = path.join(path.dirname(target), '.LumaCut-9.9.9.download');
    check(fs.existsSync(dl) && fs.readFileSync(dl).equals(s.exe), 'downloaded file is byte-identical to the release asset');
    await win.screenshot({ path: path.join(shots, 'ui_update_ready.png') });
    await win.click('.update-card button:has-text("Restart & update")');
    await win.waitForTimeout(500);
    const st = await win.evaluate(() => window.lumacut.updateState());
    const script = st.script && fs.readFileSync(st.script, 'utf8');
    check(st.status === 'installing' && script.includes(dl) && script.includes(target) && /move \/Y/.test(script) && /start ""/.test(script), 'install step writes the swap-and-relaunch script for the portable .exe');
    fs.rmSync(dl, { force: true }); fs.rmSync(st.script, { force: true });
  });
  s.srv.close();

  console.log('Corrupted download is rejected');
  s = await mockServer({ version: '9.9.9', corrupt: true });
  await run('corrupt', s, async (win, msg, target) => {
    await win.click('.update-card button:has-text("Download")');
    await win.waitForSelector('.update-msg.warn', { timeout: 30000 });
    const t = await win.textContent('.update-msg.warn');
    check(/checksum mismatch/.test(t) && !fs.existsSync(path.join(path.dirname(target), '.LumaCut-9.9.9.download')), 'checksum mismatch → error, partial file deleted');
  });
  s.srv.close();

  console.log('Already up to date');
  s = await mockServer({ version: '0.0.1' });
  await run('none', s, async (win, msg) => { check(/up to date/.test(msg), 'older/equal release → "You\'re up to date"'); });
  s.srv.close();

  console.log(failures ? `${failures} check(s) FAILED` : 'Update E2E OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
