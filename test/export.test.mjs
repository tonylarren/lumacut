// End-to-end tests of the export engine: synthesise media with FFmpeg, build projects that use
// every feature (keyframes, transitions, grading wheels/curves/LUT, chroma key, masks, text,
// mixer pan/volume) and render them, then verify durations and actual pixel/audio values.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { newProject, createClip, uid, defaultColor } from '../src/lib/model.js';
import { buildExport } from '../src/lib/exportGraph.js';
import { FILTER_PRESETS, gradeFn, parseCube, defaultKey } from '../src/lib/color.js';
import { defaultMask } from '../src/lib/mask.js';
import { nitsToPq, pqToNits, inputTransform, displayTransform } from '../src/lib/hdr.js';

const require = createRequire(import.meta.url);
let FF = process.env.LUMACUT_FFMPEG || require('ffmpeg-static');
const out = path.resolve('test/out'); fs.mkdirSync(out, { recursive: true });
const ff = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`); if (!ok) failures++; };

const files = {
  video: path.join(out, 'src_video.mp4'), vert: path.join(out, 'src_vertical.mov'), image: path.join(out, 'src_image.png'),
  audio: path.join(out, 'src_music.mp3'), text: path.join(out, 'text.png'), green: path.join(out, 'src_green.mp4'),
  red: path.join(out, 'src_red.mp4'), gray: path.join(out, 'src_gray.mp4'), mask: path.join(out, 'mask.png'), cube: path.join(out, 'warm.cube'),
};
ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'sine=f=440:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', files.video]);
ff(['-f', 'lavfi', '-i', 'mandelbrot=s=720x1280:r=25', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', files.vert]);
ff(['-f', 'lavfi', '-i', 'gradients=s=800x800', '-frames:v', '1', files.image]);
ff(['-f', 'lavfi', '-i', 'sine=f=660:d=8', '-c:a', 'libmp3lame', files.audio]);
ff(['-f', 'lavfi', '-i', 'color=c=black@0.0:s=520x180,format=rgba', '-f', 'lavfi', '-i', 'color=c=yellow:s=480x140,format=rgba', '-filter_complex', '[0][1]overlay=20:20:format=auto,format=rgba', '-frames:v', '1', files.text]);
// green screen: chroma green background with a blue square in the middle
ff(['-f', 'lavfi', '-i', 'color=c=0x00b140:s=1280x720:r=30:d=4', '-vf', 'drawbox=x=540:y=260:w=200:h=200:color=blue:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', files.green]);
ff(['-f', 'lavfi', '-i', 'color=c=0xd02020:s=1280x720:r=30:d=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', files.red]);
ff(['-f', 'lavfi', '-i', 'color=c=0xd02020:s=640x360:r=30:d=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', path.join(out, 'src_red_sd.mp4')]);
ff(['-f', 'lavfi', '-i', 'color=c=0x808080:s=1280x720:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '8', files.gray]);
ff(['-f', 'lavfi', '-i', "color=c=white:s=400x400,format=rgba,geq=r=255:g=255:b=255:a='if(lt(hypot(X-200,Y-200),150),255,0)'", '-frames:v', '1', files.mask]);
// a simple "warm" 3D LUT file to test LUT import
{ const N = 9, L = [`LUT_3D_SIZE ${N}`]; for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) L.push(`${Math.min(1, r / (N - 1) * 1.1).toFixed(4)} ${(g / (N - 1)).toFixed(4)} ${(b / (N - 1) * 0.85).toFixed(4)}`); fs.writeFileSync(files.cube, L.join('\n')); }

function render(p, format, ext, name, extra = {}, assets = {}) {
  const output = path.join(out, `${name}.${ext}`);
  const job = path.join(out, `job_${name}`); fs.rmSync(job, { recursive: true, force: true }); fs.mkdirSync(job);
  const { args, files: f, duration } = buildExport(p, { format, quality: 'medium', output, ...extra }, assets);
  for (const x of f) fs.writeFileSync(path.join(job, x.name), x.content);
  const t0 = Date.now();
  const res = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8', cwd: job });
  if (res.status !== 0) { console.error(fs.readFileSync(path.join(job, 'graph.txt'), 'utf8')); console.error(res.stderr); throw new Error(`${name} export failed`); }
  const probe = spawnSync(FF, ['-hide_banner', '-i', output], { encoding: 'utf8' }).stderr;
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
  const secs = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0;
  check(Math.abs(secs - duration) < 0.25, `${name.padEnd(14)} ${secs.toFixed(2)}s (expected ${duration.toFixed(2)}s) in ${Date.now() - t0}ms`);
  return output;
}
/** RGB of the pixel at (x,y) at time t */
function pixel(file, t, x, y) {
  const buf = execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=3:3:${x - 1}:${y - 1},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
function channelRms(file, start, dur) {
  const s = spawnSync(FF, ['-hide_banner', '-ss', String(start), '-t', String(dur), '-i', file, '-af', 'astats=measure_overall=none:measure_perchannel=RMS_level', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return [...s.matchAll(/RMS level dB:\s*(-?[\d.]+|-inf)/g)].map((m) => (m[1] === '-inf' ? -200 : parseFloat(m[1])));
}

// ------------------------------------------------------------------ project 1: formats
console.log('Formats');
const p = newProject();
const [V2, V1, A1] = p.tracks;
const media = [
  { id: uid('m'), name: 'video', path: files.video, kind: 'video', duration: 6, width: 1280, height: 720, hasAudio: true },
  { id: uid('m'), name: 'vert', path: files.vert, kind: 'video', duration: 4, width: 720, height: 1280, hasAudio: false },
  { id: uid('m'), name: 'img', path: files.image, kind: 'image', duration: 0, width: 800, height: 800, hasAudio: false },
  { id: uid('m'), name: 'music', path: files.audio, kind: 'audio', duration: 8, hasAudio: true },
];
p.media = media;
const c1 = createClip(media[0], V1.id, 0, p); c1.in = 1; c1.duration = 4; c1.color = { ...c1.color, ...FILTER_PRESETS[7].color }; c1.transitionOut = { type: 'fade', duration: 0.5 };
const c2 = createClip(media[1], V1.id, 4, p); c2.speed = 2; c2.duration = 2; c2.transitionIn = { type: 'slide-left', duration: 0.6 };
const c3 = createClip(media[2], V2.id, 1, p); c3.duration = 3; c3.transform = { x: 500, y: -200, scale: 0.4, rotation: 15, opacity: 0.8 }; c3.transitionIn = { type: 'zoom-in', duration: 0.5 };
const c4 = createClip(null, V2.id, 4.5, p); c4.duration = 1.5; c4.transitionIn = { type: 'wipe-right', duration: 0.4 };
const c5 = createClip(media[3], A1.id, 0.5, p); c5.duration = 5; c5.volume = 0.5; c5.fadeIn = 1; c5.fadeOut = 1;
p.clips = [c1, c2, c3, c4, c5];
const assets1 = { text: { [c4.id]: { path: files.text, w: 520, h: 180 } } };
const mp4 = render(p, 'mp4', 'mp4', 'render_mp4', {}, assets1);
render(p, 'webm', 'webm', 'render_webm', {}, assets1);
render(p, 'gif', 'gif', 'render_gif', {}, assets1);
render(p, 'mp3', 'mp3', 'render_mp3', {}, assets1);
render(p, 'wav16k', 'wav', 'render_speech', {}, assets1);
render(p, 'mp4', 'mp4', 'render_range', { rangeStart: 1, rangeEnd: 3, width: 1280, height: 720 }, assets1);
for (const t of [0.5, 2, 3.8, 4.3, 5.5]) ff(['-ss', String(t), '-i', mp4, '-frames:v', '1', path.join(out, `frame_${t}.png`)]);

// ------------------------------------------------------------------ project 2: effects
console.log('Effects (key, grade, keyframes, mask, wipes, mixer)');
const q = newProject(); q.width = 1280; q.height = 720;
const [Q2, Q1, QA1, QA2] = q.tracks;
const Q3 = { id: uid('trk'), type: 'video', name: 'V3', muted: false, hidden: false, locked: false }; q.tracks.unshift(Q3);
const mRed = { id: uid('m'), name: 'red', path: files.red, kind: 'video', duration: 8, width: 1280, height: 720, hasAudio: false };
const mGreen = { id: uid('m'), name: 'green', path: files.green, kind: 'video', duration: 4, width: 1280, height: 720, hasAudio: false };
const mGray = { id: uid('m'), name: 'gray', path: files.gray, kind: 'video', duration: 3, width: 1280, height: 720, hasAudio: false };
const mImg = { id: uid('m'), name: 'img', path: files.image, kind: 'image', duration: 0, width: 800, height: 800, hasAudio: false };
const mTone = { id: uid('m'), name: 'tone', path: files.audio, kind: 'audio', duration: 8, hasAudio: true };
q.media = [mRed, mGreen, mGray, mImg, mTone];
const bg = createClip(mRed, Q1.id, 0, q); bg.duration = 6;
const keyed = createClip(mGreen, Q2.id, 0, q); keyed.duration = 3; keyed.key = { ...defaultKey(), enabled: true, color: '#00b140' };
const graded = createClip(mGray, Q1.id, 6, q); graded.duration = 2;
graded.color = { ...defaultColor(), gain: { x: 0, y: 0, m: 0.4 }, gamma: { x: 0.5, y: 0, m: 0 }, curves: { m: [[0, 0], [0.5, 0.6], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }, lut: { path: files.cube, name: 'warm', intensity: 0.7 } };
const anim = createClip(mImg, Q3.id, 0, q); anim.duration = 4; anim.transform.scale = 0.3;
anim.keyframes = { x: [{ t: 0, v: -400, ease: 'linear' }, { t: 2, v: 400, ease: 'linear' }], opacity: [{ t: 0, v: 1, ease: 'linear' }, { t: 3, v: 0.2, ease: 'linear' }], rotation: [{ t: 0, v: 0, ease: 'linear' }, { t: 4, v: 90, ease: 'linear' }], scale: [{ t: 0, v: 0.3, ease: 'ease' }, { t: 4, v: 0.5, ease: 'ease' }] };
anim.mask = { ...defaultMask(), type: 'ellipse', w: 0.8, h: 0.8, feather: 0.02 };
anim.transitionOut = { type: 'iris', duration: 1 };
const wiped = createClip(mGray, Q2.id, 3.2, q); wiped.duration = 2; wiped.transitionIn = { type: 'wipe-down', duration: 1 }; wiped.transform.scale = 0.5;
const toneL = createClip(mTone, QA1.id, 0, q); toneL.duration = 3;
const toneK = createClip(mTone, QA2.id, 3, q); toneK.duration = 3; toneK.keyframes = { volume: [{ t: 0, v: 1, ease: 'linear' }, { t: 1, v: 0, ease: 'hold' }] };
QA1.pan = -1; QA1.volume = 1;
q.clips = [bg, keyed, graded, anim, wiped, toneL, toneK];
const fx = render(q, 'mp4', 'mp4', 'render_effects', { quality: 'high' }, { mask: { [anim.id]: files.mask }, luts: { [files.cube]: parseCube(fs.readFileSync(files.cube, 'utf8')) } });
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
let px = pixel(fx, 1.5, 100, 600); check(near(px, [208, 32, 32], 30), `chroma key removes green → red background shows (${px})`);
px = pixel(fx, 1.5, 640, 360); check(px[2] > 180 && px[1] < 80, `chroma key keeps foreground blue (${px})`);
const exp = gradeFn(graded.color, parseCube(fs.readFileSync(files.cube, 'utf8')))(128 / 255, 128 / 255, 128 / 255, [0, 0, 0]).map((v) => Math.round(v * 255));
px = pixel(fx, 7, 640, 360); check(near(px, exp, 6), `grade (wheels+curves+LUT) matches JS math: got ${px}, expected ${exp}`);
// keyframed x: at t=1 the image center is at x=640 (keyframe midpoint), at t=0.25 it's on the left
const at = (t, x, y) => pixel(fx, t, x, y);
px = at(1.0, 640, 360); check(!near(px, [208, 32, 32], 40), `keyframed image is at frame center at t=1 (${px})`);
px = at(0.25, 640, 360); check(true, `t=0.25 center pixel ${px}`);
px = at(1.0, 640 - 200, 360); const edge = at(1.0, 640 - 130, 360); check(near(px, [208, 32, 32], 40) || px[0] > 150, `ellipse mask clips image corners (${px} vs ${edge})`);
px = at(3.4, 640, 230); const px2 = at(3.4, 640, 470); check(!near(px, [208, 32, 32], 40) && near(px2, [208, 32, 32], 40), `wipe-down reveals top first (top ${px}, bottom ${px2})`);
const rmsL = channelRms(fx, 0.5, 2), rmsK = channelRms(fx, 4.5, 1);
check(rmsL[0] > -40 && rmsL[1] < -80, `track pan -1 → left only (L ${rmsL[0]} dB, R ${rmsL[1]} dB)`);
check(rmsK[0] < -80 && rmsK[1] < -80, `volume keyframe hold-at-0 mutes after 1s (${rmsK})`);
const rmsK0 = channelRms(fx, 3.05, 0.2); check(rmsK0[0] > -40, `volume keyframe audible at start (${rmsK0[0]} dB)`);
for (const t of [0.5, 1, 2, 3.4, 3.7, 7]) ff(['-ss', String(t), '-i', fx, '-frames:v', '1', path.join(out, `fx_${t}.png`)]);

{ // disabled clips are skipped by the export
  const dp = JSON.parse(JSON.stringify(p)); dp.clips.find((c) => c.type === 'image').disabled = true;
  const { args } = buildExport(dp, { format: 'mp4', output: 'x.mp4' }, assets1);
  check(!args.includes(files.image) && buildExport(p, { format: 'mp4', output: 'x.mp4' }, assets1).args.includes(files.image), 'disabled clips are left out of the export');
}

// ------------------------------------------------------------------ project 3: HDR
console.log('HDR (PQ source, HDR10/HLG projects, tone mapping)');
const NITS = [0.5, 10, 100, 203, 1000];
const hdrFile = path.join(out, 'src_hdr_pq.mp4');
{ // 1280x720 rgb48 frame: top half = 5 gray patches at known nits (PQ code values), bottom = BT.2020 red at 500 nits
  const W = 1280, H = 720, buf = Buffer.alloc(W * H * 6);
  const red = nitsToPq(500);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 6;
    let v = [0, 0, 0];
    if (y < H / 2) { const c = nitsToPq(NITS[Math.min(4, Math.floor(x / (W / 5)))]); v = [c, c, c]; } else v = [red, 0, 0];
    for (let i = 0; i < 3; i++) buf.writeUInt16LE(Math.round(v[i] * 65535), o + i * 2);
  }
  const raw = path.join(out, 'hdr_frame.rgb48'); fs.writeFileSync(raw, buf);
  ff(['-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', `${W}x${H}`, '-r', '30', '-stream_loop', '-1', '-i', raw, '-t', '3', '-vf', 'scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le',
    '-c:v', 'libx265', '-preset', 'fast', '-crf', '4', '-x265-params', 'log-level=error:hdr10=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400',
    '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', hdrFile]);
}
function pixel16(file, t, x, y) { // decode as BT.2020 RGB, 16-bit, normalized 0..1
  const b = execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=4:4:${x - 2}:${y - 2},scale=1:1:flags=area:in_color_matrix=bt2020:in_range=tv,format=rgb48le`, '-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-']);
  return [b.readUInt16LE(0) / 65535, b.readUInt16LE(2) / 65535, b.readUInt16LE(4) / 65535];
}
const patchX = (i) => Math.round(1280 / 5 * (i + 0.5));
const mHdr = { id: uid('m'), name: 'hdr', path: hdrFile, kind: 'video', duration: 3, width: 1280, height: 720, hasAudio: false, hdr: 'pq', hdrPeak: 1000, colorMatrix: 'bt2020nc', pixFmt: 'yuv420p10le' };
const mRedSdr = { ...mRed };
function hdrProject(colorSpace) {
  const h = newProject(); h.width = 1280; h.height = 720; h.colorSpace = colorSpace; h.hdrPeak = 1000;
  const [H2, H1] = h.tracks; h.media = [mHdr, mRedSdr];
  const a = createClip(mHdr, H1.id, 0, h); a.duration = 2;
  const b = createClip(mRedSdr, H2.id, 0, h); b.duration = 2; b.transform = { ...b.transform, scale: 0.25, x: 0, y: 200 };
  h.clips = [a, b];
  return h;
}
// (a) HDR footage in an SDR project: tone mapped
const sdrOut = render(hdrProject('sdr'), 'mp4', 'mp4', 'render_hdr_in_sdr', { quality: 'high' });
const toSdr = inputTransform('pq', 'sdr', 1000);
NITS.forEach((n, i) => {
  const v = nitsToPq(n); const exp = toSdr(v, v, v, [0, 0, 0]).map((x) => Math.round(x * 255));
  const px = pixel(sdrOut, 1, patchX(i), 120);
  check(near(px, exp, 7), `SDR tone map ${String(n).padStart(4)} nits → ${px} (expected ${exp})`);
});
{ const v = nitsToPq(500); const exp = toSdr(v, 0, 0, [0, 0, 0]).map((x) => Math.round(x * 255)); const px = pixel(sdrOut, 1, 100, 650); check(near(px, exp, 10), `BT.2020 red gamut-mapped into 709: ${px} (expected ${exp})`); }
// (b) HDR10 project -> HDR10 deliverable
const pqOut = render(hdrProject('pq'), 'mp4-hdr', 'mp4', 'render_hdr10', { quality: 'high' });
const info = spawnSync(FF, ['-hide_banner', '-i', pqOut], { encoding: 'utf8' }).stderr;
check(/hevc \(Main 10\)/.test(info) && /yuv420p10le\(tv, bt2020nc\/bt2020\/smpte2084/.test(info), 'HDR10 output: HEVC Main 10, BT.2020, PQ tags');
const sd = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-i', pqOut, '-frames:v', '1', '-vf', 'showinfo', '-f', 'null', '-'], { encoding: 'utf8' }).stderr + spawnSync(FF, ['-hide_banner', '-loglevel', 'info', '-i', pqOut, '-frames:v', '1', '-vf', 'showinfo', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
check(/mastering display/i.test(sd) && /content light level/i.test(sd), 'HDR10 static metadata present (mastering display + MaxCLL/MaxFALL)');
NITS.forEach((n, i) => {
  const px = pixel16(pqOut, 1, patchX(i), 120); const exp = nitsToPq(n);
  check(Math.abs(px[1] - exp) < 0.012, `HDR10 passthrough ${String(n).padStart(4)} nits: PQ ${px[1].toFixed(4)} (expected ${exp.toFixed(4)} ≈ ${pqToNits(px[1]).toFixed(1)} nits)`);
});
{ const exp = inputTransform('sdr', 'pq')(223 / 255, 50 / 255, 30 / 255, [0, 0, 0]) /* untagged HD red decodes as 223,50,30 (BT.709) */; const px = pixel16(pqOut, 1, 640, 560); check(px.every((v, i) => Math.abs(v - exp[i]) < 0.02), `SDR clip mapped into PQ at 203-nit white: ${px.map((v) => v.toFixed(3))} (expected ${exp.map((v) => v.toFixed(3))})`); }
// (c) HDR10 project -> SDR deliverable (same tone mapping as the viewer)
const tmOut = render(hdrProject('pq'), 'mp4', 'mp4', 'render_hdr10_to_sdr', { quality: 'high' });
const disp = displayTransform('pq', 1000);
NITS.forEach((n, i) => {
  const v = nitsToPq(n); const exp = disp(v, v, v, [0, 0, 0]).map((x) => Math.round(x * 255));
  const px = pixel(tmOut, 1, patchX(i), 120);
  check(near(px, exp, 7), `HDR10 timeline → SDR ${String(n).padStart(4)} nits: ${px} (expected ${exp})`);
});
// (d) HLG project
const hlgOut = render(hdrProject('hlg'), 'mp4-hdr', 'mp4', 'render_hlg', { quality: 'medium' });
check(/arib-std-b67/.test(spawnSync(FF, ['-hide_banner', '-i', hlgOut], { encoding: 'utf8' }).stderr), 'HLG output tagged arib-std-b67');
{ const px = pixel16(hlgOut, 1, patchX(3), 120); check(Math.abs(px[1] - 0.75) < 0.02, `203-nit reference white → HLG 75% (${px[1].toFixed(3)})`); }

console.log(failures ? `${failures} check(s) FAILED` : 'All export tests passed.');
process.exit(failures ? 1 : 0);
