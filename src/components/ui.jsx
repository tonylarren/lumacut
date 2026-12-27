import React, { useState } from 'react';

const P = {
  play: 'M8 5v14l11-7z', pause: 'M6 5h4v14H6zM14 5h4v14h-4z', prev: 'M6 6h2v12H6zm3.5 6 8.5 6V6z', next: 'M16 6h2v12h-2zM6 18l8.5-6L6 6z',
  stepb: 'M15 6 9 12l6 6', stepf: 'M9 6l6 6-6 6', undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  save: 'M5 3h11l3 3v15H5zM8 3v6h8V3M8 21v-7h8v7', open: 'M3 7h6l2 2h10v10H3z', new: 'M6 3h9l4 4v14H6zM14 3v5h5', import: 'M12 3v12m-5-5 5 5 5-5M4 19h16',
  export: 'M12 15V3m-5 5 5-5 5 5M4 19h16', cut: 'M6 6a2.5 2.5 0 1 0 0 .01M6 18a2.5 2.5 0 1 0 0 .01M8 7.5 20 18M8 16.5 20 6', trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13',
  magnet: 'M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0z', cursor: 'M5 3l14 8-6 2-2 6z', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeoff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.9 8.3 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.4-1.1',
  speaker: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6', mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l4 6m0-6-4 6', lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', unlock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  camera: 'M4 7h3l2-3h6l2 3h3v12H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', copy: 'M8 8h12v12H8zM4 16V4h12', film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4',
  text: 'M5 5h14M12 5v14', music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zm11-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3z', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  wand: 'M15 4V2m0 14v-2M8 9h2m10 0h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5', transition: 'M4 4h7v16H4zM13 4l7 8-7 8', close: 'M6 6l12 12M18 6 6 18', fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  captions: 'M3 5h18v14H3zM7 13h3M12 13h5M7 16h7M16 16h1', mixer: 'M6 4v16M12 4v16M18 4v16M4 14h4M10 8h4M16 12h4', scope: 'M3 3v18h18M7 15l4-6 3 4 5-8', pick: 'M14.5 3.5l6 6-9 9H5.5v-6zM12 6l6 6',
  update: 'M21 12a9 9 0 1 1-2.64-6.36M21 4v5h-5M12 8v5l3 2',
  beat: 'M3 12h2l2-6 3 12 3-9 2 5 2-2h4',
  zoomin: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3M11 8v6M8 11h6', zoomout: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3M8 11h6', reset: 'M4 4v6h6M20 20v-6h-6M5.6 15A8 8 0 0 0 19 17M18.4 9A8 8 0 0 0 5 7', dup: 'M8 8h12v12H8zM4 16V4h12M14 11v6M11 14h6',
};
export function Icon({ name, size = 16, fill = false, className = '' }) {
  const solid = fill || name === 'play' || name === 'pause' || name === 'prev' || name === 'next';
  return (
    <svg className={'icon ' + className} width={size} height={size} viewBox="0 0 24 24" fill={solid ? 'currentColor' : 'none'} stroke={solid ? 'none' : 'currentColor'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] || ''} />
    </svg>
  );
}

export function IconButton({ icon, title, onClick, active, disabled, size, label, className = '' }) {
  return (
    <button className={`icon-btn ${active ? 'active' : ''} ${className}`} title={title} aria-label={title} onClick={onClick} disabled={disabled}>
      <Icon name={icon} size={size || 16} />{label && <span>{label}</span>}
    </button>
  );
}

/** Slider with numeric field. Double-click label to reset. onLive while dragging, onCommit at end. */
export function Slider({ label, value, min, max, step = 0.01, def, onLive, onBegin, onCommit, unit = '', digits = 2, kf }) {
  const [editing, setEditing] = useState(null);
  return (
    <div className={'slider-row' + (kf ? ' with-kf' : '')}>
      {kf && <button className={`kf-btn ${kf.on ? 'on' : kf.animated ? 'anim' : ''}`} title={kf.on ? 'Remove keyframe' : 'Add keyframe at playhead'} onClick={kf.toggle} disabled={kf.disabled}>◆</button>}
      <label title="Double-click to reset" onDoubleClick={() => def !== undefined && (onBegin && onBegin(), onLive(def), onCommit && onCommit())}>{label}</label>
      <input type="range" min={min} max={max} step={step} value={Math.max(min, Math.min(max, value))}
        onPointerDown={() => onBegin && onBegin()}
        onChange={(e) => onLive(parseFloat(e.target.value))}
        onPointerUp={() => onCommit && onCommit()}
        onKeyUp={() => onCommit && onCommit()} />
      <input className="num" type="text" value={editing ?? (Number(value).toFixed(digits) + unit)}
        onFocus={(e) => { setEditing(String(Number(value).toFixed(digits))); setTimeout(() => e.target.select(), 0); }}
        onChange={(e) => setEditing(e.target.value)}
        onBlur={() => { const v = parseFloat(editing); if (!isNaN(v)) { onBegin && onBegin(); onLive(Math.max(min, Math.min(max, v))); onCommit && onCommit(); } setEditing(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setEditing(null); e.target.blur(); } }} />
    </div>
  );
}

export function Section({ title, children, defaultOpen = true, right }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={'section ' + (open ? 'open' : '')}>
      <div className="section-head" onClick={() => setOpen(!open)}>
        <span className="chev">{open ? '▾' : '▸'}</span><span>{title}</span><div className="spacer" />{right && <span onClick={(e) => e.stopPropagation()}>{right}</span>}
      </div>
      {open && <div className="section-body">{children}</div>}
    </div>
  );
}

export function Field({ label, children }) {
  return <div className="field"><label>{label}</label><div className="field-ctl">{children}</div></div>;
}

export function Modal({ title, onClose, children, footer, width = 520 }) {
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} role="dialog" aria-label={title}>
        <div className="modal-head"><h3>{title}</h3><IconButton icon="close" title="Close" onClick={onClose} /></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Right-click menu. items: [{ label, key, action, danger, disabled, checked, sub: [...] } | null (separator)] */
export function ContextMenu({ x, y, items, onClose }) {
  const ref = React.useRef(null);
  const [pos, setPos] = useState({ x, y });
  const [open, setOpen] = useState(null);
  React.useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.min(x, window.innerWidth - r.width - 6), y: Math.min(y, window.innerHeight - r.height - 6) });
  }, [x, y]);
  React.useEffect(() => {
    const close = (e) => { if (!ref.current || !ref.current.contains(e.target)) onClose(); };
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', close, true); window.addEventListener('keydown', esc); window.addEventListener('blur', onClose);
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', esc); window.removeEventListener('blur', onClose); };
  }, [onClose]);
  return (
    <div className="ctx-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => it === null ? <div key={i} className="ctx-sep" /> : (
        <div key={i} className={`ctx-item ${it.danger ? 'danger' : ''} ${it.disabled ? 'disabled' : ''}`} role="menuitem"
          onPointerEnter={() => setOpen(it.sub ? i : null)}
          onClick={() => { if (it.disabled || it.sub) return; onClose(); it.action && it.action(); }}>
          <span className="ctx-check">{it.checked ? '✓' : ''}</span>
          <span className="ctx-label">{it.label}</span>
          {it.key && <kbd>{it.key}</kbd>}
          {it.sub && <span className="ctx-arrow">▸</span>}
          {it.sub && open === i && (
            <div className="ctx-menu sub">
              {it.sub.map((s, j) => <div key={j} className="ctx-item" onClick={(e) => { e.stopPropagation(); onClose(); s.action(); }}><span className="ctx-check">{s.checked ? '✓' : ''}</span><span className="ctx-label">{s.label}</span></div>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
