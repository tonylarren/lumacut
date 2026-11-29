// SubRip (.srt) parse / write.
const toSec = (s) => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0').slice(0, 3) / 1000 : 0; };
const toStamp = (t) => {
  t = Math.max(0, t);
  const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(ms % 1000, 3)}`;
};
export function parseSrt(text) {
  const out = [];
  for (const block of String(text).replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const txt = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (txt) out.push({ start: toSec(a), end: toSec(b), text: txt });
  }
  return out;
}
export function writeSrt(segments) {
  return segments.map((s, i) => `${i + 1}\n${toStamp(s.start)} --> ${toStamp(s.end)}\n${s.text}\n`).join('\n');
}
