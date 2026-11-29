// Loads and caches user .cube LUT files (parsed once, shared by preview and export).
import { parseCube } from './color.js';

const cache = new Map(); // path -> { lut } | { error } | { pending: Promise }
const listeners = new Set();
export const onLutLoaded = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function getLut(path) {
  if (!path) return null;
  const e = cache.get(path);
  if (e && e.lut) return e.lut;
  if (!e) loadLut(path).catch(() => {});
  return null;
}
export async function loadLut(path) {
  const e = cache.get(path);
  if (e && e.lut) return e.lut;
  if (e && e.pending) return e.pending;
  const pending = (async () => {
    try {
      const text = await window.lumacut.readText(path);
      const lut = parseCube(text);
      cache.set(path, { lut });
      listeners.forEach((fn) => fn(path));
      return lut;
    } catch (err) { cache.set(path, { error: String(err.message || err) }); throw err; }
  })();
  cache.set(path, { pending });
  return pending;
}
export const lutError = (path) => cache.get(path)?.error || null;
