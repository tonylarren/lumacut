import React, { useMemo, useState } from 'react';
import { useStore } from '../lib/store.js';
import { Field, Icon } from './ui.jsx';
import { fmtShort } from '../lib/model.js';

const EVERY = [[1, 'Every beat'], [2, 'Every 2'], [4, 'Every bar']];

export default function BeatPanel() {
  const project = useStore((s) => s.project);
  const jobs = useStore((s) => s.beatJobs);
  const selection = useStore((s) => s.selection);
  const st = useStore.getState();
  const [per, setPer] = useState(1);
  const music = useMemo(() => project.clips.filter((c) => c.type === 'audio' || (c.type === 'video' && project.media.find((m) => m.id === c.mediaId)?.hasAudio)).sort((a, b) => (a.type === 'audio' ? -1 : 1) - (b.type === 'audio' ? -1 : 1) || a.start - b.start), [project.clips, project.media]);
  const current = music.find((c) => c.id === project.beatClipId) || st.beatClip() || music.find((c) => selection.includes(c.id) && c.type === 'audio') || music[0];
  const media = current && project.media.find((m) => m.id === current.mediaId);
  const beats = media && media.beats;
  const busy = media && jobs[media.id];
  const every = (current && current.beatEvery) || 1;
  const shown = beats ? st.beatTimes({ every, markers: false }).length : 0;
  const markers = project.markers || [];
  const selVisual = project.clips.filter((c) => selection.includes(c.id) && c.type !== 'audio').length;

  if (!music.length) return (
    <div className="beat-panel">
      <div className="empty"><Icon name="music" size={34} /><p>Add a song to the timeline</p><small>Drag a music file onto an audio track, then come back here to find its beats.</small></div>
    </div>
  );
  return (
    <div className="beat-panel">
      <div className="subhead">Beat sync</div>
      <Field label="Music">
        <select value={current ? current.id : ''} onChange={(e) => st.setBeatClip(e.target.value)}>
          {music.map((c) => <option key={c.id} value={c.id}>{c.name} · {fmtShort(c.start)}</option>)}
        </select>
      </Field>
      <div className="beat-card">
        {beats ? (
          <>
            <div className="beat-bpm"><b>{Math.round(beats.bpm)}</b><span>BPM</span></div>
            <div className="beat-info">{beats.beats.length} beats · {beats.downbeats.length} bars<br /><span className="hint">{shown} shown in this clip</span></div>
            <button className="chip" disabled={busy} onClick={() => st.detectBeats(media.id)}>Re-detect</button>
          </>
        ) : (
          <button className="btn primary block" disabled={busy || !media} onClick={() => { if (!project.beatClipId) st.setBeatClip(current.id); st.detectBeats(media.id); }}>
            {busy ? <><span className="spin" /> Finding the beats…</> : <><Icon name="beat" /> Detect beats</>}
          </button>
        )}
      </div>
      {beats && <>
        <Field label="Markers"><div className="seg small">{EVERY.map(([v, n]) => <button key={v} className={every === v ? 'active' : ''} onClick={() => st.setBeatEvery(current.id, v)}>{n}</button>)}</div></Field>
        <Field label="Guides"><label className="inline"><input type="checkbox" checked={project.beatGuides !== false} onChange={() => st.toggleBeatGuides()} /> Show beat lines across the timeline</label></Field>
      </>}

      <div className="beat-action">
        <div className="beat-action-head"><Icon name="cut" /> Cut on the beat</div>
        <p className="hint">Splits {selVisual ? `the ${selVisual} selected clip${selVisual > 1 ? 's' : ''}` : 'the video under the song'} at every marker shown ({EVERY.find(([v]) => v === every)[1].toLowerCase()}{markers.length ? ' + your markers' : ''}). Then delete or swap the pieces you don't want.</p>
        <button className="btn block" disabled={!beats && !markers.length} onClick={() => st.cutOnBeats(undefined, every)}>Cut video on beats</button>
      </div>
      <div className="beat-action">
        <div className="beat-action-head"><Icon name="film" /> Beat montage</div>
        <p className="hint">Lays {selVisual ? `the ${selVisual} selected clips` : 'the clips of the main video track'} back to back so every clip changes on a beat. Videos shorter than the beats get fewer beats.</p>
        <Field label="Beats per clip"><div className="seg small">{[1, 2, 4, 8].map((n) => <button key={n} className={per === n ? 'active' : ''} onClick={() => setPer(n)}>{n}</button>)}</div></Field>
        <button className="btn block" disabled={!beats} onClick={() => st.fitToBeats(undefined, per)}>Fit clips to beats</button>
      </div>
      <div className="beat-action">
        <div className="beat-action-head"><Icon name="pick" /> Manual markers</div>
        <p className="hint">Press <kbd>M</kbd> while the song plays to tap the hits you want; markers snap and are used for cuts too. <kbd>Shift+M</kbd> removes one, <kbd>Shift+↑/↓</kbd> jumps between beats.</p>
        <div className="row-btns"><span className="hint">{markers.length} marker{markers.length === 1 ? '' : 's'}</span>{markers.length > 0 && <button className="chip" onClick={() => st.clearMarkers()}>Clear markers</button>}</div>
      </div>
    </div>
  );
}
