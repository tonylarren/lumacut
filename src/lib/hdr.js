// HDR color science: PQ (SMPTE ST 2084) and HLG (ARIB STD-B67 / BT.2100) transfer functions,
// BT.709 <-> BT.2020 gamut conversion, BT.2390 EETF tone mapping, and the per-clip
// "input transforms" (source signal -> project working signal) that get baked into the clip LUT.
//
// Signal spaces:  'sdr' = Rec.709 / BT.1886 (gamma 2.4) · 'pq' = Rec.2100 PQ · 'hlg' = Rec.2100 HLG
// HDR working signals use BT.2020 primaries. SDR white maps to 203 nits (ITU-R BT.2408).

export const REF_WHITE = 203; // nits: SDR 100% / graphics white in HDR
export const HLG_LW = 1000;   // nominal HLG display peak
export const COLOR_SPACES = [
  { id: 'sdr', name: 'SDR · Rec.709', short: 'SDR' },
  { id: 'pq', name: 'HDR10 · Rec.2100 PQ', short: 'HDR10' },
  { id: 'hlg', name: 'HLG · Rec.2100 HLG', short: 'HLG' },
];

// ---- PQ ----
const m1 = 2610 / 16384, m2 = (2523 / 4096) * 128, c1 = 3424 / 4096, c2 = (2413 / 4096) * 32, c3 = (2392 / 4096) * 32;
export function pqToNits(v) {
  if (v <= 0) return 0;
  const p = Math.pow(v, 1 / m2);
  return 10000 * Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1);
}
export function nitsToPq(n) {
  if (n <= 0) return 0;
  const y = Math.pow(Math.min(n, 10000) / 10000, m1);
  return Math.pow((c1 + c2 * y) / (1 + c3 * y), m2);
}
// ---- HLG ----
const ha = 0.17883277, hb = 1 - 4 * ha, hc = 0.5 - ha * Math.log(4 * ha);
const hlgOetf = (e) => (e <= 1 / 12 ? Math.sqrt(3 * Math.max(0, e)) : ha * Math.log(12 * e - hb) + hc);
const hlgInvOetf = (v) => (v <= 0.5 ? (v * v) / 3 : (Math.exp((v - hc) / ha) + hb) / 12);
const Y2020 = (r, g, b) => 0.2627 * r + 0.678 * g + 0.0593 * b;
const HLG_GAMMA = 1.2;
/** HLG signal (2020 RGB) -> display light in nits (OOTF at Lw = 1000). */
function hlgToNits(r, g, b, out) {
  const er = hlgInvOetf(r), eg = hlgInvOetf(g), eb = hlgInvOetf(b);
  const ys = Y2020(er, eg, eb);
  const k = HLG_LW * Math.pow(Math.max(ys, 1e-9), HLG_GAMMA - 1);
  out[0] = er * k; out[1] = eg * k; out[2] = eb * k; return out;
}
/** Display light (nits, 2020) -> HLG signal (inverse OOTF + OETF). */
function nitsToHlg(r, g, b, out) {
  const yd = Y2020(r, g, b) / HLG_LW;
  const k = yd > 0 ? Math.pow(yd, (1 - HLG_GAMMA) / HLG_GAMMA) / HLG_LW : 0;
  out[0] = hlgOetf(Math.min(1, r * k)); out[1] = hlgOetf(Math.min(1, g * k)); out[2] = hlgOetf(Math.min(1, b * k)); return out;
}
// ---- gamut ----
const M709to2020 = [0.627404, 0.329283, 0.043313, 0.069097, 0.919540, 0.011362, 0.016391, 0.088013, 0.895595];
const M2020to709 = [1.660491, -0.587641, -0.072850, -0.124550, 1.132900, -0.008349, -0.018151, -0.100579, 1.118730];
const mat = (m, r, g, b, out) => { out[0] = m[0] * r + m[1] * g + m[2] * b; out[1] = m[3] * r + m[4] * g + m[5] * b; out[2] = m[6] * r + m[7] * g + m[8] * b; return out; };

// ---- BT.2390 EETF (in PQ domain), applied to max(R,G,B) so hue is preserved ----
export function eetf(nits, srcPeak, dstPeak) {
  if (srcPeak <= dstPeak) return Math.min(nits, dstPeak);
  const sMax = nitsToPq(srcPeak), dMax = nitsToPq(dstPeak);
  const e1 = Math.min(1, nitsToPq(nits) / sMax);
  const maxLum = dMax / sMax;
  const ks = 1.5 * maxLum - 0.5;
  let e2 = e1;
  if (e1 > ks) {
    const t = (e1 - ks) / (1 - ks), t2 = t * t, t3 = t2 * t;
    e2 = (2 * t3 - 3 * t2 + 1) * ks + (t3 - 2 * t2 + t) * (1 - ks) + (-2 * t3 + 3 * t2) * maxLum;
  }
  return pqToNits(e2 * sMax);
}
/** Bring negative (out-of-gamut) components back by desaturating toward luminance. */
function softGamut(c, Y) {
  const mn = Math.min(c[0], c[1], c[2]);
  if (mn >= 0) return c;
  const k = Y > 0 ? Y / (Y - mn) : 0;
  for (let i = 0; i < 3; i++) c[i] = Y + k * (c[i] - Y);
  return c;
}

// ---- signal <-> scene/display light (nits, BT.2020 primaries) ----
/** Decode a signal to display light in nits with BT.2020 primaries. */
export function toNits2020(space, r, g, b, out) {
  if (space === 'pq') { out[0] = pqToNits(r); out[1] = pqToNits(g); out[2] = pqToNits(b); return out; }
  if (space === 'hlg') return hlgToNits(r, g, b, out);
  // SDR: BT.1886 display (gamma 2.4), 100% = reference white, Rec.709 primaries
  const lr = Math.pow(Math.max(0, r), 2.4) * REF_WHITE, lg = Math.pow(Math.max(0, g), 2.4) * REF_WHITE, lb = Math.pow(Math.max(0, b), 2.4) * REF_WHITE;
  return mat(M709to2020, lr, lg, lb, out);
}
/** Encode display light (nits, BT.2020) to a signal; HDR -> SDR uses BT.2390 tone mapping. */
export function fromNits2020(space, r, g, b, out, srcPeak = 1000) {
  if (space === 'pq') { out[0] = nitsToPq(r); out[1] = nitsToPq(g); out[2] = nitsToPq(b); return out; }
  if (space === 'hlg') {
    const m = Math.max(r, g, b);
    if (m > HLG_LW) { const s = eetf(m, Math.max(srcPeak, m), HLG_LW) / m; r *= s; g *= s; b *= s; }
    return nitsToHlg(Math.max(0, r), Math.max(0, g), Math.max(0, b), out);
  }
  // HDR -> SDR: identity below a knee (so SDR material round-trips exactly), smooth highlight
  // roll-off from the knee up to the source peak, then BT.2020 -> 709 with soft gamut mapping.
  const m = Math.max(r, g, b);
  if (m > 0) { const s = toneMapRel(m / REF_WHITE, Math.max(1, srcPeak / REF_WHITE)) * REF_WHITE / m; r *= s; g *= s; b *= s; }
  const c = mat(M2020to709, r, g, b, [0, 0, 0]);
  softGamut(c, 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
  for (let i = 0; i < 3; i++) out[i] = Math.pow(Math.max(0, Math.min(1, c[i] / REF_WHITE)), 1 / 2.4);
  return out;
}

const KNEE = 0.7;
const shoulderCache = new Map();
/** Highlight roll-off on relative luminance x (1 = reference white): identity below KNEE, maps w -> 1, C1-continuous. */
export function toneMapRel(x, w) {
  if (x <= KNEE || w <= 1) return Math.min(x, 1);
  let a = shoulderCache.get(w);
  if (a === undefined) { // solve a/(1-e^-a) = (w-k)/(1-k) for slope continuity at the knee
    const R = (w - KNEE) / (1 - KNEE); a = R;
    for (let i = 0; i < 60; i++) a = R * (1 - Math.exp(-a));
    shoulderCache.set(w, a);
  }
  const t = Math.min(1, (x - KNEE) / (w - KNEE));
  return KNEE + (1 - KNEE) * (1 - Math.exp(-a * t)) / (1 - Math.exp(-a));
}

/** fn(r,g,b,out) converting a source signal to the working signal (identity when equal). */
export function inputTransform(src, work, srcPeak = 1000) {
  if (!src || src === work) return null;
  const tmp = [0, 0, 0];
  return (r, g, b, out) => { toNits2020(src, r, g, b, tmp); return fromNits2020(work, tmp[0], tmp[1], tmp[2], out, srcPeak); };
}
/** Working signal -> SDR display (viewer on an SDR screen, or the tone-mapped SDR export). */
export const displayTransform = (work, peak = 1000) => inputTransform(work, 'sdr', peak);

/** Source signal space of a clip: override > detected media HDR > SDR. Text/images are SDR. */
export function clipSourceSpace(clip, media) {
  if (clip.type === 'text' || clip.type === 'image') return 'sdr';
  if (clip.color && clip.color.input && clip.color.input !== 'auto') return clip.color.input;
  return (media && media.hdr) || 'sdr';
}
export function clipSourcePeak(clip, media) {
  return (clip.color && clip.color.sourcePeak) || (media && media.hdrPeak) || 1000;
}
/** sRGB-ish hex (SDR) -> hex code value in the working signal (8-bit precision). */
export function hexToWorking(hex, work) {
  if (!work || work === 'sdr') return hex;
  const n = parseInt(hex.replace('#', ''), 16);
  const out = inputTransform('sdr', work)(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, [0, 0, 0]);
  return '#' + out.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
}
