// Keyboard shortcuts: one registry drives both the key handling and the help sheet (press ?).
// Matching is layout-tolerant: punctuation keys also match when typed with Shift or AltGr (AZERTY etc.).
import { useStore } from './store.js';
import { projectDuration } from './model.js';
import { openProjectFlow, importFlow, confirmDiscard } from './actions.js';

const zoom = (k) => window.dispatchEvent(new CustomEvent('lumacut:zoom', { detail: k }));
const stopAt = (st, t) => { st.setPlaying(false); st.setPlayhead(Math.max(0, t)); };

/** keys: combos like 'C', 'Shift+C', 'Ctrl+Shift+V', 'Left', 'Space', '[' */
export const SHORTCUTS = [
  // Playback & navigation
  { group: 'Playback', keys: ['Space'], label: 'Play / pause', run: (st) => st.setPlaying(!st.playing) },
  { group: 'Playback', keys: ['K'], label: 'Stop', run: (st) => st.setPlaying(false) },
  { group: 'Playback', keys: ['L'], label: 'Play', run: (st) => st.setPlaying(true) },
  { group: 'Playback', keys: ['J'], label: 'Back 5 seconds', run: (st) => stopAt(st, st.playhead - 5) },
  { group: 'Playback', keys: ['Left'], label: 'Previous frame', run: (st) => stopAt(st, st.playhead - 1 / st.project.fps) },
  { group: 'Playback', keys: ['Right'], label: 'Next frame', run: (st) => stopAt(st, st.playhead + 1 / st.project.fps) },
  { group: 'Playback', keys: ['Shift+Left'], label: 'Back 1 second', run: (st) => stopAt(st, st.playhead - 1) },
  { group: 'Playback', keys: ['Shift+Right'], label: 'Forward 1 second', run: (st) => stopAt(st, st.playhead + 1) },
  { group: 'Playback', keys: ['Up'], label: 'Previous edit point', run: (st) => st.jumpEdit(-1) },
  { group: 'Playback', keys: ['Down'], label: 'Next edit point', run: (st) => st.jumpEdit(1) },
  { group: 'Playback', keys: ['Home'], label: 'Go to start', run: (st) => stopAt(st, 0) },
  { group: 'Playback', keys: ['End'], label: 'Go to end', run: (st) => stopAt(st, projectDuration(st.project)) },

  // Cutting & trimming
  { group: 'Cut & trim', keys: ['C', 'S', 'Ctrl+B'], label: 'Cut (split) at playhead — selected clips, or every clip under the playhead', run: (st) => st.splitAt(st.playhead) },
  { group: 'Cut & trim', keys: ['Shift+C'], label: 'Cut all tracks at playhead', run: (st) => st.splitAllAt(st.playhead) },
  { group: 'Cut & trim', keys: ['Q'], label: 'Ripple trim start to playhead (removes the part before it, closes the gap)', run: (st) => st.rippleTrimToPlayhead('start') },
  { group: 'Cut & trim', keys: ['W'], label: 'Ripple trim end to playhead (removes the part after it, closes the gap)', run: (st) => st.rippleTrimToPlayhead('end') },
  { group: 'Cut & trim', keys: ['Shift+Q', '['], label: 'Trim start to playhead (leaves a gap)', run: (st) => st.trimToPlayhead('start') },
  { group: 'Cut & trim', keys: ['Shift+W', ']'], label: 'Trim end to playhead (leaves a gap)', run: (st) => st.trimToPlayhead('end') },
  { group: 'Cut & trim', keys: ['B'], label: 'Blade tool (click clips to cut)', run: (st) => st.setTool('blade') },
  { group: 'Cut & trim', keys: ['V'], label: 'Selection tool', run: (st) => st.setTool('select') },

  // Editing
  { group: 'Edit', keys: ['Delete', 'Backspace'], label: 'Delete (leaves a gap)', run: (st) => st.deleteSelection(false) },
  { group: 'Edit', keys: ['Shift+Delete', 'Shift+Backspace'], label: 'Ripple delete (closes the gap)', run: (st) => st.deleteSelection(true) },
  { group: 'Edit', keys: ['Ctrl+X'], label: 'Cut to clipboard', run: (st) => st.cutSelection() },
  { group: 'Edit', keys: ['Ctrl+C'], label: 'Copy', run: (st) => st.copySelection() },
  { group: 'Edit', keys: ['Ctrl+V'], label: 'Paste at playhead', run: (st) => st.paste() },
  { group: 'Edit', keys: ['Ctrl+Shift+V'], label: 'Paste insert (pushes later clips right)', run: (st) => st.pasteInsert() },
  { group: 'Edit', keys: ['Ctrl+D'], label: 'Duplicate', run: (st) => st.duplicateSelection() },
  { group: 'Edit', keys: ['Shift+E'], label: 'Enable / disable clip', run: (st) => st.toggleClipsEnabled() },
  { group: 'Edit', keys: ['Alt+Up'], label: 'Move clip to the track above', run: (st) => st.moveSelectionTrack(-1) },
  { group: 'Edit', keys: ['Alt+Down'], label: 'Move clip to the track below', run: (st) => st.moveSelectionTrack(1) },
  { group: 'Edit', keys: ['Alt+Left', ','], label: 'Nudge clip 1 frame left', run: (st) => st.nudgeSelection(-1) },
  { group: 'Edit', keys: ['Alt+Right', '.'], label: 'Nudge clip 1 frame right', run: (st) => st.nudgeSelection(1) },
  { group: 'Edit', keys: ['Alt+Shift+Left', '<'], label: 'Nudge clip 10 frames left', run: (st) => st.nudgeSelection(-10) },
  { group: 'Edit', keys: ['Alt+Shift+Right', '>'], label: 'Nudge clip 10 frames right', run: (st) => st.nudgeSelection(10) },
  { group: 'Edit', keys: ['Ctrl+Z'], label: 'Undo', run: (st) => st.undo() },
  { group: 'Edit', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], label: 'Redo', run: (st) => st.redo() },

  // Selection & marks
  { group: 'Select & mark', keys: ['D'], label: 'Select clips under the playhead', run: (st) => st.selectUnderPlayhead() },
  { group: 'Select & mark', keys: ['Ctrl+A'], label: 'Select all', run: (st) => st.select(st.project.clips.map((c) => c.id)) },
  { group: 'Select & mark', keys: ['Escape', 'Ctrl+Shift+A'], label: 'Deselect / close', run: (st) => { st.select([]); st.setDialog(null); useStore.setState({ pickMode: null }); } },
  { group: 'Select & mark', keys: ['I'], label: 'Mark In (export range start)', run: (st) => st.markIn() },
  { group: 'Select & mark', keys: ['O'], label: 'Mark Out (export range end)', run: (st) => st.markOut() },
  { group: 'Select & mark', keys: ['X'], label: 'Mark selected clip(s) as In/Out', run: (st) => st.markClip() },
  { group: 'Select & mark', keys: ['Alt+X'], label: 'Clear In/Out', run: (st) => st.clearMarks() },
  { group: 'Select & mark', keys: ['Shift+I'], label: 'Go to In', run: (st) => st.goToMark('in') },
  { group: 'Select & mark', keys: ['Shift+O'], label: 'Go to Out', run: (st) => st.goToMark('out') },

  // Beat sync
  { group: 'Beat sync', keys: ['M'], label: 'Add a marker at the playhead (tap along while playing)', run: (st) => st.addMarker() },
  { group: 'Beat sync', keys: ['Shift+M'], label: 'Remove the marker nearest the playhead', run: (st) => st.removeMarkerNear(st.playhead) },
  { group: 'Beat sync', keys: ['Shift+Up'], label: 'Previous beat / marker', run: (st) => st.jumpBeat(-1) },
  { group: 'Beat sync', keys: ['Shift+Down'], label: 'Next beat / marker', run: (st) => st.jumpBeat(1) },
  { group: 'Beat sync', keys: ['Alt+C'], label: 'Cut video on every beat', run: (st) => st.cutOnBeats() },

  // View
  { group: 'View', keys: ['+', '='], label: 'Zoom timeline in', run: () => zoom(1.3) },
  { group: 'View', keys: ['-'], label: 'Zoom timeline out', run: () => zoom(1 / 1.3) },
  { group: 'View', keys: ['Shift+Z'], label: 'Zoom to fit', run: () => window.dispatchEvent(new CustomEvent('lumacut:fit')) },
  { group: 'View', keys: ['N'], label: 'Snapping on / off', run: (st) => { st.toggleSnapping(); st.notify(useStore.getState().snapping ? 'Snapping on' : 'Snapping off'); } },
  { group: 'View', keys: ['?', 'Ctrl+/'], label: 'Show keyboard shortcuts', run: (st) => st.setDialog(useStore.getState().dialog === 'shortcuts' ? null : 'shortcuts') },

  // Project
  { group: 'Project', keys: ['Ctrl+S'], label: 'Save', run: (st) => st.saveProject(false) },
  { group: 'Project', keys: ['Ctrl+Shift+S'], label: 'Save as', run: (st) => st.saveProject(true) },
  { group: 'Project', keys: ['Ctrl+O'], label: 'Open project', run: () => openProjectFlow() },
  { group: 'Project', keys: ['Ctrl+N'], label: 'New project', run: (st) => confirmDiscard().then((ok) => ok && st.newProject()) },
  { group: 'Project', keys: ['Ctrl+I'], label: 'Import media', run: () => importFlow() },
  { group: 'Project', keys: ['Ctrl+E'], label: 'Export', run: (st) => st.setDialog('export') },
];

const KEY_NAMES = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Esc: 'Escape', Del: 'Delete' };
const keyName = (e) => KEY_NAMES[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key);
const combo = (mods, k) => [mods.ctrl && 'Ctrl', mods.shift && 'Shift', mods.alt && 'Alt', k].filter(Boolean).join('+');
const normalize = (c) => { const parts = c.split('+'); const k = parts.pop() || '+'; const m = new Set(parts); return combo({ ctrl: m.has('Ctrl'), shift: m.has('Shift'), alt: m.has('Alt') }, k.length === 1 ? k.toUpperCase() : k); };
const TABLE = new Map();
for (const s of SHORTCUTS) for (const k of s.keys) TABLE.set(normalize(k === '+' ? '+' : k), s);

/** Handle a keydown; returns true when a shortcut ran. */
export function handleShortcut(e) {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = (tag === 'input' && !['range', 'checkbox', 'color', 'radio'].includes(e.target.type)) || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
  if (typing && e.key === 'Escape') { // Esc always works: close the dialog, or leave the text field
    e.preventDefault();
    if (useStore.getState().dialog) useStore.getState().setDialog(null); else e.target.blur();
    return true;
  }
  if ((tag === 'input' && !['range', 'checkbox', 'color', 'radio'].includes(e.target.type)) || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return false;
  if (e.repeat && !/^Arrow|^[,.]$/.test(e.key)) return false; // holding a key only repeats navigation / nudges
  const k = keyName(e);
  const m = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey };
  const punct = k.length === 1 && !/[A-Z0-9]/.test(k);
  const tries = [combo(m, k)];
  if (punct) { // the character already implies Shift / AltGr on some layouts
    tries.push(combo({ ...m, shift: false }, k));
    if (m.ctrl && m.alt) tries.push(combo({ ...m, ctrl: false, alt: false }, k), combo({ ctrl: false, alt: false, shift: false }, k));
  }
  for (const t of tries) {
    const s = TABLE.get(t);
    if (s) { e.preventDefault(); s.run(useStore.getState(), e); return true; }
  }
  return false;
}

/** Pretty label for the help sheet. */
export const prettyKey = (k) => k.split('+').map((p) => ({ Left: '←', Right: '→', Up: '↑', Down: '↓', Delete: 'Del', Backspace: '⌫', Escape: 'Esc' }[p] || p)).join(' + ');
