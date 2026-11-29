// Text rendering used by both the live viewer and the export (text is rasterised to PNG
// at project resolution so the render matches the preview pixel-for-pixel).
function hexToRgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Draw a text clip. state = { alpha, dx, dy } from transitions; pass null for export (no alpha/offset). */
export function drawTextClip(ctx, clip, W, H, state) {
  const t = clip.text; const tr = clip.transform;
  const lines = String(t.content || '').split('\n');
  const font = `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px ${t.font}`;
  ctx.save();
  ctx.translate(W / 2 + tr.x + (state ? state.dx : 0), H / 2 + tr.y + (state ? state.dy : 0));
  ctx.rotate((tr.rotation * Math.PI) / 180);
  ctx.scale(tr.scale, tr.scale);
  if (state) ctx.globalAlpha = Math.max(0, Math.min(1, tr.opacity * state.alpha));
  ctx.font = font;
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

export const TEXT_PRESETS = [
  { name: 'Title', text: { content: 'Big Title', size: 140, weight: 800, color: '#ffffff', shadow: 0.6 } },
  { name: 'Subtitle', text: { content: 'Subtitle text goes here', size: 54, weight: 600, color: '#ffffff', bgEnabled: true, bgColor: '#000000', bgOpacity: 0.55, shadow: 0 }, transform: { y: 400 } },
  { name: 'Lower third', text: { content: 'Jane Doe\nDirector', size: 58, weight: 700, align: 'left', color: '#ffffff', bgEnabled: true, bgColor: '#1f6feb', bgOpacity: 0.85, shadow: 0 }, transform: { x: -560, y: 330 } },
  { name: 'Outline', text: { content: 'OUTLINE', size: 150, weight: 900, color: '#ffde2e', strokeWidth: 8, strokeColor: '#000000', shadow: 0.3 } },
  { name: 'Neon', text: { content: 'Neon Glow', size: 130, weight: 700, color: '#ff4fd8', strokeWidth: 3, strokeColor: '#ffffff', shadow: 1 } },
  { name: 'Minimal', text: { content: 'minimal', size: 80, weight: 300, color: '#f0f0f0', shadow: 0, font: 'Georgia, serif', italic: true } },
];
