import React, { useEffect, useRef } from 'react';
import { useStore } from '../lib/store.js';
import { engineRef } from './Viewer.jsx';

const toDb = (g) => (g <= 0.001 ? -60 : 20 * Math.log10(g));
const fromDb = (db) => (db <= -59.9 ? 0 : Math.pow(10, db / 20));
const fmtDb = (g) => (g <= 0.001 ? '−∞' : `${toDb(g) >= 0 ? '+' : ''}${toDb(g).toFixed(1)}`);

export default function Mixer() {
  const project = useStore((s) => s.project);
  const st = useStore.getState();
  const meters = useRef({});
  const holds = useRef({});
  useEffect(() => {
    let raf;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const e = engineRef.current; if (!e) return;
      const lv = e.levels();
      for (const [id, el] of Object.entries(meters.current)) {
        if (!el) continue;
        const db = lv[id] ?? -100;
        const h = holds.current[id] = Math.max(db, (holds.current[id] ?? -100) - 0.6);
        const pct = Math.max(0, Math.min(1, (h + 60) / 66));
        el.style.setProperty('--lvl', (pct * 100).toFixed(1) + '%');
        el.classList.toggle('clip', h > -0.5);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  // strips: audio tracks + video tracks that contain clips with audio
  const hasAudioClip = (t) => project.clips.some((c) => c.trackId === t.id && (c.type === 'audio' || (c.type === 'video' && project.media.find((m) => m.id === c.mediaId)?.hasAudio)));
  const tracks = project.tracks.filter((t) => t.type === 'audio' || hasAudioClip(t));
  const anySolo = project.tracks.some((t) => t.solo);
  const strip = (id, name, gain, onGain, extra) => (
    <div className={'strip ' + (extra?.dim ? 'dim' : '')} key={id}>
      <div className="strip-name" title={name}>{name}</div>
      {extra?.pan}
      <div className="strip-mid">
        <div className="meter" ref={(el) => { meters.current[id] = el; }}><div /></div>
        <input className="fader" type="range" min={-60} max={12} step={0.1} value={toDb(gain)} aria-label={name + ' volume'}
          onPointerDown={() => st.beginLive()} onChange={(e) => onGain(fromDb(+e.target.value), true)} onPointerUp={() => st.endLive()} onDoubleClick={() => onGain(1, false)} />
      </div>
      <div className="strip-db">{fmtDb(gain)} dB</div>
      {extra?.buttons}
    </div>
  );
  return (
    <div className="mixer">
      <p className="hint">Track faders, pan, mute and solo apply to playback and to the export. Double-click a fader to reset it to 0 dB.</p>
      <div className="strips">
        {tracks.map((t) => strip(t.id, t.name, t.volume ?? 1, (v, live) => st.setTrackProp(t.id, 'volume', v, live), {
          dim: t.muted || (anySolo && !t.solo),
          pan: <div className="pan"><input type="range" min={-1} max={1} step={0.01} value={t.pan || 0} aria-label={t.name + ' pan'}
            onPointerDown={() => st.beginLive()} onChange={(e) => st.setTrackProp(t.id, 'pan', +e.target.value, true)} onPointerUp={() => st.endLive()} onDoubleClick={() => st.setTrackProp(t.id, 'pan', 0)} />
            <span>{Math.abs(t.pan || 0) < 0.01 ? 'C' : (t.pan < 0 ? 'L' : 'R') + Math.round(Math.abs(t.pan) * 100)}</span></div>,
          buttons: <div className="ms"><button className={t.muted ? 'on m' : ''} onClick={() => st.toggleTrack(t.id, 'muted')} title="Mute">M</button><button className={t.solo ? 'on s' : ''} onClick={() => st.toggleTrack(t.id, 'solo')} title="Solo">S</button></div>,
        }))}
        {strip('master', 'Master', project.masterVolume ?? 1, (v, live) => st.setMasterVolume(v, live), { pan: <div className="pan placeholder" />, buttons: <div className="ms" /> })}
      </div>
    </div>
  );
}
