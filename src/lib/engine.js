// Real-time preview compositor. Renders the timeline into a <canvas> at project resolution using
// hidden <video>/<audio> elements, a WebGL pass for key/grade, canvas masks, and a WebAudio mixer.
// All animated values come from the same expressions the export uses (see animation.js / expr.js).
import { isVisual, visualTrackOrder } from './model.js';
import { isIdentityColor, bakeLut, bakeInput, keyUV, isGreenish } from './color.js';
import { clipAnim, animAt, audioFadeGain, kfAst, wipeAlpha, WIPE_EDGE } from './animation.js';
import { evaluate } from './expr.js';
import { renderTextImage } from './text.js';
import { renderMask, hasMask } from './mask.js';
import { mediaUrl } from './store.js';
import { baseBox, exprRange, audibleTracks, panMatrix } from './exportGraph.js';
import { FxGL } from './fx.js';
import { getLut, onLutLoaded } from './luts.js';
import { clipSourceSpace, clipSourcePeak, inputTransform, displayTransform } from './hdr.js';

import { hexToWorking } from './hdr.js';
const bgCache = new Map();
const hexToWorkingCached = (hex, work) => { const k = hex + work; if (!bgCache.has(k)) bgCache.set(k, hexToWorking(hex, work)); return bgCache.get(k); };
const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

export class PreviewEngine {
  constructor(canvas, onNeedsRedraw) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onNeedsRedraw = onNeedsRedraw;
    this.players = new Map(); // clipId -> { el, src, gain, trackId }
    this.images = new Map();
    this.anims = new WeakMap(); // clip object -> { anim, smax, vol }
    this.texts = new Map(); // clipId -> { key, img }
    this.masks = new Map(); // clipId -> { key, canvas }
    this.grades = new Map(); // clipId -> { key, lut }
    this.work = makeCanvas(2, 2);
    this.comp = makeCanvas(2, 2); // HDR projects composite here (working signal), then a display pass tone-maps
    this.compCtx = this.comp.getContext('2d', { willReadFrequently: false });
    this.workSpace = 'sdr';
    try { this.fx = new FxGL(); if (!this.fx.ok) this.fx = null; } catch (e) { console.warn('WebGL effects unavailable', e); this.fx = null; }
    try { this.audio = new AudioContext(); } catch (_) { this.audio = null; }
    this.tracks = new Map(); // trackId -> { input, gain, splitter... }
    if (this.audio) {
      this.master = { gain: this.audio.createGain(), analyser: this.audio.createAnalyser() };
      this.master.analyser.fftSize = 1024;
      this.master.gain.connect(this.master.analyser).connect(this.audio.destination);
    }
    this.offLut = onLutLoaded(() => { this.grades.clear(); this.onNeedsRedraw(); });
  }

  destroy() {
    for (const p of this.players.values()) { p.el.pause(); p.el.removeAttribute('src'); p.el.load(); }
    this.players.clear();
    this.offLut && this.offLut();
    if (this.audio) this.audio.close();
  }

  // ---------------- audio mixer ----------------
  trackBus(trackId) {
    let t = this.tracks.get(trackId);
    if (t || !this.audio) return t;
    const a = this.audio;
    // Stereo pan identical to StereoPannerNode math (and the FFmpeg pan matrix in export)
    t = { input: a.createGain(), gain: a.createGain(), split: a.createChannelSplitter(2), merge: a.createChannelMerger(2), ll: a.createGain(), lr: a.createGain(), rl: a.createGain(), rr: a.createGain(), analyser: a.createAnalyser() };
    t.analyser.fftSize = 1024;
    t.input.channelCount = 2; t.input.channelCountMode = 'explicit'; t.input.channelInterpretation = 'speakers';
    t.input.connect(t.gain).connect(t.split);
    t.split.connect(t.ll, 0); t.split.connect(t.lr, 1); t.split.connect(t.rl, 0); t.split.connect(t.rr, 1);
    t.ll.connect(t.merge, 0, 0); t.lr.connect(t.merge, 0, 0); t.rl.connect(t.merge, 0, 1); t.rr.connect(t.merge, 0, 1);
    t.merge.connect(t.analyser); t.merge.connect(this.master.gain);
    this.tracks.set(trackId, t);
    return t;
  }
  updateMixer(project) {
    if (!this.audio) return;
    const audible = audibleTracks(project);
    for (const tr of project.tracks) {
      const b = this.trackBus(tr.id);
      b.gain.gain.value = audible[tr.id] ? (tr.volume ?? 1) : 0;
      const pm = panMatrix(tr.pan || 0);
      b.ll.gain.value = pm.ll; b.lr.gain.value = pm.lr; b.rl.gain.value = pm.rl; b.rr.gain.value = pm.rr;
    }
    this.master.gain.gain.value = project.masterVolume ?? 1;
  }
  /** Peak levels in dBFS for meters: { [trackId]: dB, master: dB } */
  levels() {
    const out = {};
    const peak = (an) => { const buf = new Float32Array(an.fftSize); an.getFloatTimeDomainData(buf); let m = 0; for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i])); return m > 0 ? 20 * Math.log10(m) : -100; };
    for (const [id, t] of this.tracks) out[id] = peak(t.analyser);
    if (this.master) out.master = peak(this.master.analyser);
    return out;
  }

  player(clip, media) {
    const src = mediaUrl(media.proxyPath || media.path);
    let p = this.players.get(clip.id);
    if (p && p.src !== src) { p.el.pause(); p.el.src = src; p.src = src; }
    if (!p) {
      const el = document.createElement(clip.type === 'audio' ? 'audio' : 'video');
      el.crossOrigin = 'anonymous'; el.preload = 'auto'; el.playsInline = true; el.src = src;
      el.addEventListener('seeked', () => this.onNeedsRedraw());
      el.addEventListener('loadeddata', () => this.onNeedsRedraw());
      let gain = null;
      if (this.audio) { try { const node = this.audio.createMediaElementSource(el); gain = this.audio.createGain(); node.connect(gain); } catch (_) { gain = null; } }
      p = { el, src, gain, trackId: null };
      this.players.set(clip.id, p);
    }
    if (p.gain && p.trackId !== clip.trackId) {
      try { p.gain.disconnect(); } catch (_) {}
      const bus = this.trackBus(clip.trackId); if (bus) p.gain.connect(bus.input);
      p.trackId = clip.trackId;
    }
    return p;
  }

  image(path) {
    let img = this.images.get(path);
    if (!img) { img = new Image(); img.crossOrigin = 'anonymous'; img.onload = () => this.onNeedsRedraw(); img.src = mediaUrl(path); this.images.set(path, img); }
    return img;
  }

  animOf(clip, W, H, fps) {
    let a = this.anims.get(clip);
    if (!a) {
      const anim = clipAnim(clip, W, H);
      a = { anim, smax: Math.max(0.01, exprRange(anim.scale, clip.duration, fps).max), vol: kfAst(clip, 'volume') };
      this.anims.set(clip, a);
    }
    return a;
  }

  /** Sync media elements to time t. */
  sync(project, t, playing) {
    const media = Object.fromEntries(project.media.map((m) => [m.id, m]));
    const tracks = Object.fromEntries(project.tracks.map((x) => [x.id, x]));
    const alive = new Set();
    this.updateMixer(project);
    if (this.audio && playing && this.audio.state === 'suspended') this.audio.resume();
    for (const c of project.clips) {
      if (c.type !== 'video' && c.type !== 'audio') continue;
      const m = media[c.mediaId]; if (!m) continue;
      if (c.disabled) continue;
      alive.add(c.id);
      const tr = tracks[c.trackId];
      const lt = t - c.start;
      const active = lt >= 0 && lt < c.duration;
      const soon = !active && lt < 0 && lt > -1.5;
      if (!active && !soon && !this.players.has(c.id)) continue;
      const p = this.player(c, m);
      const el = p.el;
      const src = c.in + Math.max(0, lt) * c.speed;
      const a = this.animOf(c, project.width, project.height, project.fps);
      const g = tr && c.type === 'video' && tr.hidden ? 0 : Math.max(0, evaluate(a.vol, Math.max(0, lt))) * audioFadeGain(c, Math.max(0, lt));
      if (p.gain) p.gain.gain.value = g; else el.volume = Math.max(0, Math.min(1, g * (tr && !tr.muted ? (tr.volume ?? 1) : 0)));
      if (active) {
        if (Math.abs(el.playbackRate - c.speed) > 1e-3) el.playbackRate = c.speed;
        if (playing) {
          if (el.paused) { if (Math.abs(el.currentTime - src) > 0.05) el.currentTime = src; el.play().catch(() => {}); }
          else if (Math.abs(el.currentTime - src) > 0.3) el.currentTime = src;
        } else {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - src) > 0.5 / project.fps && !el.seeking) el.currentTime = src;
        }
      } else {
        if (!el.paused) el.pause();
        if (soon && Math.abs(el.currentTime - c.in) > 0.1 && !el.seeking) el.currentTime = c.in;
      }
    }
    for (const [id, p] of this.players) if (!alive.has(id)) { p.el.pause(); p.el.removeAttribute('src'); p.el.load(); try { p.gain && p.gain.disconnect(); } catch (_) {} this.players.delete(id); }
  }

  pause() { for (const p of this.players.values()) if (!p.el.paused) p.el.pause(); }

  textImage(clip, smax) {
    const res = Math.max(1, smax);
    const key = JSON.stringify(clip.text) + '|' + res;
    let e = this.texts.get(clip.id);
    if (!e || e.key !== key) { e = { key, img: renderTextImage(clip, res, makeCanvas) }; this.texts.set(clip.id, e); }
    return e.img;
  }
  /** Input-transform LUT (source signal -> working signal), shared by all clips with the same conversion. */
  inputLut(src, work, peak) {
    const fn = inputTransform(src, work, peak);
    if (!fn) return null;
    const key = `${src}>${work}@${peak}`;
    this.inputs = this.inputs || new Map();
    if (!this.inputs.has(key)) this.inputs.set(key, { key, lut: bakeInput(fn) });
    return this.inputs.get(key);
  }
  /** { input, grade } LUT stages for a clip (each null when identity). */
  clipLuts(clip, media, project) {
    const work = project.colorSpace || 'sdr';
    let src = clipSourceSpace(clip, media);
    // an HDR source not yet optimized is decoded (and tone mapped) by Chromium itself -> treat as SDR
    if (src !== 'sdr' && clip.type === 'video' && !(media && media.proxyPath)) src = 'sdr';
    const input = this.inputLut(src, work, clipSourcePeak(clip, media));
    const grade = clip.type !== 'text' && clip.color && !isIdentityColor(clip.color) ? clip.color : null;
    let g = null;
    if (grade) {
      const userLut = grade.lut ? getLut(grade.lut.path) : null;
      const key = JSON.stringify(grade) + (userLut ? '|L' : '');
      let e = this.grades.get(clip.id);
      if (!e || e.key !== key) { e = { key, lut: bakeLut(grade, userLut, 33) }; this.grades.set(clip.id, e); }
      g = { key: clip.id + key, lut: e.lut };
    }
    return { input, grade: g };
  }
  displayLut(project) { return this.inputLut(project.colorSpace, 'sdr', project.hdrPeak || 1000); }
  /** Canvas the scopes should analyse: the working signal (HDR) or the viewer image (SDR). */
  scopeSource() { return this.workSpace !== 'sdr' ? this.comp : this.canvas; }
  maskCanvas(clip, w, h) {
    const key = JSON.stringify(clip.mask) + `|${w}x${h}`;
    let e = this.masks.get(clip.id);
    if (!e || e.key !== key) { e = { key, canvas: renderMask(clip.mask, w, h, makeCanvas) }; this.masks.set(clip.id, e); }
    return e.canvas;
  }

  /** Apply key/grade/mask/wipes into an offscreen canvas of size w x h. */
  process(clip, src, w, h, st, media, project, raw = false) {
    let out = src;
    const keyOn = clip.key && clip.key.enabled && clip.type !== 'text' && !raw;
    const luts = raw ? { input: null, grade: null } : this.clipLuts(clip, media, project);
    if ((keyOn || luts.input || luts.grade) && this.fx) {
      out = this.fx.process(src, w, h, {
        key: keyOn ? { uv: keyUV(clip.key.color), sim: clip.key.similarity, blend: clip.key.blend, spill: clip.key.spill, green: isGreenish(clip.key.color) } : null,
        input: luts.input, lut: luts.grade,
      });
    }
    const masked = hasMask(clip) && clip.type !== 'text';
    if (!masked && !st.wipes.length) return out;
    const wk = this.work;
    if (wk.width !== w || wk.height !== h) { wk.width = w; wk.height = h; }
    const c = wk.getContext('2d');
    c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, w, h);
    c.drawImage(out, 0, 0, w, h);
    c.globalCompositeOperation = 'destination-in';
    if (masked) c.drawImage(this.maskCanvas(clip, w, h), 0, 0);
    for (const wp of st.wipes) {
      const f = WIPE_EDGE, p = wp.p;
      let g;
      if (wp.type === 'iris') {
        const hd = Math.hypot(w, h) / 2, r1 = Math.max(1e-3, p * (1 + f)) * hd;
        g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, r1);
        g.addColorStop(0, `rgba(255,255,255,${wipeAlpha('iris', p, 0.5, 0.5, w / h)})`);
        const r0 = (p * (1 + f) - f) * hd;
        if (r0 > 0) g.addColorStop(Math.min(1, r0 / r1), 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
      } else {
        const horiz = wp.type === 'wipe-right' || wp.type === 'wipe-left';
        g = horiz ? c.createLinearGradient(0, 0, w, 0) : c.createLinearGradient(0, 0, 0, h);
        // piecewise-linear alpha along the axis, sampled at its breakpoints
        const pts = new Set([0, 1]);
        const u0 = p * (1 + f) - f, u1 = p * (1 + f);
        const flip = wp.type === 'wipe-left' || wp.type === 'wipe-up';
        for (const u of [u0, u1]) { const s = flip ? 1 - u : u; if (s > 0 && s < 1) pts.add(s); }
        for (const s of [...pts].sort((a, b) => a - b)) {
          const al = horiz ? wipeAlpha(wp.type, p, s, 0.5) : wipeAlpha(wp.type, p, 0.5, s);
          g.addColorStop(s, `rgba(255,255,255,${al})`);
        }
      }
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    }
    c.globalCompositeOperation = 'source-over';
    return wk;
  }

  /** Draw frame at time t. selection: array of clip ids to outline. */
  draw(project, t, selection = [], outline = true, opts = {}) {
    const { canvas } = this;
    const W = project.width, H = project.height;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const work = project.colorSpace || 'sdr';
    this.workSpace = work;
    const hdr = work !== 'sdr' && !opts.rawClipId;
    if (hdr && (this.comp.width !== W || this.comp.height !== H)) { this.comp.width = W; this.comp.height = H; }
    const ctx = hdr ? this.compCtx : this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = hdr ? hexToWorkingCached(project.background || '#000000', work) : (project.background || '#000'); ctx.fillRect(0, 0, W, H);
    const media = Object.fromEntries(project.media.map((m) => [m.id, m]));
    const boxes = [];
    for (const track of visualTrackOrder(project)) {
      if (track.hidden) continue;
      for (const c of project.clips) {
        if (c.trackId !== track.id || !isVisual(c) || c.disabled) continue;
        const lt = t - c.start;
        if (lt < 0 || lt >= c.duration) continue;
        const { anim, smax } = this.animOf(c, W, H, project.fps);
        const st = animAt(anim, lt);
        const m = media[c.mediaId];
        let src, srcW, srcH, textSize = null;
        if (c.type === 'text') {
          const ti = this.textImage(c, smax);
          src = ti.canvas; srcW = ti.canvas.width; srcH = ti.canvas.height; textSize = { w: ti.w, h: ti.h };
        } else {
          if (!m) continue;
          if (c.type === 'image') { src = this.image(m.path); if (!src.complete || !src.naturalWidth) continue; srcW = src.naturalWidth; srcH = src.naturalHeight; }
          else { const p = this.players.get(c.id); if (!p || p.el.readyState < 2) continue; src = p.el; srcW = p.el.videoWidth; srcH = p.el.videoHeight; }
        }
        const bb = baseBox(c, m, W, H, textSize);
        const w = bb.w * st.scale, h = bb.h * st.scale;
        // processing resolution: like the export (box at max scale), capped by the source size
        const k = Math.min(1, srcW / Math.max(1, bb.w * smax), 1920 / Math.max(1, bb.w * smax));
        const pw = Math.max(2, Math.round(bb.w * smax * k)), ph = Math.max(2, Math.round(bb.h * smax * k));
        const img = this.process(c, src, pw, ph, st, m, project, opts.rawClipId === c.id);
        const cx = W / 2 + st.x, cy = H / 2 + st.y;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((st.rotation * Math.PI) / 180);
        ctx.globalAlpha = st.opacity;
        const blur = st.blur * (st.scale / smax);
        ctx.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        ctx.restore();
        boxes.push({ id: c.id, cx, cy, w, h, rot: st.rotation });
      }
    }
    this.boxes = boxes;
    if (hdr) { // display transform: working HDR signal -> SDR monitor
      const shown = this.fx ? this.fx.process(this.comp, W, H, { key: null, input: this.displayLut(project), lut: null }) : this.comp;
      this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.globalAlpha = 1; this.ctx.filter = 'none';
      this.ctx.drawImage(shown, 0, 0);
    }
    const octx = this.ctx;
    if (outline) {
      for (const b of boxes) {
        if (!selection.includes(b.id)) continue;
        octx.save(); octx.translate(b.cx, b.cy); octx.rotate((b.rot * Math.PI) / 180);
        octx.strokeStyle = '#3ea6ff'; octx.lineWidth = Math.max(2, W / 640); octx.setLineDash([W / 100, W / 160]);
        octx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
        octx.restore();
      }
    }
  }

  /** Topmost clip id under project-space point. */
  hitTest(x, y) {
    const boxes = this.boxes || [];
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      const a = (-b.rot * Math.PI) / 180, dx = x - b.cx, dy = y - b.cy;
      const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(lx) <= b.w / 2 && Math.abs(ly) <= b.h / 2) return b.id;
    }
    return null;
  }
  /** Color of the composited frame at a project-space point (eyedropper). */
  pick(x, y) {
    const d = this.ctx.getImageData(Math.max(0, Math.min(this.canvas.width - 1, Math.round(x))), Math.max(0, Math.min(this.canvas.height - 1, Math.round(y))), 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
}
