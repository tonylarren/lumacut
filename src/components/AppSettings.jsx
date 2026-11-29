import React, { useEffect, useState } from 'react';
import { useStore } from '../lib/store.js';
import { Modal, Field, Icon } from './ui.jsx';

const MODE_LABEL = { installer: 'Installed version', portable: 'Portable version', dev: 'Development build', unsupported: 'This platform', 'portable-test': 'Portable (test)' };
const fmtMB = (b) => (b ? (b / 1048576).toFixed(1) + ' MB' : '');

/** Shared update state hook (main process pushes changes). */
export function useUpdateState() {
  const [u, setU] = useState(null);
  useEffect(() => { let alive = true; window.lumacut.updateState().then((s) => alive && setU(s)); const off = window.lumacut.onUpdateState(setU); return () => { alive = false; off(); }; }, []);
  return u;
}

export async function installUpdateFlow() {
  const st = useStore.getState();
  if (st.dirty) {
    const choice = confirm('You have unsaved changes. Save the project before updating?\n\nOK = save and update · Cancel = keep editing');
    if (!choice) return;
    const saved = await st.saveProject(false);
    if (!saved) return;
  }
  await window.lumacut.installUpdate();
}

export function AppSettingsDialog() {
  const close = () => useStore.getState().setDialog(null);
  const u = useUpdateState();
  const [settings, setSettings] = useState({ autoCheckUpdates: true });
  const [info, setInfo] = useState(null);
  useEffect(() => { window.lumacut.getSettings().then(setSettings); window.lumacut.info().then(setInfo); }, []);
  const toggleAuto = async (v) => setSettings(await window.lumacut.setSettings({ autoCheckUpdates: v }));
  const busy = u && ['checking', 'downloading', 'installing'].includes(u.status);
  return (
    <Modal title="App settings" onClose={close} width={560} footer={<><div className="spacer" /><button className="btn" onClick={close}>Close</button></>}>
      <div className="form">
        <div className="subhead">Updates</div>
        <div className="update-card">
          <div className="update-head">
            <div>
              <div className="update-ver">LumaCut {u ? u.current : ''}</div>
              <div className="hint">{u ? MODE_LABEL[u.mode] || u.mode : ''}{u && u.source ? ` · releases from ${u.source}` : ''}</div>
            </div>
            <UpdateButton u={u} busy={busy} />
          </div>
          {u && <UpdateStatus u={u} />}
        </div>
        <Field label="Automatic check"><label className="inline"><input type="checkbox" checked={!!settings.autoCheckUpdates} onChange={(e) => toggleAuto(e.target.checked)} /> Check for updates when LumaCut starts</label></Field>
        <p className="hint">Updates are downloaded only when you click Download, verified (SHA checksum), and installed when you restart. Your projects and settings are kept.</p>
        <div className="subhead">About</div>
        <table className="kv"><tbody>
          <tr><td>Version</td><td>{info?.version}</td></tr>
          <tr><td>Platform</td><td>{info?.platform}</td></tr>
          <tr><td>FFmpeg</td><td className="mono">{info?.ffmpeg}</td></tr>
        </tbody></table>
      </div>
    </Modal>
  );
}

function UpdateButton({ u, busy }) {
  if (!u) return null;
  if (u.status === 'available') return <button className="btn primary" onClick={() => window.lumacut.downloadUpdate()}><Icon name="import" /> Download {u.version}{u.size ? ` (${fmtMB(u.size)})` : ''}</button>;
  if (u.status === 'ready') return <button className="btn primary" onClick={installUpdateFlow}><Icon name="reset" /> Restart & update</button>;
  return <button className="btn" disabled={busy} onClick={() => window.lumacut.checkForUpdates()}>{u.status === 'checking' ? 'Checking…' : 'Check for updates'}</button>;
}

function UpdateStatus({ u }) {
  switch (u.status) {
    case 'checking': return <div className="update-msg">Looking for a newer version…</div>;
    case 'none': return <div className="update-msg ok">✓ You're up to date.{u.note ? <span className="hint"> {u.note}</span> : null}</div>;
    case 'available': return <div className="update-msg"><b>Version {u.version} is available.</b>{u.notes && <pre className="update-notes">{u.notes}</pre>}</div>;
    case 'downloading': return <div className="update-msg">Downloading {u.version}… {Math.round((u.progress || 0) * 100)}%{u.total ? ` · ${fmtMB(u.bytes)} of ${fmtMB(u.total)}` : ''}<div className="progress"><div style={{ width: ((u.progress || 0) * 100).toFixed(1) + '%' }} /></div></div>;
    case 'ready': return <div className="update-msg ok">✓ Version {u.version} is downloaded and verified. Restart LumaCut to finish updating.</div>;
    case 'installing': return <div className="update-msg">Installing…</div>;
    case 'error': return <div className="update-msg warn">{u.error}</div>;
    default: return null;
  }
}
