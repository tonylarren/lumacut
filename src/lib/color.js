// Color grading math shared by the preview (SVG feColorMatrix) and the export (FFmpeg filters),
// so what you see in the viewer is what you get in the render.

const mul = (a, b) => {
  const r = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
};

function saturationMatrix(s) {
  return [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s];
}
function hueMatrix(deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
}

/** Returns the 3x3 RGB matrix (row-major) for a clip's color settings. */
export function colorMatrix(c) {
  const b = c.brightness ?? 1;
  const temp = (c.temperature ?? 0) / 100, tint = (c.tint ?? 0) / 100;
  const diag = [(c.gainR ?? 1) * (1 + 0.25 * temp) * b, (c.gainG ?? 1) * (1 - 0.2 * tint) * b, (c.gainB ?? 1) * (1 - 0.25 * temp) * b];
  const D = [diag[0], 0, 0, 0, diag[1], 0, 0, 0, diag[2]];
  return mul(D, mul(hueMatrix(c.hue ?? 0), saturationMatrix(c.saturation ?? 1)));
}

const near = (a, b) => Math.abs(a - b) < 1e-4;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ---------------- Wheels (lift / gamma / gain) ----------------
export const defaultWheel = () => ({ x: 0, y: 0, m: 0 });
/** Hue direction (unit RGB offset, zero mean) for a wheel puck at angle a (0 = red, CCW). */
function wheelVector(w) {
  const amt = Math.min(1, Math.hypot(w.x, w.y));
  if (amt < 1e-6) return [0, 0, 0];
  const a = Math.atan2(w.y, w.x);
  const rgb = [0, 2.0944, 4.18879].map((o) => Math.cos(a - o)); // cosine hue wheel, mean 0
  return rgb.map((v) => v * amt);
}
function wheelParams(c) {
  const L = c.lift || defaultWheel(), G = c.gamma || defaultWheel(), K = c.gain || defaultWheel();
  const lv = wheelVector(L), gv = wheelVector(G), kv = wheelVector(K);
  return {
    lift: lv.map((v) => L.m * 0.5 + v * 0.25),
    gamma: gv.map((v) => Math.exp(G.m * 1.0 + v * 0.6)),
    gain: kv.map((v) => Math.max(0, 1 + K.m + v * 0.5)),
  };
}

// ---------------- Curves ----------------
export const defaultCurves = () => ({ m: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] });
const isIdentityCurve = (pts) => !pts || (pts.length === 2 && near(pts[0][0], 0) && near(pts[0][1], 0) && near(pts[1][0], 1) && near(pts[1][1], 1));
/** Monotone cubic (Fritsch–Carlson) interpolation through points -> evaluator. */
export function curveFn(points) {
  const p = (points || [[0, 0], [1, 1]]).slice().sort((a, b) => a[0] - b[0]);
  const n = p.length;
  if (n < 2) return (x) => x;
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-9) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// ---------------- .cube LUT files ----------------
export function parseCube(text) {
  let size = 0; const data = []; let dmin = [0, 0, 0], dmax = [1, 1, 1];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    if (/^LUT_3D_SIZE/i.test(line)) { size = parseInt(line.split(/\s+/)[1], 10); continue; }
    if (/^DOMAIN_MIN/i.test(line)) { dmin = line.split(/\s+/).slice(1).map(Number); continue; }
    if (/^DOMAIN_MAX/i.test(line)) { dmax = line.split(/\s+/).slice(1).map(Number); continue; }
    if (/^(TITLE|LUT_1D_SIZE|LUT_3D_INPUT_RANGE)/i.test(line)) { if (/^LUT_1D/i.test(line)) throw new Error('1D LUTs are not supported'); continue; }
    const v = line.split(/\s+/).map(Number);
    if (v.length >= 3 && v.every((x) => !isNaN(x))) data.push(v[0], v[1], v[2]);
  }
  if (!size || data.length !== size * size * size * 3) throw new Error('Invalid .cube file (expected a 3D LUT)');
  return { size, data: Float32Array.from(data), dmin, dmax };
}
/** Trilinear sample of a parsed LUT (r fastest). */
export function sampleLut(lut, r, g, b, out) {
  const N = lut.size, d = lut.data;
  const f = (v, i) => clamp01((v - lut.dmin[i]) / ((lut.dmax[i] - lut.dmin[i]) || 1)) * (N - 1);
  const x = f(r, 0), y = f(g, 1), z = f(b, 2);
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const x1 = Math.min(N - 1, x0 + 1), y1 = Math.min(N - 1, y0 + 1), z1 = Math.min(N - 1, z0 + 1);
  const fx = x - x0, fy = y - y0, fz = z - z0;
  for (let ch = 0; ch < 3; ch++) {
    const at = (i, j, k) => d[(i + j * N + k * N * N) * 3 + ch];
    const c00 = at(x0, y0, z0) * (1 - fx) + at(x1, y0, z0) * fx, c10 = at(x0, y1, z0) * (1 - fx) + at(x1, y1, z0) * fx;
    const c01 = at(x0, y0, z1) * (1 - fx) + at(x1, y0, z1) * fx, c11 = at(x0, y1, z1) * (1 - fx) + at(x1, y1, z1) * fx;
    out[ch] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
  }
  return out;
}

// ---------------- Full grade -> one baked 3D LUT ----------------
export function isIdentityColor(c) {
  if (!c) return true;
  const m = colorMatrix(c);
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const w = (x) => !x || (near(x.x, 0) && near(x.y, 0) && near(x.m, 0));
  const cv = c.curves || {};
  return m.every((v, i) => near(v, id[i])) && near(c.contrast ?? 1, 1) && w(c.lift) && w(c.gamma) && w(c.gain)
    && isIdentityCurve(cv.m) && isIdentityCurve(cv.r) && isIdentityCurve(cv.g) && isIdentityCurve(cv.b)
    && !(c.lut && c.lut.path && (c.lut.intensity ?? 1) > 0);
}

/** Returns fn(r,g,b,out) applying the whole grade (inputs/outputs 0..1). */
export function gradeFn(c, userLut) {
  const m = colorMatrix(c);
  const k = c.contrast ?? 1;
  const { lift, gamma, gain } = wheelParams(c);
  const cv = c.curves || {};
  const cm = isIdentityCurve(cv.m) ? null : curveFn(cv.m);
  const cc = ['r', 'g', 'b'].map((ch) => (isIdentityCurve(cv[ch]) ? null : curveFn(cv[ch])));
  const lutI = userLut && c.lut ? (c.lut.intensity ?? 1) : 0;
  const tmp = [0, 0, 0];
  return (r, g, b, out) => {
    let v0 = clamp01(m[0] * r + m[1] * g + m[2] * b), v1 = clamp01(m[3] * r + m[4] * g + m[5] * b), v2 = clamp01(m[6] * r + m[7] * g + m[8] * b);
    const v = [v0, v1, v2];
    for (let i = 0; i < 3; i++) {
      let x = clamp01((v[i] - 0.5) * k + 0.5);
      x = clamp01(gain[i] * (x + lift[i] * (1 - x)));
      x = Math.pow(x, 1 / gamma[i]);
      if (cm) x = clamp01(cm(x));
      if (cc[i]) x = clamp01(cc[i](x));
      v[i] = x;
    }
    if (lutI > 0) {
      sampleLut(userLut, v[0], v[1], v[2], tmp);
      for (let i = 0; i < 3; i++) v[i] = clamp01(v[i] + (tmp[i] - v[i]) * lutI);
    }
    out[0] = v[0]; out[1] = v[1]; out[2] = v[2];
    return out;
  };
}

/** Bake (optional input transform) + (optional grade) into an N^3 LUT (Float32Array, r fastest). */
export function bakeLut(c, userLut, N = 33, inputFn = null) {
  const fn = c && !isIdentityColor(c) ? gradeFn(c, userLut) : null;
  const data = new Float32Array(N * N * N * 3);
  const out = [0, 0, 0];
  let o = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    out[0] = r / (N - 1); out[1] = g / (N - 1); out[2] = b / (N - 1);
    if (inputFn) inputFn(out[0], out[1], out[2], out);
    if (fn) fn(out[0], out[1], out[2], out);
    data[o++] = clamp01(out[0]); data[o++] = clamp01(out[1]); data[o++] = clamp01(out[2]);
  }
  return { size: N, data };
}
/** 65^3 LUT of a color-space input transform (sampled with tetrahedral interpolation in preview + export). */
export const INPUT_LUT_SIZE = 65;
export const bakeInput = (inputFn) => bakeLut(null, null, INPUT_LUT_SIZE, inputFn);

export function cubeText(lut) {
  const lines = ['TITLE "LumaCut grade"', `LUT_3D_SIZE ${lut.size}`];
  const d = lut.data;
  for (let i = 0; i < d.length; i += 3) lines.push(`${d[i].toFixed(6)} ${d[i + 1].toFixed(6)} ${d[i + 2].toFixed(6)}`);
  return lines.join('\n') + '\n';
}

/** SVG filter markup (used for the filter-preset swatches). */
export function svgFilter(id, c) {
  const m = colorMatrix(c);
  const k = c.contrast ?? 1;
  const values = `${m[0]} ${m[1]} ${m[2]} 0 0 ${m[3]} ${m[4]} ${m[5]} 0 0 ${m[6]} ${m[7]} ${m[8]} 0 0 0 0 0 1 0`;
  const icpt = 0.5 - 0.5 * k;
  return `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` +
    `<feColorMatrix type="matrix" values="${values}"/>` +
    `<feComponentTransfer><feFuncR type="linear" slope="${k}" intercept="${icpt}"/><feFuncG type="linear" slope="${k}" intercept="${icpt}"/><feFuncB type="linear" slope="${k}" intercept="${icpt}"/></feComponentTransfer>` +
    `</filter>`;
}

// ---------------- Chroma key (shared constants) ----------------
export const defaultKey = () => ({ enabled: false, color: '#00b140', similarity: 0.12, blend: 0.08, spill: 0.6 });
/** BT.601 limited-range chroma of an sRGB hex color, as used by FFmpeg's chromakey filter. */
export function keyUV(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return [-0.148223 * r - 0.290993 * g + 0.439216 * b + 128, 0.439216 * r - 0.367788 * g - 0.071427 * b + 128];
}
export const isGreenish = (hex) => { const n = parseInt(hex.replace('#', ''), 16); return ((n >> 8) & 255) >= (n & 255); };

/** One-click looks, CapCut style. */
export const FILTER_PRESETS = [
  { name: 'Original', color: {} },
  { name: 'Vivid', color: { saturation: 1.45, contrast: 1.1, brightness: 1.03 } },
  { name: 'Warm', color: { temperature: 35, saturation: 1.1 } },
  { name: 'Cool', color: { temperature: -35, tint: -5 } },
  { name: 'B&W', color: { saturation: 0, contrast: 1.15 } },
  { name: 'Noir', color: { saturation: 0, contrast: 1.5, brightness: 0.9 } },
  { name: 'Vintage', color: { saturation: 0.65, temperature: 30, contrast: 0.88, brightness: 1.05, gainB: 0.92 } },
  { name: 'Cinematic', color: { contrast: 1.18, saturation: 0.85, temperature: -12, tint: 6, gainR: 1.04 } },
  { name: 'Faded', color: { contrast: 0.75, brightness: 1.08, saturation: 0.8 } },
  { name: 'Teal & Orange', color: { temperature: 18, hue: -8, saturation: 1.2, contrast: 1.12, gainG: 0.97 } },
  { name: 'Moody', color: { brightness: 0.85, contrast: 1.25, saturation: 0.7, temperature: -15 } },
  { name: 'Dreamy', color: { blur: 1.5, brightness: 1.1, contrast: 0.85, saturation: 1.15, tint: 10 } },
];
