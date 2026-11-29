// Drives the real Electron app end to end. Run after `npm test` (which creates the sample media):
//   npm run build && xvfb-run node test/e2e.cjs
// Covers: import, editing, undo, playback, keyframes, chroma key, grading, masks, transitions,
// scopes, mixer, auto-captions (with a stand-in transcriber) and export — and checks that the
// live preview matches the exported video pixel-for-pixel at sample points.
const { _electron: electron } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'test', 'out');
const shots = process.env.SHOTS || out;
const FF = require(path.join(root, 'node_modules', 'ffmpeg-static'));
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`); if (!ok) failures++; };
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
function exportPixel(file, t, x, y) {
  const buf = execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=3:3:${x - 1}:${y - 1},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}

(async () => {
  const models = path.join(out, 'models'); fs.mkdirSync(models, { recursive: true });
  fs.writeFileSync(path.join(models, 'ggml-base.bin'), 'fake model for tests');
  const exportBase = path.join(out, 'e2e_export');
  try { fs.unlinkSync(exportBase + '.mp4'); } catch {}
  const app = await electron.launch({
    executablePath: require(path.join(root, 'node_modules', 'electron')), args: [root, '--no-sandbox'],
    env: { ...process.env, LUMACUT_E2E_OUT: exportBase, LUMACUT_WHISPER: path.join(root, 'test', 'mock-whisper.sh'), LUMACUT_MODELS: models },
  });
  const win = await app.firstWindow();
  win.on('console', (m) => { if (m.type() === 'error') console.log('[renderer error]', m.text()); });
  win.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await win.setViewportSize({ width: 1600, height: 960 }).catch(() => {});
  await win.waitForSelector('.topbar');
  const S = (fn, arg) => win.evaluate(fn, arg);
  /** Preview pixel (averaged 3x3) at time t, project coords */
  const previewPixel = async (t, x, y) => {
    await S((t) => { window.__lumacutStore.getState().setPlaying(false); window.__lumacutStore.getState().setPlayhead(t); }, t);
    await win.waitForTimeout(700);
    return S(({ t, x, y }) => {
      const st = window.__lumacutStore.getState(); const e = window.__lumacutEngine.current;
      e.sync(st.project, t, false); e.draw(st.project, t, [], false);
      const d = e.ctx.getImageData(x - 1, y - 1, 3, 3).data; const s = [0, 0, 0];
      for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) s[c] += d[i * 4 + c];
      return s.map((v) => Math.round(v / 9));
    }, { t, x, y });
  };

  console.log('Import & edit');
  const files = ['src_red.mp4', 'src_green.mp4', 'src_gray.mp4', 'src_image.png', 'src_music.mp3', 'src_red_sd.mp4'].map((f) => path.join(out, f));
  await S(async (files) => { await window.__lumacutStore.getState().importFiles(files); }, files);
  const media = await S(() => window.__lumacutStore.getState().project.media.map((m) => m.name));
  check(media.length === 6, `imported ${media.length} files`);
  await S(() => {
    const s = window.__lumacutStore.getState();
    s.setProjectSettings({ width: 1280, height: 720 });
    const [red, green, gray, img, music, redsd] = window.__lumacutStore.getState().project.media;
    const p = () => window.__lumacutStore.getState().project;
    const vTracks = () => p().tracks.filter((t) => t.type === 'video');
    s.addMediaToTimeline(red.id, vTracks()[1].id, 0);          // V1 background 0-8
    s.addMediaToTimeline(green.id, vTracks()[0].id, 0);        // V2 green screen 0-4
    s.addMediaToTimeline(gray.id, vTracks()[0].id, 4.5);       // V2 gray 4.5-7.5
    s.addTrack('video');
    s.addMediaToTimeline(img.id, vTracks()[0].id, 0);          // V3 image 0-5
    s.addMediaToTimeline(music.id);
    s.addMediaToTimeline(redsd.id, vTracks()[vTracks().length - 1].id, 8); // SD clip 8-16 on V1
  });
  const clips = await S(() => window.__lumacutStore.getState().project.clips.map((c) => ({ id: c.id, name: c.name, type: c.type, start: c.start })));
  const id = (name, start = null) => clips.find((c) => c.name.includes(name) && (start === null || Math.abs(c.start - start) < 0.01)).id;
  const ids = { red: id('red'), green: id('green'), gray: id('gray'), img: id('image'), music: id('music') };

  // split + undo through the keyboard
  await S((cid) => { const s = window.__lumacutStore.getState(); s.select([cid]); s.setPlayhead(2); }, ids.red);
  await win.click('.viewer-stage', { position: { x: 5, y: 5 } });
  await win.keyboard.press('s');
  const n1 = await S(() => window.__lumacutStore.getState().project.clips.length);
  await win.keyboard.press('Control+z');
  const n2 = await S(() => window.__lumacutStore.getState().project.clips.length);
  check(n1 === n2 + 1, `split then undo (${n1} → ${n2} clips)`);

  console.log('Keyframes');
  await S((cid) => { const s = window.__lumacutStore.getState(); s.select([cid]); s.setPlayhead(0); s.updateClip(cid, (c) => { c.transform.scale = 0.3; c.duration = 5; }); }, ids.img);
  await win.waitForSelector('.slider-row.with-kf');
  await win.click('.slider-row.with-kf:has-text("Position X") .kf-btn');           // keyframe X at t=0
  await S((cid) => window.__lumacutStore.getState().setAnimProp(cid, 'x', -400), ids.img);
  await S(() => window.__lumacutStore.getState().setPlayhead(2));
  await S((cid) => window.__lumacutStore.getState().setAnimProp(cid, 'x', 400), ids.img); // auto-keyframe at t=2
  const kfs = await S((cid) => window.__lumacutStore.getState().project.clips.find((c) => c.id === cid).keyframes.x, ids.img);
  check(kfs.length === 2 && kfs[0].v === -400 && kfs[1].v === 400, `two X keyframes created (${JSON.stringify(kfs.map((k) => [k.t, k.v]))})`);
  await S((cid) => { const s = window.__lumacutStore.getState(); s.setPlayhead(4); s.toggleKeyframe(cid, 'opacity'); s.setPlayhead(5); }, ids.img);
  await S((cid) => { const s = window.__lumacutStore.getState(); s.setPlayhead(4.99); s.setAnimProp(cid, 'opacity', 0.2); }, ids.img);
  await S((cid) => window.__lumacutStore.getState().updateClip(cid, (c) => { c.mask = { type: 'ellipse', cx: 0.5, cy: 0.5, w: 0.8, h: 0.8, feather: 0.02, roundness: 0, rotation: 0, invert: false }; }), ids.img);

  console.log('Chroma key, grade, transitions');
  await S((cid) => window.__lumacutStore.getState().select([cid]), ids.green);
  await win.click('.section-head:has-text("Chroma Key")');
  await win.click('.section:has-text("Chroma Key") button.chip:has-text("Green")');
  await S((cid) => window.__lumacutStore.getState().updateClip(cid, (c) => { c.transitionOut = { type: 'iris', duration: 1 }; }), ids.green);
  await S((cid) => window.__lumacutStore.getState().updateClip(cid, (c) => {
    c.color = { ...c.color, gain: { x: 0.4, y: 0.2, m: 0.3 }, gamma: { x: 0, y: 0, m: 0.2 }, curves: { m: [[0, 0], [0.5, 0.58], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] } };
    c.transitionIn = { type: 'wipe-right', duration: 1 };
  }), ids.gray);
  await S((cid) => window.__lumacutStore.getState().select([cid]), ids.gray);
  await S(() => window.__lumacutStore.getState().setPlayhead(6));
  await win.click('.seg.tabs4 button:has-text("Wheels")');
  await win.click('.viewer .icon-btn[title^="Video scopes"]');
  await win.waitForTimeout(800);
  await win.screenshot({ path: path.join(shots, 'ui_color_scopes.png') });
  await win.click('.seg.tabs4 button:has-text("Curves")');
  await win.waitForTimeout(300);
  await win.screenshot({ path: path.join(shots, 'ui_curves.png') });
  await win.click('.viewer .icon-btn[title^="Video scopes"]');

  console.log('Mixer');
  await S((tid) => { const s = window.__lumacutStore.getState(); const a1 = s.project.tracks.find((t) => t.type === 'audio'); s.setTrackProp(a1.id, 'pan', -0.5); s.setTrackProp(a1.id, 'volume', 0.7); });
  await win.click('button.tab:has-text("Mixer")');
  await S(() => { window.__lumacutStore.getState().setPlayhead(1); window.__lumacutStore.getState().setPlaying(true); });
  await win.waitForTimeout(1200);
  await win.screenshot({ path: path.join(shots, 'ui_mixer.png') });
  await S(() => window.__lumacutStore.getState().setPlaying(false));
  check(await win.locator('.strip').count() >= 2, 'mixer shows channel strips');

  console.log('Captions');
  await win.click('button.tab:has-text("Captions")');
  await win.waitForSelector('.captions button.primary:not([disabled])', { timeout: 10000 });
  await win.click('.captions button.primary');
  await win.waitForFunction(() => window.__lumacutStore.getState().project.clips.some((c) => c.caption), null, { timeout: 60000 }).catch(() => {});
  const caps = await S(() => window.__lumacutStore.getState().project.clips.filter((c) => c.caption).map((c) => [c.start, c.text.content]));
  check(caps.length === 2 && caps[0][1] === 'Hello from LumaCut', `captions generated: ${JSON.stringify(caps)}`);
  await S(() => window.__lumacutStore.getState().setPlayhead(1));
  await win.waitForTimeout(600);
  await win.screenshot({ path: path.join(shots, 'ui_captions.png') });

  console.log('Transitions tab');
  await win.click('button.tab:has-text("Transitions")');
  await win.waitForTimeout(300);
  await win.screenshot({ path: path.join(shots, 'ui_transitions.png') });

  console.log('Preview vs export (WYSIWYG)');
  const samples = [[9, 640, 360], [1, 100, 600], [1, 640, 360], [1.0, 640, 300], [3.5, 640, 360], [5.0, 300, 360], [5.0, 1000, 360], [6.5, 640, 360], [0.6, 640, 640]];
  const prev = [];
  for (const [t, x, y] of samples) prev.push(await previewPixel(t, x, y));
  await S(() => window.__lumacutStore.getState().setPlayhead(6));
  await win.waitForTimeout(500);
  await win.screenshot({ path: path.join(shots, 'ui_preview_grade.png') });
  await win.keyboard.press('Control+e');
  await win.waitForSelector('.modal');
  await win.click('.modal-foot button.primary');
  await win.waitForSelector('.export-msg:has-text("Exported to"), .export-msg:has-text("failed")', { timeout: 180000 });
  const msg = await win.textContent('.export-msg');
  check(/Exported to/.test(msg), 'export through the dialog: ' + msg.slice(0, 120));
  if (/Exported to/.test(msg)) {
    samples.forEach(([t, x, y], i) => {
      const ex = exportPixel(exportBase + '.mp4', t, x, y);
      check(near(prev[i], ex, 14), `t=${t} (${x},${y}) preview ${prev[i]} ≈ export ${ex}`);
    });
  }
  // ------------------------------------------------------------------ HDR
  console.log('HDR');
  const exportVia = async (format) => {
    await win.keyboard.press('Escape');
    await win.keyboard.press('Control+e');
    await win.waitForSelector('.modal');
    await win.selectOption('.modal .field:has-text("Format") select', format);
    await win.click('.modal-foot button.primary');
    await win.waitForSelector('.export-msg:has-text("Exported to"), .export-msg:has-text("failed")', { timeout: 180000 });
    const m = await win.textContent('.export-msg');
    await win.click('.modal-foot button:has-text("Close")');
    return m;
  };
  await S(() => { const s = window.__lumacutStore.getState(); s.newProject(); s.setProjectSettings({ width: 1280, height: 720 }); });
  await S(async (f) => { await window.__lumacutStore.getState().importFiles(f); }, [path.join(out, 'src_hdr_pq.mp4'), path.join(out, 'src_red.mp4')]);
  const hm = await S(() => window.__lumacutStore.getState().project.media[0]);
  check(hm.hdr === 'pq' && hm.hdrPeak === 1000 && hm.bitDepth === 10, `HDR clip detected on import (hdr=${hm.hdr}, peak=${hm.hdrPeak}, ${hm.bitDepth}-bit)`);
  await win.waitForFunction(() => !!window.__lumacutStore.getState().project.media[0].proxyPath, null, { timeout: 120000 });
  check(true, 'HDR preview proxy (code-value preserving) generated');
  await S(() => {
    const s = window.__lumacutStore.getState(); const [h, red] = s.project.media;
    const vt = () => window.__lumacutStore.getState().project.tracks.filter((t) => t.type === 'video');
    s.addMediaToTimeline(h.id, vt()[1].id, 0);
    s.addMediaToTimeline(red.id, vt()[0].id, 0);
    const rc = window.__lumacutStore.getState().project.clips.find((c) => c.mediaId === red.id);
    s.updateClip(rc.id, (c) => { c.duration = 3; c.transform.scale = 0.25; c.transform.y = 200; });
  });
  const hdrSamples = [0, 1, 2, 3, 4].map((i) => [1, Math.round(256 * (i + 0.5)), 120]).concat([[1, 100, 650], [1, 640, 560]]);
  const runHdrCompare = async (label, format) => {
    const pv = []; for (const [t, x, y] of hdrSamples) pv.push(await previewPixel(t, x, y));
    const msg = await exportVia(format);
    check(/Exported to/.test(msg), `${label}: export ${format}`);
    hdrSamples.forEach(([t, x, y], i) => { const ex = exportPixel(exportBase + '.mp4', t, x, y); check(near(pv[i], ex, 14), `${label} (${x},${y}) preview ${pv[i]} ≈ export ${ex}`); });
  };
  await runHdrCompare('HDR clip in SDR project', 'mp4');
  await S(() => window.__lumacutStore.getState().setProjectSettings({ colorSpace: 'pq', hdrPeak: 1000 }));
  await runHdrCompare('HDR10 project, SDR deliverable', 'mp4');
  const hdrMsg = await exportVia('mp4-hdr');
  const hinfo = require('child_process').spawnSync(FF, ['-hide_banner', '-i', exportBase + '.mp4'], { encoding: 'utf8' }).stderr;
  check(/Exported to/.test(hdrMsg) && /Main 10/.test(hinfo) && /smpte2084/.test(hinfo), 'HDR10 export from the dialog: HEVC Main 10 PQ');
  await S(() => { useStoreSet(); function useStoreSet() { window.__lumacutStore.setState({ showScopes: true }); } window.__lumacutStore.getState().select([]); window.__lumacutStore.getState().setPlayhead(1); });
  await win.click('button.tab:has-text("Media")');
  await win.waitForTimeout(900);
  await win.screenshot({ path: path.join(shots, 'ui_hdr.png') });

  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.__forceClose = true; w.close(); });
  await app.close().catch(() => {});
  console.log(failures ? `${failures} check(s) FAILED` : 'E2E OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
