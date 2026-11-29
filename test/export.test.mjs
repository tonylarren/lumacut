// End-to-end test of the export graph: synthesises media with FFmpeg, builds a multi-track
// project (video, image, text, audio, color grade, speed, transitions, rotation) and renders it.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { newProject, createClip, uid } from '../src/lib/model.js';
import { buildExport } from '../src/lib/exportGraph.js';
import { FILTER_PRESETS } from '../src/lib/color.js';

const require = createRequire(import.meta.url);
let FF = process.env.LUMACUT_FFMPEG || 'ffmpeg';
try { if (spawnSync(FF, ['-version']).status !== 0) throw 0; } catch { FF = require('ffmpeg-static'); }
const out = path.resolve('test/out'); fs.mkdirSync(out, { recursive: true });
const ff = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

const files = {
  video: path.join(out, 'src_video.mp4'), vert: path.join(out, 'src_vertical.mov'),
  image: path.join(out, 'src_image.png'), audio: path.join(out, 'src_music.mp3'), text: path.join(out, 'text.png'),
};
ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'sine=f=440:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', files.video]);
ff(['-f', 'lavfi', '-i', 'mandelbrot=s=720x1280:r=25', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', files.vert]);
ff(['-f', 'lavfi', '-i', 'gradients=s=800x800', '-frames:v', '1', files.image]);
ff(['-f', 'lavfi', '-i', 'sine=f=660:d=8', '-c:a', 'libmp3lame', files.audio]);
ff(['-f', 'lavfi', '-i', 'color=c=black@0.0:s=1920x1080,format=rgba', '-f', 'lavfi', '-i', 'color=c=yellow:s=520x180,format=rgba', '-filter_complex', '[0][1]overlay=700:450:format=auto,format=rgba', '-frames:v', '1', files.text]);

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
const c3 = createClip(media[2], V2.id, 1, p); c3.duration = 3; c3.transform = { x: 500, y: -200, scale: 0.4, rotation: 15, opacity: 0.8 }; c3.transitionIn = { type: 'fade', duration: 0.5 };
const c4 = createClip(null, V2.id, 4.5, p); c4.duration = 1.5; c4.transitionIn = { type: 'slide-up', duration: 0.4 };
const c5 = createClip(media[3], A1.id, 0.5, p); c5.duration = 5; c5.volume = 0.5; c5.fadeIn = 1; c5.fadeOut = 1;
p.clips = [c1, c2, c3, c4, c5];

function render(format, ext, extra = {}) {
  const output = path.join(out, `render_${format}.${ext}`);
  const { args, graph, duration } = buildExport(p, { format, quality: 'medium', output, ...extra }, { [c4.id]: files.text });
  const gpath = path.join(out, `graph_${format}.txt`);
  fs.writeFileSync(gpath, graph);
  const full = args.map((a) => (a === '__GRAPH__' ? gpath : a));
  const t0 = Date.now();
  const res = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...full], { encoding: 'utf8' });
  if (res.status !== 0) { console.error(graph); console.error(res.stderr); throw new Error(`${format} export failed`); }
  const probe = spawnSync(FF, ['-hide_banner', '-i', output], { encoding: 'utf8' }).stderr;
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
  const secs = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0;
  console.log(`✓ ${format.padEnd(9)} ${secs.toFixed(2)}s (expected ${duration.toFixed(2)}s) in ${Date.now() - t0}ms -> ${path.basename(output)}`);
  if (Math.abs(secs - duration) > 0.25) throw new Error(`${format}: wrong duration ${secs}`);
  return output;
}

const mp4 = render('mp4', 'mp4');
render('webm', 'webm');
render('gif', 'gif');
render('mp3', 'mp3');
render('mp4-range', 'mp4', { format: 'mp4', rangeStart: 1, rangeEnd: 3, width: 1280, height: 720 });
// Frame checks: grab stills at key times for visual inspection
for (const t of [0.5, 2, 3.8, 4.3, 5.5]) ff(['-ss', String(t), '-i', mp4, '-frames:v', '1', path.join(out, `frame_${t}.png`)]);
console.log('All export tests passed.');
