// Tiny expression AST used for every animated value (keyframes, transitions).
// The SAME tree is evaluated in JS for the live preview and printed as an FFmpeg
// expression for the export, so animation in the render matches the viewer exactly.
//   node := number | 'T' | { op, args: node[] }

export const T = 'T';
const isNum = (n) => typeof n === 'number';
const mk = (op, ...args) => ({ op, args });

export const E = {
  add(a, b) { if (isNum(a) && isNum(b)) return a + b; if (a === 0) return b; if (b === 0) return a; return mk('+', a, b); },
  sub(a, b) { if (isNum(a) && isNum(b)) return a - b; if (b === 0) return a; return mk('-', a, b); },
  mul(a, b) { if (isNum(a) && isNum(b)) return a * b; if (a === 0 || b === 0) return 0; if (a === 1) return b; if (b === 1) return a; return mk('*', a, b); },
  div(a, b) { if (isNum(a) && isNum(b)) return a / b; if (b === 1) return a; return mk('/', a, b); },
  clip(x, lo, hi) { if (isNum(x)) return Math.max(lo, Math.min(hi, x)); return mk('clip', x, lo, hi); },
  pow(a, b) { if (isNum(a) && isNum(b)) return Math.pow(a, b); if (b === 1) return a; return mk('pow', a, b); },
  /** if (a < b) then x else y */
  iflt(a, b, x, y) { if (isNum(a) && isNum(b)) return a < b ? x : y; if (isNum(x) && isNum(y) && x === y) return x; return mk('iflt', a, b, x, y); },
  min(a, b) { if (isNum(a) && isNum(b)) return Math.min(a, b); return mk('min', a, b); },
  max(a, b) { if (isNum(a) && isNum(b)) return Math.max(a, b); return mk('max', a, b); },
};

export function evaluate(n, t) {
  if (isNum(n)) return n;
  if (n === T) return t;
  const a = n.args.map((x) => evaluate(x, t));
  switch (n.op) {
    case '+': return a[0] + a[1];
    case '-': return a[0] - a[1];
    case '*': return a[0] * a[1];
    case '/': return a[0] / a[1];
    case 'clip': return Math.max(a[1], Math.min(a[2], a[0]));
    case 'pow': return Math.pow(a[0], a[1]);
    case 'iflt': return a[0] < a[1] ? a[2] : a[3];
    case 'min': return Math.min(a[0], a[1]);
    case 'max': return Math.max(a[0], a[1]);
    default: throw new Error('bad op ' + n.op);
  }
}

const fmt = (v) => { const s = Number(v.toFixed(6)).toString(); return v < 0 ? `(${s})` : s; };
/** Print as an FFmpeg expression. tName replaces T (e.g. 't' or '(t-3.5)'). */
export function toFF(n, tName = 't') {
  if (isNum(n)) return fmt(n);
  if (n === T) return tName;
  const a = n.args.map((x) => toFF(x, tName));
  switch (n.op) {
    case '+': return `(${a[0]}+${a[1]})`;
    case '-': return `(${a[0]}-${a[1]})`;
    case '*': return `(${a[0]}*${a[1]})`;
    case '/': return `(${a[0]}/${a[1]})`;
    case 'clip': return `clip(${a[0]},${a[1]},${a[2]})`;
    case 'pow': return `pow(${a[0]},${a[1]})`;
    case 'iflt': return `if(lt(${a[0]},${a[1]}),${a[2]},${a[3]})`;
    case 'min': return `min(${a[0]},${a[1]})`;
    case 'max': return `max(${a[0]},${a[1]})`;
    default: throw new Error('bad op ' + n.op);
  }
}
export const isConst = (n) => isNum(n);
