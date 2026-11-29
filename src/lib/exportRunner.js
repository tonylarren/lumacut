// Prepares export assets in the renderer (text + mask rasters, LUTs), writes the job folder and runs FFmpeg.
import { buildExport, baseBox, exprRange } from './exportGraph.js';
import { clipAnim } from './animation.js';
import { renderTextImage } from './text.js';
import { renderMask, hasMask } from './mask.js';
import { loadLut } from './luts.js';

const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

export async function runExportJob(project, opts) {
  const W = project.width, H = project.height;
  const mediaById = Object.fromEntries(project.media.map((m) => [m.id, m]));
  const files = [], textMeta = [], maskMeta = [];
  const fmtVideo = !['mp3', 'wav', 'wav16k'].includes(opts.format);
  if (fmtVideo) {
    project.clips.forEach((c, i) => {
      const smax = Math.max(0.01, exprRange(clipAnim(c, W, H).scale, c.duration, project.fps).max);
      if (c.type === 'text') {
        const ti = renderTextImage(c, Math.max(1, smax), makeCanvas);
        files.push({ name: `text_${i}.png`, dataUrl: ti.canvas.toDataURL('image/png') });
        textMeta.push({ id: c.id, w: ti.w, h: ti.h, idx: files.length - 1 });
      } else if (hasMask(c) && (c.type === 'video' || c.type === 'image')) {
        const bb = baseBox(c, mediaById[c.mediaId], W, H);
        const k = Math.min(1, 2048 / Math.max(bb.w * smax, bb.h * smax));
        const mc = renderMask(c.mask, bb.w * smax * k, bb.h * smax * k, makeCanvas);
        files.push({ name: `mask_${i}.png`, dataUrl: mc.toDataURL('image/png') });
        maskMeta.push({ id: c.id, idx: files.length - 1 });
      }
    });
  }
  const luts = {};
  for (const c of project.clips) if (c.color && c.color.lut && c.color.lut.path && !luts[c.color.lut.path]) {
    try { luts[c.color.lut.path] = await loadLut(c.color.lut.path); } catch (e) { throw new Error('LUT not found or invalid: ' + c.color.lut.path); }
  }
  let dir = null, paths = [];
  if (files.length) ({ dir, paths } = await window.lumacut.writeTemp(files));
  const text = Object.fromEntries(textMeta.map((t) => [t.id, { path: paths[t.idx], w: t.w, h: t.h }]));
  const mask = Object.fromEntries(maskMeta.map((t) => [t.id, paths[t.idx]]));
  const { args, files: jobFiles, duration } = buildExport(project, opts, { text, mask, luts });
  ({ dir } = await window.lumacut.writeTemp(jobFiles, dir));
  return window.lumacut.runExport(args, duration, dir);
}
