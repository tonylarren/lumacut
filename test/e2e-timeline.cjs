// Timeline interaction test with real mouse/keyboard input in the Electron app.
//   npm run build && xvfb-run node test/e2e-timeline.cjs   (run `npm test` first for sample media)
const { _electron: electron } = require('playwright');
const path = require('path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'test', 'out');
const shots = process.env.SHOTS || out;
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`); if (!ok) failures++; };

(async () => {
  const app = await electron.launch({ executablePath: require(path.join(root, 'node_modules', 'electron')), args: [root, '--no-sandbox'] });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await win.setViewportSize({ width: 1600, height: 960 }).catch(() => {});
  await win.waitForSelector('.topbar');
  const S = (fn, arg) => win.evaluate(fn, arg);
  const state = () => S(() => { const s = window.__lumacutStore.getState(); return { clips: s.project.clips.map((c) => ({ id: c.id, name: c.name, start: +c.start.toFixed(4), duration: +c.duration.toFixed(4), trackId: c.trackId, in: +c.in.toFixed(4) })), tracks: s.project.tracks.map((t) => ({ id: t.id, type: t.type, name: t.name })), selection: s.selection, playhead: s.playhead, zoom: s.zoom, media: s.project.media.length }; });
  const fps = 30, frameOk = (t) => Math.abs(t * fps - Math.round(t * fps)) < 1e-3;

  console.log('Import');
  const video = path.join(out, 'src_video.mp4'), red = path.join(out, 'src_red.mp4'), music = path.join(out, 'src_music.mp3');
  // the bug: the same file imported by two handlers at once must create ONE media item
  await S(async (f) => { const s = window.__lumacutStore.getState(); await Promise.all([s.importFiles([f]), s.importFiles([f])]); }, video);
  check((await state()).media === 1, 'same file dropped/imported twice at once → 1 media item');
  await S(async (f) => { await window.__lumacutStore.getState().importFiles(f); }, [red, music, video]);
  check((await state()).media === 3, 'importing an already-imported file is ignored');
  await win.waitForFunction(() => window.__lumacutStore.getState().project.media.filter((m) => m.kind === 'video').every((m) => m.strip), null, { timeout: 30000 }).catch(() => {});
  await S(() => window.__lumacutStore.getState().setZoom(100)); // 100 px per second
  let s = await state();
  const lane = async (name) => { const id = s.tracks.find((t) => t.name === name).id; return win.locator(`.lane[data-track-id="${id}"]`).boundingBox(); };

  console.log('Drag from the media bin');
  let v1 = await lane('V1');
  await win.dragAndDrop('.media-item:has-text("src_video.mp4")', `.lane[data-track-id="${s.tracks.find((t) => t.name === 'V1').id}"]`, { targetPosition: { x: 200, y: 20 } });
  s = await state();
  let a = s.clips.find((c) => c.name === 'src_video.mp4');
  check(a && Math.abs(a.start - 2) < 0.05 && s.tracks.find((t) => t.id === a.trackId).name === 'V1', `dropped at 2.0s on V1 (start ${a && a.start})`);
  check(frameOk(a.start), 'drop position is frame-accurate');
  // multi-select drag: red + music → video lands on V1 after... use V2
  await win.click('.media-item:has-text("src_red.mp4")');
  await win.click('.media-item:has-text("src_music.mp3")', { modifiers: ['Control'] });
  await win.dragAndDrop('.media-item:has-text("src_red.mp4")', `.lane[data-track-id="${s.tracks.find((t) => t.name === 'V2').id}"]`, { targetPosition: { x: 50, y: 20 } });
  s = await state();
  const b = s.clips.find((c) => c.name === 'src_red.mp4'), mus = s.clips.find((c) => c.name === 'src_music.mp3');
  check(b && mus && Math.abs(mus.start - (b.start + b.duration)) < 0.01, `two bin items dropped together, placed back to back (red ${b?.start}, music ${mus?.start})`);
  check(mus && s.tracks.find((t) => t.id === mus.trackId).type === 'audio', 'audio item went to an audio track automatically');
  await win.waitForTimeout(300);
  check(await win.locator('.clip .tile').count() > 3, 'video clips show a real filmstrip');

  console.log('Move clips');
  const clipBox = async (id) => win.locator(`.clip`).nth((await state()).clips.filter((c) => true).findIndex((c) => c.id === id)).boundingBox();
  const boxOf = async (name) => win.locator(`.clip:has(.clip-label span:text-is("${name}"))`).first().boundingBox();
  const drag = async (box, dx, dy, opts = {}) => {
    const x = box.x + (opts.fromX ?? box.width / 2), y = box.y + box.height / 2;
    if (opts.alt) await win.keyboard.down('Alt');
    await win.mouse.move(x, y); await win.mouse.down();
    const steps = 8; for (let i = 1; i <= steps; i++) await win.mouse.move(x + (dx * i) / steps, y + (dy * i) / steps);
    await win.mouse.up();
    if (opts.alt) await win.keyboard.up('Alt');
    await win.waitForTimeout(120);
  };
  let box = await boxOf('src_video.mp4');
  await drag(box, 150, 0); // +1.5 s
  s = await state(); a = s.clips.find((c) => c.name === 'src_video.mp4');
  check(Math.abs(a.start - 3.5) < 0.05 && frameOk(a.start), `drag right moves clip to 3.5s (got ${a.start})`);
  // drag the red clip (V2) down onto V1 over the video clip → must not overlap; slides to nearest free slot
  box = await boxOf('src_red.mp4');
  v1 = await lane('V1');
  await drag(box, (3.6 * 100) - (box.x - v1.x), v1.y + v1.height / 2 - (box.y + box.height / 2));
  s = await state();
  const r2 = s.clips.find((c) => c.name === 'src_red.mp4'); a = s.clips.find((c) => c.name === 'src_video.mp4');
  const overlap = r2.trackId === a.trackId && r2.start < a.start + a.duration - 1e-3 && r2.start + r2.duration > a.start + 1e-3;
  check(s.tracks.find((t) => t.id === r2.trackId).name === 'V1' && !overlap, `dragged onto occupied V1: lands in a free slot without overlap (red ${r2.start}–${(r2.start + r2.duration).toFixed(2)}, video ${a.start}–${(a.start + a.duration).toFixed(2)})`);
  // move it back up to V2
  box = await boxOf('src_red.mp4'); const v2 = await lane('V2');
  await drag(box, 0, v2.y + v2.height / 2 - (box.y + box.height / 2));
  s = await state(); check(s.tracks.find((t) => t.id === s.clips.find((c) => c.name === 'src_red.mp4').trackId).name === 'V2', 'vertical drag moves the clip to another video track');
  // drag into the new-track zone above V2
  box = await boxOf('src_red.mp4');
  const zone = await win.locator('.new-zone.top').boundingBox();
  const nTracks = s.tracks.length;
  await drag(box, 0, zone.y + zone.height / 2 - (box.y + box.height / 2));
  s = await state();
  check(s.tracks.length === nTracks + 1 && s.tracks[0].id === s.clips.find((c) => c.name === 'src_red.mp4').trackId, 'dropping in the top zone creates a new video track');
  await win.keyboard.press('Control+z');
  s = await state(); check(s.tracks.length === nTracks, 'undo restores the track layout');

  console.log('Trim');
  box = await boxOf('src_video.mp4'); a = s.clips.find((c) => c.name === 'src_video.mp4');
  await drag(box, -100, 0, { fromX: box.width - 3 }); // trim end −1 s
  s = await state(); let a2 = s.clips.find((c) => c.name === 'src_video.mp4');
  check(Math.abs(a2.duration - (a.duration - 1)) < 0.05 && frameOk(a2.duration), `trim right edge −1s (duration ${a.duration} → ${a2.duration})`);
  box = await boxOf('src_video.mp4');
  await drag(box, 50, 0, { fromX: 3 }); // trim start +0.5 s
  s = await state(); let a3 = s.clips.find((c) => c.name === 'src_video.mp4');
  check(Math.abs(a3.start - (a2.start + 0.5)) < 0.05 && Math.abs(a3.in - (a2.in + 0.5)) < 0.05, `trim left edge +0.5s moves start and source in-point (start ${a3.start}, in ${a3.in})`);
  // ripple trim: put red clip right after video on V1, then Alt-trim video end; red should follow
  await S(() => { const s = window.__lumacutStore.getState(); const p = s.project; const v = p.clips.find((c) => c.name === 'src_video.mp4'); const r = p.clips.find((c) => c.name === 'src_red.mp4'); s.updateClip(r.id, (c) => { c.trackId = v.trackId; c.start = v.start + v.duration; }); });
  s = await state(); const rBefore = s.clips.find((c) => c.name === 'src_red.mp4').start;
  box = await boxOf('src_video.mp4');
  await drag(box, -60, 0, { fromX: box.width - 3, alt: true });
  s = await state();
  const rAfter = s.clips.find((c) => c.name === 'src_red.mp4').start, vEnd = (() => { const v = s.clips.find((c) => c.name === 'src_video.mp4'); return v.start + v.duration; })();
  check(Math.abs(rAfter - (rBefore - 0.6)) < 0.05 && Math.abs(rAfter - vEnd) < 0.02, `Alt+drag = ripple trim: next clip follows (${rBefore} → ${rAfter})`);
  // plain trim can't overlap the neighbour
  box = await boxOf('src_video.mp4');
  await drag(box, 120, 0, { fromX: box.width - 3 });
  s = await state(); const v4 = s.clips.find((c) => c.name === 'src_video.mp4'), r4 = s.clips.find((c) => c.name === 'src_red.mp4');
  check(v4.start + v4.duration <= r4.start + 1e-3, 'extending a clip stops at its neighbour');

  console.log('Select, playhead, menus, keys');
  const sc = await win.locator('.tl-scroll').boundingBox();
  const lanes = await lane('V1');
  await win.mouse.move(lanes.x + 5, lanes.y - 30); await win.mouse.down();
  await win.mouse.move(lanes.x + 1400, lanes.y + lanes.height + 60, { steps: 10 }); await win.mouse.up();
  s = await state(); check(s.selection.length >= 3, `marquee selects the clips it touches (${s.selection.length})`);
  const a2lane = await lane('A2'); // re-read: the marquee drag auto-scrolled the timeline
  const scrollLeft = await win.locator('.tl-scroll').evaluate((el) => el.scrollLeft);
  await win.mouse.click(a2lane.x + 1250 - 0, a2lane.y + 10);
  const expectT = 12.5;
  void scrollLeft;
  s = await state(); check(Math.abs(s.playhead - expectT) < 0.05 && s.selection.length === 0, `click on empty track moves playhead (${s.playhead.toFixed(2)}) and clears selection`);
  box = await boxOf('src_video.mp4');
  const n0 = s.clips.length;
  await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await win.waitForSelector('.ctx-menu');
  await win.screenshot({ path: path.join(shots, 'ui_timeline_menu.png') });
  await win.click('.ctx-item:has-text("Split here")');
  s = await state(); check(s.clips.length === n0 + 1, 'right-click → Split here splits the clip');
  await S(() => { const s = window.__lumacutStore.getState(); const c = s.project.clips.find((x) => x.name === 'src_music.mp3'); s.select([c.id]); });
  const m0 = (await state()).clips.find((c) => c.name === 'src_music.mp3').start;
  await win.click('.viewer-stage', { position: { x: 5, y: 5 } });
  await win.keyboard.press('.'); await win.keyboard.press('>');
  const m1 = (await state()).clips.find((c) => c.name === 'src_music.mp3').start;
  check(Math.abs(m1 - m0 - 11 / 30) < 1e-3, `"." / ">" nudge by 1 and 10 frames (${m0} → ${m1})`);
  await S(() => window.__lumacutStore.getState().setPlayhead(0));
  await win.keyboard.press('ArrowDown');
  s = await state(); check(s.playhead > 0 && s.clips.some((c) => Math.abs(c.start - s.playhead) < 1e-3 || Math.abs(c.start + c.duration - s.playhead) < 1e-3), `↓ jumps to the next edit (${s.playhead.toFixed(2)})`);
  await S(() => { const s = window.__lumacutStore.getState(); const c = s.project.clips.find((x) => x.name === 'src_music.mp3'); s.select([c.id]); s.setPlayhead(c.start + 1); });
  const before = (await state()).clips.find((c) => c.name === 'src_music.mp3');
  await win.keyboard.press('[');
  const after = (await state()).clips.find((c) => c.name === 'src_music.mp3');
  check(Math.abs(after.start - (before.start + 1)) < 1e-3 && Math.abs(after.duration - (before.duration - 1)) < 1e-3, '"[" trims the clip start to the playhead');
  await S(() => { window.__lumacutStore.getState().select([]); window.__lumacutStore.getState().setPlayhead(4); });
  await win.waitForTimeout(400);
  await win.screenshot({ path: path.join(shots, 'ui_timeline.png') });

  // ------------------------------------------------------------------ keyboard shortcuts
  console.log('Shortcuts');
  const setup = () => S(() => {
    const s = window.__lumacutStore.getState(); const p = s.project;
    const vid = p.media.find((m) => m.name === 'src_video.mp4'), red = p.media.find((m) => m.name === 'src_red.mp4'), mus = p.media.find((m) => m.name === 'src_music.mp3');
    window.__lumacutStore.setState({ project: { ...p, clips: [], markIn: null, markOut: null }, selection: [] });
    const v1 = window.__lumacutStore.getState().project.tracks.filter((t) => t.type === 'video').slice(-1)[0].id;
    const a1 = window.__lumacutStore.getState().project.tracks.find((t) => t.type === 'audio').id;
    s.placeMedia([vid.id, red.id], v1, 0); // A: 0–6, B: 6–14
    s.placeMedia([mus.id], a1, 0);
    window.__lumacutStore.getState().select([]);
  });
  const clipsBy = async () => { const st2 = await state(); const by = {}; for (const c of st2.clips) (by[c.name] = by[c.name] || []).push(c); return { st: st2, by }; };
  const key = async (k) => { await win.click('.viewer-stage', { position: { x: 5, y: 5 } }).catch(() => {}); await win.keyboard.press(k); await win.waitForTimeout(80); };
  const at = (t) => S((t) => window.__lumacutStore.getState().setPlayhead(t), t);
  const sel = (name) => S((n) => { const s = window.__lumacutStore.getState(); s.select(s.project.clips.filter((c) => c.name === n).map((c) => c.id)); }, name);

  await setup(); await at(2); await key('c');
  let r = await clipsBy();
  check(r.st.clips.length === 5, `C with nothing selected cuts every clip under the playhead (${r.st.clips.length} clips)`);
  await setup(); await at(2); await sel('src_video.mp4'); await key('c');
  r = await clipsBy(); check(r.by['src_video.mp4'].length === 2 && r.by['src_music.mp3'].length === 1, 'C with a selection cuts only the selected clip');
  await setup(); await at(2); await sel('src_video.mp4'); await key('Shift+C');
  r = await clipsBy(); check(r.st.clips.length === 5, 'Shift+C cuts all tracks even with a selection');
  await setup(); await at(1.5); await sel('src_video.mp4'); await key('q');
  r = await clipsBy(); let A = r.by['src_video.mp4'][0], B = r.by['src_red.mp4'][0];
  check(A.start === 0 && Math.abs(A.duration - 4.5) < 1e-3 && Math.abs(A.in - 1.5) < 1e-3 && Math.abs(B.start - 4.5) < 1e-3, `Q ripple-trims the start and closes the gap (A ${A.start}+${A.duration}, in ${A.in}; B at ${B.start})`);
  await setup(); await at(3); await sel('src_video.mp4'); await key('w');
  r = await clipsBy(); A = r.by['src_video.mp4'][0]; B = r.by['src_red.mp4'][0];
  check(Math.abs(A.duration - 3) < 1e-3 && Math.abs(B.start - 3) < 1e-3, `W ripple-trims the end and closes the gap (A ${A.duration}s, B at ${B.start})`);
  await setup(); await at(3); await sel('src_video.mp4'); await key('Shift+W');
  r = await clipsBy(); check(Math.abs(r.by['src_video.mp4'][0].duration - 3) < 1e-3 && Math.abs(r.by['src_red.mp4'][0].start - 6) < 1e-3, 'Shift+W trims the end and leaves the gap');
  await setup(); await sel('src_red.mp4'); await key('Control+x');
  r = await clipsBy(); check(!r.by['src_red.mp4'], 'Ctrl+X cuts the clip to the clipboard');
  await at(1); await key('Control+Shift+v');
  r = await clipsBy(); B = r.by['src_red.mp4'] && r.by['src_red.mp4'][0];
  const vids = (r.by['src_video.mp4'] || []).sort((x, y) => x.start - y.start);
  check(B && Math.abs(B.start - 1) < 1e-3 && vids.length === 2 && Math.abs(vids[1].start - 9) < 1e-3, `Ctrl+Shift+V inserts at the playhead and pushes the rest right (pasted at ${B && B.start}, rest moved to ${vids[1] && vids[1].start})`);
  await setup(); await at(7); await key('d');
  r = await clipsBy(); check(r.st.selection.length === 2, 'D selects the clips under the playhead');
  await setup(); await sel('src_video.mp4'); await key('Alt+ArrowUp');
  r = await clipsBy(); check(r.st.tracks.find((t) => t.id === r.by['src_video.mp4'][0].trackId).name === 'V2', 'Alt+↑ moves the clip to the track above');
  await key('Alt+ArrowDown'); r = await clipsBy(); check(r.st.tracks.find((t) => t.id === r.by['src_video.mp4'][0].trackId).name === 'V1', 'Alt+↓ moves it back down');
  await key('Shift+E');
  const dis = await S(() => window.__lumacutStore.getState().project.clips.find((c) => c.name === 'src_video.mp4').disabled);
  check(dis === true && await win.locator('.clip.disabled').count() === 1, 'Shift+E disables the clip (shown greyed out)');
  await key('Shift+E');
  await setup(); await at(1); await key('i'); await at(3); await key('o');
  let pj = await S(() => { const p = window.__lumacutStore.getState().project; return [p.markIn, p.markOut]; });
  check(pj[0] === 1 && pj[1] === 3 && await win.locator('.io-range').count() === 1, `I / O set the In/Out range (${pj})`);
  await sel('src_red.mp4'); await key('x');
  pj = await S(() => { const p = window.__lumacutStore.getState().project; return [p.markIn, p.markOut]; });
  check(pj[0] === 6 && Math.abs(pj[1] - 14) < 1e-3, `X marks the selected clip (${pj})`);
  await key('Control+e'); await win.waitForSelector('.modal');
  check(await win.locator('.modal .seg button.active:has-text("In / Out")').count() === 1, 'Export defaults to the In/Out range');
  await key('Escape'); await key('Alt+x');
  pj = await S(() => { const p = window.__lumacutStore.getState().project; return [p.markIn, p.markOut]; });
  check(pj[0] == null && pj[1] == null, 'Alt+X clears In/Out');
  // AZERTY: "[" is AltGr (Ctrl+Alt) + 5, "." needs Shift — both must still work
  await setup(); await at(2); await sel('src_video.mp4');
  await S(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '[', ctrlKey: true, altKey: true, bubbles: true })));
  r = await clipsBy(); check(Math.abs(r.by['src_video.mp4'][0].start - 2) < 1e-3, 'AZERTY AltGr+[ trims start to playhead');
  await sel('src_music.mp3'); // free space after it on A1
  const s0 = r.by['src_music.mp3'][0].start;
  await S(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', shiftKey: true, bubbles: true })));
  r = await clipsBy(); check(Math.abs(r.by['src_music.mp3'][0].start - s0 - 1 / 30) < 1e-3, 'AZERTY Shift+. nudges 1 frame (not 10)');
  await S(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '>', shiftKey: true, bubbles: true })));
  r = await clipsBy(); check(Math.abs(r.by['src_music.mp3'][0].start - s0 - 11 / 30) < 1e-3, '> nudges 10 frames');
  await key('?');
  check(await win.locator('.modal:has-text("Keyboard shortcuts")').count() === 1, '? opens the shortcuts sheet');
  await win.fill('.sc-search', 'ripple');
  await win.waitForTimeout(150);
  await win.screenshot({ path: path.join(shots, 'ui_shortcuts.png') });
  await win.fill('.sc-search', '');
  await win.waitForTimeout(150);
  await win.screenshot({ path: path.join(shots, 'ui_shortcuts_all.png') });
  await win.keyboard.press('Escape');
  check(await win.locator('.modal').count() === 0, 'Esc closes it');

  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.__forceClose = true; w.close(); });
  await app.close().catch(() => {});
  console.log(failures ? `${failures} check(s) FAILED` : 'Timeline E2E OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
