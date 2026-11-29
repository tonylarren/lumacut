// UI-level flows that combine dialogs and store actions.
import { useStore } from './store.js';

const api = () => window.lumacut;

export async function confirmDiscard() {
  if (!useStore.getState().dirty) return true;
  return window.confirm('You have unsaved changes. Discard them?');
}
export async function openProjectFlow() {
  if (!(await confirmDiscard())) return;
  const r = await api().openProject();
  if (!r) return;
  try {
    useStore.getState().loadProject(r.json, r.path);
    const missing = [];
    for (const m of useStore.getState().project.media) if (!(await api().fileExists(m.path))) missing.push(m.name);
    if (missing.length) useStore.getState().notify('Missing media: ' + missing.join(', '), 'error');
    for (const m of useStore.getState().project.media) if (m.needsProxy && (!m.proxyPath || !(await api().fileExists(m.proxyPath)))) useStore.getState().generateProxy(m.id);
  } catch (e) { useStore.getState().notify('Could not open project: ' + e.message, 'error'); }
}
export async function importFlow() {
  const files = await api().openMediaDialog();
  await useStore.getState().importFiles(files);
}
