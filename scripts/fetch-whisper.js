#!/usr/bin/env node
// Downloads the whisper.cpp speech-to-text CLI for Windows (x64) plus the Microsoft Visual C++ runtime
// DLLs it needs (app-local, so captions work on a clean Windows install) into vendor/whisper/win32-x64/.
// Usage: node scripts/fetch-whisper.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const WHISPER_VERSION = 'v1.8.2';
const root = path.resolve(__dirname, '..');
const dest = path.join(root, 'vendor', 'whisper', 'win32-x64');
const tmp = path.join(root, 'vendor', '.whisper-dl');

function download(url, file) {
  // curl ships with Windows 10+, macOS and Linux and honours HTTPS_PROXY
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', file, url], { stdio: 'inherit' });
}
/** Minimal ZIP reader (stored + deflate). Returns { name: Buffer } for entries matching filter. */
function unzip(buf, filter) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (!filter(name)) continue;
    const lstart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(lstart, lstart + csize);
    out[name] = method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data);
  }
  return out;
}

if (fs.existsSync(path.join(dest, 'whisper-cli.exe')) && fs.existsSync(path.join(dest, "vcomp140.dll"))) {
  console.log('whisper already present:', dest); process.exit(0);
}
fs.mkdirSync(dest, { recursive: true }); fs.mkdirSync(tmp, { recursive: true });

console.log(`Downloading whisper.cpp ${WHISPER_VERSION} (Windows x64)…`);
const zipFile = path.join(tmp, 'whisper-bin-x64.zip');
download(`https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_VERSION}/whisper-bin-x64.zip`, zipFile);
const wanted = /(^|\/)(whisper-cli\.exe|whisper\.dll|ggml[^/]*\.dll)$/i;
const files = unzip(fs.readFileSync(zipFile), (n) => wanted.test(n));
if (!Object.keys(files).some((n) => /whisper-cli\.exe$/i.test(n))) throw new Error('whisper-cli.exe not found in archive');
for (const [n, data] of Object.entries(files)) fs.writeFileSync(path.join(dest, path.basename(n)), data);

console.log('Downloading Microsoft Visual C++ runtime (msvc-runtime wheel from PyPI)…');
const metaFile = path.join(tmp, 'msvc.json');
download('https://pypi.org/pypi/msvc-runtime/json', metaFile);
const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
const wheel = meta.urls.find((u) => u.filename.endsWith('win_amd64.whl'));
if (!wheel) throw new Error('msvc-runtime win_amd64 wheel not found');
const whlFile = path.join(tmp, wheel.filename);
download(wheel.url, whlFile);
const dlls = unzip(fs.readFileSync(whlFile), (n) => /\/(msvcp140|vcruntime140|vcruntime140_1|vcomp140)\.dll$/i.test(n));
for (const [n, data] of Object.entries(dlls)) fs.writeFileSync(path.join(dest, path.basename(n).toLowerCase()), data);
for (const need of ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcomp140.dll"]) if (!fs.existsSync(path.join(dest, need))) throw new Error('missing ' + need);

fs.writeFileSync(path.join(dest, 'README.txt'), `whisper.cpp ${WHISPER_VERSION} (MIT License, https://github.com/ggml-org/whisper.cpp)\nMicrosoft Visual C++ runtime DLLs (redistributable, app-local deployment)\n`);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('✓', fs.readdirSync(dest).join(', '));
