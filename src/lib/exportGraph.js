// Builds an FFmpeg command (inputs + filter_complex graph + encoder args) from a project.
import { isVisual, projectDuration, visualTrackOrder } from './model.js';
import { ffmpegColorFilters } from './color.js';
import { ffmpegSlideExpr } from './animation.js';

export const EXPORT_FORMATS = [
  { id: 'mp4', name: 'MP4 (H.264)', ext: 'mp4', video: true },
  { id: 'mp4-hevc', name: 'MP4 (H.265 / HEVC)', ext: 'mp4', video: true },
  { id: 'mov', name: 'QuickTime MOV (H.264)', ext: 'mov', video: true },
  { id: 'webm', name: 'WebM (VP9 + Opus)', ext: 'webm', video: true },
  { id: 'gif', name: 'Animated GIF', ext: 'gif', video: true, noAudio: true },
  { id: 'mp3', name: 'Audio only · MP3', ext: 'mp3', video: false },
  { id: 'wav', name: 'Audio only · WAV', ext: 'wav', video: false },
];
export const ENCODERS = [
  { id: 'cpu', name: 'CPU (x264/x265) — best compatibility' },
  { id: 'nvenc', name: 'NVIDIA NVENC (GPU)' },
  { id: 'qsv', name: 'Intel Quick Sync (GPU)' },
  { id: 'amf', name: 'AMD AMF (GPU)' },
];

const r = (n, d = 4) => Number(Number(n).toFixed(d));
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

function atempoChain(speed) {
  const out = []; let s = speed;
  while (s > 2.0001) { out.push('atempo=2'); s /= 2; }
  while (s < 0.4999) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-4) out.push(`atempo=${r(s, 5)}`);
  return out;
}

/** Fitted (contain) size of media in frame, times clip scale. */
export function clipBox(clip, media, W, H) {
  const mw = media.width || W, mh = media.height || H;
  const base = Math.min(W / mw, H / mh);
  return { w: mw * base * clip.transform.scale, h: mh * base * clip.transform.scale };
}

/**
 * @param project  the project
 * @param opts     { format, quality: 'high'|'medium'|'low', encoder, width, height, fps, rangeStart, rangeEnd, output }
 * @param textPngs map clipId -> png path (full-frame text renders)
 * @returns { args, graph, duration } — args contains the token '__GRAPH__' for -filter_complex_script.
 */
export function buildExport(project, opts, textPngs = {}) {
  const W = project.width, H = project.height, FPS = project.fps;
  const fmt = EXPORT_FORMATS.find((f) => f.id === opts.format) || EXPORT_FORMATS[0];
  const total = Math.max(0.1, projectDuration(project));
  const rs = Math.max(0, opts.rangeStart || 0);
  const re = Math.min(total, opts.rangeEnd > rs ? opts.rangeEnd : total);
  const duration = re - rs;
  const mediaById = Object.fromEntries(project.media.map((m) => [m.id, m]));
  const trackById = Object.fromEntries(project.tracks.map((t) => [t.id, t]));
  const args = [];
  const graph = [];
  let inputIdx = 0;
  const addInput = (a) => { args.push(...a); return inputIdx++; };
  // Only clips that intersect the export range
  const inRange = (c) => c.start < re && c.start + c.duration > rs;

  // ---------- VIDEO ----------
  const clipInput = {}; // clip.id -> input index (for reuse of audio)
  if (fmt.video) {
    graph.push(`color=c=${(project.background || '#000000').replace('#', '0x')}:s=${W}x${H}:r=${FPS}:d=${r(total + 0.5)},format=yuv420p[base0]`);
    let cur = 'base0'; let n = 0;
    for (const track of visualTrackOrder(project)) {
      if (track.hidden) continue;
      const clips = project.clips.filter((c) => c.trackId === track.id && isVisual(c) && inRange(c)).sort((a, b) => a.start - b.start);
      for (const c of clips) {
        const m = mediaById[c.mediaId];
        const chain = [];
        let idx, x = '0', y = '0';
        if (c.type === 'text') {
          if (!textPngs[c.id]) continue;
          idx = addInput(['-loop', '1', '-framerate', String(FPS), '-t', String(r(c.duration)), '-i', textPngs[c.id]]);
          chain.push(`fps=${FPS}`, 'format=rgba');
        } else {
          if (!m) continue;
          if (c.type === 'image') {
            idx = addInput(['-loop', '1', '-framerate', String(FPS), '-t', String(r(c.duration)), '-i', m.path]);
            chain.push(`fps=${FPS}`);
          } else {
            idx = addInput(['-ss', String(r(c.in)), '-t', String(r(c.duration * c.speed + 0.1)), '-i', m.path]);
            clipInput[c.id] = idx;
            chain.push(`setpts=(PTS-STARTPTS)/${r(c.speed, 5)}`, `fps=${FPS}`, `trim=duration=${r(c.duration)}`);
          }
          const box = clipBox(c, m, W, H);
          const w = even(box.w), h = even(box.h);
          chain.push(`scale=${w}:${h}:flags=bicubic`, 'setsar=1', 'format=rgba');
          chain.push(...ffmpegColorFilters(c.color));
          let ow = w, oh = h;
          const rot = c.transform.rotation || 0;
          if (Math.abs(rot % 360) > 0.01) {
            const a = (rot * Math.PI) / 180;
            ow = even(Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)));
            oh = even(Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)));
            chain.push(`rotate=${r(a, 6)}:ow=${ow}:oh=${oh}:c=none`);
          }
          x = String(r(W / 2 + c.transform.x - ow / 2, 2));
          y = String(r(H / 2 + c.transform.y - oh / 2, 2));
        }
        const op = c.transform.opacity ?? 1;
        if (op < 0.999) chain.push(`colorchannelmixer=aa=${r(op)}`);
        if (c.transitionIn?.type === 'fade' && c.transitionIn.duration > 0) chain.push(`fade=t=in:st=0:d=${r(c.transitionIn.duration)}:alpha=1`);
        if (c.transitionOut?.type === 'fade' && c.transitionOut.duration > 0) chain.push(`fade=t=out:st=${r(c.duration - c.transitionOut.duration)}:d=${r(c.transitionOut.duration)}:alpha=1`);
        chain.push(`setpts=PTS-STARTPTS+${r(c.start)}/TB`);
        const label = `v${n}`;
        graph.push(`[${idx}:v]${chain.join(',')}[${label}]`);
        const sx = ffmpegSlideExpr(c, 'x', W, H), sy = ffmpegSlideExpr(c, 'y', W, H);
        const xe = sx ? `${x}+${sx}` : x, ye = sy ? `${y}+${sy}` : y;
        const next = `base${n + 1}`;
        graph.push(`[${cur}][${label}]overlay=x='${xe}':y='${ye}':eof_action=pass:eval=frame:enable='between(t,${r(c.start)},${r(c.start + c.duration)})'[${next}]`);
        cur = next; n++;
      }
    }
    const post = [`trim=start=${r(rs)}:end=${r(re)}`, 'setpts=PTS-STARTPTS'];
    const ow = opts.width || W, oh = opts.height || H;
    if (fmt.id === 'gif') {
      const gw = Math.min(ow, 720);
      graph.push(`[${cur}]${post.join(',')},fps=${Math.min(FPS, 15)},scale=${gw}:-2:flags=lanczos,split[g1][g2]`);
      graph.push('[g1]palettegen=stats_mode=diff[pal]');
      graph.push('[g2][pal]paletteuse=dither=bayer:bayer_scale=4[vout]');
    } else {
      if (ow !== W || oh !== H) post.push(`scale=${even(ow)}:${even(oh)}:flags=lanczos`);
      post.push('format=yuv420p');
      graph.push(`[${cur}]${post.join(',')}[vout]`);
    }
  }

  // ---------- AUDIO ----------
  const wantAudio = !fmt.noAudio;
  if (wantAudio) {
    const alabels = [];
    graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${r(total + 0.5)}[asil]`);
    alabels.push('[asil]');
    let an = 0;
    for (const c of project.clips) {
      if (!inRange(c)) continue;
      const tr = trackById[c.trackId];
      if (!tr || tr.muted) continue;
      if (c.volume <= 0) continue;
      const m = mediaById[c.mediaId];
      if (!m || !m.hasAudio) continue;
      if (c.type !== 'audio' && c.type !== 'video') continue;
      if (c.type === 'video' && tr.hidden) continue;
      let idx = clipInput[c.id];
      if (idx === undefined) idx = addInput(['-ss', String(r(c.in)), '-t', String(r(c.duration * c.speed + 0.1)), '-i', m.path]);
      const chain = ['aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', 'asetpts=PTS-STARTPTS', ...atempoChain(c.speed), `atrim=duration=${r(c.duration)}`];
      if (Math.abs(c.volume - 1) > 1e-3) chain.push(`volume=${r(c.volume)}`);
      if (c.fadeIn > 0) chain.push(`afade=t=in:st=0:d=${r(c.fadeIn)}`);
      if (c.fadeOut > 0) chain.push(`afade=t=out:st=${r(Math.max(0, c.duration - c.fadeOut))}:d=${r(c.fadeOut)}`);
      const ms = Math.round(c.start * 1000);
      if (ms > 0) chain.push(`adelay=${ms}|${ms}`);
      graph.push(`[${idx}:a]${chain.join(',')}[a${an}]`);
      alabels.push(`[a${an}]`); an++;
    }
    graph.push(`${alabels.join('')}amix=inputs=${alabels.length}:duration=first:dropout_transition=0:normalize=0,atrim=start=${r(rs)}:end=${r(re)},asetpts=PTS-STARTPTS[aout]`);
  }

  args.push('-filter_complex_script', '__GRAPH__');
  if (fmt.video) args.push('-map', '[vout]');
  if (wantAudio) args.push('-map', '[aout]');
  const q = opts.quality || 'high';
  const pick = (h, m, l) => String(q === 'high' ? h : q === 'medium' ? m : l);
  const enc = opts.encoder || 'cpu';
  switch (fmt.id) {
    case 'mp4': case 'mov': case 'mp4-hevc': {
      const hevc = fmt.id === 'mp4-hevc';
      if (enc === 'nvenc') args.push('-c:v', hevc ? 'hevc_nvenc' : 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', pick(19, 24, 30), '-b:v', '0');
      else if (enc === 'qsv') args.push('-c:v', hevc ? 'hevc_qsv' : 'h264_qsv', '-global_quality', pick(20, 25, 31));
      else if (enc === 'amf') args.push('-c:v', hevc ? 'hevc_amf' : 'h264_amf', '-rc', 'cqp', '-qp_i', pick(19, 24, 30), '-qp_p', pick(21, 26, 32));
      else if (hevc) args.push('-c:v', 'libx265', '-preset', 'medium', '-crf', pick(20, 26, 31));
      else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', pick(18, 23, 28));
      if (hevc) args.push('-tag:v', 'hvc1');
      args.push('-pix_fmt', 'yuv420p', '-r', String(opts.fps || FPS), '-c:a', 'aac', '-b:a', pick('256k', '192k', '128k'), '-movflags', '+faststart');
      break;
    }
    case 'webm':
      args.push('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', pick(28, 34, 40), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-r', String(opts.fps || FPS), '-c:a', 'libopus', '-b:a', '160k');
      break;
    case 'gif': args.push('-loop', '0'); break;
    case 'mp3': args.push('-c:a', 'libmp3lame', '-b:a', pick('320k', '192k', '128k')); break;
    case 'wav': args.push('-c:a', 'pcm_s16le'); break;
  }
  args.push('-t', String(r(duration)), opts.output);
  return { args, graph: graph.join(';\n'), duration };
}
