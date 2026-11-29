// Transition math shared between preview and export.
export const TRANSITIONS = [
  { type: 'fade', name: 'Fade / Dissolve' },
  { type: 'slide-left', name: 'Slide Left' },
  { type: 'slide-right', name: 'Slide Right' },
  { type: 'slide-up', name: 'Slide Up' },
  { type: 'slide-down', name: 'Slide Down' },
];
export const ease = (p) => 1 - Math.pow(1 - p, 3);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Direction vectors for slides: where the clip comes FROM on "in", goes TO on "out".
export const SLIDE_DIR = { 'slide-left': [1, 0], 'slide-right': [-1, 0], 'slide-up': [0, 1], 'slide-down': [0, -1] };

/** Returns { alpha, dx, dy } for a clip at local time lt (seconds since clip start). */
export function transitionState(clip, lt, W, H) {
  let alpha = 1, dx = 0, dy = 0;
  const tin = clip.transitionIn, tout = clip.transitionOut;
  if (tin && tin.duration > 0) {
    const p = ease(clamp01(lt / tin.duration));
    if (tin.type === 'fade') alpha *= clamp01(lt / tin.duration);
    else if (SLIDE_DIR[tin.type]) { const [vx, vy] = SLIDE_DIR[tin.type]; dx += vx * W * (1 - p); dy += vy * H * (1 - p); }
  }
  if (tout && tout.duration > 0) {
    const s = clip.duration - tout.duration;
    const q = clamp01((lt - s) / tout.duration);
    if (tout.type === 'fade') alpha *= 1 - q;
    else if (SLIDE_DIR[tout.type]) { const [vx, vy] = SLIDE_DIR[tout.type]; const p = q * q * q; dx -= vx * W * p; dy -= vy * H * p; }
  }
  return { alpha, dx, dy };
}

/** Audio gain multiplier from fade in/out at local time. */
export function audioFadeGain(clip, lt) {
  let g = 1;
  if (clip.fadeIn > 0) g *= clamp01(lt / clip.fadeIn);
  if (clip.fadeOut > 0) g *= clamp01((clip.duration - lt) / clip.fadeOut);
  return g;
}

/** FFmpeg expression for overlay x/y offsets (t = main timeline time). */
export function ffmpegSlideExpr(clip, axis, W, H) {
  const parts = [];
  const S = clip.start, size = axis === 'x' ? W : H, idx = axis === 'x' ? 0 : 1;
  const tin = clip.transitionIn, tout = clip.transitionOut;
  const r = (n) => Number(n.toFixed(4));
  if (tin && tin.duration > 0 && SLIDE_DIR[tin.type] && SLIDE_DIR[tin.type][idx]) {
    const v = SLIDE_DIR[tin.type][idx];
    parts.push(`${v * size}*pow(1-clip((t-${r(S)})/${r(tin.duration)},0,1),3)`);
  }
  if (tout && tout.duration > 0 && SLIDE_DIR[tout.type] && SLIDE_DIR[tout.type][idx]) {
    const v = SLIDE_DIR[tout.type][idx];
    const s = S + clip.duration - tout.duration;
    parts.push(`-${v * size}*pow(clip((t-${r(s)})/${r(tout.duration)},0,1),3)`);
  }
  return parts.join('+');
}
