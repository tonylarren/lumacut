import React, { useState } from 'react';
import { useStore } from '../lib/store.js';
import { Slider, Section, Field, IconButton, Icon } from './ui.jsx';
import { ColorWheel, CurveEditor } from './ColorTools.jsx';
import { defaultColor, defaultTransform, fmtShort, maxClipDuration } from '../lib/model.js';
import { TRANSITIONS, EASINGS, KF_PROPS, kfAst, kfAt, keyframeTimes } from '../lib/animation.js';
import { evaluate } from '../lib/expr.js';
import { defaultCurves, defaultKey, isIdentityColor } from '../lib/color.js';
import { defaultMask } from '../lib/mask.js';
import { loadLut, lutError } from '../lib/luts.js';

const FONTS = ['Segoe UI, Arial, sans-serif', 'Arial, sans-serif', 'Impact, sans-serif', 'Georgia, serif', 'Times New Roman, serif', 'Courier New, monospace', 'Trebuchet MS, sans-serif', 'Verdana, sans-serif', 'Comic Sans MS, cursive', 'Consolas, monospace'];

export default function Inspector() {
  const selection = useStore((s) => s.selection);
  const clip = useStore((s) => s.project.clips.find((c) => c.id === s.selection[0]));
  const media = useStore((s) => clip && s.project.media.find((m) => m.id === clip.mediaId));
  const playhead = useStore((s) => s.playhead);
  if (!clip) return <aside className="panel right"><div className="panel-title">Inspector</div><ProjectInfo /></aside>;
  const st = useStore.getState();
  const id = clip.id;
  const lt = playhead - clip.start >= -1e-6 && playhead - clip.start <= clip.duration + 1e-6 ? Math.max(0, Math.min(clip.duration, playhead - clip.start)) : null;
  const begin = () => { if (!useStore.getState().dragBase) st.beginLive(); };
  // Static property slider (live while dragging, one undo step on release)
  const bind = (path, def) => ({
    value: path.reduce((o, k) => (o == null ? o : o[k]), clip) ?? def, def,
    onBegin: begin,
    onLive: (v) => { begin(); st.updateClipLive(id, (c) => { let o = c; for (const k of path.slice(0, -1)) { if (o[k] == null) o[k] = {}; o = o[k]; } o[path[path.length - 1]] = v; }); },
    onCommit: () => st.endLive(),
  });
  // Animatable property slider with keyframe diamond
  const bindAnim = (prop, def) => {
    const animated = !!(clip.keyframes && clip.keyframes[prop] && clip.keyframes[prop].length);
    return {
      value: evaluate(kfAst(clip, prop), lt ?? 0), def,
      onBegin: begin,
      onLive: (v) => { begin(); st.setAnimProp(id, prop, v, true); },
      onCommit: () => st.endLive(),
      kf: { animated, on: lt !== null && !!kfAt(clip, prop, lt), toggle: () => st.toggleKeyframe(id, prop), disabled: lt === null },
    };
  };
  const set = (fn) => st.updateClip(id, fn);
  const visual = clip.type !== 'audio';
  const pictureClip = clip.type === 'video' || clip.type === 'image';
  const audible = clip.type === 'audio' || (clip.type === 'video' && media?.hasAudio);
  const times = keyframeTimes(clip);
  const jump = (t) => { st.setPlaying(false); st.setPlayhead(clip.start + t); };
  const prevKf = lt !== null ? [...times].reverse().find((t) => t < lt - 1e-3) : undefined;
  const nextKf = lt !== null ? times.find((t) => t > lt + 1e-3) : undefined;
  const kfNav = (
    <span className="kf-nav">
      <button title="Previous keyframe" disabled={prevKf === undefined} onClick={() => jump(prevKf)}>◀</button>
      <button title="Next keyframe" disabled={nextKf === undefined} onClick={() => jump(nextKf)}>▶</button>
    </span>
  );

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
          {lt === null && <span className="warn">Playhead outside clip: keyframing disabled</span>}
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
          <Section title="Transform" right={<>{kfNav}<IconButton icon="reset" title="Reset transform" onClick={() => set((c) => { c.transform = defaultTransform(); if (c.keyframes) { for (const k of ['x', 'y', 'scale', 'rotation', 'opacity']) delete c.keyframes[k]; } })} /></>}>
            <Slider label="Position X" min={-4000} max={4000} step={1} digits={0} unit="px" {...bindAnim('x', 0)} />
            <Slider label="Position Y" min={-4000} max={4000} step={1} digits={0} unit="px" {...bindAnim('y', 0)} />
            <Slider label="Scale" min={0.05} max={5} {...bindAnim('scale', 1)} />
            <Slider label="Rotation" min={-360} max={360} step={0.5} digits={1} unit="°" {...bindAnim('rotation', 0)} />
            <Slider label="Opacity" min={0} max={1} {...bindAnim('opacity', 1)} />
            <div className="row-btns">
              <button className="chip" onClick={() => set((c, p) => { const m = p.media.find((x) => x.id === c.mediaId); if (!m || !m.width) return; c.transform.scale = Math.max(p.width / m.width, p.height / m.height) / Math.min(p.width / m.width, p.height / m.height); c.transform.x = 0; c.transform.y = 0; })}>Fill frame</button>
              <button className="chip" onClick={() => set((c) => { c.transform.scale = 1; c.transform.x = 0; c.transform.y = 0; })}>Fit frame</button>
              <button className="chip" onClick={() => set((c) => { c.transform.x = 0; c.transform.y = 0; })}>Center</button>
            </div>
            <p className="hint">◆ adds a keyframe at the playhead; once a property has keyframes, changing it at another time adds a new one. Drag in the viewer to move, scroll to scale.</p>
          </Section>
        )}

        {times.length > 0 && (
          <Section title={`Keyframes (${times.length})`}>
            <div className="kf-list">
              {times.map((t) => {
                const props = Object.keys(clip.keyframes).filter((p) => clip.keyframes[p].some((k) => Math.abs(k.t - t) < 1 / 120));
                const first = clip.keyframes[props[0]].find((k) => Math.abs(k.t - t) < 1 / 120);
                const here = lt !== null && Math.abs(lt - t) < 1 / 60;
                return (
                  <div key={t} className={'kf-row ' + (here ? 'here' : '')}>
                    <button className="kf-time" onClick={() => jump(t)} title="Go to keyframe">◆ {fmtShort(t)}</button>
                    <span className="kf-props">{props.map((p) => KF_PROPS[p].label.replace('Position ', '')).join(', ')}</span>
                    <select value={first.ease || 'linear'} onChange={(e) => st.setKeyframeEase(id, t, e.target.value)} title="Interpolation to the next keyframe">{EASINGS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                    <button className="kf-del" title="Delete keyframe" onClick={() => st.deleteKeyframesAt(id, t)}>✕</button>
                  </div>
                );
              })}
            </div>
          </Section>
        )}

        {pictureClip && <ColorSection clip={clip} bind={bind} set={set} begin={begin} />}
        {pictureClip && <KeySection clip={clip} bind={bind} set={set} />}
        {pictureClip && <MaskSection clip={clip} bind={bind} set={set} />}

        {(clip.type === 'video' || clip.type === 'audio') && (
          <Section title="Speed">
            <Slider label="Speed" min={0.25} max={4} step={0.05} unit="×" value={clip.speed} def={1}
              onBegin={begin}
              onLive={(v) => { begin(); st.updateClipLive(id, (c, p) => { const m = p.media.find((x) => x.id === c.mediaId); const srcLen = c.duration * c.speed; c.speed = v; c.duration = Math.min(srcLen / v, maxClipDuration(c, m)); }); }}
              onCommit={() => st.endLive()} />
            <div className="row-btns">{[0.5, 1, 1.5, 2, 3].map((v) => <button key={v} className={'chip ' + (Math.abs(clip.speed - v) < 0.01 ? 'active' : '')} onClick={() => set((c, p) => { const m = p.media.find((x) => x.id === c.mediaId); const srcLen = c.duration * c.speed; c.speed = v; c.duration = Math.min(srcLen / v, maxClipDuration(c, m)); })}>{v}×</button>)}</div>
          </Section>
        )}

        {audible && (
          <Section title="Audio" right={kfNav}>
            <Slider label="Volume" min={0} max={3} {...bindAnim('volume', 1)} />
            <Slider label="Fade in" min={0} max={Math.max(0.1, clip.duration / 2)} unit="s" {...bind(['fadeIn'], 0)} />
            <Slider label="Fade out" min={0} max={Math.max(0.1, clip.duration / 2)} unit="s" {...bind(['fadeOut'], 0)} />
            <p className="hint">Track volume, pan, mute and solo are in the Mixer tab.</p>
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

function ColorSection({ clip, bind, set, begin }) {
  const [tab, setTab] = useState('basic');
  const media = useStore((s) => s.project.media.find((m) => m.id === clip.mediaId));
  const work = useStore((s) => s.project.colorSpace || 'sdr');
  const st = useStore.getState();
  const color = { ...defaultColor(), ...clip.color };
  const live = (key) => (v) => { begin(); st.updateClipLive(clip.id, (c) => { c.color = { ...defaultColor(), ...c.color, [key]: v }; }); };
  const commit = () => st.endLive();
  const pickLut = async () => {
    const file = await window.lumacut.openFileDialog('Load LUT', [{ name: '3D LUT (.cube)', extensions: ['cube'] }]);
    if (!file) return;
    try { await loadLut(file); set((c) => { c.color = { ...defaultColor(), ...c.color, lut: { path: file, name: file.split(/[\\/]/).pop(), intensity: 1 } }; }); }
    catch (e) { st.notify('Could not load LUT: ' + (e.message || e), 'error'); }
  };
  return (
    <Section title={'Color' + (isIdentityColor(clip.color) && !(clip.color?.blur > 0) ? '' : ' •')} right={<IconButton icon="reset" title="Reset all color" onClick={() => set((c) => { c.color = defaultColor(); })} />}>
      <div className="seg small tabs4">{[['basic', 'Basic'], ['wheels', 'Wheels'], ['curves', 'Curves'], ['lut', 'LUT']].map(([k, n]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{n}</button>)}</div>
      {clip.type === 'video' && <Field label="Input">
        <select value={color.input || 'auto'} onChange={(e) => set((c) => { c.color = { ...defaultColor(), ...c.color, input: e.target.value }; })} title="Color space of the source footage">
          <option value="auto">Auto · {media?.hdr === 'pq' ? 'HDR PQ' : media?.hdr === 'hlg' ? 'HDR HLG' : 'Rec.709 SDR'} (detected)</option>
          <option value="sdr">Rec.709 SDR</option><option value="pq">HDR · PQ (HDR10)</option><option value="hlg">HDR · HLG</option>
        </select></Field>}
      {clip.type === 'video' && ((color.input && color.input !== 'auto') ? color.input : media?.hdr || 'sdr') !== 'sdr' && work === 'sdr' &&
        <Slider label="Source peak" min={200} max={4000} step={50} digits={0} unit=" nits" value={color.sourcePeak || media?.hdrPeak || 1000} def={media?.hdrPeak || 1000}
          onBegin={begin} onLive={(v) => { begin(); useStore.getState().updateClipLive(clip.id, (c) => { c.color = { ...defaultColor(), ...c.color, sourcePeak: v }; }); }} onCommit={commit} />}
      {tab === 'basic' && <>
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
      </>}
      {tab === 'wheels' && <>
        <div className="wheels">
          <ColorWheel label="Lift" value={color.lift} onBegin={begin} onLive={live('lift')} onCommit={commit} />
          <ColorWheel label="Gamma" value={color.gamma} onBegin={begin} onLive={live('gamma')} onCommit={commit} />
          <ColorWheel label="Gain" value={color.gain} onBegin={begin} onLive={live('gain')} onCommit={commit} />
        </div>
        <p className="hint">Lift = shadows, Gamma = midtones, Gain = highlights. Drag a puck toward a color to tint that range; the slider below sets its level. Turn on Scopes in the viewer to grade by the numbers.</p>
      </>}
      {tab === 'curves' && <CurveEditor curves={color.curves || defaultCurves()} onBegin={begin} onLive={live('curves')} onCommit={commit} />}
      {tab === 'lut' && <>
        {color.lut ? <>
          <Field label="LUT"><span className="lut-name" title={color.lut.path}>{color.lut.name}</span><button className="chip" onClick={() => set((c) => { c.color = { ...c.color, lut: null }; })}>Remove</button></Field>
          {lutError(color.lut.path) && <p className="hint warn">{lutError(color.lut.path)}</p>}
          <Slider label="Intensity" min={0} max={1} {...bind(['color', 'lut', 'intensity'], 1)} />
        </> : <p className="hint">Apply a creative or camera LUT (.cube 3D LUT), e.g. a log-to-Rec.709 conversion or a film look.</p>}
        <button className="btn block" onClick={pickLut}><Icon name="open" /> {color.lut ? 'Replace' : 'Load'} .cube LUT…</button>
      </>}
    </Section>
  );
}

function KeySection({ clip, bind, set }) {
  const key = { ...defaultKey(), ...(clip.key || {}) };
  const st = useStore.getState();
  return (
    <Section title={'Chroma Key' + (key.enabled ? ' •' : '')} defaultOpen={key.enabled}>
      <Field label="Enable"><input type="checkbox" checked={key.enabled} onChange={(e) => set((c) => { c.key = { ...defaultKey(), ...(c.key || {}), enabled: e.target.checked }; })} />
        <button className="chip" onClick={() => set((c) => { c.key = { ...defaultKey(), ...(c.key || {}), enabled: true, color: '#00b140' }; })}>Green</button>
        <button className="chip" onClick={() => set((c) => { c.key = { ...defaultKey(), ...(c.key || {}), enabled: true, color: '#0047bb' }; })}>Blue</button></Field>
      <Field label="Key color"><input type="color" value={key.color} onChange={(e) => set((c) => { c.key = { ...defaultKey(), ...(c.key || {}), color: e.target.value }; })} />
        <button className="chip" title="Click the background in the viewer to sample it" onClick={() => { useStore.setState({ pickMode: { clipId: clip.id } }); st.notify('Click the screen color in the viewer'); }}>Eyedropper</button></Field>
      <Slider label="Similarity" min={0.01} max={0.5} step={0.005} digits={3} {...bind(['key', 'similarity'], 0.12)} />
      <Slider label="Smoothness" min={0} max={0.5} step={0.005} digits={3} {...bind(['key', 'blend'], 0.08)} />
      <Slider label="Spill" min={0} max={1} {...bind(['key', 'spill'], 0.6)} />
      <p className="hint">Put the green-screen clip on a track above the background. Raise Similarity until the screen disappears; use Smoothness for soft edges and Spill to remove green fringes.</p>
    </Section>
  );
}

function MaskSection({ clip, bind, set }) {
  const m = { ...defaultMask(), ...(clip.mask || {}) };
  const on = m.type !== 'none';
  return (
    <Section title={'Mask' + (on ? ' •' : '')} defaultOpen={on}>
      <Field label="Shape"><div className="seg">{[['none', 'None'], ['rect', 'Rectangle'], ['ellipse', 'Ellipse']].map(([k, n]) => <button key={k} className={m.type === k ? 'active' : ''} onClick={() => set((c) => { c.mask = { ...defaultMask(), ...(c.mask || {}), type: k }; })}>{n}</button>)}</div></Field>
      {on && <>
        <Slider label="Center X" min={0} max={1} {...bind(['mask', 'cx'], 0.5)} />
        <Slider label="Center Y" min={0} max={1} {...bind(['mask', 'cy'], 0.5)} />
        <Slider label="Width" min={0.01} max={1.5} {...bind(['mask', 'w'], 0.6)} />
        <Slider label="Height" min={0.01} max={1.5} {...bind(['mask', 'h'], 0.6)} />
        <Slider label="Rotation" min={-180} max={180} step={1} digits={0} unit="°" {...bind(['mask', 'rotation'], 0)} />
        <Slider label="Feather" min={0} max={0.5} step={0.005} digits={3} {...bind(['mask', 'feather'], 0.05)} />
        {m.type === 'rect' && <Slider label="Roundness" min={0} max={1} {...bind(['mask', 'roundness'], 0.1)} />}
        <Field label="Invert"><input type="checkbox" checked={m.invert} onChange={(e) => set((c) => { c.mask = { ...defaultMask(), ...(c.mask || {}), invert: e.target.checked }; })} /></Field>
      </>}
    </Section>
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
        {[['Space', 'Play / Pause'], ['S / Ctrl+B', 'Split at playhead'], ['Del', 'Delete'], ['Shift+Del', 'Ripple delete'], ['Ctrl+D', 'Duplicate'], ['Ctrl+C / V', 'Copy / Paste'], ['Ctrl+Z / Y', 'Undo / Redo'], ['← / →', 'Step frame (Shift: 1s)'], ['↑ / ↓', 'Previous / next edit'], [', / .', 'Nudge clip 1 frame (Shift: 10)'], ['[ / ]', 'Trim start / end to playhead'], ['Alt+drag edge', 'Ripple trim'], ['N', 'Toggle snapping'], ['Shift+Z', 'Zoom to fit'], ['Home / End', 'Start / End'], ['J / K / L', 'Back 5s / Pause / Fwd 5s'], ['V / B', 'Select / Blade tool'], ['+ / −', 'Zoom timeline'], ['Ctrl+S', 'Save'], ['Ctrl+E', 'Export'], ['Ctrl+I', 'Import']].map(([k, v]) => <div key={k} className="sc"><kbd>{k}</kbd><span>{v}</span></div>)}
      </div>
    </div>
  );
}
