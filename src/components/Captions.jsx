import React, { useEffect, useMemo, useState } from 'react';
import { useStore } from '../lib/store.js';
import { Field, Icon } from './ui.jsx';
import { runExportJob } from '../lib/exportRunner.js';
import { parseSrt, writeSrt } from '../lib/srt.js';
import { fmtShort, projectDuration } from '../lib/model.js';

const LANGS = [['auto', 'Auto-detect'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'], ['tr', 'Turkish'], ['ru', 'Russian'], ['uk', 'Ukrainian'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['id', 'Indonesian'], ['vi', 'Vietnamese'], ['sv', 'Swedish']];
export const CAPTION_STYLES = [
  { name: 'Classic', text: { size: 54, weight: 600, color: '#ffffff', bgEnabled: true, bgColor: '#000000', bgOpacity: 0.55, shadow: 0, strokeWidth: 0 }, transform: { y: 400 } },
  { name: 'Bold pop', text: { size: 72, weight: 900, color: '#ffffff', strokeWidth: 6, strokeColor: '#000000', bgEnabled: false, shadow: 0.6 }, transform: { y: 330 } },
  { name: 'Yellow', text: { size: 60, weight: 800, color: '#ffe13b', strokeWidth: 4, strokeColor: '#111111', bgEnabled: false, shadow: 0.4 }, transform: { y: 380 } },
  { name: 'Centered', text: { size: 80, weight: 800, color: '#ffffff', strokeWidth: 5, strokeColor: '#000000', bgEnabled: false, shadow: 0.5 }, transform: { y: 0 } },
];

export default function Captions() {
  const st = useStore.getState();
  const allClips = useStore((s) => s.project.clips);
  const captions = useMemo(() => allClips.filter((c) => c.caption).sort((a, b) => a.start - b.start), [allClips]);
  const selection = useStore((s) => s.selection);
  const [info, setInfo] = useState(null);
  const [model, setModel] = useState('base');
  const [lang, setLang] = useState('auto');
  const [translate, setTranslate] = useState(false);
  const [maxLen, setMaxLen] = useState(42);
  const [scope, setScope] = useState('all');
  const [style, setStyle] = useState(0);
  const [busy, setBusy] = useState(null); // {phase, progress}
  const refresh = () => window.lumacut.captionsInfo().then(setInfo).catch(() => setInfo({ available: false, models: [] }));
  useEffect(() => { refresh(); return window.lumacut.onCaptionsProgress((p) => setBusy((b) => (b ? { ...b, ...p } : b))); }, []);
  const m = info?.models.find((x) => x.name === model);

  const download = async () => {
    setBusy({ phase: 'download', progress: 0 });
    try { await window.lumacut.downloadModel(model); await refresh(); st.notify('Model downloaded'); }
    catch (e) { st.notify('Download failed: ' + clean(e) + ' — you can also import a model file.', 'error'); }
    finally { setBusy(null); }
  };
  const generate = async () => {
    const p = useStore.getState().project;
    let start = 0, end = projectDuration(p);
    if (scope === 'selection') {
      const sel = p.clips.filter((c) => selection.includes(c.id));
      if (!sel.length) { st.notify('Select the clip(s) to caption first'); return; }
      start = Math.min(...sel.map((c) => c.start)); end = Math.max(...sel.map((c) => c.start + c.duration));
    }
    if (end - start <= 0.1) { st.notify('Nothing to transcribe: the timeline has no audio'); return; }
    setBusy({ phase: 'mix', progress: 0 });
    try {
      const { dir } = await window.lumacut.writeTemp([]);
      const wav = dir + (dir.includes('\\') ? '\\' : '/') + 'speech.wav';
      const res = await runExportJob(p, { format: 'wav16k', output: wav, rangeStart: start, rangeEnd: end });
      if (!res.ok) throw new Error('Could not mix down the audio');
      setBusy({ phase: 'transcribe', progress: 0 });
      const out = await window.lumacut.transcribe({ wav, model, language: lang, translate, maxLen });
      if (!out) return;
      const segs = parseSrt(out.srt);
      if (!segs.length) { st.notify('No speech was detected'); return; }
      st.addCaptions(segs, CAPTION_STYLES[style], start);
      st.notify(`Added ${segs.length} captions`);
    } catch (e) { st.notify(clean(e), 'error'); }
    finally { setBusy(null); }
  };
  const importSrt = async () => {
    const f = await window.lumacut.openFileDialog('Import subtitles', [{ name: 'SubRip subtitles', extensions: ['srt'] }]);
    if (!f) return;
    const segs = parseSrt(await window.lumacut.readText(f));
    if (!segs.length) { st.notify('No subtitles found in file', 'error'); return; }
    st.addCaptions(segs, CAPTION_STYLES[style], 0); st.notify(`Imported ${segs.length} captions`);
  };
  const exportSrt = async () => {
    const f = await window.lumacut.saveText(`${useStore.getState().project.name}.srt`, writeSrt(captions.map((c) => ({ start: c.start, end: c.start + c.duration, text: c.text.content }))), [{ name: 'SubRip subtitles', extensions: ['srt'] }]);
    if (f) st.notify('Subtitles saved');
  };

  return (
    <div className="captions">
      <div className="cap-box">
        <div className="subhead">Auto captions (speech-to-text)</div>
        {info && !info.available && <p className="hint warn">The speech engine isn't included in this build (Windows builds include it).</p>}
        <Field label="Model"><select value={model} onChange={(e) => setModel(e.target.value)} disabled={!!busy}>{(info?.models || []).map((x) => <option key={x.name} value={x.name}>{x.downloaded ? '✓ ' : ''}{x.label}</option>)}</select></Field>
        {m && !m.downloaded && <div className="row-btns"><button className="btn block" onClick={download} disabled={!!busy}><Icon name="import" /> Download model</button><button className="chip" onClick={async () => { const n = await window.lumacut.importModel(); if (n) { await refresh(); setModel(n); } }}>Import file…</button></div>}
        <Field label="Language"><select value={lang} onChange={(e) => setLang(e.target.value)}>{LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Options"><label className="inline"><input type="checkbox" checked={translate} onChange={(e) => setTranslate(e.target.checked)} /> Translate to English</label></Field>
        <div className="slider-inline"><label>Max chars</label><input type="range" min="16" max="80" step="1" value={maxLen} onChange={(e) => setMaxLen(+e.target.value)} /><span>{maxLen}</span></div>
        <Field label="Source"><div className="seg"><button className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>Timeline</button><button className={scope === 'selection' ? 'active' : ''} onClick={() => setScope('selection')}>Selected clips</button></div></Field>
        <Field label="Style"><select value={style} onChange={(e) => setStyle(+e.target.value)}>{CAPTION_STYLES.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}</select>
          {captions.length > 0 && <button className="chip" onClick={() => st.styleCaptions(CAPTION_STYLES[style])}>Apply to all</button>}</Field>
        <button className="btn primary block" onClick={generate} disabled={!!busy || !info?.available || !m?.downloaded}><Icon name="text" /> Generate captions</button>
        {busy && <div className="cap-progress">
          <div className="progress"><div style={{ width: ((busy.progress || 0) * 100).toFixed(0) + '%' }} /></div>
          <span>{busy.phase === 'download' ? `Downloading model… ${Math.round((busy.progress || 0) * 100)}%` : busy.phase === 'mix' ? 'Preparing audio…' : `Transcribing… ${Math.round((busy.progress || 0) * 100)}%`}</span>
          {busy.phase === 'transcribe' && <button className="chip" onClick={() => window.lumacut.cancelTranscribe()}>Cancel</button>}
        </div>}
        <div className="row-btns"><button className="chip" onClick={importSrt}>Import .srt</button><button className="chip" onClick={exportSrt} disabled={!captions.length}>Export .srt</button>
          {captions.length > 0 && <button className="chip" onClick={() => { if (confirm('Delete all captions?')) { st.select(captions.map((c) => c.id)); st.deleteSelection(); } }}>Delete all</button>}</div>
      </div>
      {captions.length > 0 && <div className="cap-list">
        <div className="subhead">{captions.length} captions</div>
        {captions.map((c) => (
          <div key={c.id} className={'cap-item ' + (selection.includes(c.id) ? 'sel' : '')}>
            <button className="cap-time" onClick={() => { st.setPlaying(false); st.setPlayhead(c.start + 0.01); st.select([c.id]); }}>{fmtShort(c.start)}</button>
            <textarea rows={Math.min(3, c.text.content.split('\n').length)} value={c.text.content} onChange={(e) => st.updateClip(c.id, (x) => { x.text.content = e.target.value; x.name = 'Caption: ' + e.target.value.slice(0, 30); })} />
          </div>
        ))}
      </div>}
    </div>
  );
}
const clean = (e) => String(e && e.message ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
