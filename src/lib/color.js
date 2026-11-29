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
export function isIdentityColor(c) {
  if (!c) return true;
  const m = colorMatrix(c);
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return m.every((v, i) => near(v, id[i])) && near(c.contrast ?? 1, 1) && !(c.blur > 0);
}

/** SVG filter markup for preview; ids are referenced from canvas ctx.filter = url(#id). */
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

const f = (n) => Number(n.toFixed(5));
/** FFmpeg filter chain (input must be rgba). */
export function ffmpegColorFilters(c) {
  if (!c) return [];
  const out = [];
  const m = colorMatrix(c);
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (!m.every((v, i) => near(v, id[i]))) {
    out.push(`colorchannelmixer=rr=${f(m[0])}:rg=${f(m[1])}:rb=${f(m[2])}:gr=${f(m[3])}:gg=${f(m[4])}:gb=${f(m[5])}:br=${f(m[6])}:bg=${f(m[7])}:bb=${f(m[8])}`);
  }
  const k = c.contrast ?? 1;
  if (!near(k, 1)) {
    const e = `clip(val*${f(k)}+${f(127.5 * (1 - k))},0,255)`;
    out.push(`lutrgb=r='${e}':g='${e}':b='${e}'`);
  }
  if (c.blur > 0) out.push(`gblur=sigma=${f(c.blur)}`);
  return out;
}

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
