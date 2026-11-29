import React, { useEffect, useState } from 'react';
import { useStore } from './lib/store.js';
import TopBar from './components/TopBar.jsx';
import MediaPanel from './components/MediaPanel.jsx';
import Viewer from './components/Viewer.jsx';
import Inspector from './components/Inspector.jsx';
import Timeline from './components/Timeline.jsx';
import { ExportDialog, SettingsDialog } from './components/Dialogs.jsx';
import { openProjectFlow, importFlow, confirmDiscard } from './lib/actions.js';
import { projectDuration } from './lib/model.js';

export default function App() {
  const dialog = useStore((s) => s.dialog);
  const toast = useStore((s) => s.toast);
  const [restore, setRestore] = useState(null);
  const [tlHeight, setTlHeight] = useState(() => { try { return +localStorage.getItem('tlHeight') || 300; } catch { return 300; } });

  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' && !['range', 'checkbox', 'color'].includes(e.target.type) || tag === 'textarea' || tag === 'select') return;
      const st = useStore.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const fps = st.project.fps;
      const handled = () => e.preventDefault();
      if (ctrl && k === 'z' && !e.shiftKey) { handled(); st.undo(); }
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { handled(); st.redo(); }
      else if (ctrl && k === 's') { handled(); st.saveProject(e.shiftKey); }
      else if (ctrl && k === 'o') { handled(); openProjectFlow(); }
      else if (ctrl && k === 'n') { handled(); confirmDiscard().then((ok) => ok && st.newProject()); }
      else if (ctrl && k === 'i') { handled(); importFlow(); }
      else if (ctrl && k === 'e') { handled(); st.setDialog('export'); }
      else if (ctrl && k === 'd') { handled(); st.duplicateSelection(); }
      else if (ctrl && k === 'c') { handled(); st.copySelection(); }
      else if (ctrl && k === 'v') { handled(); st.paste(); }
      else if (ctrl && k === 'b') { handled(); st.splitAt(st.playhead); }
      else if (ctrl && k === 'a') { handled(); st.select(st.project.clips.map((c) => c.id)); }
      else if (ctrl) return;
      else if (k === ' ') { handled(); st.setPlaying(!st.playing); }
      else if (k === 's') { handled(); st.splitAt(st.playhead); }
      else if (k === 'delete' || k === 'backspace') { handled(); st.deleteSelection(e.shiftKey); }
      else if (k === 'arrowleft') { handled(); st.setPlaying(false); st.setPlayhead(st.playhead - (e.shiftKey ? 1 : 1 / fps)); }
      else if (k === 'arrowright') { handled(); st.setPlaying(false); st.setPlayhead(st.playhead + (e.shiftKey ? 1 : 1 / fps)); }
      else if (k === 'home') { handled(); st.setPlayhead(0); }
      else if (k === 'end') { handled(); st.setPlayhead(projectDuration(st.project)); }
      else if (k === 'j') { st.setPlayhead(st.playhead - 5); }
      else if (k === 'k') { st.setPlaying(false); }
      else if (k === 'l') { st.setPlaying(true); }
      else if (k === 'v') { st.setTool('select'); }
      else if (k === 'b') { st.setTool('blade'); }
      else if (k === '=' || k === '+') { st.setZoom(st.zoom * 1.3); }
      else if (k === '-') { st.setZoom(st.zoom / 1.3); }
      else if (k === 'escape') { st.select([]); st.setDialog(null); }
    };
    window.addEventListener('keydown', onKey);
    // Close guard
    window.lumacut.onBeforeClose(async () => {
      const st = useStore.getState();
      if (!st.dirty || confirm('You have unsaved changes. Quit anyway?')) window.lumacut.confirmClose();
    });
    window.lumacut.onOpenFile(async (f) => {
      if (!(await confirmDiscard())) return;
      try { useStore.getState().loadProject(f.json, f.path); } catch (e) { useStore.getState().notify('Could not open project: ' + e.message, 'error'); }
    });
    // Autosave every 60s
    const iv = setInterval(() => { const st = useStore.getState(); if (st.dirty && st.project.clips.length) window.lumacut.autosave(JSON.stringify(st.project)); }, 60000);
    window.lumacut.loadAutosave().then((json) => { try { const p = JSON.parse(json); if (p && p.clips && p.clips.length) setRestore(json); } catch {} });
    // Prevent the window from navigating when files are dropped outside the bin
    const stop = (e) => { e.preventDefault(); };
    const dropAnywhere = (e) => { e.preventDefault(); const files = Array.from(e.dataTransfer?.files || []).map((f) => window.lumacut.pathForFile(f)).filter(Boolean); if (files.length) useStore.getState().importFiles(files); };
    window.addEventListener('dragover', stop); window.addEventListener('drop', dropAnywhere);
    return () => { window.removeEventListener('keydown', onKey); clearInterval(iv); window.removeEventListener('dragover', stop); window.removeEventListener('drop', dropAnywhere); };
  }, []);

  const startResize = (e) => {
    const y0 = e.clientY, h0 = tlHeight;
    const move = (ev) => setTlHeight(Math.max(160, Math.min(window.innerHeight - 300, h0 - (ev.clientY - y0))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); try { localStorage.setItem('tlHeight', String(tlHeight)); } catch {} };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  return (
    <div className="app" style={{ '--tl-h': tlHeight + 'px' }}>
      <TopBar />
      <div className="workspace">
        <MediaPanel />
        <Viewer />
        <Inspector />
      </div>
      <div className="h-resizer" onPointerDown={startResize} title="Drag to resize timeline" />
      <Timeline />
      {dialog === 'export' && <ExportDialog />}
      {dialog === 'settings' && <SettingsDialog />}
      {toast && <div className={'toast ' + toast.kind} key={toast.id} onClick={() => useStore.setState({ toast: null })}>{toast.msg}</div>}
      {restore && (
        <div className="restore-banner">
          Recover your last unsaved session?
          <button className="btn primary" onClick={() => { useStore.getState().loadProject(restore, null); useStore.setState({ dirty: true }); setRestore(null); }}>Restore</button>
          <button className="btn" onClick={() => setRestore(null)}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
