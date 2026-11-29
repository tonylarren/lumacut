import React, { useRef, useEffect, useState } from 'react';
import { curveFn } from '../lib/color.js';

/** Lift/Gamma/Gain color wheel: drag the puck to shift balance; slider sets the master level. */
export function ColorWheel({ label, value, onBegin, onLive, onCommit, size = 92 }) {
  const ref = useRef(null);
  const v = value || { x: 0, y: 0, m: 0 };
  const R = size / 2;
  const drag = (e) => {
    const r = ref.current.getBoundingClientRect();
    const move = (ev) => {
      let x = (ev.clientX - r.left - R) / (R - 6), y = -(ev.clientY - r.top - R) / (R - 6);
      const d = Math.hypot(x, y); if (d > 1) { x /= d; y /= d; }
      if (ev.shiftKey) { x *= 0.25; y *= 0.25; }
      onLive({ ...v, x: +x.toFixed(4), y: +y.toFixed(4) });
    };
    onBegin(); move(e);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); onCommit(); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const px = R + v.x * (R - 6), py = R - v.y * (R - 6);
  return (
    <div className="wheel">
      <div className="wheel-label">{label}</div>
      <div ref={ref} className="wheel-disc" style={{ width: size, height: size }} onPointerDown={drag}
        onDoubleClick={() => { onBegin(); onLive({ x: 0, y: 0, m: v.m }); onCommit(); }} title="Drag to balance color · Shift for fine · double-click to reset">
        <div className="wheel-cross" />
        <div className="wheel-puck" style={{ left: px, top: py }} />
      </div>
      <input type="range" min={-1} max={1} step={0.01} value={v.m} aria-label={label + ' master'}
        onPointerDown={onBegin} onChange={(e) => onLive({ ...v, m: +e.target.value })} onPointerUp={onCommit} onDoubleClick={() => { onBegin(); onLive({ ...v, m: 0 }); onCommit(); }} />
      <div className="wheel-val">{v.m >= 0 ? '+' : ''}{v.m.toFixed(2)}</div>
    </div>
  );
}

const CH = [{ id: 'm', name: 'Master', color: '#e6e8ec' }, { id: 'r', name: 'Red', color: '#ff5a5a' }, { id: 'g', name: 'Green', color: '#4fd27a' }, { id: 'b', name: 'Blue', color: '#4f8bff' }];

/** Curves editor: click to add a point, drag to move, double-click a point to remove it. */
export function CurveEditor({ curves, onBegin, onLive, onCommit }) {
  const [ch, setCh] = useState('m');
  const S = 236, P = 8;
  const pts = (curves && curves[ch]) || [[0, 0], [1, 1]];
  const toXY = ([x, y]) => [P + x * (S - 2 * P), P + (1 - y) * (S - 2 * P)];
  const fromEv = (e, svg) => { const r = svg.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left - P) / (S - 2 * P))), Math.max(0, Math.min(1, 1 - (e.clientY - r.top - P) / (S - 2 * P)))]; };
  const setPts = (np) => onLive({ ...curves, [ch]: np });
  const startDrag = (e, i, list) => {
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement || e.currentTarget;
    onBegin();
    const move = (ev) => {
      let [x, y] = fromEv(ev, svg);
      const np = list.map((p) => p.slice());
      const lo = i === 0 ? 0 : np[i - 1][0] + 0.01, hi = i === np.length - 1 ? 1 : np[i + 1][0] - 0.01;
      if (i === 0) x = Math.min(x, hi); else if (i === np.length - 1) x = Math.max(x, lo); else x = Math.max(lo, Math.min(hi, x));
      np[i] = [+x.toFixed(4), +y.toFixed(4)];
      list = np; setPts(np);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); onCommit(); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const add = (e) => {
    const [x] = fromEv(e, e.currentTarget);
    const f = curveFn(pts);
    const np = [...pts.map((p) => p.slice()), [+x.toFixed(4), +f(x).toFixed(4)]].sort((a, b) => a[0] - b[0]);
    const i = np.findIndex((p) => p[0] === +x.toFixed(4));
    setPts(np);
    startDrag(e, i, np);
  };
  const f = curveFn(pts);
  const path = Array.from({ length: 65 }, (_, i) => { const x = i / 64; const [sx, sy] = toXY([x, Math.max(0, Math.min(1, f(x)))]); return `${i ? 'L' : 'M'}${sx.toFixed(1)},${sy.toFixed(1)}`; }).join('');
  const color = CH.find((c) => c.id === ch).color;
  return (
    <div className="curves">
      <div className="seg small">{CH.map((c) => <button key={c.id} className={ch === c.id ? 'active' : ''} style={{ color: ch === c.id ? c.color : undefined }} onClick={() => setCh(c.id)}>{c.name}</button>)}</div>
      <svg width={S} height={S} className="curve-svg" onPointerDown={add}>
        {[0.25, 0.5, 0.75].map((g) => <g key={g}><line x1={P + g * (S - 2 * P)} y1={P} x2={P + g * (S - 2 * P)} y2={S - P} /><line x1={P} y1={P + g * (S - 2 * P)} x2={S - P} y2={P + g * (S - 2 * P)} /></g>)}
        <line className="diag" x1={P} y1={S - P} x2={S - P} y2={P} />
        <path d={path} stroke={color} />
        {pts.map((p, i) => { const [x, y] = toXY(p); return <circle key={i} cx={x} cy={y} r={5} fill={color} onPointerDown={(e) => startDrag(e, i, pts)} onDoubleClick={(e) => { e.stopPropagation(); if (i > 0 && i < pts.length - 1) { onBegin(); setPts(pts.filter((_, j) => j !== i)); onCommit(); } }} />; })}
      </svg>
      <div className="row-btns"><button className="chip" onClick={() => { onBegin(); setPts([[0, 0], [1, 1]]); onCommit(); }}>Reset {CH.find((c) => c.id === ch).name}</button>
        <button className="chip" onClick={() => { onBegin(); setPts([[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]]); onCommit(); }}>S-curve</button></div>
    </div>
  );
}

/** Video scopes computed from the viewer canvas. */
export function Scopes({ sourceCanvas, space = 'sdr' }) {
  const [type, setType] = useState('waveform');
  const ref = useRef(null);
  useEffect(() => {
    const small = document.createElement('canvas'); small.width = 256; small.height = 144;
    const sctx = small.getContext('2d', { willReadFrequently: true });
    let raf = 0, last = 0;
    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 100) return; last = now;
      const src = sourceCanvas(); const out = ref.current;
      if (!src || !out || !src.width) return;
      sctx.drawImage(src, 0, 0, 256, 144);
      const d = sctx.getImageData(0, 0, 256, 144).data;
      drawScope(out, d, 256, 144, type, space);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [type, sourceCanvas, space]);
  return (
    <div className="scopes">
      <div className="seg small">{[['waveform', 'Waveform'], ['parade', 'Parade'], ['vector', 'Vectorscope'], ['histogram', 'Histogram']].map(([k, n]) => <button key={k} className={type === k ? 'active' : ''} onClick={() => setType(k)}>{n}</button>)}</div>
      <canvas ref={ref} width={300} height={220} />
    </div>
  );
}

const PQ = (n) => { const m1 = 0.1593017578125, m2 = 78.84375, c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875; const y = Math.pow(n / 10000, m1); return Math.pow((c1 + c2 * y) / (1 + c3 * y), m2); };
function drawScope(canvas, d, w, h, type, space = 'sdr') {
  const W = canvas.width, H = canvas.height, ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H), o = img.data;
  const acc = new Float32Array(W * H * 3);
  const plot = (x, y, r, g, b) => { x = x | 0; y = y | 0; if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 3; acc[i] += r; acc[i + 1] += g; acc[i + 2] += b; };
  const n = w * h;
  if (type === 'waveform' || type === 'parade') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, R = d[i], G = d[i + 1], B = d[i + 2];
      if (type === 'waveform') { const L = 0.2126 * R + 0.7152 * G + 0.0722 * B; plot((x / w) * W, H - 1 - (L / 255) * (H - 1), 1, 1, 1); }
      else { const third = W / 3; plot((x / w) * third, H - 1 - (R / 255) * (H - 1), 1, 0.15, 0.15); plot(third + (x / w) * third, H - 1 - (G / 255) * (H - 1), 0.15, 1, 0.15); plot(2 * third + (x / w) * third, H - 1 - (B / 255) * (H - 1), 0.2, 0.3, 1); }
    }
  } else if (type === 'vector') {
    const cx = W / 2, cy = H / 2, rad = Math.min(W, H) / 2 - 6;
    for (let i = 0; i < n * 4; i += 4) {
      const R = d[i] / 255, G = d[i + 1] / 255, B = d[i + 2] / 255;
      const u = -0.1146 * R - 0.3854 * G + 0.5 * B, v = 0.5 * R - 0.4542 * G - 0.0458 * B;
      plot(cx + u * 2 * rad, cy - v * 2 * rad, 0.6 + R * 0.4, 0.6 + G * 0.4, 0.6 + B * 0.4);
    }
  }
  if (type !== 'histogram') {
    const gain = type === 'vector' ? 0.5 : 0.35;
    for (let i = 0, j = 0; i < acc.length; i += 3, j += 4) {
      o[j] = Math.min(255, acc[i] * gain * 40); o[j + 1] = Math.min(255, acc[i + 1] * gain * 40); o[j + 2] = Math.min(255, acc[i + 2] * gain * 40); o[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  } else {
    ctx.fillStyle = '#0b0c0e'; ctx.fillRect(0, 0, W, H);
    const hist = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
    for (let i = 0; i < n * 4; i += 4) { hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; }
    const max = Math.max(...hist.map((hh) => Math.max(...hh))) || 1;
    ctx.globalCompositeOperation = 'lighter';
    [['rgba(255,70,70,.8)', 0], ['rgba(70,220,110,.8)', 1], ['rgba(80,130,255,.8)', 2]].forEach(([col, c]) => {
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, H);
      for (let k = 0; k < 256; k++) ctx.lineTo((k / 255) * W, H - Math.sqrt(hist[c][k] / max) * (H - 4));
      ctx.lineTo(W, H); ctx.fill();
    });
    ctx.globalCompositeOperation = 'source-over';
  }
  // graticule
  ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.font = '9px Consolas, monospace'; ctx.lineWidth = 1;
  if (type === 'waveform' || type === 'parade') {
    const lines = space === 'pq' ? [[0, '0'], [PQ(1), '1'], [PQ(10), '10'], [PQ(100), '100'], [PQ(203), '203'], [PQ(1000), '1000'], [PQ(4000), '4000 nits']].map(([v, l]) => [v * 100, l])
      : space === 'hlg' ? [[0, '0'], [25, '25'], [50, '50'], [75, '75 ref'], [100, '100%']].map(([v, l]) => [v, l])
      : [0, 25, 50, 75, 100].map((v) => [v, String(v)]);
    for (const [v, label] of lines) { const y = H - 1 - (v / 100) * (H - 1); ctx.strokeStyle = label.startsWith('203') || label.startsWith('75') ? 'rgba(255,200,80,.35)' : 'rgba(255,255,255,.12)'; ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); ctx.fillText(label, 2, Math.max(9, y - 2)); }
    ctx.strokeStyle = 'rgba(255,255,255,.12)';
    if (type === 'parade') for (const k of [1, 2]) { ctx.beginPath(); ctx.moveTo((W / 3) * k, 0); ctx.lineTo((W / 3) * k, H); ctx.stroke(); }
  } else if (type === 'vector') {
    const cx = W / 2, cy = H / 2, rad = Math.min(W, H) / 2 - 6;
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - rad, cy); ctx.lineTo(cx + rad, cy); ctx.moveTo(cx, cy - rad); ctx.lineTo(cx, cy + rad); ctx.stroke();
    for (const [name, R, G, B] of [['R', 1, 0, 0], ['Y', 1, 1, 0], ['G', 0, 1, 0], ['C', 0, 1, 1], ['B', 0, 0, 1], ['M', 1, 0, 1]]) {
      const u = -0.1146 * R - 0.3854 * G + 0.5 * B, v = 0.5 * R - 0.4542 * G - 0.0458 * B;
      const x = cx + u * 2 * rad * 0.75, y = cy - v * 2 * rad * 0.75;
      ctx.strokeRect(x - 4, y - 4, 8, 8); ctx.fillText(name, x + 6, y + 3);
    }
    // skin tone line (~123°)
    ctx.strokeStyle = 'rgba(255,200,150,.25)'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx - 0.545 * rad * 0.95, cy - 0.839 * rad * 0.95); ctx.stroke();
  }
}
