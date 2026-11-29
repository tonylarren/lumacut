// Builds an FFmpeg command (inputs + filter_complex script + helper files) from a project.
import { isVisual, projectDuration, visualTrackOrder } from './model.js';
import { isIdentityColor, bakeLut, bakeInput, cubeText, isGreenish } from './color.js';
import { clipAnim, kfAst, WIPE_EDGE } from './animation.js';
import { E, evaluate, toFF, isConst } from './expr.js';
import { hasMask } from './mask.js';
import { clipSourceSpace, clipSourcePeak, inputTransform, displayTransform, hexToWorking } from './hdr.js';

export const EXPORT_FORMATS = [
  { id: 'mp4-hdr', name: 'MP4 · HEVC 10-bit HDR', ext: 'mp4', video: true, hdr: true },
  { id: 'mov-hdr', name: 'QuickTime MOV · HEVC 10-bit HDR', ext: 'mov', video: true, hdr: true },
  { id: 'webm-hdr', name: 'WebM · VP9 10-bit HDR', ext: 'webm', video: true, hdr: true },
  { id: 'mp4', name: 'MP4 (H.264)', ext: 'mp4', video: true },
  { id: 'mp4-hevc', name: 'MP4 (H.265 / HEVC)', ext: 'mp4', video: true },
  { id: 'mov', name: 'QuickTime MOV (H.264)', ext: 'mov', video: true },
  { id: 'webm', name: 'WebM (VP9 + Opus)', ext: 'webm', video: true },
  { id: 'gif', name: 'Animated GIF', ext: 'gif', video: true, noAudio: true },
  { id: 'mp3', name: 'Audio only · MP3', ext: 'mp3', video: false },
  { id: 'wav', name: 'Audio only · WAV', ext: 'wav', video: false },
  { id: 'wav16k', name: 'Speech WAV (16 kHz mono)', ext: 'wav', video: false, hidden: true },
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

/** Base (scale = 1) box of a clip in project pixels. textSize = {w,h} for text clips. */
export function baseBox(clip, media, W, H, textSize) {
  if (clip.type === 'text') return { w: textSize ? textSize.w : W, h: textSize ? textSize.h : H };
  const mw = (media && media.width) || W, mh = (media && media.height) || H;
  const base = Math.min(W / mw, H / mh);
  return { w: mw * base, h: mh * base };
}
/** Fitted (contain) size of media in frame, times the clip's static scale. */
export function clipBox(clip, media, W, H) {
  const b = baseBox(clip, media, W, H);
  return { w: b.w * clip.transform.scale, h: b.h * clip.transform.scale };
}
/** Max value of an expression over the clip (sampled per frame). */
export function exprRange(ast, duration, fps) {
  if (isConst(ast)) return { min: ast, max: ast };
  let min = Infinity, max = -Infinity;
  const n = Math.max(1, Math.ceil(duration * fps));
  for (let i = 0; i <= n; i++) { const v = evaluate(ast, Math.min(duration, i / fps)); if (v < min) min = v; if (v > max) max = v; }
  return { min, max };
}
/**
 * Color matrix the preview (Chromium) uses to decode a video: its tag, else BT.709 for HD / BT.601 for SD.
 * The export re-encodes non-601 YUV to 601 values with `colormatrix`, so FFmpeg's default YUV->RGB
 * conversion matches the preview on every FFmpeg version.
 */
export function colorMatrixFilters(media) {
  if (!media || media.kind !== 'video') return [];
  if (media.pixFmt && !/^yuv/.test(media.pixFmt)) return [];
  if (media.pixFmt && /^yuva/.test(media.pixFmt)) return [];
  const m = media.colorMatrix || ((media.height || 0) >= 720 ? 'bt709' : 'bt601');
  const src = { bt709: 'bt709', bt2020nc: 'bt2020', bt2020c: 'bt2020', fcc: 'fcc', smpte240m: 'smpte240m' }[m];
  return src ? ['format=yuv444p', `colormatrix=src=${src}:dst=bt601`] : [];
}

/** Track audibility (mute + solo). */
export function audibleTracks(project) {
  const anySolo = project.tracks.some((t) => t.solo);
  return Object.fromEntries(project.tracks.map((t) => [t.id, !t.muted && (!anySolo || t.solo)]));
}
/** Equal-power stereo pan gains, identical to the Web Audio StereoPannerNode used in the preview. */
export function panMatrix(pan) {
  const p = Math.max(-1, Math.min(1, pan || 0));
  if (p <= 0) { const x = p + 1; const gl = Math.cos((x * Math.PI) / 2), gr = Math.sin((x * Math.PI) / 2); return { ll: 1, lr: gl, rl: 0, rr: gr }; }
  const gl = Math.cos((p * Math.PI) / 2), gr = Math.sin((p * Math.PI) / 2);
  return { ll: gl, lr: 0, rl: gr, rr: 1 };
}

function wipeDistance(type) {
  switch (type) {
    case 'wipe-right': return 'X/W';
    case 'wipe-left': return '(1-X/W)';
    case 'wipe-down': return 'Y/H';
    case 'wipe-up': return '(1-Y/H)';
    default: return 'hypot(X-W/2,Y-H/2)/(hypot(W,H)/2)';
  }
}

/**
 * @param project  the project
 * @param opts     { format, quality, encoder, width, height, fps, rangeStart, rangeEnd, output }
 * @param assets   { text: {clipId: {path, w, h}}, mask: {clipId: path}, luts: {path: parsedLut} }
 * @returns { args, files: [{name, content}], duration } — run FFmpeg with cwd = folder holding `files`.
 */
export function buildExport(project, opts, assets = {}) {
  const W = project.width, H = project.height, FPS = project.fps;
  const fmt = EXPORT_FORMATS.find((f) => f.id === opts.format) || EXPORT_FORMATS[0];
  const total = Math.max(0.1, projectDuration(project));
  const rs = Math.max(0, opts.rangeStart || 0);
  const re = Math.min(total, opts.rangeEnd > rs ? opts.rangeEnd : total);
  const duration = re - rs;
  const mediaById = Object.fromEntries(project.media.map((m) => [m.id, m]));
  const trackById = Object.fromEntries(project.tracks.map((t) => [t.id, t]));
  const textA = assets.text || {}, maskA = assets.mask || {}, lutA = assets.luts || {};
  const work = project.colorSpace || 'sdr';
  const deep = work !== 'sdr'; // HDR project: 16-bit clip processing + 10-bit 4:4:4 compositing
  const hdrPeak = project.hdrPeak || 1000;
  const hdrOut = deep && fmt.hdr;
  if (fmt.hdr && !deep) throw new Error('HDR formats need an HDR project (Project settings → Color space)');
  const args = [], graph = [], files = [];
  let inputIdx = 0;
  const addInput = (a) => { args.push(...a); return inputIdx++; };
  const inRange = (c) => !c.disabled && c.start < re && c.start + c.duration > rs;

  // ---------- VIDEO ----------
  const clipInput = {};
  if (fmt.video) {
    const bg = hexToWorking(project.background || '#000000', work).replace('#', '0x');
    if (deep) graph.push(`color=c=${bg}:s=${W}x${H}:r=${FPS}:d=${r(total + 0.5)},format=rgba64le,scale=out_color_matrix=bt2020:out_range=tv,format=yuv444p10le[base0]`);
    else graph.push(`color=c=${bg}:s=${W}x${H}:r=${FPS}:d=${r(total + 0.5)},format=rgba[base0]`);
    let cur = 'base0'; let n = 0;
    for (const track of visualTrackOrder(project)) {
      if (track.hidden) continue;
      const clips = project.clips.filter((c) => c.trackId === track.id && isVisual(c) && inRange(c)).sort((a, b) => a.start - b.start);
      for (const c of clips) {
        const m = mediaById[c.mediaId];
        const chain = [];
        const pre = []; // statements before the main chain (mask inputs)
        let idx;
        const anim = clipAnim(c, W, H);
        const sr = exprRange(anim.scale, c.duration, FPS);
        const smax = Math.max(0.01, sr.max);
        if (c.type === 'text') {
          const ta = textA[c.id]; if (!ta) continue;
          idx = addInput(['-loop', '1', '-framerate', String(FPS), '-t', String(r(c.duration)), '-i', ta.path]);
          chain.push(`fps=${FPS}`);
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
        }
        // per-frame commands (opacity / blur animation)
        const cmds = [];
        const box = baseBox(c, m, W, H, textA[c.id]);
        const PW = even(box.w * smax), PH = even(box.h * smax);
        chain.push(`scale=${PW}:${PH}:flags=bicubic`, 'setsar=1');
        // color management: source signal -> working signal (+ grade), baked into one LUT
        const srcSpace = clipSourceSpace(c, m);
        const hdrSrc = c.type === 'video' && srcSpace !== 'sdr';
        const hi = deep || hdrSrc; // process this clip at 16 bits per channel
        const RGBA = hi ? 'rgba64le' : 'rgba';
        if (c.type === 'video' && !hdrSrc) chain.push(...colorMatrixFilters(m));
        chain.push(`format=${RGBA}`); // HDR sources: YUV->RGB uses the file's BT.2020 tag
        // chroma key + spill (on the source signal, BT.601 chroma like the preview shader)
        if (c.key && c.key.enabled && c.type !== 'text') {
          const hex = c.key.color.replace('#', '0x');
          if (hi) chain.push('scale=out_color_matrix=bt601:out_range=tv', 'format=yuva444p16le', `chromakey=color=${hex}:similarity=${r(c.key.similarity)}:blend=${r(c.key.blend)}`, 'scale=in_color_matrix=bt601:in_range=tv', `format=${RGBA}`);
          else chain.push('format=yuva444p', `chromakey=color=${hex}:similarity=${r(c.key.similarity)}:blend=${r(c.key.blend)}`, 'format=rgba');
          if (c.key.spill > 0) {
            const green = isGreenish(c.key.color);
            chain.push(`despill=type=${green ? 'green' : 'blue'}:mix=0.5:expand=0:red=0:green=${green ? r(-c.key.spill) : 0}:blue=${green ? 0 : r(-c.key.spill)}:brightness=0`);
            if (hi) chain.push(`format=${RGBA}`);
          }
        }
        const inFn = inputTransform(srcSpace, work, clipSourcePeak(c, m));
        const grade = c.type !== 'text' && !isIdentityColor(c.color) ? c.color : null;
        // stage 1: source -> working signal (65^3, tetrahedral) · stage 2: the clip's grade
        if (inFn) { files.push({ name: `in_${n}.cube`, content: cubeText(bakeInput(inFn)) }); chain.push(`lut3d=file=in_${n}.cube:interp=tetrahedral`); }
        if (grade) {
          files.push({ name: `grade_${n}.cube`, content: cubeText(bakeLut(grade, grade.lut ? lutA[grade.lut.path] : null, 33)) });
          chain.push(`lut3d=file=grade_${n}.cube:interp=${hi ? 'tetrahedral' : 'trilinear'}`);
        }
        if (hdrSrc && !deep) chain.push('format=rgba'); // tone-mapped to SDR: back to 8-bit compositing
        // shape mask (multiplies alpha)
        let head = `[${idx}:v]`;
        if (hasMask(c) && maskA[c.id] && c.type !== 'text') {
          const mi = addInput(['-loop', '1', '-t', String(r(c.duration + 0.5)), '-i', maskA[c.id]]);
          pre.push(`${head}${chain.join(',')},split[mk${n}a][mk${n}b]`);
          pre.push(`[mk${n}b]alphaextract[mk${n}c]`);
          pre.push(`[${mi}:v]scale=${PW}:${PH},format=${deep ? 'rgba64le' : 'rgba'},alphaextract[mk${n}m]`);
          pre.push(`[mk${n}c][mk${n}m]blend=all_mode=multiply:shortest=1[mk${n}d]`);
          pre.push(`[mk${n}a][mk${n}d]alphamerge[mk${n}e]`);
          head = `[mk${n}e]`; chain.length = 0;
        }
        // wipe / iris transitions (only evaluated inside their window)
        for (const w of anim.wipes) {
          const P = toFF(w.p, 'T');
          chain.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip((${P}*${1 + WIPE_EDGE}-${wipeDistance(w.type)})/${WIPE_EDGE},0,1)':enable='between(t,${r(w.from)},${r(w.to)})'`);
        }
        // blur
        if (isConst(anim.blur)) { if (anim.blur > 0.01) chain.push(`gblur=sigma=${r(anim.blur)}`); }
        else { chain.push(`gblur@b${n}=sigma=${r(Math.max(0, evaluate(anim.blur, 0)))}`); cmds.push({ target: `gblur@b${n}`, key: 'sigma', ast: anim.blur, lo: 0, hi: 200 }); }
        // dynamic scale (keyframes / zoom / spin): resize inside a fixed PWxPH canvas
        let OW = PW, OH = PH;
        if (!isConst(anim.scale)) {
          const sx = toFF(E.div(anim.scale, smax), 't');
          chain.push(`scale=w='max(2,trunc(${PW}*${sx}/2)*2)':h='max(2,trunc(${PH}*${sx}/2)*2)':eval=frame:flags=bicubic`);
          chain.push(`pad=w=${PW}:h=${PH}:x='(ow-iw)/2':y='(oh-ih)/2':color=0x00000000:eval=frame`);
        }
        // rotation
        if (!isConst(anim.rotation)) {
          OW = OH = even(Math.hypot(PW, PH) + 2);
          chain.push(`rotate=a='(${toFF(anim.rotation, 't')})*PI/180':ow=${OW}:oh=${OH}:c=none`);
        } else if (Math.abs(anim.rotation % 360) > 0.01) {
          const a = (anim.rotation * Math.PI) / 180;
          OW = even(Math.abs(PW * Math.cos(a)) + Math.abs(PH * Math.sin(a)));
          OH = even(Math.abs(PW * Math.sin(a)) + Math.abs(PH * Math.cos(a)));
          chain.push(`rotate=${r(a, 6)}:ow=${OW}:oh=${OH}:c=none`);
        }
        // opacity
        if (isConst(anim.opacity)) { if (anim.opacity < 0.999) chain.push(`colorchannelmixer=aa=${r(Math.max(0, anim.opacity))}`); }
        else { chain.push(`colorchannelmixer@o${n}=aa=${r(Math.max(0, Math.min(1, evaluate(anim.opacity, 0))))}`); cmds.push({ target: `colorchannelmixer@o${n}`, key: 'aa', ast: anim.opacity, lo: 0, hi: 1 }); }
        if (cmds.length) {
          const lines = [];
          const steps = Math.ceil(c.duration * FPS);
          const last = {};
          for (let i = 0; i <= steps; i++) {
            const t = i / FPS;
            for (const cm of cmds) {
              const v = r(Math.max(cm.lo, Math.min(cm.hi, evaluate(cm.ast, t))), 4);
              if (last[cm.target] !== v) { lines.push(`${r(t, 4)} ${cm.target} ${cm.key} ${v};`); last[cm.target] = v; }
            }
          }
          const name = `cmd_${n}.txt`;
          files.push({ name, content: lines.join('\n') + '\n' });
          chain.unshift(`sendcmd=f=${name}`);
        }
        if (deep) chain.push('scale=out_color_matrix=bt2020:out_range=tv', 'format=yuva444p10le');
        chain.push(`setpts=PTS-STARTPTS+${r(c.start)}/TB`);
        const label = `v${n}`;
        graph.push(...pre);
        graph.push(`${head}${chain.join(',')}[${label}]`);
        const tl = `(t-${r(c.start)})`;
        const xe = toFF(E.add(W / 2 - OW / 2, anim.x), tl), ye = toFF(E.add(H / 2 - OH / 2, anim.y), tl);
        const next = `base${n + 1}`;
        graph.push(`[${cur}][${label}]overlay=x='${xe}':y='${ye}':eof_action=pass:eval=frame:format=${deep ? 'yuv444p10' : 'rgb'}:enable='between(t,${r(c.start)},${r(c.start + c.duration)})'[${next}]`);
        cur = next; n++;
      }
    }
    const post = [`trim=start=${r(rs)}:end=${r(re)}`, 'setpts=PTS-STARTPTS'];
    const ow = opts.width || W, oh = opts.height || H;
    const size = ow !== W || oh !== H ? `${even(ow)}:${even(oh)}:` : '';
    if (deep && !hdrOut) { // HDR timeline delivered as SDR: tone map with the same transform the viewer uses
      files.push({ name: 'display.cube', content: cubeText(bakeInput(displayTransform(work, hdrPeak))) });
      post.push('scale=in_color_matrix=bt2020:in_range=tv', 'format=rgba64le', 'lut3d=file=display.cube:interp=tetrahedral', 'format=rgba');
    }
    if (fmt.id === 'gif') {
      const gw = Math.min(ow, 720);
      graph.push(`[${cur}]${post.join(',')},fps=${Math.min(FPS, 15)},scale=${gw}:-2:flags=lanczos,split[g1][g2]`);
      graph.push('[g1]palettegen=stats_mode=diff[pal]');
      graph.push('[g2][pal]paletteuse=dither=bayer:bayer_scale=4[vout]');
    } else if (hdrOut) {
      if (size) post.push(`scale=${size}flags=lanczos`);
      post.push('format=yuv420p10le');
      graph.push(`[${cur}]${post.join(',')}[vout]`);
    } else {
      // RGB -> BT.709 limited-range YUV, tagged so players decode it the same way
      post.push(`scale=${size}flags=lanczos:out_color_matrix=bt709:out_range=tv`);
      post.push('format=yuv420p');
      graph.push(`[${cur}]${post.join(',')}[vout]`);
    }
  }

  // ---------- AUDIO ----------
  const wantAudio = !fmt.noAudio;
  if (wantAudio) {
    const audible = audibleTracks(project);
    const alabels = [];
    graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${r(total + 0.5)}[asil]`);
    alabels.push('[asil]');
    let an = 0;
    for (const c of project.clips) {
      if (!inRange(c)) continue;
      const tr = trackById[c.trackId];
      if (!tr || !audible[tr.id]) continue;
      const m = mediaById[c.mediaId];
      if (!m || !m.hasAudio) continue;
      if (c.type !== 'audio' && c.type !== 'video') continue;
      if (c.type === 'video' && tr.hidden) continue;
      const vol = kfAst(c, 'volume');
      if (isConst(vol) && vol <= 0) continue;
      let idx = clipInput[c.id];
      if (idx === undefined) idx = addInput(['-ss', String(r(c.in)), '-t', String(r(c.duration * c.speed + 0.1)), '-i', m.path]);
      const chain = ['aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', 'asetpts=PTS-STARTPTS', ...atempoChain(c.speed), `atrim=duration=${r(c.duration)}`];
      if (!isConst(vol)) chain.push(`volume='max(0,${toFF(vol, 't')})':eval=frame`);
      else if (Math.abs(vol - 1) > 1e-3) chain.push(`volume=${r(vol)}`);
      if (c.fadeIn > 0) chain.push(`afade=t=in:st=0:d=${r(c.fadeIn)}`);
      if (c.fadeOut > 0) chain.push(`afade=t=out:st=${r(Math.max(0, c.duration - c.fadeOut))}:d=${r(c.fadeOut)}`);
      const tv = tr.volume ?? 1;
      if (Math.abs(tv - 1) > 1e-3) chain.push(`volume=${r(tv)}`);
      if (Math.abs(tr.pan || 0) > 1e-3) {
        const pm = panMatrix(tr.pan);
        chain.push(`pan=stereo|c0=${r(pm.ll, 5)}*c0+${r(pm.lr, 5)}*c1|c1=${r(pm.rl, 5)}*c0+${r(pm.rr, 5)}*c1`);
      }
      const ms = Math.round(c.start * 1000);
      if (ms > 0) chain.push(`adelay=${ms}|${ms}`);
      graph.push(`[${idx}:a]${chain.join(',')}[a${an}]`);
      alabels.push(`[a${an}]`); an++;
    }
    const mv = project.masterVolume ?? 1;
    graph.push(`${alabels.join('')}amix=inputs=${alabels.length}:duration=first:dropout_transition=0:normalize=0${Math.abs(mv - 1) > 1e-3 ? `,volume=${r(mv)}` : ''},atrim=start=${r(rs)}:end=${r(re)},asetpts=PTS-STARTPTS[aout]`);
  }

  files.push({ name: 'graph.txt', content: graph.join(';\n') });
  args.push('-filter_complex_script', 'graph.txt');
  if (fmt.video) args.push('-map', '[vout]');
  if (wantAudio) args.push('-map', '[aout]');
  const q = opts.quality || 'high';
  const pick = (h, m, l) => String(q === 'high' ? h : q === 'medium' ? m : l);
  const enc = opts.encoder || 'cpu';
  const trc = work === 'hlg' ? 'arib-std-b67' : 'smpte2084';
  const hdrTags = ['-color_primaries', 'bt2020', '-color_trc', trc, '-colorspace', 'bt2020nc', '-color_range', 'tv'];
  switch (fmt.id) {
    case 'mp4-hdr': case 'mov-hdr': {
      const x265 = [`colorprim=bt2020`, `transfer=${trc}`, 'colormatrix=bt2020nc', 'range=limited', 'repeat-headers=1', 'log-level=error'];
      if (work === 'pq') x265.push('hdr10=1', 'hdr10-opt=1', `master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(${Math.round(hdrPeak * 10000)},1)`, `max-cll=${Math.round(hdrPeak)},${Math.round(hdrPeak * 0.4)}`);
      args.push('-c:v', 'libx265', '-preset', 'medium', '-crf', pick(18, 22, 26), '-profile:v', 'main10', '-pix_fmt', 'yuv420p10le', '-x265-params', x265.join(':'), '-tag:v', 'hvc1', ...hdrTags,
        '-r', String(opts.fps || FPS), '-c:a', 'aac', '-b:a', pick('256k', '192k', '128k'), '-movflags', '+faststart');
      break;
    }
    case 'webm-hdr':
      args.push('-c:v', 'libvpx-vp9', '-profile:v', '2', '-pix_fmt', 'yuv420p10le', '-b:v', '0', '-crf', pick(26, 32, 38), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', ...hdrTags, '-r', String(opts.fps || FPS), '-c:a', 'libopus', '-b:a', '160k');
      break;
    case 'mp4': case 'mov': case 'mp4-hevc': {
      const hevc = fmt.id === 'mp4-hevc';
      if (enc === 'nvenc') args.push('-c:v', hevc ? 'hevc_nvenc' : 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', pick(19, 24, 30), '-b:v', '0');
      else if (enc === 'qsv') args.push('-c:v', hevc ? 'hevc_qsv' : 'h264_qsv', '-global_quality', pick(20, 25, 31));
      else if (enc === 'amf') args.push('-c:v', hevc ? 'hevc_amf' : 'h264_amf', '-rc', 'cqp', '-qp_i', pick(19, 24, 30), '-qp_p', pick(21, 26, 32));
      else if (hevc) args.push('-c:v', 'libx265', '-preset', 'medium', '-crf', pick(20, 26, 31));
      else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', pick(18, 23, 28));
      if (hevc) args.push('-tag:v', 'hvc1');
      args.push('-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-r', String(opts.fps || FPS), '-c:a', 'aac', '-b:a', pick('256k', '192k', '128k'), '-movflags', '+faststart');
      break;
    }
    case 'webm':
      args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', pick(28, 34, 40), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-r', String(opts.fps || FPS), '-c:a', 'libopus', '-b:a', '160k');
      break;
    case 'gif': args.push('-loop', '0'); break;
    case 'mp3': args.push('-c:a', 'libmp3lame', '-b:a', pick('320k', '192k', '128k')); break;
    case 'wav': args.push('-c:a', 'pcm_s16le'); break;
    case 'wav16k': args.push('-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le'); break;
  }
  args.push('-t', String(r(duration)), opts.output);
  return { args, files, duration };
}
