import React, { useEffect, useState } from 'react';
import { useStore } from '../lib/store.js';
import { Modal, Field, Icon } from './ui.jsx';
import { EXPORT_FORMATS, ENCODERS } from '../lib/exportGraph.js';
import { runExportJob } from '../lib/exportRunner.js';
import { RESOLUTIONS, FRAME_RATES, projectDuration, fmtTime } from '../lib/model.js';
import { COLOR_SPACES } from '../lib/hdr.js';
import { SHORTCUTS, prettyKey } from '../lib/shortcuts.js';


export function ExportDialog() {
  const project = useStore((s) => s.project);
  const close = () => useStore.getState().setDialog(null);
  const duration = projectDuration(project);
  const hdrProject = (project.colorSpace || 'sdr') !== 'sdr';
  const hasMarks = project.markIn != null || project.markOut != null;
  const markA = project.markIn ?? 0, markB = project.markOut ?? duration;
  const [opts, setOpts] = useState({ format: hdrProject ? 'mp4-hdr' : 'mp4', quality: 'high', encoder: 'cpu', scale: 1, range: hasMarks ? 'custom' : 'all', rangeStart: hasMarks ? markA : 0, rangeEnd: hasMarks ? markB : duration });
  const [state, setState] = useState({ phase: 'idle', progress: 0, output: null, error: null });
  const fmt = EXPORT_FORMATS.find((f) => f.id === opts.format);
  const set = (k, v) => setOpts((o) => ({ ...o, [k]: v }));
  useEffect(() => window.lumacut.onExportProgress((p) => setState((s) => ({ ...s, progress: p }))), []);
  const outW = Math.round(project.width * opts.scale / 2) * 2, outH = Math.round(project.height * opts.scale / 2) * 2;

  const start = async () => {
    if (duration <= 0) { useStore.getState().notify('The timeline is empty', 'error'); return; }
    const output = await window.lumacut.chooseExportFile(`${project.name || 'export'}.${fmt.ext}`, fmt.ext);
    if (!output) return;
    setState({ phase: 'running', progress: 0, output, error: null });
    try {
      const res = await runExportJob(project, {
        format: opts.format, quality: opts.quality, encoder: opts.encoder, width: outW, height: outH,
        rangeStart: opts.range === 'custom' ? opts.rangeStart : 0, rangeEnd: opts.range === 'custom' ? opts.rangeEnd : 0, output,
      });
      if (res.ok) setState((s) => ({ ...s, phase: 'done', progress: 1 }));
      else if (res.cancelled) setState((s) => ({ ...s, phase: 'idle' }));
      else setState((s) => ({ ...s, phase: 'error', error: res.log }));
    } catch (e) { setState((s) => ({ ...s, phase: 'error', error: String(e.message || e) })); }
  };

  const running = state.phase === 'running';
  return (
    <Modal title="Export" onClose={() => !running && close()} width={560}
      footer={<>
        {state.phase === 'done' && <button className="btn" onClick={() => window.lumacut.showItem(state.output)}>Show in folder</button>}
        <div className="spacer" />
        {running ? <button className="btn danger" onClick={() => window.lumacut.cancelExport()}>Cancel</button>
          : <><button className="btn" onClick={close}>Close</button><button className="btn primary" onClick={start}><Icon name="export" /> {state.phase === 'done' ? 'Export again' : 'Export'}</button></>}
      </>}>
      <div className={'form ' + (running ? 'disabled' : '')}>
        <Field label="Format"><select value={opts.format} onChange={(e) => set('format', e.target.value)}>{EXPORT_FORMATS.filter((f) => !f.hidden && (!f.hdr || hdrProject)).map((f) => <option key={f.id} value={f.id}>{f.name}{hdrProject && !f.hdr && f.video ? ' — SDR, tone-mapped' : ''}{f.hdr ? (project.colorSpace === 'pq' ? ' (HDR10)' : ' (HLG)') : ''}</option>)}</select></Field>
        {fmt.video && <Field label="Resolution"><select value={opts.scale} onChange={(e) => set('scale', +e.target.value)}>
          {[2, 1.5, 1, 2 / 3, 0.5, 1 / 3].map((s) => <option key={s} value={s}>{Math.round(project.width * s / 2) * 2} × {Math.round(project.height * s / 2) * 2}{s === 1 ? ' (project)' : ''}</option>)}
        </select></Field>}
        <Field label="Quality"><div className="seg">{['high', 'medium', 'low'].map((q) => <button key={q} className={opts.quality === q ? 'active' : ''} onClick={() => set('quality', q)}>{q}</button>)}</div></Field>
        {fmt.video && ['mp4', 'mp4-hevc', 'mov'].includes(fmt.id) && <Field label="Encoder"><select value={opts.encoder} onChange={(e) => set('encoder', e.target.value)}>{ENCODERS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
        <Field label="Range"><div className="seg"><button className={opts.range === 'all' ? 'active' : ''} onClick={() => set('range', 'all')}>Whole timeline</button>{hasMarks && <button className={opts.range === 'custom' && opts.rangeStart === markA && opts.rangeEnd === markB ? 'active' : ''} onClick={() => setOpts((o) => ({ ...o, range: 'custom', rangeStart: markA, rangeEnd: markB }))}>In / Out</button>}<button className={opts.range === 'custom' && !(hasMarks && opts.rangeStart === markA && opts.rangeEnd === markB) ? 'active' : ''} onClick={() => setOpts((o) => ({ ...o, range: 'custom', rangeEnd: o.rangeEnd || duration }))}>Custom</button></div></Field>
        {opts.range === 'custom' && <Field label="In / Out (s)"><input type="number" min="0" step="0.1" value={opts.rangeStart} onChange={(e) => set('rangeStart', +e.target.value)} /><input type="number" min="0" step="0.1" value={opts.rangeEnd} onChange={(e) => set('rangeEnd', +e.target.value)} /><button className="chip" onClick={() => set('rangeStart', useStore.getState().playhead)}>In = playhead</button></Field>}
        {fmt.hdr && <p className="hint">10-bit BT.2020 {project.colorSpace === 'pq' ? 'PQ with HDR10 metadata (mastering display ' + (project.hdrPeak || 1000) + ' nits, MaxCLL/MaxFALL)' : 'HLG'} · encoded on the CPU (x265 / libvpx).</p>}
        <p className="hint">Duration {fmtTime(opts.range === 'custom' ? Math.max(0, opts.rangeEnd - opts.rangeStart) : duration, project.fps)} · {project.fps} fps{opts.encoder !== 'cpu' ? ' · GPU encoders require a supported graphics card and driver' : ''}</p>
      </div>
      {state.phase !== 'idle' && (
        <div className="export-status">
          <div className="progress"><div style={{ width: (state.progress * 100).toFixed(1) + '%' }} /></div>
          <div className="export-msg">
            {running && <>Rendering… {(state.progress * 100).toFixed(0)}%</>}
            {state.phase === 'done' && <>✓ Exported to <b>{state.output}</b></>}
            {state.phase === 'error' && <>Export failed. <details><summary>FFmpeg log</summary><pre>{state.error}</pre></details></>}
          </div>
        </div>
      )}
    </Modal>
  );
}

export function SettingsDialog() {
  const project = useStore((s) => s.project);
  const close = () => useStore.getState().setDialog(null);
  const [v, setV] = useState({ width: project.width, height: project.height, fps: project.fps, background: project.background, colorSpace: project.colorSpace || 'sdr', hdrPeak: project.hdrPeak || 1000 });
  const preset = RESOLUTIONS.find((r) => r.w === v.width && r.h === v.height);
  const apply = () => { useStore.getState().setProjectSettings({ width: Math.max(16, Math.round(v.width / 2) * 2), height: Math.max(16, Math.round(v.height / 2) * 2), fps: v.fps, background: v.background, colorSpace: v.colorSpace, hdrPeak: v.hdrPeak }); close(); };
  return (
    <Modal title="Project settings" onClose={close} footer={<><div className="spacer" /><button className="btn" onClick={close}>Cancel</button><button className="btn primary" onClick={apply}>Apply</button></>}>
      <div className="form">
        <Field label="Format"><select value={preset ? preset.label : 'custom'} onChange={(e) => { const r = RESOLUTIONS.find((x) => x.label === e.target.value); if (r) setV({ ...v, width: r.w, height: r.h }); }}>
          {RESOLUTIONS.map((r) => <option key={r.label}>{r.label}</option>)}<option value="custom">Custom…</option></select></Field>
        <Field label="Size"><input type="number" value={v.width} onChange={(e) => setV({ ...v, width: +e.target.value })} /> × <input type="number" value={v.height} onChange={(e) => setV({ ...v, height: +e.target.value })} /></Field>
        <Field label="Frame rate"><select value={v.fps} onChange={(e) => setV({ ...v, fps: +e.target.value })}>{FRAME_RATES.map((f) => <option key={f} value={f}>{f} fps</option>)}</select></Field>
        <Field label="Background"><input type="color" value={v.background} onChange={(e) => setV({ ...v, background: e.target.value })} /></Field>
        <Field label="Color space"><select value={v.colorSpace} onChange={(e) => setV({ ...v, colorSpace: e.target.value })}>{COLOR_SPACES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        {v.colorSpace !== 'sdr' && <Field label="HDR peak"><select value={v.hdrPeak} onChange={(e) => setV({ ...v, hdrPeak: +e.target.value })}>{[600, 1000, 2000, 4000].map((n) => <option key={n} value={n}>{n} nits (mastering display)</option>)}</select></Field>}
        <p className="hint">{v.colorSpace === 'sdr' ? 'SDR timeline: HDR footage (iPhone, Sony, Canon, DJI…) is tone mapped automatically.' : 'HDR timeline: BT.2020 at 10 bits. SDR clips, images and titles are placed at the 203-nit reference white (ITU-R BT.2408). Export as HDR (HEVC/VP9 10-bit) or as tone-mapped SDR.'}</p>
        <p className="hint">Clip positions are in project pixels; changing the aspect ratio keeps media fitted to the new frame.</p>
      </div>
    </Modal>
  );
}

export function ShortcutsDialog() {
  const close = () => useStore.getState().setDialog(null);
  const [q, setQ] = useState('');
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  const match = (s) => !q || (s.label + ' ' + s.keys.join(' ')).toLowerCase().includes(q.toLowerCase());
  return (
    <Modal title="Keyboard shortcuts" onClose={close} width={760} footer={<><span className="hint">Tip: shortcuts work on QWERTY and AZERTY keyboards; punctuation keys also have letter / arrow alternatives.</span><div className="spacer" /><button className="btn" onClick={close}>Close</button></>}>
      <input className="sc-search" autoFocus placeholder="Search shortcuts…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="sc-grid">
        {groups.map((g) => {
          const items = SHORTCUTS.filter((s) => s.group === g && match(s));
          if (!items.length) return null;
          return (
            <div key={g} className="sc-group">
              <div className="subhead">{g}</div>
              {items.map((s) => (
                <div key={s.label} className="sc-row">
                  <span className="sc-label">{s.label}</span>
                  <span className="sc-keys">{s.keys.map((k, i) => <React.Fragment key={k}>{i > 0 && <i>or</i>}<kbd>{prettyKey(k)}</kbd></React.Fragment>)}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
