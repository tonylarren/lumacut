#!/usr/bin/env node
// Downloads a static FFmpeg build for a target platform/arch into vendor/ffmpeg/<platform>-<arch>/
// so it can be bundled into the packaged app (works for cross-builds, e.g. Windows .exe from Linux).
// Usage: node scripts/fetch-ffmpeg.js [platform] [arch]     e.g. win32 x64 | linux x64 | darwin arm64
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const platform = process.argv[2] || process.platform;
const arch = process.argv[3] || process.arch;
const root = path.resolve(__dirname, '..');
const exe = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const dest = path.join(root, 'vendor', 'ffmpeg', `${platform}-${arch}`);
if (fs.existsSync(path.join(dest, exe))) { console.log(`ffmpeg already present: ${path.join(dest, exe)}`); process.exit(0); }

// Re-run ffmpeg-static's installer in a scratch copy of the package with the target platform.
const src = path.join(root, 'node_modules', 'ffmpeg-static');
const work = path.join(root, 'vendor', `.ffmpeg-static-${platform}-${arch}`);
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
for (const f of ['install.js', 'package.json', 'index.js']) fs.copyFileSync(path.join(src, f), path.join(work, f));
console.log(`Downloading FFmpeg for ${platform}-${arch}…`);
execFileSync(process.execPath, ['install.js'], { cwd: work, stdio: 'inherit', env: { ...process.env, npm_config_platform: platform, npm_config_arch: arch, CI: '1' } });
fs.mkdirSync(dest, { recursive: true });
fs.copyFileSync(path.join(work, exe), path.join(dest, exe));
for (const f of ['ffmpeg.LICENSE', 'ffmpeg.README']) if (fs.existsSync(path.join(work, f))) fs.copyFileSync(path.join(work, f), path.join(dest, f));
if (platform !== 'win32') fs.chmodSync(path.join(dest, exe), 0o755);
fs.rmSync(work, { recursive: true, force: true });
console.log(`✓ ${path.join(dest, exe)} (${(fs.statSync(path.join(dest, exe)).size / 1e6).toFixed(1)} MB)`);
