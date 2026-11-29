// Keyframes + transitions -> animated values (expression trees in clip-local time T).
import { E, T, evaluate } from './expr.js';

export const TRANSITIONS = [
  { type: 'fade', name: 'Fade / Dissolve' },
  { type: 'slide-left', name: 'Slide Left' },
  { type: 'slide-right', name: 'Slide Right' },
  { type: 'slide-up', name: 'Slide Up' },
  { type: 'slide-down', name: 'Slide Down' },
  { type: 'zoom-in', name: 'Zoom In' },
  { type: 'zoom-out', name: 'Zoom Out' },
  { type: 'spin', name: 'Spin' },
  { type: 'blur', name: 'Blur' },
  { type: 'wipe-right', name: 'Wipe Right' },
  { type: 'wipe-left', name: 'Wipe Left' },
  { type: 'wipe-down', name: 'Wipe Down' },
  { type: 'wipe-up', name: 'Wipe Up' },
  { type: 'iris', name: 'Circle (Iris)' },
];
export const SLIDE_DIR = { 'slide-left': [1, 0], 'slide-right': [-1, 0], 'slide-up': [0, 1], 'slide-down': [0, -1] };
export const WIPE_EDGE = 0.06; // soft edge, fraction of the clip size

/** Animatable properties. */
export const KF_PROPS = {
  x: { label: 'Position X', get: (c) => c.transform.x },
  y: { label: 'Position Y', get: (c) => c.transform.y },
  scale: { label: 'Scale', get: (c) => c.transform.scale },
  rotation: { label: 'Rotation', get: (c) => c.transform.rotation },
  opacity: { label: 'Opacity', get: (c) => c.transform.opacity },
  volume: { label: 'Volume', get: (c) => c.volume },
};
export const EASINGS = [
  { id: 'linear', name: 'Linear' }, { id: 'ease', name: 'Ease in-out' }, { id: 'in', name: 'Ease in' }, { id: 'out', name: 'Ease out' }, { id: 'hold', name: 'Hold' },
];

function easeAst(p, ease) {
  switch (ease) {
    case 'ease': return E.mul(E.mul(p, p), E.sub(3, E.mul(2, p)));
    case 'in': return E.mul(p, p);
    case 'out': return E.mul(p, E.sub(2, p));
    case 'hold': return 0;
    default: return p;
  }
}

/** Expression for a keyframed property (falls back to the static value). */
export function kfAst(clip, prop) {
  const base = KF_PROPS[prop].get(clip);
  const kfs = (clip.keyframes && clip.keyframes[prop]) || [];
  if (!kfs.length) return base;
  const k = kfs.slice().sort((a, b) => a.t - b.t);
  if (k.length === 1) return k[0].v;
  let expr = k[k.length - 1].v;
  for (let i = k.length - 2; i >= 0; i--) {
    const a = k[i], b = k[i + 1];
    const span = Math.max(1e-4, b.t - a.t);
    const p = E.clip(E.div(E.sub(T, a.t), span), 0, 1);
    const seg = E.add(a.v, E.mul(b.v - a.v, easeAst(p, a.ease)));
    expr = E.iflt(T, b.t, seg, expr);
  }
  return expr;
}

/**
 * All animated visual values of a clip as expressions in clip-local time T.
 * x/y are offsets from frame center in px, scale multiplier, rotation degrees, opacity 0..1,
 * blur px, and wipes = [{ type, p, from, to }] reveal masks active in the [from,to] window.
 */
export function clipAnim(clip, W, H) {
  let x = kfAst(clip, 'x'), y = kfAst(clip, 'y'), scale = kfAst(clip, 'scale'), rot = kfAst(clip, 'rotation'), op = kfAst(clip, 'opacity');
  let blur = (clip.color && clip.color.blur) || 0;
  const wipes = [];
  const L = clip.duration;
  const tin = clip.transitionIn, tout = clip.transitionOut;
  if (tin && tin.duration > 0) {
    const d = tin.duration;
    const p = E.clip(E.div(T, d), 0, 1);
    const eo = E.sub(1, E.pow(E.sub(1, p), 3)); // ease-out cubic
    switch (tin.type) {
      case 'fade': op = E.mul(op, p); break;
      case 'zoom-in': scale = E.mul(scale, E.add(0.6, E.mul(0.4, eo))); op = E.mul(op, p); break;
      case 'zoom-out': scale = E.mul(scale, E.add(1.5, E.mul(-0.5, eo))); op = E.mul(op, p); break;
      case 'spin': rot = E.add(rot, E.mul(-180, E.sub(1, eo))); scale = E.mul(scale, E.add(0.2, E.mul(0.8, eo))); op = E.mul(op, E.clip(E.mul(p, 3), 0, 1)); break;
      case 'blur': blur = E.add(blur, E.mul(30, E.sub(1, eo))); op = E.mul(op, E.clip(E.mul(p, 2), 0, 1)); break;
      default:
        if (SLIDE_DIR[tin.type]) { const [vx, vy] = SLIDE_DIR[tin.type]; x = E.add(x, E.mul(vx * W, E.sub(1, eo))); y = E.add(y, E.mul(vy * H, E.sub(1, eo))); }
        else if (tin.type.startsWith('wipe') || tin.type === 'iris') wipes.push({ type: tin.type, p: eo, from: 0, to: d });
    }
  }
  if (tout && tout.duration > 0) {
    const d = tout.duration, s = L - d;
    const q = E.clip(E.div(E.sub(T, s), d), 0, 1);
    const q3 = E.pow(q, 3); // ease-in cubic
    const inv = E.sub(1, q);
    switch (tout.type) {
      case 'fade': op = E.mul(op, inv); break;
      case 'zoom-in': scale = E.mul(scale, E.add(1, E.mul(0.5, q3))); op = E.mul(op, inv); break;
      case 'zoom-out': scale = E.mul(scale, E.add(1, E.mul(-0.4, q3))); op = E.mul(op, inv); break;
      case 'spin': rot = E.add(rot, E.mul(180, q3)); scale = E.mul(scale, E.add(1, E.mul(-0.8, q3))); op = E.mul(op, E.clip(E.mul(inv, 3), 0, 1)); break;
      case 'blur': blur = E.add(blur, E.mul(30, q3)); op = E.mul(op, E.clip(E.mul(inv, 2), 0, 1)); break;
      default:
        if (SLIDE_DIR[tout.type]) { const [vx, vy] = SLIDE_DIR[tout.type]; x = E.sub(x, E.mul(vx * W, q3)); y = E.sub(y, E.mul(vy * H, q3)); }
        else if (tout.type.startsWith('wipe') || tout.type === 'iris') wipes.push({ type: tout.type, p: E.sub(1, q3), from: s, to: L });
    }
  }
  return { x, y, scale, rotation: rot, opacity: op, blur, wipes };
}

/** Evaluate clipAnim at local time lt. */
export function animAt(anim, lt) {
  return {
    x: evaluate(anim.x, lt), y: evaluate(anim.y, lt), scale: Math.max(0.001, evaluate(anim.scale, lt)), rotation: evaluate(anim.rotation, lt),
    opacity: Math.max(0, Math.min(1, evaluate(anim.opacity, lt))), blur: Math.max(0, evaluate(anim.blur, lt)),
    wipes: anim.wipes.filter((w) => lt >= w.from - 1e-6 && lt <= w.to + 1e-6).map((w) => ({ type: w.type, p: Math.max(0, Math.min(1, evaluate(w.p, lt))) })),
  };
}

/** Alpha of a wipe/iris mask at normalized position (u,v) in 0..1 of the clip frame. */
export function wipeAlpha(type, p, u, v, aspect = 1) {
  const f = WIPE_EDGE;
  let d;
  if (type === 'wipe-right') d = u; else if (type === 'wipe-left') d = 1 - u; else if (type === 'wipe-down') d = v; else if (type === 'wipe-up') d = 1 - v;
  else { const dx = (u - 0.5) * aspect, dy = v - 0.5; d = Math.hypot(dx, dy) / (Math.hypot(aspect, 1) / 2); }
  return Math.max(0, Math.min(1, (p * (1 + f) - d) / f));
}

/** Audio gain multiplier from fade in/out at local time. */
export function audioFadeGain(clip, lt) {
  let g = 1;
  if (clip.fadeIn > 0) g *= Math.max(0, Math.min(1, lt / clip.fadeIn));
  if (clip.fadeOut > 0) g *= Math.max(0, Math.min(1, (clip.duration - lt) / clip.fadeOut));
  return g;
}

/** Keyframe helpers (mutate clip) */
export function kfAt(clip, prop, lt, eps = 1 / 120) {
  return ((clip.keyframes && clip.keyframes[prop]) || []).find((k) => Math.abs(k.t - lt) < eps);
}
export function setKeyframe(clip, prop, lt, v) {
  clip.keyframes = clip.keyframes || {};
  const list = clip.keyframes[prop] || (clip.keyframes[prop] = []);
  const k = list.find((x) => Math.abs(x.t - lt) < 1 / 120);
  if (k) k.v = v; else { list.push({ t: lt, v, ease: 'ease' }); list.sort((a, b) => a.t - b.t); }
}
export function removeKeyframe(clip, prop, lt) {
  if (!clip.keyframes || !clip.keyframes[prop]) return;
  clip.keyframes[prop] = clip.keyframes[prop].filter((x) => Math.abs(x.t - lt) >= 1 / 120);
  if (!clip.keyframes[prop].length) delete clip.keyframes[prop];
}
export function keyframeTimes(clip) {
  const s = new Set();
  for (const list of Object.values(clip.keyframes || {})) for (const k of list) s.add(Math.round(k.t * 1000) / 1000);
  return [...s].sort((a, b) => a - b);
}
/** Shift keyframes after trimming/splitting: keep values continuous at the new boundaries. */
export function shiftKeyframes(clip, delta, newDuration) {
  if (!clip.keyframes) return;
  for (const prop of Object.keys(clip.keyframes)) {
    const vStart = evaluate(kfAst(clip, prop), delta), vEnd = evaluate(kfAst(clip, prop), delta + newDuration);
    let list = clip.keyframes[prop].map((k) => ({ ...k, t: k.t - delta }));
    const inside = list.filter((k) => k.t >= -1e-6 && k.t <= newDuration + 1e-6);
    if (inside.length !== list.length) {
      if (!inside.some((k) => Math.abs(k.t) < 1e-3)) inside.unshift({ t: 0, v: vStart, ease: 'linear' });
      if (!inside.some((k) => Math.abs(k.t - newDuration) < 1e-3)) inside.push({ t: newDuration, v: vEnd, ease: 'linear' });
    }
    list = inside.sort((a, b) => a.t - b.t);
    if (list.length) clip.keyframes[prop] = list; else delete clip.keyframes[prop];
  }
}
