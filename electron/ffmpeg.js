// FFmpeg helpers that run in the Electron main process.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

function ffmpegPath() {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  if (process.env.LUMACUT_FFMPEG) return process.env.LUMACUT_FFMPEG;
  // Packaged app: ffmpeg is shipped in resources/ffmpeg/
  if (process.resourcesPath) {
    const bundled = path.join(process.resourcesPath, 'ffmpeg', exe);
    if (fs.existsSync(bundled)) return bundled;
  }
  try {
    const p = require('ffmpeg-static');
    if (p && fs.existsSync(p)) return p.replace('app.asar', 'app.asar.unpacked');
  } catch (_) { /* ignore */ }
  return 'ffmpeg';
}

function run(args, { onStderr, onStdout } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => { const s = d.toString(); stderr += s; if (stderr.length > 200000) stderr = stderr.slice(-100000); onStderr && onStderr(s); });
    proc.stdout.on('data', (d) => onStdout && onStdout(d.toString()));
    proc.on('error', reject);
    proc.on('close', (code) => resolve({ code, stderr, proc }));
  });
}

function parseTime(str) {
  const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(str);
  if (!m) return 0;
  return (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
}

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.bmp', '.webp', '.gif', '.tif', '.tiff'];
const AUDIO_EXT = ['.mp3', '.wav', '.aac', '.m4a', '.flac', '.ogg', '.opus', '.wma'];
const BROWSER_VIDEO_CODECS = ['h264', 'vp8', 'vp9', 'av1', 'theora'];

/** Probe a media file using `ffmpeg -i` (avoids shipping ffprobe). */
async function probe(file) {
  const { stderr } = await run(['-hide_banner', '-i', file]);
  const ext = path.extname(file).toLowerCase();
  const info = { path: file, name: path.basename(file), duration: 0, width: 0, height: 0, fps: 30, hasVideo: false, hasAudio: false, videoCodec: null, audioCodec: null, kind: 'video' };
  const dur = /Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/.exec(stderr);
  if (dur) info.duration = parseTime(dur[1]);
  const vline = /Stream #\S+.*?Video:\s*([^\n]+)/.exec(stderr);
  if (vline) {
    const line = vline[1];
    info.videoCodec = line.split(/[\s,(]/)[0];
    // pixel format + color tags, e.g. "yuv420p(tv, bt709, progressive)" or "yuvj420p(pc, bt470bg/bt470bg/smpte170m)"
    const pf = /,\s*([a-z0-9]+)\(([^)]*)\)/.exec(line) || /,\s*(yuv[a-z0-9]*|rgb[a-z0-9]*|gbr[a-z0-9]*|nv12|p010le)\b/.exec(line);
    if (pf) {
      info.pixFmt = pf[1];
      const tags = (pf[2] || '').split(/[,/]/).map((x) => x.trim());
      info.colorRange = tags.includes('pc') ? 'pc' : tags.includes('tv') ? 'tv' : null;
      info.colorMatrix = tags.find((x) => ['bt709', 'bt470bg', 'smpte170m', 'bt2020nc', 'bt2020c', 'fcc', 'smpte240m', 'bt601'].includes(x)) || null;
      info.colorTransfer = tags.find((x) => ['smpte2084', 'arib-std-b67', 'bt709', 'smpte170m', 'bt2020-10', 'iec61966-2-1', 'linear'].includes(x)) || null;
      info.bitDepth = /(1[0-6])le|p010|p016/.test(info.pixFmt) ? parseInt((/(1[0-6])le/.exec(info.pixFmt) || [0, 10])[1], 10) : 8;
    }
    // HDR: PQ (HDR10 / Dolby Vision base layer) or HLG, with peak brightness from the static metadata
    if (info.colorTransfer === 'smpte2084') info.hdr = 'pq';
    else if (info.colorTransfer === 'arib-std-b67') info.hdr = 'hlg';
    if (info.hdr) {
      const md = /max_luminance=([\d.]+)/.exec(stderr), cll = /MaxCLL=(\d+)/.exec(stderr);
      info.hdrPeak = md && +md[1] > 0 ? Math.round(+md[1]) : cll && +cll[1] > 0 ? +cll[1] : 1000;
    }
    const wh = /,\s*(\d{2,5})x(\d{2,5})/.exec(line);
    if (wh) { info.width = +wh[1]; info.height = +wh[2]; }
    const fps = /([\d.]+)\s*fps/.exec(line) || /([\d.]+)\s*tbr/.exec(line);
    if (fps) info.fps = parseFloat(fps[1]);
    // attached pictures (album art) are not real video
    info.hasVideo = !/attached pic/.test(line);
    const rot = /rotate\s*:\s*(-?\d+)/.exec(stderr) || /rotation of (-?[\d.]+)/.exec(stderr);
    if (rot && Math.abs(Math.round(+rot[1])) % 180 === 90) { const t = info.width; info.width = info.height; info.height = t; }
  }
  const aline = /Stream #\S+.*?Audio:\s*([^\n]+)/.exec(stderr);
  if (aline) { info.hasAudio = true; info.audioCodec = aline[1].split(/[\s,(]/)[0]; }
  if (IMAGE_EXT.includes(ext) || (info.hasVideo && info.duration <= 0.05 && !info.hasAudio)) { info.kind = 'image'; info.duration = 0; info.hasAudio = false; }
  else if (!info.hasVideo && info.hasAudio) info.kind = 'audio';
  else if (AUDIO_EXT.includes(ext)) info.kind = 'audio';
  if (!info.hasVideo && !info.hasAudio && info.kind !== 'image') throw new Error('Unsupported or unreadable media: ' + path.basename(file));
  info.needsProxy = info.kind === 'video' && (!BROWSER_VIDEO_CODECS.includes(info.videoCodec) || !!info.hdr || (info.bitDepth || 8) > 8);
  return info;
}

function hashFile(file) {
  let st = { size: 0, mtimeMs: 0 };
  try { st = fs.statSync(file); } catch (_) {}
  return crypto.createHash('md5').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex').slice(0, 16);
}

async function thumbnail(file, cacheDir, kind, duration) {
  const out = path.join(cacheDir, 'thumb_' + hashFile(file) + '.jpg');
  if (fs.existsSync(out)) return out;
  const ss = kind === 'video' ? Math.min(1, (duration || 0) / 3) : 0;
  const args = ['-hide_banner', '-y'];
  if (kind === 'video') args.push('-ss', String(ss));
  args.push('-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', out);
  await run(args);
  return fs.existsSync(out) ? out : null;
}

async function waveform(file, cacheDir) {
  const out = path.join(cacheDir, 'wave_' + hashFile(file) + '.png');
  if (fs.existsSync(out)) return out;
  await run(['-hide_banner', '-y', '-i', file, '-filter_complex', 'aformat=channel_layouts=mono,showwavespic=s=1200x80:colors=#5ee3a1', '-frames:v', '1', out]);
  return fs.existsSync(out) ? out : null;
}

/** Decode audio to mono float32 PCM (for beat detection). Returns a Buffer of f32le samples. */
function pcm(file, rate = 11025) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', 'pipe:1'], { windowsHide: true });
    const chunks = []; let err = '';
    proc.stdout.on('data', (d) => chunks.push(d));
    proc.stderr.on('data', (d) => { err += d.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('Could not decode audio: ' + err.split('\n')[0]))));
  });
}

/** Filmstrip sprite (N frames side by side) for timeline thumbnails; decodes keyframes only, so it is fast. */
const STRIP_FRAMES = 40, STRIP_H = 72;
async function strip(file, cacheDir, duration) {
  const out = path.join(cacheDir, 'strip_' + hashFile(file) + '.jpg');
  if (fs.existsSync(out)) return { path: out, count: STRIP_FRAMES, h: STRIP_H };
  const rate = Math.max(0.001, STRIP_FRAMES / Math.max(0.1, duration));
  await run(['-hide_banner', '-y', '-skip_frame', 'nokey', '-i', file, '-an', '-vf', `fps=${rate.toFixed(6)},scale=-2:${STRIP_H},tile=${STRIP_FRAMES}x1`, '-frames:v', '1', '-q:v', '5', out]);
  if (!fs.existsSync(out)) { // some files have too few keyframes: fall back to decoding everything
    await run(['-hide_banner', '-y', '-i', file, '-an', '-vf', `fps=${rate.toFixed(6)},scale=-2:${STRIP_H},tile=${STRIP_FRAMES}x1`, '-frames:v', '1', '-q:v', '5', out]);
  }
  return fs.existsSync(out) ? { path: out, count: STRIP_FRAMES, h: STRIP_H } : null;
}

/**
 * Create a browser-playable H.264 proxy (like "optimized media" in pro NLEs).
 * HDR sources keep their PQ/HLG code values (BT.2020 RGB stored through an explicit BT.709 matrix with
 * unspecified transfer), so the preview applies the very same input transform/tone mapping as the export.
 */
async function proxy(file, cacheDir, onProgress, duration, hdr) {
  const out = path.join(cacheDir, 'proxy_' + hashFile(file) + (hdr ? '_hdrcv1' : '') + '.mp4');
  if (fs.existsSync(out)) return out;
  const tmp = out + '.part.mp4';
  const vf = hdr
    ? "scale='min(1280,iw)':-2:flags=bicubic,format=rgb48le,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_trc=unknown:color_primaries=unknown:range=tv"
    : "scale='min(1280,iw)':-2,format=yuv420p";
  const { code } = await run(['-hide_banner', '-y', '-i', file, '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', hdr ? '16' : '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', tmp], {
    onStderr: (s) => { const m = /time=(\d+:\d+:\d+(?:\.\d+)?)/.exec(s); if (m && duration) onProgress && onProgress(Math.min(1, parseTime(m[1]) / duration)); },
  });
  if (code !== 0) throw new Error('Proxy generation failed');
  fs.renameSync(tmp, out);
  return out;
}

let currentExport = null;
function exportVideo(args, duration, onProgress, cwd) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats', ...args], { windowsHide: true, cwd: cwd || undefined });
    currentExport = proc;
    let log = '';
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/); buf = lines.pop();
      for (const l of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(l);
        if (m && duration > 0) onProgress(Math.min(1, (+m[1] / 1e6) / duration));
      }
    });
    proc.stderr.on('data', (d) => { log += d.toString(); if (log.length > 400000) log = log.slice(-200000); });
    proc.on('error', (e) => { currentExport = null; reject(e); });
    proc.on('close', (code, signal) => {
      currentExport = null;
      if (code === 0) resolve({ ok: true });
      else if (signal || code === 255) resolve({ ok: false, cancelled: true, log: log.slice(-4000) });
      else resolve({ ok: false, log: log.slice(-6000) });
    });
  });
}
function cancelExport() { if (currentExport) { try { currentExport.stdin.write('q'); } catch (_) {} const p = currentExport; setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, 1500); } }

module.exports = { ffmpegPath, run, probe, thumbnail, waveform, proxy, strip, pcm, exportVideo, cancelExport, parseTime };
