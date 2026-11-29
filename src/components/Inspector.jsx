import React from 'react';
import { useStore } from '../lib/store.js';
import { Slider, Section, Field, IconButton, Icon } from './ui.jsx';
import { defaultColor, defaultTransform, fmtShort, maxClipDuration } from '../lib/model.js';
import { TRANSITIONS } from '../lib/animation.js';

const FONTS = ['Segoe UI, Arial, sans-serif', 'Arial, sans-serif', 'Impact, sans-serif', 'Georgia, serif', 'Times New Roman, serif', 'Courier New, monospace', 'Trebuchet MS, sans-serif', 'Verdana, sans-serif', 'Comic Sans MS, cursive', 'Consolas, monospace'];

export default function Inspector() {
  const selection = useStore((s) => s.selection);
  const clip = useStore((s) => s.project.clips.find((c) => c.id === s.selection[0]));
  const media = useStore((s) => clip && s.project.media.find((m) => m.id === clip.mediaId));
  if (!clip) return <aside className="panel right"><div className="panel-title">Inspector</div><ProjectInfo /></aside>;
  const st = useStore.getState();
  const id = clip.id;
  // Slider helpers: live updates while dragging, single undo step on release
  const bind = (path, def) => {
    const get = () => path.reduce((o, k) => o[k], clip);
    return {
      value: get(), def,
      onBegin: () => { if (!useStore.getState().dragBase) st.beginLive(); },
      onLive: (v) => { if (!useStore.getState().dragBase) st.beginLive(); st.updateClipLive(id, (c) => { const o = path.slice(0, -1).reduce((x, k) => x[k], c); o[path[path.length - 1]] = v; }); },
      onCommit: () => st.endLive(),
    };
  };
  const set = (fn) => st.updateClip(id, fn);
  const visual = clip.type !== 'audio';
  const audible = clip.type === 'audio' || (clip.type === 'video' && media?.hasAudio);

  return (
    <aside className="panel right">
      <div className="panel-title">
        <Icon name={clip.type === 'text' ? 'text' : clip.type === 'audio' ? 'music' : clip.type === 'image' ? 'image' : 'film'} />
        <input className="clip-name" value={clip.name} onChange={(e) => set((c) => { c.name = e.target.value; })} aria-label="Clip name" />
        {selection.length > 1 && <span className="badge">+{selection.length - 1}</span>}
      </div>
      <div className="panel-body scroll">
        <div className="clip-meta">
          <span>Start {fmtShort(clip.start)}</span><span>Length {fmtShort(clip.duration)}</span>
          {media && media.kind !== 'image' && <span>Source in {fmtShort(clip.in)}</span>}
        </div>

        {clip.type === 'text' && (
          <Section title="Text">
            <textarea className="text-input" rows={3} value={clip.text.content} onChange={(e) => set((c) => { c.text.content = e.target.value; })} />
            <Field label="Font"><select value={clip.text.font} onChange={(e) => set((c) => { c.text.font = e.target.value; })}>{FONTS.map((f) => <option key={f} value={f}>{f.split(',')[0]}</option>)}</select></Field>
            <Slider label="Size" min={8} max={400} step={1} digits={0} {...bind(['text', 'size'], 96)} />
            <Field label="Weight"><select value={clip.text.weight} onChange={(e) => set((c) => { c.text.weight = +e.target.value; })}>{[300, 400, 500, 600, 700, 800, 900].map((w) => <option key={w}>{w}</option>)}</select></Field>
            <Field label="Style">
              <div className="seg">
                {['left', 'center', 'right'].map((a) => <button key={a} className={clip.text.align === a ? 'active' : ''} onClick={() => set((c) => { c.text.align = a; })}>{a}</button>)}
                <button className={clip.text.italic ? 'active' : ''} onClick={() => set((c) => { c.text.italic = !c.text.italic; })}><i>I</i></button>
              </div>
            </Field>
            <Field label="Color"><input type="color" value={clip.text.color} onChange={(e) => set((c) => { c.text.color = e.target.value; })} /></Field>
            <Slider label="Outline" min={0} max={20} step={0.5} digits={1} {...bind(['text', 'strokeWidth'], 0)} />
            <Field label="Outline color"><input type="color" value={clip.text.strokeColor} onChange={(e) => set((c) => { c.text.strokeColor = e.target.value; })} /></Field>
            <Slider label="Shadow" min={0} max={1} {...bind(['text', 'shadow'], 0.5)} />
            <Slider label="Line height" min={0.8} max={2.5} {...bind(['text', 'lineHeight'], 1.2)} />
            <Field label="Background"><input type="checkbox" checked={clip.text.bgEnabled} onChange={(e) => set((c) => { c.text.bgEnabled = e.target.checked; })} /><input type="color" value={clip.text.bgColor} onChange={(e) => set((c) => { c.text.bgColor = e.target.value; })} /></Field>
            {clip.text.bgEnabled && <Slider label="Bg opacity" min={0} max={1} {...bind(['text', 'bgOpacity'], 0.6)} />}
          </Section>
        )}

        {visual && (
          <Section title="Transform" right={<IconButton icon="reset" title="Reset transform" onClick={() => set((c) => { c.transform = defaultTransform(); })} />}>
            <Slider label="Position X" min={-4000} max={4000} step={1} digits={0} unit="px" {...bind(['transform', 'x'], 0)} />
            <Slider label="Position Y" min={-4000} max={4000} step={1} digits={0} unit="px" {...bind(['transform', 'y'], 0)} />
            <Slider label="Scale" min={0.05} max={5} {...bind(['transform', 'scale'], 1)} />
            <Slider label="Rotation" min={-180} max={180} step={0.5} digits={1} unit="°" {...bind(['transform', 'rotation'], 0)} />
            <Slider label="Opacity" min={0} max={1} {...bind(['transform', 'opacity'], 1)} />
            <div className="row-btns">
              <button className="chip" onClick={() => set((c, p) => { const m = p.media.find((x) => x.id === c.mediaId); if (!m || !m.width) return; c.transform.scale = Math.max(p.width / m.width, p.height / m.height) / Math.min(p.width / m.width, p.height / m.height); c.transform.x = 0; c.transform.y = 0; })}>Fill frame</button>
              <button className="chip" onClick={() => set((c) => { c.transform.scale = 1; c.transform.x = 0; c.transform.y = 0; })}>Fit frame</button>
              <button className="chip" onClick={() => set((c) => { c.transform.x = 0; c.transform.y = 0; })}>Center</button>
            </div>
            <p className="hint">Tip: drag the clip in the viewer to move it, scroll to scale. Hold Shift to disable center snapping.</p>
          </Section>
        )}

        {(clip.type === 'video' || clip.type === 'image') && (
          <Section title="Color" right={<IconButton icon="reset" title="Reset color" onClick={() => set((c) => { c.color = defaultColor(); })} />}>
            <Slider label="Exposure" min={0} max={2} {...bind(['color', 'brightness'], 1)} />
            <Slider label="Contrast" min={0} max={2} {...bind(['color', 'contrast'], 1)} />
            <Slider label="Saturation" min={0} max={3} {...bind(['color', 'saturation'], 1)} />
            <Slider label="Hue" min={-180} max={180} step={1} digits={0} unit="°" {...bind(['color', 'hue'], 0)} />
            <Slider label="Temperature" min={-100} max={100} step={1} digits={0} {...bind(['color', 'temperature'], 0)} />
            <Slider label="Tint" min={-100} max={100} step={1} digits={0} {...bind(['color', 'tint'], 0)} />
            <div className="subhead">Gain (RGB balance)</div>
            <Slider label="Red" min={0} max={2} {...bind(['color', 'gainR'], 1)} />
            <Slider label="Green" min={0} max={2} {...bind(['color', 'gainG'], 1)} />
            <Slider label="Blue" min={0} max={2} {...bind(['color', 'gainB'], 1)} />
            <Slider label="Blur" min={0} max={40} step={0.5} digits={1} unit="px" {...bind(['color', 'blur'], 0)} />
          </Section>
        )}

        {(clip.type === 'video' || clip.type === 'audio') && (
          <Section title="Speed">
            <Slider label="Speed" min={0.25} max={4} step={0.05} unit="×" value={clip.speed} def={1}
              onBegin={() => { if (!useStore.getState().dragBase) st.beginLive(); }}
              onLive={(v) => { if (!useStore.getState().dragBase) st.beginLive(); st.updateClipLive(id, (c, p) => { const m = p.media.find((x) => x.id === c.mediaId); const srcLen = c.duration * c.speed; c.speed = v; c.duration = Math.min(srcLen / v, maxClipDuration(c, m)); }); }}
              onCommit={() => st.endLive()} />
            <div className="row-btns">{[0.5, 1, 1.5, 2, 3].map((v) => <button key={v} className={'chip ' + (Math.abs(clip.speed - v) < 0.01 ? 'active' : '')} onClick={() => set((c, p) => { const m = p.media.find((x) => x.id === c.mediaId); const srcLen = c.duration * c.speed; c.speed = v; c.duration = Math.min(srcLen / v, maxClipDuration(c, m)); })}>{v}×</button>)}</div>
          </Section>
        )}

        {audible && (
          <Section title="Audio">
            <Slider label="Volume" min={0} max={3} unit="" {...bind(['volume'], 1)} />
            <Slider label="Fade in" min={0} max={Math.max(0.1, clip.duration / 2)} unit="s" {...bind(['fadeIn'], 0)} />
            <Slider label="Fade out" min={0} max={Math.max(0.1, clip.duration / 2)} unit="s" {...bind(['fadeOut'], 0)} />
          </Section>
        )}

        {visual && (
          <Section title="Transitions">
            {['transitionIn', 'transitionOut'].map((k) => (
              <div key={k}>
                <Field label={k === 'transitionIn' ? 'In' : 'Out'}>
                  <select value={clip[k]?.type || ''} onChange={(e) => set((c) => { c[k] = e.target.value ? { type: e.target.value, duration: c[k]?.duration || Math.min(0.6, c.duration / 2) } : null; })}>
                    <option value="">None</option>{TRANSITIONS.map((t) => <option key={t.type} value={t.type}>{t.name}</option>)}
                  </select>
                </Field>
                {clip[k] && <Slider label="Duration" min={0.05} max={Math.max(0.1, clip.duration)} unit="s" {...bind([k, 'duration'], 0.6)} />}
              </div>
            ))}
          </Section>
        )}

        <div className="row-btns pad">
          <button className="btn" onClick={() => st.duplicateSelection()}><Icon name="dup" /> Duplicate</button>
          <button className="btn danger" onClick={() => st.deleteSelection()}><Icon name="trash" /> Delete</button>
        </div>
      </div>
    </aside>
  );
}

function ProjectInfo() {
  const p = useStore((s) => s.project);
  return (
    <div className="panel-body scroll project-info">
      <p className="hint">Select a clip on the timeline to edit its properties.</p>
      <table className="kv"><tbody>
        <tr><td>Resolution</td><td>{p.width} × {p.height}</td></tr>
        <tr><td>Frame rate</td><td>{p.fps} fps</td></tr>
        <tr><td>Media</td><td>{p.media.length} files</td></tr>
        <tr><td>Clips</td><td>{p.clips.length}</td></tr>
        <tr><td>Tracks</td><td>{p.tracks.length}</td></tr>
      </tbody></table>
      <div className="shortcuts">
        <div className="subhead">Keyboard shortcuts</div>
        {[['Space', 'Play / Pause'], ['S / Ctrl+B', 'Split at playhead'], ['Del', 'Delete'], ['Shift+Del', 'Ripple delete'], ['Ctrl+D', 'Duplicate'], ['Ctrl+C / V', 'Copy / Paste'], ['Ctrl+Z / Y', 'Undo / Redo'], ['← / →', 'Step frame (Shift: 1s)'], ['Home / End', 'Start / End'], ['J / K / L', 'Back 5s / Pause / Fwd 5s'], ['V / B', 'Select / Blade tool'], ['+ / −', 'Zoom timeline'], ['Ctrl+S', 'Save'], ['Ctrl+E', 'Export'], ['Ctrl+I', 'Import']].map(([k, v]) => <div key={k} className="sc"><kbd>{k}</kbd><span>{v}</span></div>)}
      </div>
    </div>
  );
}
