// Text rendering used by both the live viewer and the export (text is rasterised to PNG
// at project resolution so the render matches the preview pixel-for-pixel).
function hexToRgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const fontOf = (t) => `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px ${t.font}`;

/** Draw text block centered at (cx, cy). */
function drawTextAt(ctx, t, cx, cy, scale, rotationDeg, alpha) {
  const lines = String(t.content || '').split('\n');
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.font = fontOf(t);
  ctx.textAlign = t.align;
  ctx.textBaseline = 'middle';
  const lh = t.size * t.lineHeight;
  const widths = lines.map((l) => ctx.measureText(l).width);
  const maxW = Math.max(1, ...widths);
  const totalH = lh * lines.length;
  const ax = t.align === 'left' ? -maxW / 2 : t.align === 'right' ? maxW / 2 : 0;
  if (t.bgEnabled) {
    const pad = t.size * 0.3;
    ctx.fillStyle = hexToRgba(t.bgColor, t.bgOpacity);
    const x = -maxW / 2 - pad, y = -totalH / 2 - pad * 0.6, w = maxW + pad * 2, h = totalH + pad * 1.2, r = Math.min(pad, h / 2);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
    ctx.fill();
  }
  lines.forEach((line, i) => {
    const y = -totalH / 2 + lh * (i + 0.5);
    if (t.shadow > 0) { ctx.shadowColor = `rgba(0,0,0,${Math.min(1, t.shadow)})`; ctx.shadowBlur = t.size * 0.15; ctx.shadowOffsetY = t.size * 0.04; }
    if (t.strokeWidth > 0) {
      ctx.lineJoin = 'round'; ctx.lineWidth = t.strokeWidth * 2; ctx.strokeStyle = t.strokeColor;
      ctx.strokeText(line, ax, y);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = t.color;
    ctx.fillText(line, ax, y);
    ctx.shadowColor = 'transparent';
  });
  ctx.restore();
}

/** Size of the text block (unscaled) and a safe margin for outline/shadow/background. */
export function measureText(ctx, t) {
  ctx.save(); ctx.font = fontOf(t);
  const lines = String(t.content || '').split('\n');
  const maxW = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
  ctx.restore();
  const totalH = t.size * t.lineHeight * lines.length;
  const margin = t.size * 0.4 + (t.strokeWidth || 0) + 4;
  return { w: maxW, h: totalH, margin };
}

/** Draw a text clip in the frame. tf = animated transform {x,y,scale,rotation,opacity} (defaults to clip.transform). */
export function drawTextClip(ctx, clip, W, H, tf) {
  const tr = tf || clip.transform;
  drawTextAt(ctx, clip.text, W / 2 + tr.x, H / 2 + tr.y, tr.scale, tr.rotation, tf ? tr.opacity : 1);
}

/**
 * Rasterise a text clip into a tight canvas centered on the text anchor, at `res` pixels per unit
 * (use res > 1 when the clip is scaled up so the export stays sharp).
 * Returns { canvas, w, h } where w/h are the UNSCALED block size the canvas represents.
 */
export function renderTextImage(clip, res, makeCanvas) {
  const probe = makeCanvas(2, 2).getContext('2d');
  const m = measureText(probe, clip.text);
  const w = m.w + m.margin * 2, h = m.h + m.margin * 2;
  const cw = Math.max(2, Math.ceil((w * res) / 2) * 2), ch = Math.max(2, Math.ceil((h * res) / 2) * 2);
  const canvas = makeCanvas(cw, ch);
  drawTextAt(canvas.getContext('2d'), clip.text, cw / 2, ch / 2, res, 0, 1);
  return { canvas, w: cw / res, h: ch / res };
}

export const TEXT_PRESETS = [
  { name: 'Title', text: { content: 'Big Title', size: 140, weight: 800, color: '#ffffff', shadow: 0.6 } },
  { name: 'Subtitle', text: { content: 'Subtitle text goes here', size: 54, weight: 600, color: '#ffffff', bgEnabled: true, bgColor: '#000000', bgOpacity: 0.55, shadow: 0 }, transform: { y: 400 } },
  { name: 'Lower third', text: { content: 'Jane Doe\nDirector', size: 58, weight: 700, align: 'left', color: '#ffffff', bgEnabled: true, bgColor: '#1f6feb', bgOpacity: 0.85, shadow: 0 }, transform: { x: -560, y: 330 } },
  { name: 'Outline', text: { content: 'OUTLINE', size: 150, weight: 900, color: '#ffde2e', strokeWidth: 8, strokeColor: '#000000', shadow: 0.3 } },
  { name: 'Neon', text: { content: 'Neon Glow', size: 130, weight: 700, color: '#ff4fd8', strokeWidth: 3, strokeColor: '#ffffff', shadow: 1 } },
  { name: 'Minimal', text: { content: 'minimal', size: 80, weight: 300, color: '#f0f0f0', shadow: 0, font: 'Georgia, serif', italic: true } },
];
