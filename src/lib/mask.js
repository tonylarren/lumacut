// Shape masks (rectangle / ellipse) with feather + invert. The same canvas renderer
// produces the mask for the live preview and the PNG used by the export.
export const defaultMask = () => ({ type: 'none', cx: 0.5, cy: 0.5, w: 0.6, h: 0.6, feather: 0.05, roundness: 0.1, rotation: 0, invert: false });
export const hasMask = (c) => !!(c.mask && c.mask.type && c.mask.type !== 'none');

/** Draws coverage into a canvas (white, alpha = coverage). makeCanvas(w,h) -> canvas. */
export function renderMask(mask, w, h, makeCanvas) {
  w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
  const shape = makeCanvas(w, h);
  const s = shape.getContext('2d');
  s.fillStyle = '#fff';
  s.translate(mask.cx * w, mask.cy * h);
  s.rotate(((mask.rotation || 0) * Math.PI) / 180);
  const mw = mask.w * w, mh = mask.h * h;
  s.beginPath();
  if (mask.type === 'ellipse') s.ellipse(0, 0, mw / 2, mh / 2, 0, 0, Math.PI * 2);
  else {
    const r = Math.max(0, Math.min(1, mask.roundness || 0)) * Math.min(mw, mh) / 2;
    if (s.roundRect) s.roundRect(-mw / 2, -mh / 2, mw, mh, r); else s.rect(-mw / 2, -mh / 2, mw, mh);
  }
  s.fill();
  const out = makeCanvas(w, h);
  const o = out.getContext('2d');
  const blur = Math.max(0, mask.feather || 0) * Math.min(w, h);
  if (mask.invert) { o.fillStyle = '#fff'; o.fillRect(0, 0, w, h); o.globalCompositeOperation = 'destination-out'; }
  o.filter = blur > 0.01 ? `blur(${blur.toFixed(2)}px)` : 'none';
  o.drawImage(shape, 0, 0);
  return out;
}
