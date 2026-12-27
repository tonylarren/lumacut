// Beat detection: onset strength (log spectral flux) -> tempo (autocorrelation with a tempo prior)
// -> beat tracking (dynamic programming, Ellis 2007) -> downbeats (bass accent per bar phase).
// Pure JS so it runs in the app and in Node tests. Input: mono PCM samples at `sr` Hz.

const FRAME = 1024;
const HOP = 128;

/** In-place iterative radix-2 FFT (re, im of length n = power of two). */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Onset strength envelopes: full band and bass band (for downbeats), one value per hop. */
export function onsetEnvelope(samples, sr) {
  const nFrames = Math.max(0, Math.floor((samples.length - FRAME) / HOP) + 1);
  const bins = FRAME / 2;
  const maxBin = Math.min(bins, Math.round((6000 / sr) * FRAME));
  const bassBin = Math.max(2, Math.round((180 / sr) * FRAME));
  const win = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1));
  const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
  let prev = new Float32Array(maxBin), cur = new Float32Array(maxBin);
  const env = new Float32Array(nFrames), bass = new Float32Array(nFrames), rms = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    const off = f * HOP;
    let e = 0;
    for (let i = 0; i < FRAME; i++) { const s = samples[off + i]; re[i] = s * win[i]; im[i] = 0; e += s * s; }
    rms[f] = Math.sqrt(e / FRAME);
    fft(re, im);
    let flux = 0, bflux = 0;
    for (let k = 1; k < maxBin; k++) {
      const v = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = v;
      const d = v - prev[k];
      if (d > 0) { flux += d; if (k < bassBin) bflux += d; }
    }
    env[f] = f === 0 ? 0 : flux; bass[f] = f === 0 ? 0 : bflux;
    const t = prev; prev = cur; cur = t;
  }
  return { env: normalize(detrend(env, sr)), bass: normalize(detrend(bass, sr)), rms, fps: sr / HOP };
}

/** Subtract a ~0.4 s moving average and half-wave rectify. */
function detrend(x, sr) {
  const w = Math.max(3, Math.round((0.4 * sr) / HOP));
  const out = new Float32Array(x.length);
  let acc = 0;
  for (let i = 0; i < x.length; i++) {
    acc += x[i]; if (i >= w) acc -= x[i - w];
    const mean = acc / Math.min(i + 1, w);
    out[i] = Math.max(0, x[i] - mean);
  }
  return out;
}
function normalize(x) {
  let s = 0; for (const v of x) s += v * v;
  const sd = Math.sqrt(s / Math.max(1, x.length)) || 1;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] / sd;
  return out;
}

/** Tempo (BPM) from the onset envelope's autocorrelation, weighted by a log-normal prior around 120 BPM. */
export function estimateTempo(env, fps, { min = 60, max = 200, prior = 120 } = {}) {
  const minLag = Math.floor((60 * fps) / max), maxLag = Math.ceil((60 * fps) / min);
  const n = env.length;
  const ac = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (n - lag || 1);
  }
  let best = -1, bestLag = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / prior) / 1.0, 2));
    const score = ac[lag] * w;
    if (score > best) { best = score; bestLag = lag; }
  }
  // parabolic refinement
  const a = ac[bestLag - 1], b = ac[bestLag], c = ac[bestLag + 1];
  const den = a - 2 * b + c;
  const lag = den ? bestLag + 0.5 * (a - c) / den : bestLag;
  return (60 * fps) / Math.max(1, lag);
}

/** Dynamic-programming beat tracker: returns beat frame indices. */
export function trackBeats(env, fps, bpm, tightness = 100) {
  const period = (60 * fps) / bpm;
  const n = env.length;
  const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2), hi = Math.round(2 * period);
  for (let t = 0; t < n; t++) {
    let best = 0, arg = -1;
    for (let p = t - hi; p <= t - lo; p++) {
      if (p < 0) continue;
      const d = Math.log((t - p) / period);
      const s = score[p] - tightness * d * d;
      if (arg < 0 || s > best) { best = s; arg = p; }
    }
    score[t] = env[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // start backtracking from the best score in the last period
  let t = n - 1, bestEnd = -Infinity;
  for (let i = Math.max(0, n - Math.round(period)); i < n; i++) if (score[i] > bestEnd) { bestEnd = score[i]; t = i; }
  const beats = [];
  while (t >= 0) { beats.push(t); t = back[t]; }
  return beats.reverse();
}

/**
 * Analyze a song. Returns { bpm, beats: [seconds], strengths: [0..1], downbeats: [seconds], firstDownbeat: index }.
 * Beats in leading/trailing silence are dropped.
 */
export function analyzeBeats(samples, sr) {
  // Pad with 0.25 s of silence so a beat right at the start of the file is still detected.
  const PAD = 0.25, padN = Math.round(PAD * sr);
  const padded = new Float32Array(samples.length + padN);
  padded.set(samples, padN);
  samples = padded;
  const o = onsetEnvelope(samples, sr);
  const { bass, rms, fps } = o;
  // Beats in most music sit on the kick / bass: weight low-frequency onsets so off-beat hats don't win.
  const env = new Float32Array(o.env.length);
  for (let i = 0; i < env.length; i++) env[i] = o.env[i] + 1.5 * bass[i];
  if (env.length < fps * 2) return { bpm: 0, beats: [], strengths: [], downbeats: [], firstDownbeat: 0 };
  const bpm = estimateTempo(env, fps);
  const frames = trackBeats(env, fps, bpm);
  // Frame index -> attack time. The log-flux of a Hann-windowed frame peaks ~0.85 frame after the attack
  // enters (calibrated on sharp kick/snare attacks; constant across tempos).
  const toSec = (f) => (f * HOP + FRAME / 2) / sr - HOP / sr + 0.0435 - padN / sr;
  // drop beats in silence (start / end)
  let peakRms = 0; for (const v of rms) if (v > peakRms) peakRms = v;
  const loud = (f) => {
    const w = Math.round(fps * 0.15);
    let m = 0; for (let i = Math.max(0, f - w); i <= Math.min(rms.length - 1, f + w); i++) m = Math.max(m, rms[i]);
    return m > peakRms * 0.05;
  };
  let kept = frames.filter(loud);
  // refine each beat to the strongest onset within ±40 ms (sharpens timing)
  const rw = Math.round(fps * 0.04);
  kept = kept.map((f) => { let b = f, bv = env[f]; for (let i = Math.max(0, f - rw); i <= Math.min(env.length - 1, f + rw); i++) if (env[i] > bv) { bv = env[i]; b = i; } return b; });
  let maxS = 0; for (const f of kept) maxS = Math.max(maxS, env[f]);
  const strengths = kept.map((f) => Math.min(1, env[f] / (maxS || 1)));
  // downbeat phase: the beat position (0..3) with the most bass onset energy
  const acc = [0, 0, 0, 0];
  kept.forEach((f, i) => { let m = 0; for (let k = Math.max(0, f - 2); k <= Math.min(bass.length - 1, f + 2); k++) m = Math.max(m, bass[k]); acc[i % 4] += m; });
  const firstDownbeat = acc.indexOf(Math.max(...acc));
  const beats = kept.map((f) => Math.max(0, +toSec(f).toFixed(4)));
  return { bpm: +bpm.toFixed(1), beats, strengths: strengths.map((s) => +s.toFixed(3)), downbeats: beats.filter((_, i) => i % 4 === firstDownbeat), firstDownbeat };
}

/** Beat times on the timeline for an audio/video clip that has analyzed beats. every: 1 | 2 | 4 ('bar' = downbeats). */
export function clipBeatTimes(clip, beatsInfo, every = 1) {
  if (!beatsInfo || !beatsInfo.beats || !beatsInfo.beats.length) return [];
  const srcStart = clip.in, srcEnd = clip.in + clip.duration * clip.speed;
  const out = [];
  beatsInfo.beats.forEach((b, i) => {
    if (b < srcStart - 1e-6 || b > srcEnd + 1e-6) return;
    const rel = i - (every === 4 ? beatsInfo.firstDownbeat : 0);
    if (every > 1 && ((rel % every) + every) % every !== 0) return;
    out.push({ t: clip.start + (b - clip.in) / clip.speed, i, strength: beatsInfo.strengths[i] ?? 1, down: ((i - beatsInfo.firstDownbeat) % 4 + 4) % 4 === 0 });
  });
  return out;
}
