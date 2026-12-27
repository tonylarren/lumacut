// Beat sync in the real app. Run `npm test` first (it creates test/out/song_128.mp3 and the clips).
//   npm run build && xvfb-run node test/e2e-beats.cjs
const { _electron: electron } = require('playwright');
const path = require('path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'test', 'out');
const shots = process.env.SHOTS || out;
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`); if (!ok) failures++; };
const P = 60 / 128; // the test song is 128 BPM, first kick at 0

(async () => {
  const app = await electron.launch({ executablePath: require(path.join(root, 'node_modules', 'electron')), args: [root, '--no-sandbox'] });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('[pageerror]', e.message));
  win.on('console', (m) => { if (m.type() === 'error') console.log('[renderer error]', m.text()); });
  await win.setViewportSize({ width: 1600, height: 960 }).catch(() => {});
  await win.waitForSelector('.topbar');
  const S = (fn, arg) => win.evaluate(fn, arg);
  const clips = () => S(() => window.__lumacutStore.getState().project.clips.map((c) => ({ id: c.id, name: c.name, start: c.start, duration: c.duration, trackId: c.trackId })));
  const onBeat = (t) => Math.abs(t / P - Math.round(t / P)) * P < 0.012;

  await S(async (f) => { await window.__lumacutStore.getState().importFiles(f); }, ['song_128.mp3', 'src_video.mp4', 'src_red.mp4', 'src_gray.mp4'].map((f) => path.join(out, f)));
  await S(() => {
    const s = window.__lumacutStore.getState(); s.setZoom(100);
    const [song, vid, red] = s.project.media;
    const a1 = s.project.tracks.find((t) => t.type === 'audio').id, v1 = s.project.tracks.filter((t) => t.type === 'video').slice(-1)[0].id;
    s.placeMedia([song.id], a1, 0); s.placeMedia([vid.id, red.id], v1, 0); window.__lumacutStore.getState().select([]);
  });

  console.log('Detect');
  await win.click('button.tab:has-text("Beats")');
  await win.click('.beat-panel button:has-text("Detect beats")');
  await win.waitForSelector('.beat-bpm b', { timeout: 30000 });
  const bpm = +(await win.textContent('.beat-bpm b'));
  check(Math.abs(bpm - 128) <= 1, `panel shows ${bpm} BPM`);
  await win.waitForTimeout(300);
  const ticks = await win.locator('.beat-ticks i').count();
  check(ticks >= 55, `beat ticks drawn on the song clip (${ticks})`);
  check(await win.locator('.beat-guide').count() > 10, 'beat guide lines across the timeline');
  await win.screenshot({ path: path.join(shots, 'ui_beats.png') });
  await win.click('.beat-panel .seg button:has-text("Every bar")');
  const bars = await win.locator('.beat-ticks i').count();
  check(Math.abs(bars - ticks / 4) <= 2, `"Every bar" shows one marker per bar (${bars})`);
  await win.click('.beat-panel .seg button:has-text("Every beat")');

  console.log('Cut on beats');
  await win.click('.beat-panel button:has-text("Cut video on beats")');
  let cs = (await clips()).filter((c) => !c.name.includes('song'));
  const cutPoints = [...new Set(cs.flatMap((c) => [c.start, c.start + c.duration]).map((t) => +t.toFixed(4)))].filter((t) => ![0, 6, 14].some((o) => Math.abs(o - t) < 1e-3));
  const cutsOk = cutPoints.length >= 25 && cutPoints.every(onBeat);
  check(cutsOk, `video cut into ${cs.length} clips, all ${cutPoints.length} cuts on a beat`);
  await win.click('.viewer-stage', { position: { x: 5, y: 5 } }); await win.keyboard.press('Control+z');
  check((await clips()).length === 3, 'undo restores the clips');

  console.log('Beat montage');
  await S(() => { const s = window.__lumacutStore.getState(); const g = s.project.media.find((m) => m.name === 'src_gray.mp4'); const v1 = s.project.tracks.filter((t) => t.type === 'video').slice(-1)[0].id; s.placeMedia([g.id], v1, 20); s.select([]); });
  await win.click('.beat-panel .beat-action:has-text("Beat montage") .seg button:has-text("2")');
  await win.click('.beat-panel button:has-text("Fit clips to beats")');
  cs = (await clips()).filter((c) => !c.name.includes('song')).sort((a, b) => a.start - b.start);
  const ok = cs.every((c, i) => Math.abs(c.duration - 2 * P) < 0.01 && Math.abs(c.start - 2 * P * i) < 0.01);
  check(ok, `3 clips laid back to back, 2 beats each, changing on the beat (${cs.map((c) => c.start.toFixed(3)).join(', ')})`);

  console.log('Markers & navigation');
  await S(() => window.__lumacutStore.getState().setPlayhead(1.234));
  await win.click('.viewer-stage', { position: { x: 5, y: 5 } }); await win.keyboard.press('m');
  check((await S(() => window.__lumacutStore.getState().project.markers.length)) === 1 && await win.locator('.marker-flag').count() === 1, 'M adds a marker (flag on the ruler)');
  await S(() => window.__lumacutStore.getState().setPlayhead(0.1));
  await win.keyboard.press('Shift+ArrowDown');
  let ph = await S(() => window.__lumacutStore.getState().playhead);
  check(Math.abs(ph - P) < 0.012, `Shift+↓ jumps to the next beat (${ph.toFixed(3)})`);
  await S(() => window.__lumacutStore.getState().setPlayhead(1.2));
  await win.keyboard.press('Shift+ArrowDown');
  ph = await S(() => window.__lumacutStore.getState().playhead);
  check(Math.abs(ph - 1.234) < 0.002, `…and stops at markers too (${ph.toFixed(3)})`);
  await win.keyboard.press('Shift+m');
  check((await S(() => window.__lumacutStore.getState().project.markers.length)) === 0, 'Shift+M removes it');

  console.log('Snapping to beats');
  await S(() => { const s = window.__lumacutStore.getState(); const c = s.project.clips.filter((x) => !x.name.includes('song')).sort((a, b) => b.start - a.start)[0]; s.updateClip(c.id, (x) => { x.start = 9.6; }); s.select([]); });
  const last = (await clips()).filter((c) => !c.name.includes('song')).sort((a, b) => b.start - a.start)[0];
  const box = await win.locator(`.clip`).filter({ hasText: last.name }).last().boundingBox();
  const dx = (10 * P - 0.03 - last.start) * 100; // drop ~3 px before beat 10
  await win.mouse.move(box.x + 20, box.y + box.height / 2); await win.mouse.down();
  for (let i = 1; i <= 8; i++) await win.mouse.move(box.x + 20 + (dx * i) / 8, box.y + box.height / 2);
  await win.mouse.up();
  const moved = (await clips()).find((c) => c.id === last.id);
  const bt = await S(() => window.__lumacutStore.getState().beatTimes({ every: 1 }));
  const startOn = bt.some((t) => Math.abs(t - moved.start) < 1e-3), endOn = bt.some((t) => Math.abs(t - (moved.start + moved.duration)) < 1e-3);
  check(startOn || endOn, `dragging near beats snaps a clip edge exactly onto a detected beat (start ${moved.start.toFixed(3)}${startOn ? ' ✓' : ''}, end ${(moved.start + moved.duration).toFixed(3)}${endOn ? ' ✓' : ''})`);

  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.__forceClose = true; w.close(); });
  await app.close().catch(() => {});
  console.log(failures ? `${failures} check(s) FAILED` : 'Beats E2E OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
