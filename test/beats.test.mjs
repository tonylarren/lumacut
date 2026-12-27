// Beat detection accuracy on synthetic songs with known tempo, beat times and downbeats.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { analyzeBeats, clipBeatTimes } from '../src/lib/beats.js';

const require = createRequire(import.meta.url);
const FF = process.env.LUMACUT_FFMPEG || require('ffmpeg-static');
const out = path.resolve('test/out'); fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`); if (!ok) failures++; };
const SR = 11025;

/** Song: kick on every beat (accented on beat 1 of each bar), off-beat hats, bass drone; optional silent intro. */
export function makeSong(file, bpm, { seconds = 30, intro = 0, swing = 0, backbeat = false } = {}) {
  const P = 60 / bpm;
  const t = `(t-${intro})`;
  const ph = `mod(${t},${P})`;
  const accent = `if(lt(mod(${t},${4 * P}),${P / 2}),1,0.55)`;
  const kick = `${accent}*sin(2*PI*(50+120*exp(-40*${ph}))*${ph})*exp(-18*${ph})`;
  const hat = `0.18*(2*random(0)-1)*exp(-90*mod(${t}+${P / 2 + swing},${P}))`;
  const bass = `0.08*sin(2*PI*82.4*t)`;
  // backbeat: kick on beats 1 & 3, snare (noise + 180 Hz body) on 2 & 4
  const odd = `mod(floor(${t}/${P}),2)`;
  const snare = `(0.5*(2*random(1)-1)+0.4*sin(2*PI*180*${ph}))*exp(-22*${ph})`;
  const drums = backbeat ? `((1-${odd})*${kick}+${odd}*${snare})` : kick;
  const expr = `if(lt(t,${intro}),0,0.7*(${drums}+${hat}+${bass}))`;
  execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=44100:d=${seconds + intro}`, '-c:a', 'libmp3lame', '-b:a', '160k', file]);
  return { P, intro };
}
/** Decode like the app does: mono float32 at 11025 Hz. */
export function decode(file) {
  const buf = execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(SR), '-f', 'f32le', 'pipe:1'], { maxBuffer: 1 << 28 });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [bpm, opts] of [[128, {}], [90, { intro: 1.3 }], [150, {}], [100, { swing: 0.04 }], [174, { seconds: 20 }], [95, { backbeat: true }], [120, { backbeat: true, intro: 0.6 }]]) {
    const file = path.join(out, `song_${bpm}.mp3`);
    const { P, intro } = makeSong(file, bpm, opts);
    const t0 = Date.now();
    const r = analyzeBeats(decode(file), SR);
    const ms = Date.now() - t0;
    console.log(`${bpm} BPM${intro ? ` (+${intro}s silent intro)` : ''}${opts.swing ? ' (swung hats)' : ''}${opts.backbeat ? ' (kick/snare backbeat)' : ''}: detected ${r.bpm} BPM, ${r.beats.length} beats in ${ms} ms`);
    check(Math.abs(r.bpm - bpm) <= 1.5, `tempo within 1.5 BPM (${r.bpm})`);
    // every detected beat close to a true beat; nearly all true beats found
    const truth = []; for (let k = 0; intro + k * P <= intro + (opts.seconds || 30) - 0.05; k++) truth.push(intro + k * P);
    const errs = r.beats.map((b) => Math.min(...truth.map((x) => Math.abs(x - b))));
    const mean = errs.reduce((a, b) => a + b, 0) / errs.length, worst = Math.max(...errs);
    const signed = r.beats.map((b) => { const x = truth.reduce((m, y) => (Math.abs(y - b) < Math.abs(m - b) ? y : m), truth[0]); return b - x; });
    if (process.env.DEBUG) console.log('   signed offset ms (median):', (signed.sort((a, b) => a - b)[signed.length >> 1] * 1000).toFixed(1));
    check(mean < 0.015 && worst < 0.035, `beats land on the kicks (mean error ${(mean * 1000).toFixed(1)} ms, worst ${(worst * 1000).toFixed(1)} ms)`);
    check(r.beats.length >= truth.length - 1, `found ${r.beats.length} of ${truth.length} beats`);
    if (!intro) check(r.beats[0] < 0.012, `beat at the very start of the file is found (${r.beats[0]}s)`);
    if (intro) check(r.beats[0] > intro - 0.05, `no beats in the silent intro (first at ${r.beats[0]}s)`);
    const downErr = r.downbeats.map((b) => { const k = Math.round((b - intro) / P); return k % 4; });
    check(downErr.filter((k) => k === 0).length >= downErr.length * 0.9, `downbeats on beat 1 of each bar (${downErr.filter((k) => k === 0).length}/${downErr.length})`);
  }
  // timeline mapping for a trimmed, sped-up clip
  const info = { beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], strengths: new Array(8).fill(1), firstDownbeat: 0 };
  const m = clipBeatTimes({ start: 10, in: 1, duration: 1, speed: 2 }, info, 1).map((b) => b.t);
  check(JSON.stringify(m) === JSON.stringify([10, 10.25, 10.5, 10.75, 11]), `clip mapping with in-point and 2× speed (${m})`);
  const bars = clipBeatTimes({ start: 0, in: 0, duration: 4, speed: 1 }, info, 4).map((b) => b.t);
  check(JSON.stringify(bars) === JSON.stringify([0, 2]), `every bar → downbeats only (${bars})`);
  console.log(failures ? `${failures} check(s) FAILED` : 'All beat tests passed.');
  process.exit(failures ? 1 : 0);
}
