// Decode a media file's audio and analyze its beats in a Web Worker.
let worker = null, seq = 0;
const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./beatWorker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result); };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'Beat analysis failed')); pending.clear(); worker = null; };
  return worker;
}
export async function analyzeFile(path) {
  const SR = 11025;
  const samples = await window.lumacut.decodeAudio(path, SR);
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, samples, sr: SR }, [samples.buffer.byteLength === samples.byteLength ? samples.buffer : samples.slice().buffer]);
  });
}
