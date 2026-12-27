import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useStore, mediaUrl, freeStart } from '../lib/store.js';
import { IconButton, Icon, ContextMenu } from './ui.jsx';
import { projectDuration, maxClipDuration, clipEnd, fmtShort, fmtTime } from '../lib/model.js';
import { keyframeTimes } from '../lib/animation.js';
import { clipBeatTimes } from '../lib/beats.js';
import { isIdentityColor } from '../lib/color.js';

const HEADER_W = 168;
const RULER_H = 28;
const ZONE_H = 22; // "new track" drop zones above / below the tracks
const SIZES = { s: { video: 46, audio: 38 }, m: { video: 66, audio: 54 }, l: { video: 104, audio: 76 } };
const STEPS = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const EDGE = 48; // auto-scroll band (px)

/** Media being dragged from the bin (dataTransfer can't be read during dragover). */
export const binDrag = { ids: null };

export default function Timeline() {
  const project = useStore((s) => s.project);
  const zoom = useStore((s) => s.zoom);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const selection = useStore((s) => s.selection);
  const tool = useStore((s) => s.tool);
  const snapping = useStore((s) => s.snapping);
  const trackSize = useStore((s) => s.trackSize);
  const st = useStore.getState();
  const scrollRef = useRef(null);
  const innerRef = useRef(null);
  const [view, setView] = useState({ left: 0, width: 1000 });
  const [snapLine, setSnapLine] = useState(null);
  const [ghost, setGhost] = useState(null);       // { trackId|'new-video'|'new-audio', start, width, label, files }
  const [marquee, setMarquee] = useState(null);   // { x0, y0, x1, y1 } content coords
  const [tip, setTip] = useState(null);           // { x, y, text } viewport coords
  const [menu, setMenu] = useState(null);
  const [dragKind, setDragKind] = useState(null); // highlights zones while dragging
  const [newZone, setNewZone] = useState(null);   // 'video' | 'audio' zone hovered during a clip move
  const duration = projectDuration(project);
  const totalW = Math.max((duration + 30) * zoom, view.width - HEADER_W);
  const mediaById = useMemo(() => Object.fromEntries(project.media.map((m) => [m.id, m])), [project.media]);
  const fps = project.fps;
  const frame = (t) => Math.max(0, Math.round(t * fps) / fps);
  const H = SIZES[trackSize] || SIZES.m;

  // row layout (content y coordinates, below the ruler)
  const rows = useMemo(() => {
    let y = RULER_H + ZONE_H;
    return project.tracks.map((t) => { const r = { track: t, top: y, h: H[t.type] }; y += r.h; return r; });
  }, [project.tracks, H]);
  const rowsBottom = rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].h : RULER_H + ZONE_H;

  useEffect(() => {
    const el = scrollRef.current;
    const upd = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    upd(); el.addEventListener('scroll', upd);
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => { el.removeEventListener('scroll', upd); ro.disconnect(); };
  }, []);

  // follow the playhead while playing
  useEffect(() => {
    if (!playing) return;
    const el = scrollRef.current; const x = playhead * zoom;
    const visW = el.clientWidth - HEADER_W;
    if (x > el.scrollLeft + visW - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 60);
  }, [playhead, playing, zoom]);

  // ---------- coordinates ----------
  const contentPos = (clientX, clientY) => {
    const r = innerRef.current.getBoundingClientRect();
    return { x: clientX - r.left - HEADER_W, y: clientY - r.top };
  };
  const timeAt = (clientX) => Math.max(0, contentPos(clientX, 0).x / zoom);
  const rowAt = (clientY) => {
    const { y } = contentPos(0, clientY);
    if (y < RULER_H + ZONE_H && y >= RULER_H) return { zone: 'top' };
    if (y >= rowsBottom) return { zone: 'bottom' };
    return rows.find((r) => y >= r.top && y < r.top + r.h) || null;
  };
  const snapPts = useCallback((exclude) => {
    const st2 = useStore.getState();
    const pts = [0, st2.playhead, ...st2.beatTimes({ every: 1 })];
    for (const c of st2.project.clips) if (!exclude.includes(c.id)) pts.push(c.start, clipEnd(c));
    return pts;
  }, []);
  const snapTo = (t, pts, px = 8) => {
    if (!useStore.getState().snapping) return { t, line: null };
    let best = null;
    for (const p of pts) { const d = Math.abs(p - t); if (d * zoom < px && (!best || d < best.d)) best = { d, p }; }
    return best ? { t: best.p, line: best.p } : { t, line: null };
  };

  // ---------- auto-scroll while dragging near the edges ----------
  const auto = useRef({ raf: 0, ev: null, fn: null });
  const startAuto = (fn) => {
    auto.current.fn = fn;
    const loop = () => {
      const a = auto.current; const el = scrollRef.current;
      if (a.ev && el) {
        const r = el.getBoundingClientRect();
        const left = r.left + HEADER_W, right = r.right;
        let v = 0;
        if (a.ev.clientX < left + EDGE) v = -Math.ceil((left + EDGE - a.ev.clientX) / 3);
        else if (a.ev.clientX > right - EDGE) v = Math.ceil((a.ev.clientX - (right - EDGE)) / 3);
        if (v && !(v < 0 && el.scrollLeft <= 0)) { el.scrollLeft += v; a.fn && a.fn(a.ev); }
      }
      a.raf = requestAnimationFrame(loop);
    };
    cancelAnimationFrame(auto.current.raf);
    auto.current.raf = requestAnimationFrame(loop);
  };
  const stopAuto = () => { cancelAnimationFrame(auto.current.raf); auto.current = { raf: 0, ev: null, fn: null }; };
  useEffect(() => () => stopAuto(), []);

  // ---------- ruler / playhead scrubbing ----------
  const scrub = (e) => {
    e.stopPropagation();
    st.setPlaying(false);
    const move = (ev) => {
      auto.current.ev = ev;
      let t = frame(timeAt(ev.clientX));
      if (!ev.shiftKey) t = snapTo(t, snapPts([]), 6).t;
      st.setPlayhead(t);
      setTip({ x: ev.clientX, y: scrollRef.current.getBoundingClientRect().top + 4, text: fmtTime(t, fps) });
    };
    move(e); startAuto(move);
    const up = () => { stopAuto(); setTip(null); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  // ---------- clip move / trim ----------
  const onClipPointerDown = (e, clip, mode) => {
    e.stopPropagation();
    if (e.button === 2) return;
    if (e.button !== 0) return;
    setMenu(null);
    const proj = useStore.getState().project;
    const track = proj.tracks.find((t) => t.id === clip.trackId);
    if (tool === 'blade' && mode === 'move') { st.splitAt(frame(timeAt(e.clientX)), [clip.id]); return; }
    let sel = useStore.getState().selection;
    if (e.ctrlKey || e.metaKey) { st.select(sel.includes(clip.id) ? sel.filter((x) => x !== clip.id) : [...sel, clip.id]); return; }
    if (e.shiftKey) { st.select([...new Set([...sel, clip.id])]); return; }
    if (!sel.includes(clip.id) || mode !== 'move') { sel = [clip.id]; st.select(sel); }
    if (track?.locked) return;
    const startX = e.clientX, startY = e.clientY;
    const orig = Object.fromEntries(proj.clips.filter((c) => sel.includes(c.id)).map((c) => [c.id, { start: c.start, duration: c.duration, in: c.in, trackId: c.trackId, keyframes: c.keyframes ? JSON.parse(JSON.stringify(c.keyframes)) : null }]));
    const o = orig[clip.id];
    const m = mediaById[clip.mediaId];
    const typeOf = (c) => (c.type === 'audio' ? 'audio' : 'video');
    const typeTracks = (type) => proj.tracks.filter((t) => t.type === type);
    const originRowIdx = typeTracks(typeOf(clip)).findIndex((t) => t.id === clip.trackId);
    const others = proj.clips.filter((c) => !sel.includes(c.id));
    const sameTrack = others.filter((c) => c.trackId === clip.trackId).sort((a, b) => a.start - b.start);
    const prevEnd = sameTrack.filter((c) => c.start + c.duration <= o.start + 1e-6).reduce((mx, c) => Math.max(mx, c.start + c.duration), 0);
    const nextStart = sameTrack.filter((c) => c.start >= o.start + o.duration - 1e-6).reduce((mn, c) => Math.min(mn, c.start), Infinity);
    const pts = snapPts(sel);
    let began = false, last = { dt: 0, delta: 0, target: null };
    const rippleAtStart = e.altKey; // Alt held when grabbing the edge = ripple for the whole drag
    const move = (ev) => {
      auto.current.ev = ev;
      const dx = ev.clientX - startX;
      if (!began) { if (Math.abs(dx) < 3 && Math.abs(ev.clientY - startY) < 4) return; began = true; st.beginLive(); setDragKind(mode); }
      const rawDt = (timeAt(ev.clientX) - timeAt(startX));
      let line = null;
      if (mode === 'move') {
        // snap the dragged clip's start or end; frame accurate
        let cand = o.start + rawDt;
        const s1 = snapTo(cand, pts), s2 = snapTo(cand + o.duration, pts);
        if (s1.line !== null && (s2.line === null || Math.abs(s1.t - cand) <= Math.abs(s2.t - cand - o.duration))) { cand = s1.t; line = s1.line; }
        else if (s2.line !== null) { cand = s2.t - o.duration; line = s2.line; }
        else cand = frame(cand);
        let dt = cand - o.start;
        dt = Math.max(dt, -Math.min(...Object.values(orig).map((x) => x.start)));
        // vertical: rows of the same type
        const row = rowAt(ev.clientY);
        let delta = 0, toNew = null;
        if (row && row.track && row.track.type === typeOf(clip)) delta = typeTracks(typeOf(clip)).findIndex((t) => t.id === row.track.id) - originRowIdx;
        else if (row && row.zone && sel.length === 1) toNew = row.zone === 'top' ? (typeOf(clip) === 'video' ? 'video' : null) : (typeOf(clip) === 'audio' ? 'audio' : null);
        else if (row && row.track) delta = last.delta;
        setNewZone(toNew);
        const p = useStore.getState().project;
        // resolve target tracks
        const targets = {};
        let ok = true;
        for (const c of p.clips) if (orig[c.id]) {
          const list = typeTracks(typeOf(c)); const idx = list.findIndex((t) => t.id === orig[c.id].trackId) + (toNew ? 0 : delta);
          if (idx < 0 || idx >= list.length || list[idx].locked) { ok = false; break; }
          targets[c.id] = list[idx].id;
        }
        if (!ok) { delta = last.delta; for (const c of p.clips) if (orig[c.id]) { const list = typeTracks(typeOf(c)); targets[c.id] = list[list.findIndex((t) => t.id === orig[c.id].trackId) + delta].id; } }
        if (sel.length === 1 && !toNew) {
          // single clip: slide into the nearest free slot on the target track
          const start = freeStart(p, targets[clip.id], o.duration, o.start + dt, sel);
          if (Math.abs(start - (o.start + dt)) > 1e-6) line = null;
          dt = start - o.start;
        } else if (!toNew) {
          const free = Object.keys(orig).every((id) => !p.clips.some((c) => !orig[c.id] && c.trackId === targets[id] && c.start < orig[id].start + dt + orig[id].duration - 1e-6 && c.start + c.duration > orig[id].start + dt + 1e-6));
          if (!free) { dt = last.dt; delta = last.delta; for (const id of Object.keys(orig)) { const c = p.clips.find((x) => x.id === id); targets[id] = last.targets ? last.targets[id] : c.trackId; } line = null; }
        }
        last = { dt, delta, targets, toNew };
        st.live((pp) => { for (const c of pp.clips) if (orig[c.id]) { c.start = orig[c.id].start + dt; if (!toNew) c.trackId = targets[c.id]; } });
        const ns = o.start + dt;
        setTip({ x: ev.clientX, y: ev.clientY, text: `${fmtTime(ns, fps)}  ${dt >= 0 ? '+' : '−'}${fmtShort(Math.abs(dt))}${toNew ? ' · new track' : ''}` });
      } else if (mode === 'trim-l') {
        const ripple = rippleAtStart || ev.altKey;
        const srcMin = m && clip.type !== 'image' && clip.type !== 'text' ? o.start - o.in / clip.speed : -Infinity;
        const lo = Math.max(0, srcMin, ripple ? -Infinity : prevEnd);
        let ns = Math.min(o.start + o.duration - 1 / fps, Math.max(lo, o.start + rawDt));
        const s = snapTo(ns, pts); if (s.line !== null && s.t >= lo && s.t < o.start + o.duration - 1 / fps) { ns = s.t; line = s.line; } else ns = Math.max(lo, frame(ns));
        const d = ns - o.start;
        st.live((p) => {
          const c = p.clips.find((x) => x.id === clip.id);
          c.duration = o.duration - d; c.in = Math.max(0, o.in + d * c.speed);
          for (const x of p.clips) if (x.id !== c.id && x.trackId === c.trackId) { const base = useStore.getState().dragBase.clips.find((b) => b.id === x.id); if (base && base.start >= o.start + o.duration - 1e-6) x.start = ripple ? Math.max(0, base.start - d) : base.start; }
          c.start = ripple ? o.start : ns;
          if (o.keyframes) { c.keyframes = {}; for (const [k, list] of Object.entries(o.keyframes)) c.keyframes[k] = list.map((kf) => ({ ...kf, t: kf.t - d })); }
        });
        setTip({ x: ev.clientX, y: ev.clientY, text: `In ${d >= 0 ? '+' : '−'}${fmtShort(Math.abs(d))} · ${fmtShort(o.duration - d)}${ripple ? ' · ripple' : ''}` });
      } else if (mode === 'trim-r') {
        const ripple = rippleAtStart || ev.altKey;
        const maxD = maxClipDuration({ ...clip, in: o.in }, m);
        const hi = Math.min(o.start + maxD, ripple ? Infinity : nextStart);
        let ne = Math.max(o.start + 1 / fps, Math.min(hi, o.start + o.duration + rawDt));
        const s = snapTo(ne, pts); if (s.line !== null && s.t > o.start && s.t <= hi) { ne = s.t; line = s.line; } else ne = Math.min(hi, frame(ne));
        const d = ne - (o.start + o.duration);
        st.live((p) => {
          const c = p.clips.find((x) => x.id === clip.id); c.duration = ne - o.start;
          for (const x of p.clips) if (x.id !== c.id && x.trackId === c.trackId) { const base = useStore.getState().dragBase.clips.find((b) => b.id === x.id); if (base && base.start >= o.start + o.duration - 1e-6) x.start = ripple ? Math.max(0, base.start + d) : base.start; }
        });
        setTip({ x: ev.clientX, y: ev.clientY, text: `Out ${d >= 0 ? '+' : '−'}${fmtShort(Math.abs(d))} · ${fmtShort(ne - o.start)}${ripple ? ' · ripple' : ''}${ne >= o.start + maxD - 1e-3 && maxD < Infinity ? ' · end of media' : ''}` });
      }
      setSnapLine(line);
    };
    const up = () => {
      stopAuto();
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      setSnapLine(null); setTip(null); setDragKind(null); setNewZone(null);
      if (!began) return;
      if (mode === 'move' && last.toNew) {
        st.live((p) => {
          const n = p.tracks.filter((t) => t.type === last.toNew).length + 1;
          const t = { id: 'trk_' + Math.random().toString(36).slice(2, 10), type: last.toNew, name: (last.toNew === 'video' ? 'V' : 'A') + n, muted: false, hidden: false, locked: false, solo: false, volume: 1, pan: 0 };
          if (last.toNew === 'video') p.tracks.unshift(t); else p.tracks.push(t);
          const c = p.clips.find((x) => x.id === clip.id); c.trackId = t.id;
        });
      }
      st.endLive();
    };
    startAuto(move);
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  // ---------- background: click = move playhead, drag = marquee select ----------
  const onBackgroundDown = (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.clip, .track-head, .tl-ruler, .ph-head')) return;
    setMenu(null);
    const p0 = contentPos(e.clientX, e.clientY);
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    const base = additive ? useStore.getState().selection : [];
    let moved = false;
    const move = (ev) => {
      auto.current.ev = ev;
      const p1 = contentPos(ev.clientX, ev.clientY);
      if (!moved && Math.hypot(p1.x - p0.x, p1.y - p0.y) < 4) return;
      moved = true;
      const r = { x0: Math.min(p0.x, p1.x), x1: Math.max(p0.x, p1.x), y0: Math.min(p0.y, p1.y), y1: Math.max(p0.y, p1.y) };
      setMarquee(r);
      const t0 = r.x0 / zoom, t1 = r.x1 / zoom;
      const hit = useStore.getState().project.clips.filter((c) => {
        const row = rows.find((rw) => rw.track.id === c.trackId); if (!row) return false;
        return c.start < t1 && c.start + c.duration > t0 && row.top < r.y1 && row.top + row.h > r.y0;
      }).map((c) => c.id);
      st.select([...new Set([...base, ...hit])]);
    };
    const up = (ev) => {
      stopAuto();
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      setMarquee(null);
      if (!moved) { if (!additive) st.select([]); st.setPlaying(false); st.setPlayhead(frame(timeAt(ev.clientX))); }
    };
    startAuto(move);
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  // ---------- drag & drop from the media bin / Explorer ----------
  const ghostFor = (e) => {
    const isFiles = e.dataTransfer.types.includes('Files') && !binDrag.ids;
    const ids = binDrag.ids || [];
    if (!isFiles && !ids.length) return null;
    const items = ids.map((id) => mediaById[id]).filter(Boolean);
    const type = items.length ? (items[0].kind === 'audio' ? 'audio' : 'video') : null;
    const row = rowAt(e.clientY);
    let t = frame(timeAt(e.clientX));
    if (snapping) { const s = snapTo(t, snapPts([]), 10); t = s.t; }
    let trackId;
    if (row && row.zone) trackId = 'new';
    else if (row && row.track && (!type || row.track.type === type) && !row.track.locked) trackId = row.track.id;
    else {
      const list = project.tracks.filter((x) => x.type === (type || 'video') && !x.locked);
      trackId = list.length ? (type === 'audio' ? list[0].id : list[list.length - 1].id) : 'new';
    }
    const durOf = (m) => (m.kind === 'image' ? 5 : m.duration);
    const width = items.reduce((a, m) => a + durOf(m), 0);
    const start = trackId === 'new' || isFiles ? t : freeStart(project, trackId, durOf(items[0]), t, []);
    const zone = row && row.zone ? row.zone : null;
    return { trackId, start, width, files: isFiles, zone, type, label: isFiles ? 'Import and place here' : items.length > 1 ? `${items.length} clips` : items[0]?.name };
  };
  const onDragOver = (e) => {
    const g = ghostFor(e);
    if (!g) return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    auto.current.ev = e; if (!auto.current.raf) startAuto(() => {});
    setGhost(g);
  };
  const onDragLeave = (e) => { if (!scrollRef.current.contains(e.relatedTarget)) { setGhost(null); stopAuto(); } };
  const onDrop = async (e) => {
    const g = ghostFor(e);
    setGhost(null); stopAuto();
    if (!g) return;
    e.preventDefault(); e.stopPropagation();
    if (g.files) {
      const paths = Array.from(e.dataTransfer.files || []).map((f) => window.lumacut.pathForFile(f)).filter(Boolean);
      const ids = await st.importFiles(paths);
      if (ids.length) st.placeMedia(ids, g.trackId, g.start);
    } else {
      st.placeMedia(binDrag.ids, g.trackId, g.start);
    }
    binDrag.ids = null;
  };

  // ---------- context menu ----------
  const openMenu = (e, clip) => {
    e.preventDefault(); e.stopPropagation();
    const t = frame(timeAt(e.clientX));
    const row = rowAt(e.clientY);
    if (clip) {
      if (!useStore.getState().selection.includes(clip.id)) st.select([clip.id]);
      const n = useStore.getState().selection.length;
      setMenu({ x: e.clientX, y: e.clientY, items: [
        { label: 'Cut at playhead', key: 'C', action: () => st.splitAt(useStore.getState().playhead) },
        { label: 'Split here', action: () => st.splitAt(t, [clip.id]) },
        { label: 'Ripple trim start to playhead', key: 'Q', action: () => st.rippleTrimToPlayhead('start') },
        { label: 'Ripple trim end to playhead', key: 'W', action: () => st.rippleTrimToPlayhead('end') },
        { label: 'Trim start to playhead', key: 'Shift+Q', action: () => st.trimToPlayhead('start') },
        { label: 'Trim end to playhead', key: 'Shift+W', action: () => st.trimToPlayhead('end') },
        null,
        { label: 'Cut', key: 'Ctrl+X', action: () => st.cutSelection() },
        { label: n > 1 ? `Copy ${n} clips` : 'Copy', key: 'Ctrl+C', action: () => st.copySelection() },
        { label: 'Duplicate', key: 'Ctrl+D', action: () => st.duplicateSelection() },
        null,
        ...(clip.type !== 'text' && clip.type !== 'image' ? [{ label: 'Speed', sub: [0.25, 0.5, 1, 1.5, 2, 4].map((v) => ({ label: `${v}×`, checked: Math.abs(clip.speed - v) < 0.01, action: () => st.applyToSelection((c, p) => { if (c.type !== 'video' && c.type !== 'audio') return; const m = p.media.find((x) => x.id === c.mediaId); const src = c.duration * c.speed; c.speed = v; c.duration = Math.min(src / v, maxClipDuration(c, m)); }) })) }] : []),
        ...(clip.type !== 'audio' ? [{ label: 'Reset transform', action: () => st.applyToSelection((c) => { if (c.transform) { c.transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }; } }) }] : []),
        ...(clip.color ? [{ label: 'Reset color', action: () => st.resetColor() }] : []),
        ...((clip.type === 'audio' || (clip.type === 'video' && mediaById[clip.mediaId]?.hasAudio)) ? [{ label: mediaById[clip.mediaId]?.beats ? 'Re-detect beats' : 'Detect beats', action: () => { st.setBeatClip(clip.id); st.detectBeats(clip.mediaId); st.setLeftTab('beats'); } }] : []),
        ...(clip.type !== 'audio' && st.beatClip() ? [{ label: 'Cut on beats', key: 'Alt+C', action: () => st.cutOnBeats() }, { label: 'Fit to beats', action: () => st.fitToBeats() }] : []),
        { label: clip.disabled ? 'Enable clip' : 'Disable clip', key: 'Shift+E', action: () => st.toggleClipsEnabled() },
        { label: 'Mark In/Out to clip', key: 'X', action: () => st.markClip() },
        null,
        { label: 'Delete', key: 'Del', danger: true, action: () => st.deleteSelection(false) },
        { label: 'Ripple delete', key: 'Shift+Del', danger: true, action: () => st.deleteSelection(true) },
      ] });
    } else {
      const track = row && row.track;
      setMenu({ x: e.clientX, y: e.clientY, items: [
        { label: 'Paste here', key: 'Ctrl+V', disabled: !useStore.getState().clipboard, action: () => { st.setPlayhead(t); st.paste(); } },
        { label: 'Paste insert here', key: 'Ctrl+Shift+V', disabled: !useStore.getState().clipboard, action: () => { st.setPlayhead(t); st.pasteInsert(); } },
        { label: 'Move playhead here', action: () => st.setPlayhead(t) },
        { label: 'Add marker here', key: 'M', action: () => { st.setPlayhead(t); st.addMarker(); } },
        ...(track ? [{ label: `Select all on ${track.name}`, action: () => st.selectAllOnTrack(track.id) }] : []),
        null,
        { label: 'Add video track', action: () => st.addTrack('video') },
        { label: 'Add audio track', action: () => st.addTrack('audio') },
        ...(track ? [{ label: `Delete track ${track.name}`, danger: true, action: () => { if (!project.clips.some((c) => c.trackId === track.id) || confirm('Delete this track and its clips?')) st.removeTrack(track.id); } }] : []),
      ] });
    }
  };

  const onWheel = (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const el = scrollRef.current; const t = timeAt(e.clientX);
      const nz = Math.max(4, Math.min(800, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      st.setZoom(nz);
      requestAnimationFrame(() => { el.scrollLeft = Math.max(0, t * nz - (e.clientX - el.getBoundingClientRect().left - HEADER_W)); });
    } else if (e.altKey) { e.preventDefault(); scrollRef.current.scrollLeft += e.deltaY; }
  };
  useEffect(() => { const el = scrollRef.current; el.addEventListener('wheel', onWheel, { passive: false }); return () => el.removeEventListener('wheel', onWheel); });
  // zoom buttons/keys keep the playhead in place
  const zoomBy = (k) => {
    const el = scrollRef.current; const ph = useStore.getState().playhead;
    const offset = ph * zoom - el.scrollLeft;
    const nz = Math.max(4, Math.min(800, zoom * k));
    st.setZoom(nz);
    requestAnimationFrame(() => { el.scrollLeft = Math.max(0, ph * nz - offset); });
  };
  useEffect(() => { const h = (e) => zoomBy(e.detail); window.addEventListener('lumacut:zoom', h); return () => window.removeEventListener('lumacut:zoom', h); });
  useEffect(() => { const h = () => fit(); window.addEventListener('lumacut:fit', h); return () => window.removeEventListener('lumacut:fit', h); });
  const fit = () => { const w = scrollRef.current.clientWidth - HEADER_W - 40; st.setZoom(duration > 0 ? w / duration : 80); scrollRef.current.scrollLeft = 0; };

  // ruler ticks for the visible range
  const step = STEPS.find((s) => s * zoom >= 70) || 600;
  const t0 = Math.floor(Math.max(0, view.left / zoom) / step) * step;
  const t1 = (view.left + view.width) / zoom;
  const ticks = [];
  for (let t = t0; t <= t1 + step; t += step) ticks.push(t);
  const minor = step / 5;
  const dragging = !!(dragKind || ghost);
  // beat guide lines (visible range only)
  const beatClip = st.beatClip();
  let beatGuideEls = null;
  if (beatClip && project.beatGuides !== false) {
    const info = mediaById[beatClip.mediaId]?.beats;
    const all = clipBeatTimes(beatClip, info, beatClip.beatEvery || 1);
    const lo = view.left / zoom - 1, hi = (view.left + view.width) / zoom + 1;
    const vis = all.filter((b) => b.t >= lo && b.t <= hi);
    const spacing = vis.length > 1 ? (vis[1].t - vis[0].t) * zoom : 99;
    if (spacing >= 4) beatGuideEls = vis.map((b) => <div key={b.i} className={'beat-guide' + (b.down ? ' down' : '')} style={{ left: HEADER_W + b.t * zoom }} />);
  }

  return (
    <section className="timeline">
      <div className="tl-toolbar">
        <IconButton icon="cursor" title="Select tool (V)" active={tool === 'select'} onClick={() => st.setTool('select')} />
        <IconButton icon="cut" title="Blade tool (B) — click a clip to cut" active={tool === 'blade'} onClick={() => st.setTool('blade')} />
        <span className="sep" />
        <IconButton icon="cut" label="Cut" title="Cut at playhead (C)" onClick={() => st.splitAt(playhead)} />
        <IconButton icon="trash" title="Delete (Del) · Ripple delete (Shift+Del)" onClick={() => st.deleteSelection()} disabled={!selection.length} />
        <IconButton icon="dup" title="Duplicate (Ctrl+D)" onClick={() => st.duplicateSelection()} disabled={!selection.length} />
        <span className="sep" />
        <IconButton icon="magnet" title="Snapping (N)" active={snapping} onClick={st.toggleSnapping} />
        <span className="sep" />
        <IconButton icon="plus" label="Video track" title="Add video track" onClick={() => st.addTrack('video')} />
        <IconButton icon="plus" label="Audio track" title="Add audio track" onClick={() => st.addTrack('audio')} />
        <div className="spacer" />
        {selection.length > 1 && <span className="tl-dur">{selection.length} clips selected</span>}
        <span className="tl-dur">Duration {fmtShort(duration)}</span>
        <div className="seg small" title="Track height">{['s', 'm', 'l'].map((k) => <button key={k} className={trackSize === k ? 'active' : ''} onClick={() => st.setTrackSize(k)}>{k.toUpperCase()}</button>)}</div>
        <IconButton icon="zoomout" title="Zoom out (−)" onClick={() => zoomBy(1 / 1.3)} />
        <input className="zoom-slider" type="range" min="0" max="1" step="0.001" value={Math.log(zoom / 4) / Math.log(200)} onChange={(e) => st.setZoom(4 * Math.pow(200, +e.target.value))} aria-label="Timeline zoom" />
        <IconButton icon="zoomin" title="Zoom in (+)" onClick={() => zoomBy(1.3)} />
        <IconButton icon="fit" title="Zoom to fit (Shift+Z)" onClick={fit} />
        <button className="icon-btn kbd-btn" title="Keyboard shortcuts (?)" onClick={() => st.setDialog('shortcuts')}>?</button>
      </div>
      <div className={'tl-scroll ' + (tool === 'blade' ? 'blade ' : '') + (dragKind === 'move' ? 'moving' : '')} ref={scrollRef}
        onPointerDown={onBackgroundDown} onContextMenu={(e) => openMenu(e, null)}
        onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
        <div className="tl-inner" ref={innerRef} style={{ width: totalW + HEADER_W }}>
          <div className="tl-ruler-row" style={{ height: RULER_H }}>
            <div className="tl-corner" style={{ width: HEADER_W }}>{fmtTime(playhead, fps)}</div>
            <div className="tl-ruler" style={{ width: totalW }} onPointerDown={scrub}>
              {(project.markers || []).map((m) => <div key={m.id} className="marker-flag" style={{ left: m.t * zoom }} title={`Marker ${fmtTime(m.t, fps)} · right-click to remove`} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); st.removeMarkerNear(m.t, 0.01); }} />)}
              {(project.markIn != null || project.markOut != null) && (
                <div className="io-range" title="In/Out range (export) · Alt+X to clear" style={{ left: (project.markIn ?? 0) * zoom, width: Math.max(2, ((project.markOut ?? duration) - (project.markIn ?? 0)) * zoom) }}>
                  {project.markIn != null && <span className="io-in">In</span>}
                  {project.markOut != null && <span className="io-out">Out</span>}
                </div>
              )}
              {ticks.map((t) => (
                <React.Fragment key={t.toFixed(4)}>
                  <div className="tick" style={{ left: t * zoom }}><span>{fmtRuler(t, step)}</span></div>
                  {[1, 2, 3, 4].map((k) => <div key={k} className="tick minor" style={{ left: (t + k * minor) * zoom }} />)}
                </React.Fragment>
              ))}
            </div>
          </div>
          <NewZone side="top" active={dragging} hot={newZone === 'video' || (ghost && ghost.zone === 'top')} width={totalW} label="Drop here to add a new video track" />
          {project.tracks.map((track) => (
            <div key={track.id} className={`track ${track.type} ${track.hidden || track.muted ? 'off' : ''} ${ghost && ghost.trackId === track.id ? 'drop-target' : ''}`} style={{ height: H[track.type] }}>
              <div className="track-head" style={{ width: HEADER_W }} onContextMenu={(e) => openMenu(e, null)}>
                <span className={'tname ' + track.type} title={track.name}>{track.name}</span>
                <div className="thead-btns">
                  {track.type === 'video' && <IconButton icon={track.hidden ? 'eyeoff' : 'eye'} title={track.hidden ? 'Show track' : 'Hide track'} active={track.hidden} onClick={() => st.toggleTrack(track.id, 'hidden')} size={14} />}
                  <IconButton icon={track.muted ? 'mute' : 'speaker'} title={track.muted ? 'Unmute' : 'Mute'} active={track.muted} onClick={() => st.toggleTrack(track.id, 'muted')} size={14} />
                  <IconButton icon={track.locked ? 'lock' : 'unlock'} title={track.locked ? 'Unlock' : 'Lock'} active={track.locked} onClick={() => st.toggleTrack(track.id, 'locked')} size={14} />
                </div>
              </div>
              <div className={'lane ' + (track.locked ? 'locked' : '')} data-track-id={track.id} style={{ width: totalW }}>
                {project.clips.filter((c) => c.trackId === track.id).map((c) => (
                  <Clip key={c.id} clip={c} media={mediaById[c.mediaId]} zoom={zoom} height={H[track.type]} selected={selection.includes(c.id)}
                    onPointerDown={onClipPointerDown} onContextMenu={openMenu} onKeyframe={(t) => { st.setPlaying(false); st.setPlayhead(c.start + t); st.select([c.id]); }} />
                ))}
                {ghost && ghost.trackId === track.id && <Ghost g={ghost} zoom={zoom} />}
              </div>
            </div>
          ))}
          <NewZone side="bottom" active={dragging} hot={newZone === 'audio' || (ghost && ghost.zone === 'bottom')} width={totalW} label="Drop here to add a new track" />
          <div className="tl-filler" />
          <div className="playhead" style={{ left: HEADER_W + playhead * zoom }}>
            <div className="ph-head" onPointerDown={scrub} title={fmtTime(playhead, fps)} />
          </div>
          {beatGuideEls}
          {(project.markers || []).map((m) => <div key={m.id} className="marker-line" style={{ left: HEADER_W + m.t * zoom }} />)}
          {(project.markIn != null || project.markOut != null) && <div className="io-shade" style={{ left: HEADER_W + (project.markIn ?? 0) * zoom, width: Math.max(2, ((project.markOut ?? duration) - (project.markIn ?? 0)) * zoom) }} />}
          {snapLine !== null && <div className="snap-line" style={{ left: HEADER_W + snapLine * zoom }} />}
          {marquee && <div className="marquee" style={{ left: HEADER_W + marquee.x0, top: marquee.y0, width: marquee.x1 - marquee.x0, height: marquee.y1 - marquee.y0 }} />}
          {ghost && ghost.trackId === 'new' && <div className="ghost-new" style={{ left: HEADER_W + ghost.start * zoom, top: ghost.zone === 'top' ? RULER_H : rowsBottom, width: Math.max(4, ghost.width * zoom) }}>{ghost.label}</div>}
        </div>
      </div>
      {tip && <div className="drag-tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>{tip.text}</div>}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </section>
  );
}

function NewZone({ side, active, hot, width, label }) {
  return <div className={`new-zone ${side} ${active ? 'active' : ''} ${hot ? 'hot' : ''}`} style={{ height: ZONE_H }}><div className="nz-head" style={{ width: HEADER_W }} /><div className="nz-lane" style={{ width }}>{active && <span>{label}</span>}</div></div>;
}
function Ghost({ g, zoom }) {
  return <div className={'ghost ' + (g.files ? 'files' : '')} style={{ left: g.start * zoom, width: g.files ? 3 : Math.max(4, g.width * zoom) }}>{!g.files && <span>{g.label}</span>}{g.files && <em>{g.label}</em>}</div>;
}

function fmtRuler(t, step) {
  const m = Math.floor(t / 60), s = t - m * 60;
  if (step < 1) return `${m}:${s.toFixed(step < 0.1 ? 2 : 1).padStart(step < 0.1 ? 5 : 4, '0')}`;
  return `${m}:${String(Math.round(s)).padStart(2, '0')}`;
}

function BeatTicks({ clip, beats, zoom }) {
  const ticks = clipBeatTimes(clip, beats, clip.beatEvery || 1);
  if (ticks.length > 1 && (ticks[1].t - ticks[0].t) * zoom < 3) return null; // too dense at this zoom
  return <div className="beat-ticks">{ticks.map((b) => <i key={b.i} className={b.down ? 'down' : ''} style={{ left: (b.t - clip.start) * zoom, opacity: 0.45 + 0.55 * b.strength }} />)}</div>;
}

const Clip = React.memo(function Clip({ clip, media, zoom, height, selected, onPointerDown, onContextMenu, onKeyframe }) {
  const left = clip.start * zoom, width = Math.max(4, clip.duration * zoom);
  const thumbH = Math.max(10, height - 22);
  let tiles = null, bg = null;
  if (clip.type === 'video' && media?.strip) {
    const tw = thumbH * ((media.width || 16) / (media.height || 9));
    const n = Math.min(300, Math.ceil(width / tw));
    const sprite = mediaUrl(media.strip.path), count = media.strip.count;
    tiles = Array.from({ length: n }, (_, i) => {
      const tl = (i * tw + tw / 2) / zoom;
      const srcT = clip.in + tl * clip.speed;
      const idx = Math.max(0, Math.min(count - 1, Math.floor((srcT / Math.max(0.001, media.duration)) * count)));
      return <div key={i} className="tile" style={{ left: i * tw, width: tw, backgroundImage: `url("${sprite}")`, backgroundSize: `${count * tw}px ${thumbH}px`, backgroundPosition: `${-idx * tw}px 0` }} />;
    });
  } else if ((clip.type === 'video' || clip.type === 'image') && media?.thumb) {
    const tw = thumbH * ((media.width || 16) / (media.height || 9));
    bg = { backgroundImage: `url("${mediaUrl(media.thumb)}")`, backgroundSize: `${tw}px ${thumbH}px` };
  }
  let wave = null;
  if (media?.wave && media.duration > 0 && (clip.type === 'audio' || clip.type === 'video')) {
    const full = (media.duration / clip.speed) * zoom;
    wave = { backgroundImage: `url("${mediaUrl(media.wave)}")`, backgroundSize: `${full}px 100%`, backgroundPosition: `${-(clip.in / clip.speed) * zoom}px 0` };
  }
  const hasFx = (clip.color && (!isIdentityColor(clip.color) || clip.color.blur > 0)) || (clip.mask && clip.mask.type && clip.mask.type !== 'none');
  return (
    <div className={`clip ${clip.type} ${selected ? 'selected' : ''} ${clip.disabled ? 'disabled' : ''}`} style={{ left, width }} onPointerDown={(e) => onPointerDown(e, clip, 'move')} onContextMenu={(e) => onContextMenu(e, clip)}
      title={`${clip.name}\n${fmtShort(clip.start)} → ${fmtShort(clip.start + clip.duration)} (${fmtShort(clip.duration)})${clip.speed !== 1 ? `\nSpeed ${clip.speed}×` : ''}\nDrag edges to trim · Alt+drag = ripple trim · right-click for more`}>
      <div className="clip-label">
        {clip.type === 'text' && <Icon name={clip.caption ? 'captions' : 'text'} size={12} />}
        <span>{clip.type === 'text' ? clip.text.content.split('\n')[0] : clip.name}</span>
        {clip.speed !== 1 && <em>{clip.speed}×</em>}
        {hasFx && <em title="Color graded / masked">fx</em>}
        {clip.disabled && <em title="Disabled — Shift+E to enable">off</em>}
      </div>
      {tiles && <div className="clip-thumbs strip" style={{ height: thumbH }}>{tiles}</div>}
      {bg && <div className="clip-thumbs" style={bg} />}
      {wave && <div className={'clip-wave ' + (clip.type === 'video' ? 'small' : '')} style={wave} />}
      {clip.transitionIn && <div className="tr-mark in" style={{ width: clip.transitionIn.duration * zoom }} />}
      {clip.transitionOut && <div className="tr-mark out" style={{ width: clip.transitionOut.duration * zoom }} />}
      {clip.fadeIn > 0 && <div className="fade-mark in" style={{ width: clip.fadeIn * zoom }} />}
      {clip.fadeOut > 0 && <div className="fade-mark out" style={{ width: clip.fadeOut * zoom }} />}
      {clip.keyframes && keyframeTimes(clip).filter((t) => t >= 0 && t <= clip.duration).map((t) => (
        <div key={t} className="kf-dot" style={{ left: t * zoom }} title={`Keyframe at ${fmtShort(t)}`} onPointerDown={(e) => { e.stopPropagation(); onKeyframe(t); }} />
      ))}
      {media?.beats && (clip.type === 'audio' || clip.type === 'video') && <BeatTicks clip={clip} beats={media.beats} zoom={zoom} />}
      {clip.key?.enabled && <em className="badge-key" title="Chroma key">key</em>}
      <div className="trim l" onPointerDown={(e) => onPointerDown(e, clip, 'trim-l')} />
      <div className="trim r" onPointerDown={(e) => onPointerDown(e, clip, 'trim-r')} />
    </div>
  );
});
