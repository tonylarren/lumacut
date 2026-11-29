import React from 'react';
import { useStore } from '../lib/store.js';
import { IconButton, Icon } from './ui.jsx';
import { confirmDiscard, openProjectFlow, importFlow } from '../lib/actions.js';
import { useUpdateState } from './AppSettings.jsx';

export default function TopBar() {
  const s = useStore();
  const u = useUpdateState();
  const updateReady = u && ['available', 'downloading', 'ready'].includes(u.status);
  return (
    <header className="topbar">
      <div className="brand"><span className="logo"><Icon name="film" size={18} /></span>LumaCut</div>
      <div className="tb-group">
        <IconButton icon="new" title="New project (Ctrl+N)" onClick={async () => { if (await confirmDiscard()) s.newProject(); }} />
        <IconButton icon="open" title="Open project (Ctrl+O)" onClick={openProjectFlow} />
        <IconButton icon="save" title="Save project (Ctrl+S)" onClick={() => s.saveProject(false)} />
        <span className="sep" />
        <IconButton icon="import" title="Import media (Ctrl+I)" label="Import" onClick={importFlow} />
        <span className="sep" />
        <IconButton icon="undo" title="Undo (Ctrl+Z)" onClick={s.undo} disabled={!s.past.length} />
        <IconButton icon="redo" title="Redo (Ctrl+Y)" onClick={s.redo} disabled={!s.future.length} />
      </div>
      <div className="title">
        <input className="proj-name" value={s.project.name} onChange={(e) => s.setProjectSettings({ name: e.target.value })} aria-label="Project name" />
        {s.dirty && <span className="dirty" title="Unsaved changes">●</span>}
        <span className="proj-meta">{s.project.width}×{s.project.height} · {s.project.fps} fps</span>
        {(s.project.colorSpace || 'sdr') !== 'sdr' && <span className="hdr-chip" title="HDR timeline">{s.project.colorSpace === 'pq' ? 'HDR10' : 'HLG'}</span>}
      </div>
      <div className="tb-group right">
        {s.importing > 0 && <span className="busy">Importing {s.importing}…</span>}
        <IconButton icon="gear" label="Project" title="Project settings (resolution, frame rate, color space)" onClick={() => s.setDialog('settings')} />
        <span className="badge-wrap">
          <IconButton icon="update" title={updateReady ? `Update ${u.version} available` : 'App settings & updates'} onClick={() => s.setDialog('app')} />
          {updateReady && <span className="dot-badge" />}
        </span>
        <button className="btn primary" onClick={() => s.setDialog('export')}><Icon name="export" /> Export</button>
      </div>
    </header>
  );
}
