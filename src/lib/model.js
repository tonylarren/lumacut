// Project data model + factories. Pure ESM, shared by UI, preview and export.
export const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 10);

export const RESOLUTIONS = [
  { label: '16:9 · 1080p', w: 1920, h: 1080 },
  { label: '16:9 · 720p', w: 1280, h: 720 },
  { label: '16:9 · 4K UHD', w: 3840, h: 2160 },
  { label: '9:16 · Vertical (TikTok/Reels)', w: 1080, h: 1920 },
  { label: '1:1 · Square', w: 1080, h: 1080 },
  { label: '4:5 · Portrait', w: 1080, h: 1350 },
  { label: '21:9 · Cinema', w: 2560, h: 1080 },
];
export const FRAME_RATES = [23.976, 24, 25, 29.97, 30, 50, 60];

export const defaultColor = () => ({ brightness: 1, contrast: 1, saturation: 1, hue: 0, temperature: 0, tint: 0, gainR: 1, gainG: 1, gainB: 1, blur: 0, lift: { x: 0, y: 0, m: 0 }, gamma: { x: 0, y: 0, m: 0 }, gain: { x: 0, y: 0, m: 0 }, curves: { m: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }, lut: null });
export const defaultTransform = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
export const defaultText = () => ({ content: 'Your text', font: 'Segoe UI, Arial, sans-serif', size: 96, weight: 700, italic: false, color: '#ffffff', align: 'center', strokeWidth: 0, strokeColor: '#000000', shadow: 0.5, bgEnabled: false, bgColor: '#000000', bgOpacity: 0.6, lineHeight: 1.2 });

export function newProject() {
  return {
    version: 1,
    name: 'Untitled',
    width: 1920, height: 1080, fps: 30,
    background: '#000000',
    media: [],
    tracks: [
      { id: uid('trk'), type: 'video', name: 'V2', muted: false, hidden: false, locked: false, solo: false, volume: 1, pan: 0 },
      { id: uid('trk'), type: 'video', name: 'V1', muted: false, hidden: false, locked: false, solo: false, volume: 1, pan: 0 },
      { id: uid('trk'), type: 'audio', name: 'A1', muted: false, hidden: false, locked: false, solo: false, volume: 1, pan: 0 },
      { id: uid('trk'), type: 'audio', name: 'A2', muted: false, hidden: false, locked: false, solo: false, volume: 1, pan: 0 },
    ],
    clips: [],
    markers: [],
    masterVolume: 1,
    markIn: null, markOut: null, // In/Out marks (export range)
    beatGuides: true, beatClipId: null, // beat sync
    colorSpace: 'sdr', // 'sdr' | 'pq' (HDR10) | 'hlg'
    hdrPeak: 1000,      // HDR mastering peak (nits)
  };
}
// NOTE: tracks are ordered top -> bottom as displayed. For video, the LAST video track
// (lowest on screen) is the bottom layer, like DaVinci Resolve (V1 at the bottom).

export function createClip(media, trackId, start, project) {
  const base = { id: uid('clip'), trackId, start, in: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, transform: defaultTransform(), color: defaultColor(), transitionIn: null, transitionOut: null, name: media ? media.name : 'Text' };
  if (!media) return { ...base, type: 'text', duration: 5, text: defaultText() };
  if (media.kind === 'image') return { ...base, type: 'image', mediaId: media.id, duration: 5 };
  if (media.kind === 'audio') return { ...base, type: 'audio', mediaId: media.id, duration: media.duration };
  return { ...base, type: 'video', mediaId: media.id, duration: media.duration };
}

export const isVisual = (c) => c.type === 'video' || c.type === 'image' || c.type === 'text';
export const hasAudio = (c, media) => (c.type === 'audio') || (c.type === 'video' && media && media.hasAudio);
export const clipEnd = (c) => c.start + c.duration;
export const projectDuration = (p) => p.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
export const isActive = (c) => !c.disabled;

/** Visual layers bottom -> top: videoTracks reversed (bottom track first). */
export function visualTrackOrder(project) {
  return project.tracks.filter((t) => t.type === 'video').slice().reverse();
}

/** Max timeline duration a clip may have (limited by source length for audio/video). */
export function maxClipDuration(clip, media) {
  if (!media || clip.type === 'image' || clip.type === 'text') return Infinity;
  return Math.max(0.04, (media.duration - clip.in) / clip.speed);
}

export function fmtTime(t, fps = 30) {
  if (!isFinite(t) || t < 0) t = 0;
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  const f = Math.floor((t - Math.floor(t)) * Math.round(fps) + 1e-6);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(f)}`;
}
export function fmtShort(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return m > 0 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`;
}
