import React, { useState } from 'react';
import { useStore, mediaUrl } from '../lib/store.js';
import { Icon, IconButton } from './ui.jsx';
import { fmtShort } from '../lib/model.js';
import { FILTER_PRESETS, svgFilter } from '../lib/color.js';
import { TEXT_PRESETS } from '../lib/text.js';
import { TRANSITIONS } from '../lib/animation.js';
import { defaultColor } from '../lib/model.js';
import { importFlow } from '../lib/actions.js';
import Captions from './Captions.jsx';
import Mixer from './Mixer.jsx';
import BeatPanel from './BeatPanel.jsx';
import { binDrag } from './Timeline.jsx';

const TABS = [
  { id: 'media', icon: 'film', label: 'Media' },
  { id: 'text', icon: 'text', label: 'Text' },
  { id: 'filters', icon: 'wand', label: 'Filters' },
  { id: 'transitions', icon: 'transition', label: 'Transitions' },
  { id: 'beats', icon: 'beat', label: 'Beats' },
  { id: 'captions', icon: 'captions', label: 'Captions' },
  { id: 'mixer', icon: 'mixer', label: 'Mixer' },
];

export default function MediaPanel() {
  const tab = useStore((s) => s.leftTab);
  const setTab = useStore((s) => s.setLeftTab);
  return (
    <aside className="panel left">
      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={'tab ' + (tab === t.id ? 'active' : '')} onClick={() => setTab(t.id)}>
            <Icon name={t.icon} size={18} /><span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="panel-body">
        {tab === 'media' && <MediaBin />}
        {tab === 'text' && <TextTab />}
        {tab === 'filters' && <FiltersTab />}
        {tab === 'transitions' && <TransitionsTab />}
        {tab === 'beats' && <BeatPanel />}
        {tab === 'captions' && <Captions />}
        {tab === 'mixer' && <Mixer />}
      </div>
    </aside>
  );
}

function MediaBin() {
  const media = useStore((s) => s.project.media);
  const proxy = useStore((s) => s.proxy);
  const s = useStore.getState();
  const [filter, setFilter] = useState('all');
  const [over, setOver] = useState(false);
  const [picked, setPicked] = useState([]);
  const list = media.filter((m) => filter === 'all' || m.kind === filter);
  const anchor = React.useRef(null);
  const pick = (e, m) => {
    if (e.ctrlKey || e.metaKey) { setPicked((p) => (p.includes(m.id) ? p.filter((x) => x !== m.id) : [...p, m.id])); anchor.current = m.id; return; }
    if (e.shiftKey && anchor.current) {
      const a = list.findIndex((x) => x.id === anchor.current), b = list.findIndex((x) => x.id === m.id);
      setPicked(list.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id)); return;
    }
    setPicked([m.id]); anchor.current = m.id;
  };
  const onDrop = (e) => {
    e.preventDefault(); e.stopPropagation(); setOver(false);
    const files = Array.from(e.dataTransfer.files || []).map((f) => window.lumacut.pathForFile(f)).filter(Boolean);
    if (files.length) s.importFiles(files);
  };
  return (
    <div className={'bin ' + (over ? 'drop-over' : '')} onDragOver={(e) => { if (e.dataTransfer.types.includes('Files') && !binDrag.ids) { e.preventDefault(); e.stopPropagation(); setOver(true); } }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      <div className="bin-head">
        <button className="btn primary block" onClick={importFlow}><Icon name="import" /> Import media</button>
        <div className="chips">
          {['all', 'video', 'audio', 'image'].map((k) => <button key={k} className={'chip ' + (filter === k ? 'active' : '')} onClick={() => setFilter(k)}>{k}</button>)}
        </div>
      </div>
      {list.length === 0 ? (
        <div className="empty">
          <Icon name="import" size={36} />
          <p>Drop video, audio or image files here</p>
          <small>MP4, MOV, MKV, WebM, AVI, MXF, MP3, WAV, PNG, JPG…</small>
        </div>
      ) : (
        <div className="media-grid">
          {list.map((m) => (
            <div key={m.id} className={'media-item ' + (picked.includes(m.id) ? 'picked' : '')} draggable title={m.path + '\n\nDrag to the timeline · double-click to append · Ctrl/Shift-click to select several'}
              onClick={(e) => pick(e, m)}
              onDragStart={(e) => {
                const ids = picked.includes(m.id) ? list.filter((x) => picked.includes(x.id)).map((x) => x.id) : [m.id];
                if (!picked.includes(m.id)) setPicked([m.id]);
                binDrag.ids = ids;
                e.dataTransfer.setData('application/x-lumacut-media', ids.join(','));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onDragEnd={() => { binDrag.ids = null; }}
              onDoubleClick={() => s.addMediaToTimeline(m.id)}>
              <div className="thumb" style={m.thumb ? { backgroundImage: `url("${mediaUrl(m.thumb)}")` } : null}>
                {!m.thumb && <Icon name={m.kind === 'audio' ? 'music' : 'image'} size={28} />}
                {m.kind !== 'image' && <span className="dur">{fmtShort(m.duration)}</span>}
                <span className={'kind ' + m.kind}>{m.kind}</span>
                {m.hdr && <span className="hdr-tag" title={`${m.hdr === 'pq' ? 'HDR10 / PQ' : 'HLG'} · ${m.hdrPeak || 1000} nits peak${m.proxyPath ? '' : ' · optimizing for preview…'}`}>{m.hdr === 'pq' ? 'HDR' : 'HLG'}</span>}
                {proxy[m.id] !== undefined && <div className="proxy-bar" title="Generating optimized media"><div style={{ width: (proxy[m.id] * 100).toFixed(0) + '%' }} /></div>}
                <button className="add" title="Add to timeline" onClick={(e) => { e.stopPropagation(); s.addMediaToTimeline(m.id); }}><Icon name="plus" size={14} /></button>
                <button className="del" title="Remove from project" onClick={(e) => { e.stopPropagation(); if (confirm(`Remove "${m.name}" and its clips from the project?`)) s.removeMedia(m.id); }}><Icon name="trash" size={13} /></button>
              </div>
              <div className="mname">{m.name}</div>
              <div className="mmeta">{m.kind === 'audio' ? (m.audioCodec || '') : `${m.width}×${m.height}${m.kind === 'video' ? ' · ' + Math.round(m.fps) + 'fps' : ''}${m.bitDepth > 8 ? ' · ' + m.bitDepth + '-bit' : ''}`}{m.proxyPath ? ' · proxy' : ''}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TextTab() {
  const addText = useStore((s) => s.addText);
  return (
    <div className="preset-grid">
      <p className="hint">Click to add at the playhead.</p>
      {TEXT_PRESETS.map((p) => (
        <button key={p.name} className="preset text-preset" onClick={() => addText(p)}>
          <span style={{ fontWeight: p.text.weight, color: p.text.color, fontStyle: p.text.italic ? 'italic' : 'normal', fontFamily: p.text.font, WebkitTextStroke: p.text.strokeWidth ? `1px ${p.text.strokeColor}` : undefined, background: p.text.bgEnabled ? p.text.bgColor : 'transparent', padding: '2px 6px', borderRadius: 4 }}>{p.text.content.split('\n')[0]}</span>
          <small>{p.name}</small>
        </button>
      ))}
    </div>
  );
}

function FiltersTab() {
  const applyToSelection = useStore((s) => s.applyToSelection);
  return (
    <div className="preset-grid filters">
      <p className="hint">Select clip(s), then click a look. Fine-tune in Inspector → Color.</p>
      <svg width="0" height="0" style={{ position: 'absolute' }}><defs dangerouslySetInnerHTML={{ __html: FILTER_PRESETS.map((p, i) => svgFilter('fp' + i, { ...defaultColor(), ...p.color })).join('') }} /></svg>
      {FILTER_PRESETS.map((p, i) => (
        <button key={p.name} className="preset filter-preset" onClick={() => applyToSelection((c) => { if (c.type !== 'audio' && c.type !== 'text') c.color = { ...defaultColor(), ...p.color }; })}>
          <div className="swatch" style={{ filter: `url(#fp${i})${p.color.blur ? ` blur(${p.color.blur / 2}px)` : ''}` }} />
          <small>{p.name}</small>
        </button>
      ))}
    </div>
  );
}

function TransitionsTab() {
  const applyToSelection = useStore((s) => s.applyToSelection);
  const [dur, setDur] = useState(0.6);
  const apply = (type, where) => applyToSelection((c) => {
    if (c.type === 'audio') { if (where !== 'out') c.fadeIn = dur; if (where !== 'in') c.fadeOut = dur; return; }
    const d = Math.min(dur, c.duration / (where === 'both' ? 2 : 1));
    if (where !== 'out') c.transitionIn = { type, duration: d };
    if (where !== 'in') c.transitionOut = { type, duration: d };
  });
  return (
    <div className="preset-grid">
      <p className="hint">Select clip(s), then apply. For a cross-dissolve, overlap two clips on different tracks and fade the top one.</p>
      <div className="slider-inline"><label>Duration</label><input type="range" min="0.1" max="3" step="0.1" value={dur} onChange={(e) => setDur(+e.target.value)} /><span>{dur.toFixed(1)}s</span></div>
      {TRANSITIONS.map((t) => (
        <div key={t.type} className="preset transition-preset">
          <div className={'tr-anim ' + t.type}><div /></div>
          <div className="tr-info"><span>{t.name}</span>
            <div className="tr-btns">
              <button className="chip" onClick={() => apply(t.type, 'in')}>In</button>
              <button className="chip" onClick={() => apply(t.type, 'out')}>Out</button>
              <button className="chip" onClick={() => apply(t.type, 'both')}>Both</button>
            </div>
          </div>
        </div>
      ))}
      <button className="btn block" onClick={() => applyToSelection((c) => { c.transitionIn = null; c.transitionOut = null; })}>Remove transitions</button>
    </div>
  );
}
