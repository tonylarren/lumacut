// Runs beat analysis off the UI thread.
import { analyzeBeats } from './beats.js';

self.onmessage = (e) => {
  const { id, samples, sr } = e.data;
  try { self.postMessage({ id, result: analyzeBeats(samples, sr) }); }
  catch (err) { self.postMessage({ id, error: String((err && err.message) || err) }); }
};
