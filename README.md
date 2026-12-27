# LumaCut

**LumaCut** is a standalone desktop video editor for Windows (also builds for Linux and macOS), inspired by the workflow of DaVinci Resolve and CapCut. It combines a multi-track timeline, keyframe animation, a color page (wheels, curves, LUTs, scopes), chroma key and masks, auto-captions, an audio mixer, transitions and FFmpeg-powered export in one `.exe` with **all dependencies bundled** (Electron runtime, FFmpeg, the whisper.cpp speech engine and its Visual C++ runtime). Nothing else needs to be installed.

![LumaCut editor](docs/screenshot.png)

## Download

| File | What it is |
|---|---|
| `LumaCut-Setup-<version>.exe` | Windows installer (choose install folder, Start-menu + desktop shortcuts, `.lumacut` file association) |
| `LumaCut-<version>-Portable.exe` | Single-file portable app, no installation needed |

Builds come from the **Actions** tab (artifact `LumaCut-Windows`). When you push a tag `v*`, the workflow attaches them to a GitHub Release.

### In-app updates

Open **App settings** (the ↻ button in the top bar) → **Check for updates** → **Download** → **Restart & update**. LumaCut also checks quietly at start-up (you can turn this off) and shows a banner when a new version is out.
- **Installed version:** uses electron-updater (`latest.yml` + SHA-512 check). The update installs silently on restart, keeping your projects and settings.
- **Portable version:** downloads the new portable `.exe`, verifies it against the release's `SHA256SUMS.txt`, and replaces the file you launched once LumaCut closes, then restarts it.

**Publishing an update** (maintainers):

```bash
npm version 0.4.1          # bumps package.json and creates the tag v0.4.1
git push --follow-tags     # CI builds and publishes the release with the update files
```

The app reads releases from the repository in `package.json` → `lumacutUpdates` (and `build.publish`), so releases must be readable without a login. Either make the repository public, or keep it private and publish to a separate public releases repository:
1. Create the public repository.
2. Point `lumacutUpdates` and `build.publish` at it.
3. Set the Actions variable `RELEASE_REPO` (owner/name) and the secret `RELEASES_TOKEN` (a fine-grained token with *Contents: read & write* on that repository). The executables are not code-signed, so Windows SmartScreen will warn on first launch (*More info → Run anyway*).

## Features

**Editing**
- Multi-track timeline with unlimited video and audio tracks. Video tracks are layered like Resolve (V1 at the bottom).
- Drag and drop:
  - From the media bin, with a ghost preview of where the clip will land. Ctrl/Shift-click several items to drag them in together.
  - Straight from Explorer onto a track: the file is imported and placed exactly where you drop it.
  - Onto the zone above or below the tracks to create a new track.
- Clips never overlap. While dragging, a clip slides into the nearest free space on the target track, so what you see is where it lands. Moves are frame-accurate, show a live timecode/offset tooltip, snap to edges and the playhead (`N` toggles snapping), and auto-scroll at the timeline edges.
- Trim either edge, limited by the media length and the neighbouring clip. **Alt+drag** an edge for a ripple trim; following clips move with it.
- Marquee (rubber-band) selection. Ctrl-click toggles a clip, Shift-click adds. Click empty track space to move the playhead.
- Right-click menus on clips (split, trim to playhead, copy, duplicate, speed, reset, delete/ripple delete) and on tracks (paste here, add/delete tracks, select all on track).
- **Split** at the playhead (`S`) or with the **Blade tool** (`B`). Keyboard editing:
  - `[` / `]` trim to the playhead.
  - `,` / `.` nudge by a frame (Shift: 10 frames).
  - `↑` / `↓` jump between edit points.
- Clips show real filmstrip thumbnails and waveforms. Track height can be set to S, M or L.
- Track controls: hide, mute, lock and delete.
- Full undo/redo history (150 steps), autosave with crash recovery, and `.lumacut` project files.

**Viewer**
- Real-time compositor rendered at project resolution, with frame-accurate scrubbing and JKL-style transport.
- Move clips directly in the viewer by dragging (snaps to center). Scroll to scale.
- Save the current frame as a PNG.
- Project formats: 16:9 (720p/1080p/4K), 9:16 vertical for TikTok/Reels/Shorts, 1:1, 4:5, 21:9 or a custom size, at 23.976 to 60 fps.

**Keyframe animation**
- Keyframe position, scale, rotation, opacity and volume with the ◆ button next to each property. After the first keyframe, changing a value at another time adds a new one automatically, including when you drag or scroll in the viewer.
- Per-keyframe interpolation: Linear, Ease in-out, Ease in, Ease out, Hold.
- Keyframe list in the Inspector, previous/next navigation, and diamonds on the timeline clips (click to jump).
- Splitting and trimming clips keeps their animation in place.

**Color page**
- Basic: exposure, contrast, saturation, hue, temperature, tint, RGB gain and blur.
- Color wheels: Lift / Gamma / Gain (shadows, midtones, highlights) with a master level on each.
- Curves: Master, Red, Green and Blue, using monotone spline interpolation.
- LUTs: load any 3D `.cube` LUT (camera log conversions, film looks) with an intensity control.
- Scopes: waveform, RGB parade, vectorscope (with skin-tone line) and histogram, toggled from the viewer.
- 12 one-click looks (CapCut-style filters): Vivid, Warm, Cool, B&W, Noir, Vintage, Cinematic, Faded, Teal & Orange, Moody, Dreamy…
- What you see is what you export. The whole grade is baked into one 33³ 3D LUT, applied by a WebGL shader in the preview and by FFmpeg `lut3d` in the render. The automated tests check they match within about 2/255.

**HDR**
- HDR footage import: PQ (HDR10, and the base layer of Dolby Vision), HLG (iPhone, Sony, Canon, DJI, Panasonic…) and 10-bit files are detected automatically. Peak brightness is read from the mastering metadata or MaxCLL.
- In SDR projects, HDR clips are tone mapped automatically. The curve is exact below 70% of reference white, has a smooth highlight roll-off up to the source peak, and maps BT.2020 colours into BT.709 with a soft gamut map. Per clip, you can override the input colour space and the source peak.
- HDR timelines: HDR10 (Rec.2100 PQ) or HLG, at a 600–4000 nit mastering peak. Clips are processed at 16 bits and composited in 10-bit 4:4:4. SDR clips, images and titles are placed at the 203-nit reference white (ITU-R BT.2408).
- HDR export: HEVC Main 10 (MP4/MOV) with HDR10 metadata (mastering display, MaxCLL/MaxFALL), HLG, or VP9 Profile 2 WebM. One-click SDR versions of an HDR timeline use the same tone mapping as the viewer.
- HDR scopes: waveform and parade marked in nits (PQ) or signal % (HLG). The viewer shows an accurate SDR rendition of the HDR timeline.
- Preview matches export: HDR clips get "code-value" proxies, so the preview runs exactly the same 65³ tetrahedral transform as FFmpeg. The tests check this within 1 level.

**Beat sync**
- **Detect beats:** open the **Beats** tab (or right-click a music clip) and click **Detect beats**. LumaCut works out the tempo (BPM), every beat and the downbeats (beat 1 of each bar), offline in a few seconds. On test songs from 90 to 174 BPM, including backbeat grooves, beats land within ~3 ms of the drum hits.
- **On the timeline:** beat markers appear on the song clip (taller on downbeats), with optional guide lines across all tracks; show every beat, every 2 or every bar. Clip edges and the playhead snap to beats.
- **Cut on the beat:** splits the selected clips (or the video under the song) at every beat shown (**Alt+C**).
- **Beat montage:** lays a series of clips back to back so each change lands on a beat, 1, 2, 4 or 8 beats per clip. Videos shorter than that get fewer beats.
- **Manual markers:** press **M** while the song plays to tap your own hits; they snap and are used for cuts too. **Shift+M** removes one, and **Shift+↑ / ↓** jumps between beats and markers.

**Chroma key and masks**
- Green/blue-screen keying with an eyedropper, similarity, smoothness and spill suppression. The preview shader reimplements FFmpeg's `chromakey` and `despill` math, so the key looks the same in the export.
- Shape masks (rectangle with rounded corners, or ellipse) with position, size, rotation, feather and invert.

**Auto-captions**
- Speech-to-text runs offline on your PC with whisper.cpp. Pick a model (Tiny / Base / Small / Medium, or English-only variants); it downloads on first use (75 MB to 1.5 GB), or you can import a model file.
- 20+ languages with auto-detect, optional translation to English, and a maximum line length.
- Captions land on their own track as editable text clips, with 4 styles (Classic, Bold pop, Yellow, Centered) and a "Apply to all" button.
- Import and export `.srt` subtitles.

**Audio mixer**
- One channel strip per track with a fader (−∞ to +12 dB), pan, mute, solo and live peak meters, plus a master fader.
- The mixer applies to playback and to the export. Pan uses the same equal-power law in both.

**Transform, speed and audio**
- Position, scale, rotation and opacity, plus Fit/Fill frame presets.
- Speed from 0.25× to 4×, with pitch-preserving audio (`atempo`).
- Per-clip volume (up to 300%), audio fade in/out, waveforms and video filmstrips on the timeline.

**Text and transitions**
- Text titles with presets (Title, Subtitle, Lower third, Outline, Neon, Minimal), font, size, weight, italic, alignment, color, outline, shadow and background box. Text can be keyframed and transitioned like any clip.
- 14 transitions: Fade/Dissolve; Slide left/right/up/down; Zoom in/out; Spin; Blur; Wipe right/left/down/up (soft edge); Circle (iris). Each can be in, out or both, with adjustable duration.

**Media and export**
- Imports MP4, MOV, MKV, WebM, AVI, MXF, MTS, FLV, WMV, MPG, MP3, WAV, AAC, M4A, FLAC, OGG, PNG, JPG, WebP, BMP, GIF, TIFF and more.
- **Optimized media (proxies):** codecs the preview can't decode (ProRes, DNxHD, HEVC…) get an automatic H.264 proxy for smooth editing. Export always uses the original files.
- Export to MP4 (H.264/H.265), MOV, WebM (VP9/Opus), animated GIF, MP3 or WAV.
- Color-managed render: layers are composited in RGB. Each source is decoded with its own color matrix (BT.709 for HD, BT.601 for SD, as in the preview), and the output is encoded and tagged as BT.709.
- Quality presets, resolution scaling (⅓× to 2×), custom in/out range, live progress and cancel.
- Hardware encoding: NVIDIA NVENC, Intel Quick Sync and AMD AMF.

## Keyboard shortcuts

Press **?** in the app for the full, searchable list. They work on QWERTY and AZERTY keyboards; punctuation keys also have letter or arrow alternatives.

| Key | Action | Key | Action |
|---|---|---|---|
| **C** (or S, Ctrl+B) | Cut at playhead (selected clips, or every clip under the playhead) | Shift+C | Cut all tracks at playhead |
| **Q** / **W** | Ripple trim start / end to playhead (closes the gap) | Shift+Q / Shift+W (or [ / ]) | Trim start / end to playhead (leaves a gap) |
| Del / Shift+Del | Delete / ripple delete | Ctrl+X / C / V | Cut / copy / paste at playhead |
| Ctrl+Shift+V | Paste insert (pushes later clips right) | Ctrl+D | Duplicate |
| D | Select clips under the playhead | Shift+E | Enable / disable clip |
| Alt+↑ / Alt+↓ | Move clip to the track above / below | Alt+← / → (or , / .) | Nudge 1 frame (Alt+Shift or < / >: 10 frames) |
| I / O | Mark In / Out (export range) | X / Alt+X | Mark clip as In/Out / clear |
| Space · K · L · J | Play/pause · stop · play · back 5 s | ← / → (Shift: 1 s) | Previous / next frame |
| ↑ / ↓ | Previous / next edit point | Home / End | Start / end |
| V / B | Selection / blade tool | N | Snapping on/off |
| + / − · Shift+Z | Zoom timeline · zoom to fit | Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+S · Ctrl+Shift+S | Save · save as | Ctrl+I · Ctrl+E | Import · export |
| M / Shift+M | Add / remove marker | Shift+↑ / ↓ | Previous / next beat or marker |
| Alt+C | Cut video on every beat | | |
| Alt+drag clip edge | Ripple trim | ? | Show all shortcuts |

## Building from source

Requirements: Node.js 20+ (22 recommended) and Git.

```bash
npm install
npm run dev          # hot-reloading development build
npm test             # export-engine tests (pixels/audio) + beat detection accuracy on synthetic songs
npm run test:e2e     # drives the real app (needs a display; on Linux use xvfb-run)
npm run dist:win     # -> release/LumaCut-Setup-x.y.z.exe and release/LumaCut-x.y.z-Portable.exe
```

`dist:win` downloads a static Windows `ffmpeg.exe` (`scripts/fetch-ffmpeg.js`) and the whisper.cpp CLI with its Visual C++ runtime DLLs (`scripts/fetch-whisper.js`), and bundles them into `resources/ffmpeg/` and `resources/whisper/`. Whisper models are not bundled; the app downloads them from Hugging Face on first use. Building the Windows installer **on Linux** needs Wine with 32-bit support (`wine64` + `wine32:i386`). On Windows, or with the included GitHub Actions workflow, nothing extra is needed. Use `npm run dist:linux` or `npm run dist:mac` for the other platforms.

## Architecture

```
electron/        main process: window, media:// protocol (range requests for seeking),
                 FFmpeg probe/thumbnail/waveform/proxy/export runner, project file I/O,
                 captions.js (whisper.cpp model download + transcription)
src/lib/         pure logic shared by preview and export
  model.js       project / track / clip data model
  store.js       Zustand store: editing operations, undo/redo, import, save/load
  engine.js      real-time preview compositor (canvas + <video> pool + WebAudio)
  expr.js        expression trees: evaluated in JS for preview, printed as FFmpeg expressions for export
  animation.js   keyframes + transitions → animated values; audio fades
  color.js       grade pipeline (matrix, contrast, wheels, curves, .cube LUT) baked to one 3D LUT
  hdr.js         PQ/HLG transfer functions, BT.709/2020 gamut, tone mapping, input/display transforms
  fx.js          WebGL2 shader: chroma key + despill + 3D LUT (mirrors FFmpeg's filters)
  mask.js        shape masks (shared canvas renderer)
  text.js        text renderer (canvas; rasterized to PNG for export)
  srt.js         subtitle import/export
  beats.js       beat detection (onset flux → tempo → DP beat tracking → downbeats), run in a Web Worker
  exportGraph.js timeline → FFmpeg filter_complex graph, LUT and per-frame command files
  exportRunner.js renders text/mask assets and runs an export job
src/components/  React UI: TopBar, MediaPanel, Viewer, Inspector, Timeline, Dialogs,
                 ColorTools (wheels, curves, scopes), Mixer, Captions
test/            export.test.mjs (renders projects using every feature and checks pixels/audio),
                 e2e.cjs (drives the real app and checks preview == export at sample points)
```

![Auto-captions](docs/captions.png)

![HDR timeline with nits waveform](docs/hdr.png)

![Beat sync](docs/beats.png)

## Roadmap

Ideas for future versions:
- Keyframeable color and effect parameters, Bézier keyframe curves
- Node-based color correction, qualifiers and power windows (tracked masks)
- True HDR monitoring on HDR displays (the viewer currently shows a tone-mapped SDR rendition)
- Stabilization, speed ramps and optical-flow slow motion
- Audio denoise, EQ and compressor per track; loudness normalization on export
- Linked audio/video clips, markers and compound clips
- Code signing and auto-update

## License

MIT, see [LICENSE](LICENSE). The bundled FFmpeg binary is GPLv3.
