import React, { useRef, useState, useEffect, useMemo } from 'react';
import { useStore, mediaUrl } from '../lib/store.js';
import { IconButton, Icon } from './ui.jsx';
import { projectDuration, maxClipDuration, clipEnd, fmtShort } from '../lib/model.js';
import { keyframeTimes } from '../lib/animation.js';
import { isIdentityColor } from '../lib/color.js';

const HEADER_W = 168;
const RULER_H = 28;
const TRACK_H = { video: 66, audio: 54 };
const STEPS = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

export default function Timeline() {
  const project = useStore((s) => s.project);
  const zoom = useStore((s) => s.zoom);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const selection = useStore((s) => s.selection);
  const tool = useStore((s) => s.tool);
  const snapping = useStore((s) => s.snapping);
  const st = useStore.getState();
  const scrollRef = useRef(null);
  const [view, setView] = useState({ left: 0, width: 1000 });
  const [snapLine, setSnapLine] = useState(null);
  const [dropHint, setDropHint] = useState(null);
  const duration = projectDuration(project);
  const totalW = Math.max((duration + 30) * zoom, view.width - HEADER_W);
  const mediaById = useMemo(() => Object.fromEntries(project.media.map((m) => [m.id, m])), [project.media]);

  useEffect(() => {
    const el = scrollRef.current;
    const upd = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    upd(); el.addEventListener('scroll', upd);
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => { el.removeEventListener('scroll', upd); ro.disconnect(); };
  }, []);

  // follow playhead while playing
  useEffect(() => {
    if (!playing) return;
    const el = scrollRef.current; const x = playhead * zoom;
    const visW = el.clientWidth - HEADER_W;
    if (x > el.scrollLeft + visW - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 60);
  }, [playhead, playing, zoom]);

  const timeAt = (clientX) => { const r = scrollRef.current.getBoundingClientRect(); return Math.max(0, (clientX - r.left - HEADER_W + scrollRef.current.scrollLeft) / zoom); };

  // ---------- ruler / playhead scrubbing ----------
  const scrub = (e) => {
    st.setPlaying(false);
    const move = (ev) => {
      let t = timeAt(ev.clientX);
      if (useStore.getState().snapping && !ev.shiftKey) { const pts = snapPoints(project, []); const near = pts.find((p) => Math.abs(p - t) * zoom < 6); if (near !== undefined) t = near; }
      st.setPlayhead(t);
    };
    move(e);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  // ---------- clip drag / trim ----------
  const onClipPointerDown = (e, clip, mode) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const track = project.tracks.find((t) => t.id === clip.trackId);
    if (tool === 'blade' && mode === 'move') { st.splitAt(timeAt(e.clientX), [clip.id]); return; }
    let sel = selection;
    if (e.ctrlKey || e.metaKey || e.shiftKey) { sel = selection.includes(clip.id) ? selection.filter((x) => x !== clip.id) : [...selection, clip.id]; st.select(sel); return; }
    if (!selection.includes(clip.id)) { sel = [clip.id]; st.select(sel); }
    if (track?.locked) return;
    const startX = e.clientX, startY = e.clientY;
    const orig = Object.fromEntries(project.clips.filter((c) => sel.includes(c.id)).map((c) => [c.id, { start: c.start, duration: c.duration, in: c.in, trackId: c.trackId, keyframes: c.keyframes ? JSON.parse(JSON.stringify(c.keyframes)) : null }]));
    const o = orig[clip.id];
    const m = mediaById[clip.mediaId];
    let began = false;
    const pts = snapPoints(project, sel, useStore.getState().playhead);
    const snap = (t) => {
      if (!useStore.getState().snapping) return { t, line: null };
      let best = null;
      for (const p of pts) { const d = Math.abs(p - t); if (d * zoom < 8 && (!best || d < best.d)) best = { d, p }; }
      return best ? { t: best.p, line: best.p } : { t, line: null };
    };
    const move = (ev) => {
      const dx = ev.clientX - startX;
      if (!began) { if (Math.abs(dx) < 3 && Math.abs(ev.clientY - startY) < 4) return; began = true; st.beginLive(); }
      let dt = dx / zoom;
      let line = null;
      if (mode === 'move') {
        // snap the dragged clip's start or end
        const s1 = snap(o.start + dt), s2 = snap(o.start + o.duration + dt);
        if (s1.line !== null && (s2.line === null || Math.abs(s1.t - (o.start + dt)) <= Math.abs(s2.t - (o.start + o.duration + dt)))) { dt = s1.t - o.start; line = s1.line; }
        else if (s2.line !== null) { dt = s2.t - o.start - o.duration; line = s2.line; }
        const minStart = Math.min(...Object.values(orig).map((x) => x.start));
        dt = Math.max(dt, -minStart);
        // vertical: find lane under pointer (single selection only)
        let targetTrack = null;
        if (sel.length === 1) {
          const lane = document.elementsFromPoint(ev.clientX, ev.clientY).find((el) => el.dataset && el.dataset.trackId);
          if (lane) { const tt = project.tracks.find((t) => t.id === lane.dataset.trackId); if (tt && tt.type === (clip.type === 'audio' ? 'audio' : 'video') && !tt.locked) targetTrack = tt.id; }
        }
        st.live((p) => { for (const c of p.clips) if (orig[c.id]) { c.start = orig[c.id].start + dt; if (targetTrack && c.id === clip.id) c.trackId = targetTrack; } });
      } else if (mode === 'trim-l') {
        const minStart = m && clip.type !== 'image' ? o.start - o.in / clip.speed : 0;
        let ns = Math.min(o.start + o.duration - 0.05, Math.max(Math.max(0, minStart), o.start + dt));
        const s = snap(ns); if (s.line !== null && s.t < o.start + o.duration - 0.05 && s.t >= minStart) { ns = s.t; line = s.line; }
        const d = ns - o.start;
        st.live((p) => { const c = p.clips.find((x) => x.id === clip.id); c.start = ns; c.duration = o.duration - d; c.in = Math.max(0, o.in + d * c.speed); if (o.keyframes) { c.keyframes = {}; for (const [k, list] of Object.entries(o.keyframes)) c.keyframes[k] = list.map((kf) => ({ ...kf, t: kf.t - d })); } });
      } else if (mode === 'trim-r') {
        const maxD = maxClipDuration({ ...clip, in: o.in }, m);
        let ne = Math.max(o.start + 0.05, Math.min(o.start + maxD, o.start + o.duration + dt));
        const s = snap(ne); if (s.line !== null && s.t > o.start + 0.05 && s.t <= o.start + maxD) { ne = s.t; line = s.line; }
        st.live((p) => { const c = p.clips.find((x) => x.id === clip.id); c.duration = ne - o.start; });
      }
      setSnapLine(line);
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      setSnapLine(null);
      if (began) { st.resolveAfterMove(sel); st.endLive(); }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  // ---------- drop from media bin ----------
  const onLaneDragOver = (e, track) => {
    if (!e.dataTransfer.types.includes('application/x-lumacut-media')) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    setDropHint({ trackId: track.id, t: timeAt(e.clientX) });
  };
  const onLaneDrop = (e, track) => {
    const id = e.dataTransfer.getData('application/x-lumacut-media');
    setDropHint(null);
    if (!id) return;
    e.preventDefault();
    let t = timeAt(e.clientX);
    if (snapping) { const pts = snapPoints(project, []); const near = pts.find((p) => Math.abs(p - t) * zoom < 10); if (near !== undefined) t = near; }
    st.addMediaToTimeline(id, track.id, t);
  };

  const onWheel = (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const el = scrollRef.current; const t = timeAt(e.clientX);
      const nz = Math.max(4, Math.min(800, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      st.setZoom(nz);
      requestAnimationFrame(() => { el.scrollLeft = Math.max(0, t * nz - (e.clientX - el.getBoundingClientRect().left - HEADER_W)); });
    }
  };
  useEffect(() => { const el = scrollRef.current; el.addEventListener('wheel', onWheel, { passive: false }); return () => el.removeEventListener('wheel', onWheel); });

  const fit = () => { const w = scrollRef.current.clientWidth - HEADER_W - 40; st.setZoom(duration > 0 ? w / duration : 80); scrollRef.current.scrollLeft = 0; };

  // ruler ticks for visible range
  const step = STEPS.find((s) => s * zoom >= 70) || 600;
  const t0 = Math.floor(Math.max(0, view.left / zoom) / step) * step;
  const t1 = (view.left + view.width) / zoom;
  const ticks = [];
  for (let t = t0; t <= t1 + step; t += step) ticks.push(t);

  return (
    <section className="timeline">
      <div className="tl-toolbar">
        <IconButton icon="cursor" title="Select tool (V)" active={tool === 'select'} onClick={() => st.setTool('select')} />
        <IconButton icon="cut" title="Blade tool (B) — click a clip to cut" active={tool === 'blade'} onClick={() => st.setTool('blade')} />
        <span className="sep" />
        <IconButton icon="cut" label="Split" title="Split at playhead (S)" onClick={() => st.splitAt(playhead)} />
        <IconButton icon="trash" title="Delete (Del)" onClick={() => st.deleteSelection()} disabled={!selection.length} />
        <IconButton icon="dup" title="Duplicate (Ctrl+D)" onClick={() => st.duplicateSelection()} disabled={!selection.length} />
        <span className="sep" />
        <IconButton icon="magnet" title="Snapping" active={snapping} onClick={st.toggleSnapping} />
        <span className="sep" />
        <IconButton icon="plus" label="Video track" title="Add video track" onClick={() => st.addTrack('video')} />
        <IconButton icon="plus" label="Audio track" title="Add audio track" onClick={() => st.addTrack('audio')} />
        <div className="spacer" />
        <span className="tl-dur">Duration {fmtShort(duration)}</span>
        <IconButton icon="zoomout" title="Zoom out (−)" onClick={() => st.setZoom(zoom / 1.3)} />
        <input className="zoom-slider" type="range" min="0" max="1" step="0.001" value={Math.log(zoom / 4) / Math.log(200)} onChange={(e) => st.setZoom(4 * Math.pow(200, +e.target.value))} aria-label="Timeline zoom" />
        <IconButton icon="zoomin" title="Zoom in (+)" onClick={() => st.setZoom(zoom * 1.3)} />
        <IconButton icon="fit" title="Zoom to fit" onClick={fit} />
      </div>
      <div className={'tl-scroll ' + (tool === 'blade' ? 'blade' : '')} ref={scrollRef} onPointerDown={(e) => { if (e.target === e.currentTarget || e.target.classList.contains('lane')) st.select([]); }}>
        <div className="tl-inner" style={{ width: totalW + HEADER_W }}>
          <div className="tl-ruler-row" style={{ height: RULER_H }}>
            <div className="tl-corner" style={{ width: HEADER_W }} />
            <div className="tl-ruler" style={{ width: totalW }} onPointerDown={scrub}>
              {ticks.map((t) => (
                <div key={t.toFixed(4)} className="tick" style={{ left: t * zoom }}><span>{fmtRuler(t, step)}</span></div>
              ))}
            </div>
          </div>
          {project.tracks.map((track) => (
            <div key={track.id} className={`track ${track.type} ${track.hidden || track.muted ? 'off' : ''}`} style={{ height: TRACK_H[track.type] }}>
              <div className="track-head" style={{ width: HEADER_W }}>
                <span className={'tname ' + track.type}>{track.name}</span>
                <div className="thead-btns">
                  {track.type === 'video' && <IconButton icon={track.hidden ? 'eyeoff' : 'eye'} title={track.hidden ? 'Show track' : 'Hide track'} active={track.hidden} onClick={() => st.toggleTrack(track.id, 'hidden')} size={14} />}
                  <IconButton icon={track.muted ? 'mute' : 'speaker'} title={track.muted ? 'Unmute' : 'Mute'} active={track.muted} onClick={() => st.toggleTrack(track.id, 'muted')} size={14} />
                  <IconButton icon={track.locked ? 'lock' : 'unlock'} title={track.locked ? 'Unlock' : 'Lock'} active={track.locked} onClick={() => st.toggleTrack(track.id, 'locked')} size={14} />
                  <IconButton icon="close" title="Delete track" onClick={() => { if (!project.clips.some((c) => c.trackId === track.id) || confirm('Delete this track and its clips?')) st.removeTrack(track.id); }} size={13} />
                </div>
              </div>
              <div className={'lane ' + (track.locked ? 'locked' : '')} data-track-id={track.id} style={{ width: totalW }}
                onDragOver={(e) => onLaneDragOver(e, track)} onDragLeave={() => setDropHint(null)} onDrop={(e) => onLaneDrop(e, track)}>
                {project.clips.filter((c) => c.trackId === track.id).map((c) => (
                  <Clip key={c.id} clip={c} media={mediaById[c.mediaId]} zoom={zoom} selected={selection.includes(c.id)} onPointerDown={onClipPointerDown} onKeyframe={(t) => { st.setPlaying(false); st.setPlayhead(c.start + t); st.select([c.id]); }} />
                ))}
                {dropHint && dropHint.trackId === track.id && <div className="drop-hint" style={{ left: dropHint.t * zoom }} />}
              </div>
            </div>
          ))}
          <div className="tl-filler" />
          <div className="playhead" style={{ left: HEADER_W + playhead * zoom }}>
            <div className="ph-head" onPointerDown={scrub} />
          </div>
          {snapLine !== null && <div className="snap-line" style={{ left: HEADER_W + snapLine * zoom }} />}
        </div>
      </div>
    </section>
  );
}

function snapPoints(project, excludeIds, playhead) {
  const pts = [0];
  if (playhead !== undefined) pts.push(playhead); else pts.push(useStore.getState().playhead);
  for (const c of project.clips) if (!excludeIds.includes(c.id)) pts.push(c.start, clipEnd(c));
  return pts;
}
function fmtRuler(t, step) {
  const m = Math.floor(t / 60), s = t - m * 60;
  if (step < 1) return `${m}:${s.toFixed(step < 0.1 ? 2 : 1).padStart(step < 0.1 ? 5 : 4, '0')}`;
  return `${m}:${String(Math.round(s)).padStart(2, '0')}`;
}

const Clip = React.memo(function Clip({ clip, media, zoom, selected, onPointerDown, onKeyframe }) {
  const left = clip.start * zoom, width = Math.max(4, clip.duration * zoom);
  const style = { left, width };
  let bg = null;
  if ((clip.type === 'video' || clip.type === 'image') && media?.thumb) {
    const h = TRACK_H.video - 22; const tw = h * ((media.width || 16) / (media.height || 9));
    bg = { backgroundImage: `url("${mediaUrl(media.thumb)}")`, backgroundSize: `${tw}px ${h}px` };
  }
  let wave = null;
  if (media?.wave && media.duration > 0 && (clip.type === 'audio' || clip.type === 'video')) {
    const full = (media.duration / clip.speed) * zoom;
    wave = { backgroundImage: `url("${mediaUrl(media.wave)}")`, backgroundSize: `${full}px 100%`, backgroundPosition: `${-(clip.in / clip.speed) * zoom}px 0` };
  }
  const hasFx = (clip.color && (!isIdentityColor(clip.color) || clip.color.blur > 0)) || (clip.mask && clip.mask.type && clip.mask.type !== 'none');
  return (
    <div className={`clip ${clip.type} ${selected ? 'selected' : ''}`} style={style} onPointerDown={(e) => onPointerDown(e, clip, 'move')} title={`${clip.name}\n${fmtShort(clip.start)} → ${fmtShort(clip.start + clip.duration)}${clip.speed !== 1 ? `\nSpeed ${clip.speed}×` : ''}`}>
      <div className="clip-label">
        {clip.type === 'text' && <Icon name={clip.caption ? 'captions' : 'text'} size={12} />}
        <span>{clip.type === 'text' ? clip.text.content.split('\n')[0] : clip.name}</span>
        {clip.speed !== 1 && <em>{clip.speed}×</em>}
        {hasFx && <em title="Color graded">fx</em>}
      </div>
      {bg && <div className="clip-thumbs" style={bg} />}
      {wave && <div className={'clip-wave ' + (clip.type === 'video' ? 'small' : '')} style={wave} />}
      {clip.transitionIn && <div className="tr-mark in" style={{ width: clip.transitionIn.duration * zoom }} />}
      {clip.transitionOut && <div className="tr-mark out" style={{ width: clip.transitionOut.duration * zoom }} />}
      {clip.fadeIn > 0 && <div className="fade-mark in" style={{ width: clip.fadeIn * zoom }} />}
      {clip.fadeOut > 0 && <div className="fade-mark out" style={{ width: clip.fadeOut * zoom }} />}
      {clip.keyframes && keyframeTimes(clip).filter((t) => t >= 0 && t <= clip.duration).map((t) => (
        <div key={t} className="kf-dot" style={{ left: t * zoom }} title={`Keyframe at ${fmtShort(t)}`} onPointerDown={(e) => { e.stopPropagation(); onKeyframe(t); }} />
      ))}
      {clip.key?.enabled && <em className="badge-key" title="Chroma key">key</em>}
      <div className="trim l" onPointerDown={(e) => onPointerDown(e, clip, 'trim-l')} />
      <div className="trim r" onPointerDown={(e) => onPointerDown(e, clip, 'trim-r')} />
    </div>
  );
});
