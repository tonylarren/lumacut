// Drives the real Electron app: import media, build a timeline, play, and export.
// Run after `npm test` (which creates the sample media):  xvfb-run node test/e2e.cjs
const { _electron: electron } = require('playwright');
const path = require('path');
const fs = require('fs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const out = path.join(root, 'test', 'out');
  const shots = process.env.SHOTS || out;
  const exportBase = path.join(out, 'e2e_export');
  for (const ext of ['mp4']) try { fs.unlinkSync(exportBase + '.' + ext); } catch {}
  const app = await electron.launch({ executablePath: require(path.join(root, 'node_modules', 'electron')), args: [root, '--no-sandbox'], env: { ...process.env, LUMACUT_E2E_OUT: exportBase } });
  const win = await app.firstWindow();
  win.on('console', (m) => { if (m.type() === 'error') console.log('[renderer error]', m.text()); });
  win.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await win.setViewportSize({ width: 1600, height: 960 }).catch(() => {});
  await win.waitForSelector('.topbar');
  await win.screenshot({ path: path.join(shots, 'ui_empty.png') });

  const files = ['src_video.mp4', 'src_vertical.mov', 'src_image.png', 'src_music.mp3'].map((f) => path.join(out, f));
  await win.evaluate(async (files) => { await window.__lumacutStore.getState().importFiles(files); }, files);
  const media = await win.evaluate(() => window.__lumacutStore.getState().project.media.map((m) => ({ name: m.name, kind: m.kind, d: m.duration, thumb: !!m.thumb, wave: !!m.wave })));
  console.log('imported:', JSON.stringify(media));
  if (media.length !== 4) throw new Error('import failed');

  await win.evaluate(() => {
    const s = window.__lumacutStore.getState();
    const [v, vert, img, music] = s.project.media;
    s.addMediaToTimeline(v.id);
    s.addMediaToTimeline(vert.id);
    const p = window.__lumacutStore.getState().project;
    const v2 = p.tracks.find((t) => t.type === 'video');
    s.addMediaToTimeline(img.id, v2.id, 1);
    s.addMediaToTimeline(music.id);
    window.__lumacutStore.getState().setPlayhead(2.2);
    s.addText({ text: { content: 'LumaCut Demo', size: 120, weight: 800, color: '#ffffff', strokeWidth: 4, strokeColor: '#000000' }, transform: { y: -330 } });
  });
  // apply a look to the first video clip and a transform to the image via the store
  await win.evaluate(() => {
    const st = window.__lumacutStore.getState();
    const clips = st.project.clips;
    const vid = clips.find((c) => c.type === 'video');
    const im = clips.find((c) => c.type === 'image');
    st.updateClip(im.id, (c) => { c.transform.scale = 0.45; c.transform.x = 560; c.transform.y = 180; c.transform.rotation = -8; c.transitionIn = { type: 'fade', duration: 0.5 }; });
    st.select([vid.id]);
  });
  await win.click('button.tab:has-text("Filters")');
  await win.click('button.filter-preset:has-text("Teal & Orange")');
  await win.waitForTimeout(800);
  await win.screenshot({ path: path.join(shots, 'ui_edit.png') });

  // Split via keyboard at the playhead, then undo
  await win.evaluate(() => window.__lumacutStore.getState().setPlayhead(3));
  await win.click('.viewer-stage', { position: { x: 5, y: 5 } });
  await win.keyboard.press('s');
  const n1 = await win.evaluate(() => window.__lumacutStore.getState().project.clips.length);
  await win.keyboard.press('Control+z');
  const n2 = await win.evaluate(() => window.__lumacutStore.getState().project.clips.length);
  console.log(`split: ${n1} clips, after undo: ${n2}`);

  // Playback for ~1.5 s
  await win.evaluate(() => window.__lumacutStore.getState().setPlayhead(0.5));
  await win.keyboard.press('Space');
  await win.waitForTimeout(1500);
  await win.keyboard.press('Space');
  const ph = await win.evaluate(() => window.__lumacutStore.getState().playhead);
  console.log('playhead after playback:', ph.toFixed(2));
  await win.evaluate(() => { const s = window.__lumacutStore.getState(); s.select([s.project.clips.find((c) => c.type === 'text').id]); s.setPlayhead(4.6); });
  await win.waitForTimeout(700);
  await win.screenshot({ path: path.join(shots, 'ui_text.png') });

  // Export through the dialog
  await win.keyboard.press('Control+e');
  await win.waitForSelector('.modal');
  await win.screenshot({ path: path.join(shots, 'ui_export_dialog.png') });
  await win.click('.modal-foot button.primary');
  await win.waitForSelector('.export-msg:has-text("Exported to"), .export-msg:has-text("failed")', { timeout: 120000 });
  const msg = await win.textContent('.export-msg');
  console.log('export:', msg.slice(0, 160));
  await win.screenshot({ path: path.join(shots, 'ui_export_done.png') });
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.__forceClose = true; w.close(); });
  await app.close().catch(() => {});
  if (!/Exported to/.test(msg)) process.exit(1);
  console.log('E2E OK');
})().catch((e) => { console.error(e); process.exit(1); });
