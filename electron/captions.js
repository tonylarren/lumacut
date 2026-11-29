// Auto-captions: speech-to-text with whisper.cpp (bundled whisper-cli) and ggml Whisper models
// downloaded on first use into the user's app-data folder.
const { app, net, dialog } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const MODELS = [
  { name: 'tiny', label: 'Tiny — fastest (75 MB)', size: 75 },
  { name: 'base', label: 'Base — balanced (142 MB)', size: 142 },
  { name: 'small', label: 'Small — accurate (466 MB)', size: 466 },
  { name: 'medium', label: 'Medium — most accurate, slow (1.5 GB)', size: 1500 },
  { name: 'tiny.en', label: 'Tiny English-only (75 MB)', size: 75 },
  { name: 'base.en', label: 'Base English-only (142 MB)', size: 142 },
  { name: 'small.en', label: 'Small English-only (466 MB)', size: 466 },
];
const MODEL_URL = (name) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${name}.bin`;

function whisperPath() {
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const candidates = [
    process.env.LUMACUT_WHISPER,
    process.resourcesPath && path.join(process.resourcesPath, 'whisper', exe),
    path.join(__dirname, '..', 'vendor', 'whisper', `${process.platform}-${process.arch}`, exe),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}
function modelsDir() {
  const d = process.env.LUMACUT_MODELS || path.join(app.getPath('userData'), 'models');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
const modelFile = (name) => path.join(modelsDir(), `ggml-${name}.bin`);

let current = null;
function setup(ipcMain, getWin, tempDir) {
  const send = (p) => { const w = getWin(); if (w) w.webContents.send('captions:progress', p); };

  ipcMain.handle('captions:info', () => {
    const dir = modelsDir();
    const known = MODELS.map((m) => ({ ...m, downloaded: fs.existsSync(modelFile(m.name)) }));
    const extra = fs.readdirSync(dir).filter((f) => /^ggml-.+\.bin$/.test(f)).map((f) => f.slice(5, -4))
      .filter((n) => !MODELS.some((m) => m.name === n)).map((n) => ({ name: n, label: `${n} (imported)`, downloaded: true }));
    return { available: !!whisperPath(), binary: whisperPath(), modelsDir: dir, models: [...known, ...extra] };
  });

  ipcMain.handle('captions:download', async (_e, name) => {
    if (!MODELS.some((m) => m.name === name)) throw new Error('Unknown model ' + name);
    const dest = modelFile(name);
    if (fs.existsSync(dest)) return dest;
    const part = dest + '.part';
    const res = await net.fetch(MODEL_URL(name));
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || 0;
    const out = fs.createWriteStream(part);
    let got = 0, lastSent = 0;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
        if (Date.now() - lastSent > 200) { lastSent = Date.now(); send({ phase: 'download', name, progress: total ? got / total : 0, bytes: got }); }
      }
    } finally { await new Promise((r) => out.end(r)); }
    if (total && got !== total) { fs.rmSync(part, { force: true }); throw new Error('Download incomplete'); }
    fs.renameSync(part, dest);
    send({ phase: 'download', name, progress: 1 });
    return dest;
  });

  ipcMain.handle('captions:importModel', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Import Whisper model (ggml .bin)', properties: ['openFile'], filters: [{ name: 'Whisper ggml model', extensions: ['bin'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const src = r.filePaths[0];
    let base = path.basename(src).replace(/\.bin$/i, '');
    if (!base.startsWith('ggml-')) base = 'ggml-' + base;
    const dest = path.join(modelsDir(), base + '.bin');
    fs.copyFileSync(src, dest);
    return base.slice(5);
  });

  ipcMain.handle('captions:transcribe', async (_e, opts) => {
    const bin = whisperPath();
    if (!bin) throw new Error('The speech-to-text engine is not included in this build.');
    const model = modelFile(opts.model);
    if (!fs.existsSync(model)) throw new Error('Model not downloaded: ' + opts.model);
    const outBase = path.join(fs.mkdtempSync(path.join(tempDir(), 'stt-')), 'captions');
    const threads = Math.max(1, Math.min(8, (os.cpus() || []).length - 1));
    const args = ['-m', model, '-f', opts.wav, '-l', opts.language || 'auto', '-osrt', '-of', outBase, '-ml', String(opts.maxLen || 42), '-sow', '-pp', '-t', String(threads)];
    if (opts.translate) args.push('-tr');
    send({ phase: 'transcribe', progress: 0 });
    const code = await new Promise((resolve, reject) => {
      const proc = spawn(bin, args, { windowsHide: true, cwd: path.dirname(bin) });
      current = proc;
      let log = '';
      const onData = (d) => {
        const s = d.toString(); log = (log + s).slice(-8000);
        const m = /progress\s*=\s*(\d+)%/.exec(s); if (m) send({ phase: 'transcribe', progress: Number(m[1]) / 100 });
      };
      proc.stdout.on('data', onData); proc.stderr.on('data', onData);
      proc.on('error', reject);
      proc.on('close', (c) => { current = null; if (c === 0) resolve(0); else reject(new Error(`Speech recognition failed (code ${c}).\n${log.slice(-1500)}`)); });
    });
    if (code !== 0) return null;
    const srt = fs.readFileSync(outBase + '.srt', 'utf8');
    send({ phase: 'transcribe', progress: 1 });
    return { srt };
  });
  ipcMain.handle('captions:cancel', () => { if (current) { try { current.kill(); } catch (_) {} } return true; });
}

module.exports = { setup, whisperPath, MODELS };
