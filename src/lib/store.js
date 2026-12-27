import { create } from 'zustand';
import { newProject, createClip, uid, clipEnd, maxClipDuration, projectDuration, defaultColor, defaultText, defaultTransform } from './model.js';
import { kfAst, kfAt, setKeyframe, removeKeyframe, shiftKeyframes, KF_PROPS } from './animation.js';
import { evaluate } from './expr.js';
import { clipBeatTimes } from './beats.js';
import { analyzeFile } from './beatAnalysis.js';

const api = () => window.lumacut;
const inFlight = new Map(); // path -> Promise<mediaId> while probing
const clone = (o) => structuredClone(o);
const HISTORY_LIMIT = 150;

function overlaps(project, clip, trackId, start, duration, ignoreIds = []) {
  return project.clips.some((c) => c.trackId === trackId && c.id !== clip.id && !ignoreIds.includes(c.id) && c.start < start + duration - 1e-6 && c.start + c.duration > start + 1e-6);
}
/** Presets are authored for 1080p; scale sizes/offsets to the project (by its short side). */
function scaleStyle(style, p) {
  const k = Math.min(p.width, p.height) / 1080;
  const text = { ...(style?.text || {}) }, transform = { ...(style?.transform || {}) };
  for (const key of ['size', 'strokeWidth']) if (text[key] !== undefined) text[key] = Math.round(text[key] * k * 10) / 10;
  if (text.size === undefined) text.size = Math.round(96 * k);
  for (const key of ['x', 'y']) if (transform[key] !== undefined) transform[key] = Math.round(transform[key] * k);
  return { text, transform };
}
/** Nearest start >= 0 on a track where [start, start+duration) is free (ignoring some clips). */
export function freeStart(project, trackId, duration, desired, ignoreIds = []) {
  const busy = project.clips.filter((c) => c.trackId === trackId && !ignoreIds.includes(c.id)).map((c) => [c.start, c.start + c.duration]).sort((a, b) => a[0] - b[0]);
  const want = Math.max(0, desired);
  if (!busy.some(([a, b]) => want < b - 1e-6 && want + duration > a + 1e-6)) return want;
  let best = null;
  let prevEnd = 0;
  const consider = (lo, hi) => { // gap [lo, hi)
    if (hi - lo < duration - 1e-6) return;
    const pos = Math.min(Math.max(want, lo), hi - duration);
    if (best === null || Math.abs(pos - want) < Math.abs(best - want)) best = pos;
  };
  for (const [a, b] of busy) { consider(prevEnd, a); prevEnd = Math.max(prevEnd, b); }
  consider(prevEnd, Infinity);
  return best ?? prevEnd;
}
const trackTypeFor = (clip) => (clip.type === 'audio' ? 'audio' : 'video');

/** Put clip on its track, or on another free track of the same type, or on a new track. */
function resolvePlacement(project, clip, ignoreIds = []) {
  if (!overlaps(project, clip, clip.trackId, clip.start, clip.duration, ignoreIds)) return;
  const type = trackTypeFor(clip);
  const free = project.tracks.find((t) => t.type === type && !t.locked && !overlaps(project, clip, t.id, clip.start, clip.duration, ignoreIds));
  if (free) { clip.trackId = free.id; return; }
  const t = makeTrack(project, type);
  if (type === 'video') project.tracks.unshift(t); else project.tracks.push(t);
  clip.trackId = t.id;
}
function makeTrack(project, type) {
  const n = project.tracks.filter((t) => t.type === type).length + 1;
  return { id: uid('trk'), type, name: (type === 'video' ? 'V' : 'A') + n, muted: false, hidden: false, locked: false, solo: false, volume: 1, pan: 0 };
}

export const useStore = create((set, get) => ({
  project: newProject(),
  projectPath: null,
  dirty: false,
  past: [], future: [],
  selection: [],
  playhead: 0,
  playing: false,
  zoom: 80, // px per second
  snapping: true,
  tool: 'select',
  leftTab: 'media',
  proxy: {}, // mediaId -> progress (0..1) while generating
  importing: 0,
  dialog: null, // 'export' | 'settings' | 'about'
  toast: null,
  clipboard: null,
  dragBase: null,
  pickMode: null, // { clipId } while the chroma-key eyedropper is active
  showScopes: false,

  // ---------- history ----------
  commit(fn) {
    const { project, past } = get();
    const next = clone(project);
    const res = fn(next);
    if (res === false) return;
    set({ project: next, past: [...past.slice(-HISTORY_LIMIT), project], future: [], dirty: true });
  },
  beginLive() { set({ dragBase: get().project }); },
  live(fn) { const next = clone(get().project); fn(next); set({ project: next }); },
  endLive(changed = true) {
    const { dragBase, past } = get();
    if (dragBase && changed && dragBase !== get().project) set({ past: [...past.slice(-HISTORY_LIMIT), dragBase], future: [], dirty: true });
    set({ dragBase: null });
  },
  cancelLive() { const { dragBase } = get(); if (dragBase) set({ project: dragBase, dragBase: null }); },
  undo() {
    const { past, future, project } = get();
    if (!past.length) return;
    set({ project: past[past.length - 1], past: past.slice(0, -1), future: [project, ...future], dirty: true });
    get().pruneSelection();
  },
  redo() {
    const { past, future, project } = get();
    if (!future.length) return;
    set({ project: future[0], future: future.slice(1), past: [...past, project], dirty: true });
    get().pruneSelection();
  },
  pruneSelection() { const ids = new Set(get().project.clips.map((c) => c.id)); set({ selection: get().selection.filter((id) => ids.has(id)) }); },

  notify(msg, kind = 'info') { set({ toast: { msg, kind, id: Date.now() } }); setTimeout(() => { if (get().toast && Date.now() - get().toast.id > 3500) set({ toast: null }); }, 3800); },
  setDialog(dialog) { set({ dialog }); },
  setLeftTab(leftTab) { set({ leftTab }); },
  setTool(tool) { set({ tool }); },
  setZoom(zoom) { set({ zoom: Math.max(4, Math.min(800, zoom)) }); },
  toggleSnapping() { set({ snapping: !get().snapping }); },
  setPlayhead(t) { set({ playhead: Math.max(0, t) }); },
  setPlaying(playing) { set({ playing }); },
  select(ids, additive = false) {
    const arr = Array.isArray(ids) ? ids : [ids];
    set({ selection: additive ? Array.from(new Set([...get().selection, ...arr])) : arr });
  },

  // ---------- media ----------
  /** Import files; returns media ids in the same order (existing media are reused, duplicates ignored). */
  async importFiles(paths) {
    if (!paths || !paths.length) return [];
    const uniq = [...new Set(paths)];
    const ids = [];
    set({ importing: get().importing + uniq.length });
    for (const p of uniq) {
      try {
        const existing = get().project.media.find((m) => m.path === p);
        if (existing) { ids.push(existing.id); continue; }
        if (inFlight.has(p)) { ids.push(await inFlight.get(p)); continue; } // same file dropped twice at once
        const job = (async () => {
          const info = await api().probe(p);
          const already = get().project.media.find((m) => m.path === p);
          if (already) return already.id;
          const media = { id: uid('med'), ...info };
          get().commit((proj) => { proj.media.push(media); });
          if (info.needsProxy) get().generateProxy(media.id);
          if (info.kind === 'video') get().generateStrip(media.id);
          return media.id;
        })();
        inFlight.set(p, job);
        try { ids.push(await job); } finally { inFlight.delete(p); }
      } catch (e) {
        get().notify(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
      } finally { set({ importing: get().importing - 1 }); }
    }
    return ids.filter(Boolean);
  },
  /** Set fields on a media item without creating an undo step (cache data such as proxies / filmstrips). */
  patchMediaSilently(mediaId, patch) {
    const apply = (proj) => { const mm = proj.media.find((x) => x.id === mediaId); if (mm) Object.assign(mm, patch); };
    const next = clone(get().project); apply(next);
    set({ project: next, past: get().past.map((p) => { const c = clone(p); apply(c); return c; }) });
  },
  async generateStrip(mediaId) {
    const m = get().project.media.find((x) => x.id === mediaId);
    if (!m || m.kind !== 'video' || !api().makeStrip) return;
    try { const st = await api().makeStrip(m.path, m.duration); if (st) get().patchMediaSilently(mediaId, { strip: st }); } catch (_) { /* thumbnails are optional */ }
  },
  async generateProxy(mediaId) {
    const m = get().project.media.find((x) => x.id === mediaId);
    if (!m) return;
    set({ proxy: { ...get().proxy, [mediaId]: 0 } });
    const off = api().onProxyProgress((file, p) => { if (file === m.path) set({ proxy: { ...get().proxy, [mediaId]: p } }); });
    try {
      const out = await api().makeProxy(m.path, m.duration, m.hdr || null);
      // proxy path is not part of undo history
      get().patchMediaSilently(mediaId, { proxyPath: out });
      get().notify('Optimized media ready: ' + m.name);
    } catch (e) { get().notify('Could not create optimized media for ' + m.name, 'error'); }
    finally { off(); const pr = { ...get().proxy }; delete pr[mediaId]; set({ proxy: pr }); }
  },
  removeMedia(mediaId) {
    get().commit((p) => { p.media = p.media.filter((m) => m.id !== mediaId); p.clips = p.clips.filter((c) => c.mediaId !== mediaId); });
    get().pruneSelection();
  },

  // ---------- clips ----------
  addMediaToTimeline(mediaId, trackId, start) {
    if (start !== undefined) return get().placeMedia([mediaId], trackId, start)[0];
    const { project } = get();
    const media = project.media.find((m) => m.id === mediaId);
    if (!media) return;
    const type = media.kind === 'audio' ? 'audio' : 'video';
    let track = project.tracks.find((t) => t.id === trackId);
    if (!track || track.type !== type) {
      const tracks = project.tracks.filter((t) => t.type === type);
      track = type === 'video' ? tracks[tracks.length - 1] : tracks[0];
    }
    let s = start;
    if (s === undefined) { // append to end of that track
      s = project.clips.filter((c) => c.trackId === (track && track.id)).reduce((m, c) => Math.max(m, clipEnd(c)), 0);
    }
    let newId;
    get().commit((p) => {
      let tid = track && track.id;
      if (!tid) { const t = makeTrack(p, type); p.tracks.push(t); tid = t.id; }
      const clip = createClip(media, tid, Math.max(0, s), p);
      resolvePlacement(p, clip);
      p.clips.push(clip); newId = clip.id;
    });
    set({ selection: [newId] });
  },
  addText(preset) {
    const { playhead } = get();
    let newId;
    get().commit((p) => {
      const tracks = p.tracks.filter((t) => t.type === 'video');
      const clip = createClip(null, tracks[0].id, playhead, p);
      const sc = scaleStyle(preset, p);
      clip.text = { ...defaultText(), ...sc.text };
      clip.transform = { ...defaultTransform(), ...sc.transform };
      clip.name = 'Text: ' + clip.text.content.split('\n')[0].slice(0, 24);
      resolvePlacement(p, clip);
      p.clips.push(clip); newId = clip.id;
    });
    set({ selection: [newId] });
  },
  updateClip(id, fn) { get().commit((p) => { const c = p.clips.find((x) => x.id === id); if (!c) return false; fn(c, p); }); },
  updateClipLive(id, fn) { get().live((p) => { const c = p.clips.find((x) => x.id === id); if (c) fn(c, p); }); },
  applyToSelection(fn) {
    const sel = get().selection;
    if (!sel.length) { get().notify('Select a clip on the timeline first'); return false; }
    get().commit((p) => { p.clips.filter((c) => sel.includes(c.id)).forEach((c) => fn(c, p)); });
    return true;
  },
  deleteSelection(ripple = false) {
    const sel = get().selection;
    if (!sel.length) return;
    get().commit((p) => {
      const removed = p.clips.filter((c) => sel.includes(c.id));
      p.clips = p.clips.filter((c) => !sel.includes(c.id));
      if (ripple) {
        for (const r of removed) {
          p.clips.forEach((c) => { if (c.trackId === r.trackId && c.start >= r.start + r.duration - 1e-6) c.start = Math.max(0, c.start - r.duration); });
        }
      }
    });
    set({ selection: [] });
  },
  splitAt(time, ids) {
    const { project, selection } = get();
    let targets = (ids || selection).length ? project.clips.filter((c) => (ids || selection).includes(c.id)) : project.clips;
    targets = targets.filter((c) => time > c.start + 0.02 && time < clipEnd(c) - 0.02 && !project.tracks.find((t) => t.id === c.trackId)?.locked);
    if (!targets.length) return;
    const newIds = [];
    get().commit((p) => {
      for (const t of targets) {
        const c = p.clips.find((x) => x.id === t.id);
        const local = time - c.start;
        const right = clone(c);
        right.id = uid('clip');
        right.start = time; right.duration = c.duration - local; right.in = c.in + local * c.speed;
        right.transitionIn = null; right.fadeIn = 0;
        shiftKeyframes(right, local, right.duration);
        c.duration = local; c.transitionOut = null; c.fadeOut = 0;
        shiftKeyframes(c, 0, local);
        p.clips.push(right); newIds.push(right.id);
      }
    });
    set({ selection: newIds.slice(0, 1) });
  },
  duplicateSelection() {
    const sel = get().selection; if (!sel.length) return;
    const ids = [];
    get().commit((p) => {
      for (const c of p.clips.filter((x) => sel.includes(x.id))) {
        const d = clone(c); d.id = uid('clip'); d.start = clipEnd(c);
        resolvePlacement(p, d); p.clips.push(d); ids.push(d.id);
      }
    });
    set({ selection: ids });
  },
  copySelection() { const sel = get().selection; set({ clipboard: get().project.clips.filter((c) => sel.includes(c.id)).map(clone) }); },
  paste() {
    const cb = get().clipboard; if (!cb || !cb.length) return;
    const t0 = Math.min(...cb.map((c) => c.start)); const ph = get().playhead; const ids = [];
    get().commit((p) => {
      for (const c of cb) {
        const d = clone(c); d.id = uid('clip'); d.start = ph + (c.start - t0);
        if (!p.tracks.find((t) => t.id === d.trackId)) d.trackId = p.tracks.find((t) => t.type === trackTypeFor(d)).id;
        resolvePlacement(p, d); p.clips.push(d); ids.push(d.id);
      }
    });
    set({ selection: ids });
  },
  /** finalize a drag-move: resolve overlaps by moving clips to free tracks */
  resolveAfterMove(ids) {
    get().live((p) => { for (const id of ids) { const c = p.clips.find((x) => x.id === id); if (c) resolvePlacement(p, c, ids.filter((x) => x !== id && false)); } });
  },
  resetColor() { get().applyToSelection((c) => { c.color = defaultColor(); }); },

  // ---------- timeline editing ----------
  trackSize: 'm',
  setTrackSize(trackSize) { set({ trackSize }); },
  /**
   * Place media on the timeline. trackId may be 'new' to create a track of the right type.
   * The clip goes exactly where asked if free, otherwise into the nearest free slot on that track.
   * Returns the new clip ids.
   */
  placeMedia(items, trackId, start) {
    const ids = [];
    get().commit((p) => {
      let t = start;
      for (const mediaId of items) {
        const media = p.media.find((m) => m.id === mediaId); if (!media) continue;
        const type = media.kind === 'audio' ? 'audio' : 'video';
        let track = p.tracks.find((x) => x.id === trackId && x.type === type && !x.locked);
        if (!track) {
          if (trackId === 'new' || !p.tracks.some((x) => x.type === type)) { track = makeTrack(p, type); if (type === 'video') p.tracks.unshift(track); else p.tracks.push(track); trackId = track.id; }
          else { const list = p.tracks.filter((x) => x.type === type && !x.locked); track = type === 'video' ? list[list.length - 1] : list[0]; }
        }
        const clip = createClip(media, track.id, Math.max(0, t), p);
        clip.start = freeStart(p, track.id, clip.duration, clip.start, []);
        p.clips.push(clip); ids.push(clip.id);
        t = clip.start + clip.duration;
      }
    });
    if (ids.length) set({ selection: ids });
    return ids;
  },
  nudgeSelection(frames) {
    const sel = get().selection; if (!sel.length) return;
    const fps = get().project.fps;
    get().commit((p) => {
      const clips = p.clips.filter((c) => sel.includes(c.id));
      const dt = frames / fps;
      if (clips.some((c) => c.start + dt < -1e-6 || overlaps(p, c, c.trackId, c.start + dt, c.duration, sel))) return false;
      clips.forEach((c) => { c.start = Math.max(0, c.start + dt); });
    });
  },
  /** Trim the start or end of the selected clips (or the clip under the playhead) to the playhead. */
  trimToPlayhead(side) {
    const { project, playhead, selection } = get();
    let targets = project.clips.filter((c) => (selection.length ? selection.includes(c.id) : true) && playhead > c.start + 0.02 && playhead < c.start + c.duration - 0.02);
    if (!targets.length) { get().notify('Put the playhead over the clip you want to trim'); return; }
    get().commit((p) => {
      for (const t of targets) {
        const c = p.clips.find((x) => x.id === t.id);
        const local = playhead - c.start;
        if (side === 'start') { shiftKeyframes(c, local, c.duration - local); c.in += local * c.speed; c.start = playhead; c.duration -= local; c.transitionIn = null; c.fadeIn = 0; }
        else { shiftKeyframes(c, 0, local); c.duration = local; c.transitionOut = null; c.fadeOut = 0; }
      }
    });
  },
  /** Jump the playhead to the previous / next clip boundary. */
  jumpEdit(dir) {
    const { project, playhead } = get();
    const pts = [...new Set(project.clips.flatMap((c) => [c.start, c.start + c.duration]).concat([0]).map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
    const t = dir < 0 ? [...pts].reverse().find((x) => x < playhead - 1e-3) : pts.find((x) => x > playhead + 1e-3);
    if (t !== undefined) { set({ playing: false }); get().setPlayhead(t); }
  },
  /** Q / W: remove from the clip start (or end) to the playhead and close the gap (ripple). */
  rippleTrimToPlayhead(side) {
    const { project, playhead, selection } = get();
    const locked = (c) => project.tracks.find((t) => t.id === c.trackId)?.locked;
    const targets = project.clips.filter((c) => (selection.length ? selection.includes(c.id) : true) && !locked(c) && playhead > c.start + 0.02 && playhead < c.start + c.duration - 0.02);
    if (!targets.length) { get().notify('Put the playhead over the clip you want to trim'); return; }
    get().commit((p) => {
      for (const t of targets) {
        const c = p.clips.find((x) => x.id === t.id);
        const oldEnd = c.start + c.duration, local = playhead - c.start;
        const removed = side === 'start' ? local : oldEnd - playhead;
        if (side === 'start') { shiftKeyframes(c, local, c.duration - local); c.in += local * c.speed; c.duration -= local; c.transitionIn = null; c.fadeIn = 0; }
        else { shiftKeyframes(c, 0, local); c.duration = local; c.transitionOut = null; c.fadeOut = 0; }
        for (const x of p.clips) if (x.id !== c.id && x.trackId === c.trackId && x.start >= oldEnd - 1e-6) x.start = Math.max(0, x.start - removed);
      }
    });
    if (side === 'start') { const first = targets.reduce((m, c) => Math.min(m, c.start), Infinity); set({ playhead: first }); }
  },
  /** Split every unlocked track at the playhead, ignoring the selection. */
  splitAllAt(time) { get().splitAt(time, get().project.clips.map((c) => c.id)); },
  cutSelection() { if (!get().selection.length) return; get().copySelection(); get().deleteSelection(false); },
  /** Ctrl+Shift+V: insert the clipboard at the playhead, pushing later clips on those tracks to the right. */
  pasteInsert() {
    const cb = get().clipboard; if (!cb || !cb.length) return;
    const ph = get().playhead;
    const t0 = Math.min(...cb.map((c) => c.start)), span = Math.max(...cb.map((c) => c.start + c.duration)) - t0;
    const tracksUsed = [...new Set(cb.map((c) => c.trackId))];
    // split clips under the playhead on those tracks first
    const under = get().project.clips.filter((c) => tracksUsed.includes(c.trackId) && ph > c.start + 0.02 && ph < c.start + c.duration - 0.02).map((c) => c.id);
    if (under.length) get().splitAt(ph, under);
    const ids = [];
    get().commit((p) => {
      for (const c of p.clips) if (tracksUsed.includes(c.trackId) && c.start >= ph - 1e-6) c.start += span;
      for (const c of cb) {
        const d = clone(c); d.id = uid('clip'); d.start = ph + (c.start - t0);
        if (!p.tracks.find((t) => t.id === d.trackId)) d.trackId = p.tracks.find((t) => t.type === trackTypeFor(d)).id;
        p.clips.push(d); ids.push(d.id);
      }
    });
    set({ selection: ids });
  },
  /** D: select the clips under the playhead (topmost visual track first). */
  selectUnderPlayhead() {
    const { project, playhead } = get();
    const ids = project.clips.filter((c) => playhead >= c.start - 1e-6 && playhead < c.start + c.duration - 1e-6).map((c) => c.id);
    set({ selection: ids });
    if (!ids.length) get().notify('No clip under the playhead');
  },
  /** Alt+Up / Alt+Down: move selected clips to the adjacent track of the same type (if the space is free). */
  moveSelectionTrack(dir) {
    const sel = get().selection; if (!sel.length) return;
    let blocked = false;
    get().commit((p) => {
      const plan = {};
      for (const c of p.clips.filter((x) => sel.includes(x.id))) {
        const list = p.tracks.filter((t) => t.type === trackTypeFor(c));
        const i = list.findIndex((t) => t.id === c.trackId) + dir;
        if (i < 0 || i >= list.length || list[i].locked) { blocked = true; return false; }
        plan[c.id] = list[i].id;
      }
      for (const [id, tid] of Object.entries(plan)) { const c = p.clips.find((x) => x.id === id); if (overlaps(p, c, tid, c.start, c.duration, sel)) { blocked = true; return false; } }
      for (const [id, tid] of Object.entries(plan)) p.clips.find((x) => x.id === id).trackId = tid;
    });
    if (blocked) get().notify('No free space on that track');
  },
  /** Shift+E: disabled clips stay on the timeline but are skipped in preview and export. */
  toggleClipsEnabled() {
    const sel = get().selection; if (!sel.length) { get().notify('Select clips to enable / disable'); return; }
    const anyEnabled = get().project.clips.some((c) => sel.includes(c.id) && !c.disabled);
    get().commit((p) => { for (const c of p.clips) if (sel.includes(c.id)) c.disabled = anyEnabled; });
    get().notify(anyEnabled ? 'Clip disabled' : 'Clip enabled');
  },
  /** In / Out marks (used as the export range). */
  markIn() { const ph = get().playhead; get().commit((p) => { p.markIn = ph; if (p.markOut != null && p.markOut <= ph) p.markOut = null; }); },
  markOut() { const ph = get().playhead; get().commit((p) => { p.markOut = ph; if (p.markIn != null && p.markIn >= ph) p.markIn = null; }); },
  markClip() {
    const { project, selection, playhead } = get();
    let clips = project.clips.filter((c) => selection.includes(c.id));
    if (!clips.length) clips = project.clips.filter((c) => playhead >= c.start && playhead < c.start + c.duration);
    if (!clips.length) { get().notify('Select a clip to mark'); return; }
    const a = Math.min(...clips.map((c) => c.start)), b = Math.max(...clips.map((c) => c.start + c.duration));
    get().commit((p) => { p.markIn = a; p.markOut = b; });
  },
  clearMarks() { get().commit((p) => { if (p.markIn == null && p.markOut == null) return false; p.markIn = null; p.markOut = null; }); },
  goToMark(which) { const v = get().project[which === 'in' ? 'markIn' : 'markOut']; if (v != null) { set({ playing: false }); get().setPlayhead(v); } },
  // ---------- beat sync ----------
  beatJobs: {}, // mediaId -> true while analyzing
  /** Detect the beats of a media file (cached on the media item, not part of undo). */
  async detectBeats(mediaId) {
    const m = get().project.media.find((x) => x.id === mediaId);
    if (!m || !m.hasAudio) { get().notify('This clip has no audio to analyze'); return null; }
    if (get().beatJobs[mediaId]) return null;
    set({ beatJobs: { ...get().beatJobs, [mediaId]: true } });
    try {
      const r = await analyzeFile(m.path);
      if (!r.beats.length) { get().notify('No clear beat found in this audio', 'error'); return null; }
      get().patchMediaSilently(mediaId, { beats: { ...r, v: 1 } });
      get().notify(`${Math.round(r.bpm)} BPM · ${r.beats.length} beats detected`);
      return r;
    } catch (e) { get().notify('Beat detection failed: ' + (e.message || e), 'error'); return null; }
    finally { const j = { ...get().beatJobs }; delete j[mediaId]; set({ beatJobs: j }); }
  },
  /** The music clip that drives beat sync: the chosen one, else the first clip with detected beats. */
  beatClip() {
    const p = get().project;
    const withBeats = (c) => c && p.media.find((m) => m.id === c.mediaId)?.beats;
    const chosen = p.clips.find((c) => c.id === p.beatClipId);
    if (withBeats(chosen)) return chosen;
    return p.clips.filter((c) => (c.type === 'audio' || c.type === 'video') && withBeats(c)).sort((a, b) => a.start - b.start)[0] || null;
  },
  /** Timeline beat times of the beat clip (every N beats, as shown), plus manual markers. */
  beatTimes({ every, markers = true } = {}) {
    const p = get().project; const c = get().beatClip();
    let times = [];
    if (c) times = clipBeatTimes(c, p.media.find((m) => m.id === c.mediaId).beats, every || c.beatEvery || 1).map((b) => b.t);
    if (markers) times = times.concat((p.markers || []).map((m) => m.t));
    return [...new Set(times.map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
  },
  setBeatClip(clipId) { get().commit((p) => { p.beatClipId = clipId; }); },
  setBeatEvery(clipId, every) { get().updateClip(clipId, (c) => { c.beatEvery = every; }); },
  toggleBeatGuides() { get().commit((p) => { p.beatGuides = !p.beatGuides; }); },
  /** Split visual clips at every beat inside them. Targets: selected visual clips, else all visual clips under the music. */
  cutOnBeats(ids, every) {
    const p0 = get().project;
    const times = get().beatTimes({ every });
    if (!times.length) { get().notify('Detect beats (or add markers with M) first'); return 0; }
    let targets = p0.clips.filter((c) => (ids || get().selection).includes(c.id) && c.type !== 'audio');
    if (!targets.length) {
      const bc = get().beatClip();
      const a = bc ? bc.start : 0, b = bc ? bc.start + bc.duration : Infinity;
      targets = p0.clips.filter((c) => c.type !== 'audio' && !c.caption && c.start < b && c.start + c.duration > a);
    }
    targets = targets.filter((c) => !p0.tracks.find((t) => t.id === c.trackId)?.locked);
    if (!targets.length) { get().notify('Select the video clips to cut'); return 0; }
    let made = 0;
    const fps = p0.fps;
    get().commit((p) => {
      for (const t of targets) {
        let c = p.clips.find((x) => x.id === t.id);
        const cuts = times.filter((x) => x > c.start + 1 / fps && x < c.start + c.duration - 1 / fps);
        for (const at of cuts) {
          const local = at - c.start;
          const right = clone(c);
          right.id = uid('clip'); right.start = at; right.duration = c.duration - local; right.in = c.in + local * c.speed;
          right.transitionIn = null; right.fadeIn = 0; shiftKeyframes(right, local, right.duration);
          c.duration = local; c.transitionOut = null; c.fadeOut = 0; shiftKeyframes(c, 0, local);
          p.clips.push(right); made++;
          c = right;
        }
      }
    });
    get().notify(made ? `Cut into ${made + targets.length} clips on the beat` : 'No beats fall inside those clips');
    return made;
  },
  /**
   * Montage: lay the clips out back to back so every clip change lands on a beat (beatsPerClip beats each).
   * Targets: selected visual clips (in timeline order), else every visual clip on the main video track.
   */
  fitToBeats(ids, beatsPerClip = 1) {
    const p0 = get().project;
    const beats = get().beatTimes({ every: 1, markers: false });
    if (beats.length < 2) { get().notify('Detect the beats of a song first'); return; }
    let targets = p0.clips.filter((c) => (ids || get().selection).includes(c.id) && c.type !== 'audio');
    if (!targets.length) { const v1 = p0.tracks.filter((t) => t.type === 'video').slice(-1)[0]; targets = p0.clips.filter((c) => c.trackId === v1.id && c.type !== 'audio'); }
    targets = targets.sort((a, b) => a.start - b.start || a.trackId.localeCompare(b.trackId));
    if (!targets.length) { get().notify('Select the clips to fit to the beat'); return; }
    const trackId = targets[0].trackId;
    if (p0.tracks.find((t) => t.id === trackId)?.locked) { get().notify('That track is locked'); return; }
    const first = targets[0].start;
    let bi = beats.findIndex((b) => b >= first - 1e-3); if (bi < 0) bi = beats.length - 1;
    // start on the nearest beat to where the first clip is
    if (bi > 0 && Math.abs(beats[bi - 1] - first) < Math.abs(beats[bi] - first)) bi--;
    let placed = 0, lastEnd = beats[bi];
    get().commit((p) => {
      const ids2 = targets.map((t) => t.id);
      const others = p.clips.filter((c) => c.trackId === trackId && !ids2.includes(c.id));
      for (const t of targets) {
        const c = p.clips.find((x) => x.id === t.id);
        const media = p.media.find((m) => m.id === c.mediaId);
        const maxD = maxClipDuration({ ...c, in: c.in }, media);
        if (bi >= beats.length - 1) break;
        let n = Math.min(beatsPerClip, beats.length - 1 - bi);
        while (n > 1 && beats[bi + n] - beats[bi] > maxD + 1e-6) n--; // short source: fewer beats
        const start = beats[bi], end = Math.min(beats[bi + n], start + maxD);
        c.trackId = trackId; c.start = start; c.duration = end - start;
        c.transitionIn = null; c.transitionOut = null;
        bi += n; placed++; lastEnd = c.start + c.duration;
      }
      // push later clips on that track out of the way
      const shift = others.filter((o) => o.start < lastEnd && o.start + o.duration > beats[0] && o.start >= first - 1e-3);
      if (shift.length) { const d = lastEnd - Math.min(...shift.map((o) => o.start)); for (const o of others) if (o.start >= first - 1e-3) o.start += Math.max(0, d); }
    });
    set({ selection: targets.map((t) => t.id) });
    get().notify(`${placed} clips fitted to the beat`);
  },
  /** Manual markers (M): help line cuts up with hits the detector doesn't catch. */
  addMarker() { const t = Math.round(get().playhead * 1000) / 1000; get().commit((p) => { p.markers = p.markers || []; if (p.markers.some((m) => Math.abs(m.t - t) < 0.02)) return false; p.markers.push({ id: uid('mk'), t }); p.markers.sort((a, b) => a.t - b.t); }); },
  removeMarkerNear(t, tol = 0.25) { get().commit((p) => { const m = (p.markers || []).reduce((best, x) => (Math.abs(x.t - t) < tol && (!best || Math.abs(x.t - t) < Math.abs(best.t - t)) ? x : best), null); if (!m) return false; p.markers = p.markers.filter((x) => x !== m); }); },
  clearMarkers() { get().commit((p) => { if (!(p.markers || []).length) return false; p.markers = []; }); },
  /** Shift+Up / Shift+Down: previous / next beat or marker. */
  jumpBeat(dir) {
    const ph = get().playhead; const pts = get().beatTimes({ every: 1 });
    const t = dir < 0 ? [...pts].reverse().find((x) => x < ph - 1e-3) : pts.find((x) => x > ph + 1e-3);
    if (t !== undefined) { set({ playing: false }); get().setPlayhead(t); } else if (!pts.length) get().notify('No beats or markers yet');
  },
  selectAllOnTrack(trackId) { set({ selection: get().project.clips.filter((c) => c.trackId === trackId).map((c) => c.id) }); },

  // ---------- keyframes ----------
  /** local time of the playhead inside a clip, or null if outside */
  localTime(clip) { const lt = get().playhead - clip.start; return lt >= -1e-6 && lt <= clip.duration + 1e-6 ? Math.max(0, Math.min(clip.duration, lt)) : null; },
  /** Set an animatable property: writes a keyframe if the property is animated, else the static value. */
  setAnimProp(clipId, prop, value, live = false) {
    const fn = (c) => {
      const animated = c.keyframes && c.keyframes[prop] && c.keyframes[prop].length;
      const lt = get().localTime(c);
      if (animated && lt !== null) setKeyframe(c, prop, lt, value);
      else if (prop === 'volume') c.volume = value; else c.transform[prop] = value;
    };
    if (live) get().updateClipLive(clipId, fn); else get().updateClip(clipId, fn);
  },
  toggleKeyframe(clipId, prop) {
    const clip = get().project.clips.find((c) => c.id === clipId); if (!clip) return;
    const lt = get().localTime(clip);
    if (lt === null) { get().notify('Move the playhead inside the clip to add a keyframe'); return; }
    get().updateClip(clipId, (c) => {
      if (kfAt(c, prop, lt)) removeKeyframe(c, prop, lt);
      else setKeyframe(c, prop, lt, evaluate(kfAst(c, prop), lt));
    });
  },
  setKeyframeEase(clipId, t, ease) { get().updateClip(clipId, (c) => { for (const list of Object.values(c.keyframes || {})) for (const k of list) if (Math.abs(k.t - t) < 1 / 120) k.ease = ease; }); },
  deleteKeyframesAt(clipId, t) { get().updateClip(clipId, (c) => { for (const prop of Object.keys(c.keyframes || {})) removeKeyframe(c, prop, t); }); },
  clearKeyframes(clipId, prop) {
    get().updateClip(clipId, (c) => {
      if (!c.keyframes || !c.keyframes[prop]) return false;
      const lt = get().localTime(c) ?? 0; const v = evaluate(kfAst(c, prop), lt);
      delete c.keyframes[prop];
      if (prop === 'volume') c.volume = v; else c.transform[prop] = v;
    });
  },

  // ---------- captions ----------
  addCaptions(segments, style, offset = 0) {
    if (!segments.length) return;
    get().commit((p) => {
      let track = p.tracks.find((t) => t.type === 'video' && t.name === 'Captions');
      if (!track) { track = makeTrack(p, 'video'); track.name = 'Captions'; p.tracks.unshift(track); }
      p.clips = p.clips.filter((c) => !(c.caption && c.trackId === track.id && segments.some((s) => s.start + offset < c.start + c.duration && s.end + offset > c.start)));
      for (const sg of segments) {
        const clip = createClip(null, track.id, sg.start + offset, p);
        clip.duration = Math.max(0.2, sg.end - sg.start);
        clip.caption = true;
        const sc = scaleStyle(style, p);
        clip.text = { ...defaultText(), ...sc.text, content: sg.text };
        clip.transform = { ...defaultTransform(), ...sc.transform };
        clip.name = 'Caption: ' + sg.text.slice(0, 30);
        p.clips.push(clip);
      }
    });
  },
  styleCaptions(style) {
    get().commit((p) => { const sc = scaleStyle(style, p); for (const c of p.clips) if (c.caption) { c.text = { ...c.text, ...sc.text, content: c.text.content }; c.transform = { ...c.transform, ...sc.transform }; } });
  },

  // ---------- mixer ----------
  setTrackProp(id, key, value, live = false) {
    const fn = (p) => { const t = p.tracks.find((x) => x.id === id); if (t) t[key] = value; };
    if (live) get().live(fn); else get().commit(fn);
  },
  setMasterVolume(v, live = false) { const fn = (p) => { p.masterVolume = v; }; if (live) get().live(fn); else get().commit(fn); },

  // ---------- tracks ----------
  addTrack(type) { get().commit((p) => { const t = makeTrack(p, type); if (type === 'video') p.tracks.unshift(t); else p.tracks.push(t); }); },
  removeTrack(id) {
    const p0 = get().project; const t = p0.tracks.find((x) => x.id === id);
    if (!t || p0.tracks.filter((x) => x.type === t.type).length <= 1) { get().notify('A project needs at least one track of each type'); return; }
    get().commit((p) => { p.tracks = p.tracks.filter((x) => x.id !== id); p.clips = p.clips.filter((c) => c.trackId !== id); });
    get().pruneSelection();
  },
  toggleTrack(id, key) { get().commit((p) => { const t = p.tracks.find((x) => x.id === id); t[key] = !t[key]; }); },

  // ---------- project ----------
  setProjectSettings(patch) { get().commit((p) => { Object.assign(p, patch); }); },
  newProject() { set({ project: newProject(), projectPath: null, dirty: false, past: [], future: [], selection: [], playhead: 0 }); },
  loadProject(json, path) {
    const p = JSON.parse(json);
    if (!p || !Array.isArray(p.clips) || !Array.isArray(p.tracks)) throw new Error('Not a LumaCut project');
    set({ project: p, projectPath: path, dirty: false, past: [], future: [], selection: [], playhead: 0 });
  },
  async saveProject(saveAs = false) {
    const { project, projectPath } = get();
    const file = await api().saveProject(JSON.stringify(project, null, 1), projectPath, saveAs);
    if (file) {
      const name = file.split(/[\\/]/).pop().replace(/\.lumacut$/i, '');
      set({ projectPath: file, dirty: false, project: { ...get().project, name } });
      get().notify('Project saved');
      return true;
    }
    return false;
  },
  duration() { return projectDuration(get().project); },
  maxDur(clip) { return maxClipDuration(clip, get().project.media.find((m) => m.id === clip.mediaId)); },
}));

export const mediaUrl = (p) => 'media://local/' + encodeURIComponent(p);
