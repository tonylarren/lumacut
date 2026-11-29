// Real-time preview compositor. Renders the timeline into a <canvas> at project resolution
// using hidden <video>/<audio> elements, SVG color filters and WebAudio gain.
import { isVisual, visualTrackOrder } from './model.js';
import { svgFilter, isIdentityColor } from './color.js';
import { transitionState, audioFadeGain } from './animation.js';
import { drawTextClip } from './text.js';
import { mediaUrl } from './store.js';
import { clipBox } from './exportGraph.js';

export class PreviewEngine {
  constructor(canvas, onNeedsRedraw) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onNeedsRedraw = onNeedsRedraw;
    this.players = new Map(); // clipId -> { el, src, gain }
    this.images = new Map(); // path -> HTMLImageElement
    this.filters = new Map(); // clipId -> key
    try { this.audio = new AudioContext(); } catch (_) { this.audio = null; }
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('width', '0'); this.svg.setAttribute('height', '0');
    this.svg.style.position = 'absolute'; this.svg.style.pointerEvents = 'none';
    this.defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    this.svg.appendChild(this.defs);
    document.body.appendChild(this.svg);
  }

  destroy() {
    for (const p of this.players.values()) { p.el.pause(); p.el.removeAttribute('src'); p.el.load(); }
    this.players.clear(); this.svg.remove();
    if (this.audio) this.audio.close();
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
      if (this.audio) { try { const node = this.audio.createMediaElementSource(el); gain = this.audio.createGain(); node.connect(gain).connect(this.audio.destination); } catch (_) { gain = null; } }
      p = { el, src, gain };
      this.players.set(clip.id, p);
    }
    return p;
  }

  image(path) {
    let img = this.images.get(path);
    if (!img) { img = new Image(); img.crossOrigin = 'anonymous'; img.onload = () => this.onNeedsRedraw(); img.src = mediaUrl(path); this.images.set(path, img); }
    return img;
  }

  filterFor(clip) {
    const c = clip.color;
    if (!c || isIdentityColor({ ...c, blur: 0 })) return c && c.blur > 0 ? `blur(${c.blur}px)` : 'none';
    const id = 'lcf_' + clip.id;
    const key = JSON.stringify(c);
    if (this.filters.get(clip.id) !== key) {
      let node = this.defs.querySelector('#' + id);
      if (node) node.remove();
      this.defs.insertAdjacentHTML('beforeend', svgFilter(id, c));
      this.filters.set(clip.id, key);
    }
    return `url(#${id})` + (c.blur > 0 ? ` blur(${c.blur}px)` : '');
  }

  /** Sync media elements to time t. */
  sync(project, t, playing) {
    const media = Object.fromEntries(project.media.map((m) => [m.id, m]));
    const tracks = Object.fromEntries(project.tracks.map((x) => [x.id, x]));
    const alive = new Set();
    if (this.audio && playing && this.audio.state === 'suspended') this.audio.resume();
    for (const c of project.clips) {
      if (c.type !== 'video' && c.type !== 'audio') continue;
      const m = media[c.mediaId]; if (!m) continue;
      alive.add(c.id);
      const tr = tracks[c.trackId];
      const lt = t - c.start;
      const active = lt >= 0 && lt < c.duration;
      const soon = !active && lt < 0 && lt > -1.5;
      if (!active && !soon && !this.players.has(c.id)) continue;
      const p = this.player(c, m);
      const el = p.el;
      const src = c.in + Math.max(0, lt) * c.speed;
      const g = tr && (tr.muted || (c.type === 'video' && tr.hidden)) ? 0 : c.volume * audioFadeGain(c, Math.max(0, lt));
      if (p.gain) p.gain.gain.value = g; else el.volume = Math.max(0, Math.min(1, g));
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
        if (soon && Math.abs(el.currentTime - c.in) > 0.1 && !el.seeking) el.currentTime = c.in; // pre-roll
      }
    }
    for (const [id, p] of this.players) if (!alive.has(id)) { p.el.pause(); p.el.removeAttribute('src'); p.el.load(); this.players.delete(id); }
  }

  pause() { for (const p of this.players.values()) if (!p.el.paused) p.el.pause(); }

  /** Draw frame at time t. selection: array of clip ids to outline. */
  draw(project, t, selection = [], outline = true) {
    const { canvas, ctx } = this;
    const W = project.width, H = project.height;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.filter = 'none';
    ctx.fillStyle = project.background || '#000'; ctx.fillRect(0, 0, W, H);
    const media = Object.fromEntries(project.media.map((m) => [m.id, m]));
    const boxes = [];
    for (const track of visualTrackOrder(project)) {
      if (track.hidden) continue;
      for (const c of project.clips) {
        if (c.trackId !== track.id || !isVisual(c)) continue;
        const lt = t - c.start;
        if (lt < 0 || lt >= c.duration) continue;
        const st = transitionState(c, lt, W, H);
        if (c.type === 'text') {
          drawTextClip(ctx, c, W, H, st);
          ctx.save(); ctx.font = `${c.text.italic ? 'italic ' : ''}${c.text.weight} ${c.text.size}px ${c.text.font}`;
          const tw = (Math.max(1, ...String(c.text.content).split('\n').map((l) => ctx.measureText(l).width)) + c.text.size * 0.4) * c.transform.scale;
          ctx.restore();
          const th = c.text.size * c.text.lineHeight * String(c.text.content).split('\n').length * c.transform.scale;
          boxes.push({ id: c.id, cx: W / 2 + c.transform.x + st.dx, cy: H / 2 + c.transform.y + st.dy, w: tw, h: th, rot: c.transform.rotation });
          continue;
        }
        const m = media[c.mediaId]; if (!m) continue;
        let src;
        if (c.type === 'image') { src = this.image(m.path); if (!src.complete || !src.naturalWidth) continue; }
        else { const p = this.players.get(c.id); if (!p || p.el.readyState < 2) continue; src = p.el; }
        const { w, h } = clipBox(c, m, W, H);
        const cx = W / 2 + c.transform.x + st.dx, cy = H / 2 + c.transform.y + st.dy;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((c.transform.rotation * Math.PI) / 180);
        ctx.globalAlpha = Math.max(0, Math.min(1, c.transform.opacity * st.alpha));
        ctx.filter = this.filterFor(c);
        ctx.drawImage(src, -w / 2, -h / 2, w, h);
        ctx.restore();
        boxes.push({ id: c.id, cx, cy, w, h, rot: c.transform.rotation });
      }
    }
    this.boxes = boxes;
    if (outline) {
      for (const b of boxes) {
        if (!selection.includes(b.id)) continue;
        ctx.save(); ctx.translate(b.cx, b.cy); ctx.rotate((b.rot * Math.PI) / 180);
        ctx.strokeStyle = '#3ea6ff'; ctx.lineWidth = Math.max(2, W / 640); ctx.setLineDash([W / 100, W / 160]);
        ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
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
}
