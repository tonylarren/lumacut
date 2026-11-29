import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useStore } from '../lib/store.js';
import { PreviewEngine } from '../lib/engine.js';
import { fmtTime, projectDuration } from '../lib/model.js';
import { Icon, IconButton } from './ui.jsx';
import { Scopes } from './ColorTools.jsx';
import { kfAst } from '../lib/animation.js';
import { evaluate } from '../lib/expr.js';

export let engineRef = { current: null };
window.__lumacutEngine = engineRef; // used by automated UI tests

export default function Viewer() {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [size, setSize] = useState({ w: 640, h: 360 });
  const project = useStore((s) => s.project);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const selection = useStore((s) => s.selection);
  const raf = useRef(0);
  const redrawQueued = useRef(false);

  const redraw = useCallback(() => {
    if (redrawQueued.current) return;
    redrawQueued.current = true;
    requestAnimationFrame(() => {
      redrawQueued.current = false;
      const st = useStore.getState();
      const e = engineRef.current; if (!e) return;
      if (!st.playing) e.sync(st.project, st.playhead, false);
      e.draw(st.project, st.playhead, st.selection, !st.playing);
    });
  }, []);

  useEffect(() => {
    const e = new PreviewEngine(canvasRef.current, redraw);
    engineRef.current = e;
    return () => { e.destroy(); engineRef.current = null; };
  }, [redraw]);

  // Fit canvas inside the viewer area keeping aspect ratio
  useEffect(() => {
    const el = wrapRef.current;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const ar = project.width / project.height;
      let w = r.width - 16, h = w / ar;
      if (h > r.height - 16) { h = r.height - 16; w = h * ar; }
      setSize({ w: Math.max(50, w), h: Math.max(30, h) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.width, project.height]);

  // Redraw on changes while paused
  useEffect(() => { if (!playing) redraw(); }, [project, playhead, selection, playing, redraw]);

  // Playback loop
  useEffect(() => {
    const e = engineRef.current;
    if (!playing || !e) { if (e) e.pause(); return; }
    const st0 = useStore.getState();
    const end = projectDuration(st0.project);
    if (st0.playhead >= end - 0.01) useStore.getState().setPlayhead(0);
    const t0 = performance.now(); const p0 = useStore.getState().playhead;
    const loop = () => {
      const st = useStore.getState();
      const t = p0 + (performance.now() - t0) / 1000;
      const dur = projectDuration(st.project);
      if (t >= dur) { st.setPlayhead(dur); st.setPlaying(false); return; }
      st.setPlayhead(t);
      e.sync(st.project, t, true);
      e.draw(st.project, t, [], false);
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf.current); e.pause(); };
  }, [playing]);

  // On-canvas manipulation: drag to move, wheel to scale the selected visual clip
  const drag = useRef(null);
  const toProject = (ev) => {
    const r = canvasRef.current.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) / r.width) * project.width, y: ((ev.clientY - r.top) / r.height) * project.height, k: project.width / r.width };
  };
  const onPointerDown = (ev) => {
    const st = useStore.getState();
    if (st.playing) return;
    const pt = toProject(ev);
    if (st.pickMode) { // chroma-key eyedropper: sample the frame with that clip's key turned off
      const e = engineRef.current; const cid = st.pickMode.clipId;
      e.draw(st.project, st.playhead, [], false, { rawClipId: cid }); // source signal: no key/grade/HDR transform
      const color = e.pick(pt.x, pt.y);
      useStore.setState({ pickMode: null });
      st.updateClip(cid, (c) => { c.key = { enabled: true, color: '#00b140', similarity: 0.12, blend: 0.08, spill: 0.6, ...(c.key || {}), color, enabled: true }; });
      redraw();
      return;
    }
    const id = engineRef.current?.hitTest(pt.x, pt.y);
    if (!id) { st.select([]); return; }
    st.select([id]);
    const clip = st.project.clips.find((c) => c.id === id);
    const track = st.project.tracks.find((t) => t.id === clip.trackId);
    if (track?.locked) return;
    const lt = Math.max(0, Math.min(clip.duration, st.playhead - clip.start));
    drag.current = { id, sx: ev.clientX, sy: ev.clientY, ox: evaluate(kfAst(clip, 'x'), lt), oy: evaluate(kfAst(clip, 'y'), lt), k: pt.k, moved: false };
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };
  const onPointerMove = (ev) => {
    const d = drag.current; if (!d) return;
    const dx = (ev.clientX - d.sx) * d.k, dy = (ev.clientY - d.sy) * d.k;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) { useStore.getState().beginLive(); d.moved = true; }
    let nx = d.ox + dx, ny = d.oy + dy;
    if (!ev.shiftKey) { if (Math.abs(nx) < 12 * d.k) nx = 0; if (Math.abs(ny) < 12 * d.k) ny = 0; } // snap to center
    const st = useStore.getState();
    st.setAnimProp(d.id, 'x', Math.round(nx), true); st.setAnimProp(d.id, 'y', Math.round(ny), true);
  };
  const onPointerUp = () => { if (drag.current?.moved) useStore.getState().endLive(); drag.current = null; };
  const wheelTimer = useRef(null);
  const onWheel = (ev) => {
    const st = useStore.getState();
    const id = st.selection[0]; if (!id || st.playing) return;
    const clip = st.project.clips.find((c) => c.id === id);
    if (!clip || clip.type === 'audio') return;
    if (!wheelTimer.current) st.beginLive();
    clearTimeout(wheelTimer.current);
    const cur = evaluate(kfAst(clip, 'scale'), Math.max(0, Math.min(clip.duration, st.playhead - clip.start)));
    st.setAnimProp(id, 'scale', Math.max(0.05, Math.min(10, cur * (ev.deltaY < 0 ? 1.05 : 1 / 1.05))), true);
    wheelTimer.current = setTimeout(() => { useStore.getState().endLive(); wheelTimer.current = null; }, 400);
  };

  const snapshot = async () => {
    const e = engineRef.current; const st = useStore.getState();
    e.draw(st.project, st.playhead, [], false);
    try {
      const url = canvasRef.current.toDataURL('image/png');
      const f = await window.lumacut.saveDataUrl(url, `${st.project.name}_${fmtTime(st.playhead, st.project.fps).replace(/:/g, '-')}.png`);
      if (f) st.notify('Frame saved');
    } catch (err) { st.notify('Could not save frame: ' + err.message, 'error'); }
    redraw();
  };

  const pickMode = useStore((s) => s.pickMode);
  const showScopes = useStore((s) => s.showScopes);
  const getCanvas = useCallback(() => (engineRef.current ? engineRef.current.scopeSource() : canvasRef.current), []);
  const space = project.colorSpace || 'sdr';
  return (
    <section className="viewer">
      <div className="viewer-row">
        <div className="viewer-stage" ref={wrapRef}>
          <canvas ref={canvasRef} className={pickMode ? 'picking' : ''} style={{ width: size.w, height: size.h }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onWheel={onWheel} />
          {space !== 'sdr' && <div className="hdr-badge" title="The timeline is HDR. The viewer shows it tone-mapped for this SDR display, exactly like the SDR export; HDR exports keep the full range.">{space === 'pq' ? 'HDR10 · PQ' : 'HLG'} · {project.hdrPeak || 1000} nits · SDR preview</div>}
          {pickMode && <div className="pick-hint">Click the key color · <button className="chip" onClick={() => useStore.setState({ pickMode: null })}>Cancel</button></div>}
        </div>
        {showScopes && <Scopes sourceCanvas={getCanvas} space={space} />}
      </div>
      <Transport onSnapshot={snapshot} />
    </section>
  );
}

function Transport({ onSnapshot }) {
  useStore((s) => s.showScopes);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const project = useStore((s) => s.project);
  const st = useStore.getState();
  const dur = projectDuration(project);
  const frame = 1 / project.fps;
  return (
    <div className="transport">
      <div className="tc">{fmtTime(playhead, project.fps)}</div>
      <div className="transport-btns">
        <IconButton icon="prev" title="Go to start (Home)" onClick={() => { st.setPlaying(false); st.setPlayhead(0); }} />
        <IconButton icon="stepb" title="Previous frame (←)" onClick={() => st.setPlayhead(Math.max(0, playhead - frame))} />
        <button className="play-btn" title="Play / Pause (Space)" onClick={() => st.setPlaying(!playing)}><Icon name={playing ? 'pause' : 'play'} size={20} /></button>
        <IconButton icon="stepf" title="Next frame (→)" onClick={() => st.setPlayhead(playhead + frame)} />
        <IconButton icon="next" title="Go to end (End)" onClick={() => { st.setPlaying(false); st.setPlayhead(dur); }} />
      </div>
      <div className="tc dim">{fmtTime(dur, project.fps)}<IconButton icon="scope" title="Video scopes (waveform, parade, vectorscope, histogram)" active={useStore.getState().showScopes} onClick={() => useStore.setState({ showScopes: !useStore.getState().showScopes })} /><IconButton icon="camera" title="Save current frame as PNG" onClick={onSnapshot} /></div>
    </div>
  );
}
