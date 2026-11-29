# LumaCut

**LumaCut** is a standalone desktop video editor for Windows (also builds for Linux and macOS), inspired by the workflow of DaVinci Resolve and CapCut. It combines a multi-track timeline, real-time preview, color grading, text titles, transitions and FFmpeg-powered export in one installable `.exe` with **all dependencies bundled** (Electron runtime + FFmpeg). Nothing else needs to be installed.

![LumaCut editor](docs/screenshot.png)

## Download

| File | What it is |
|---|---|
| `LumaCut-Setup-<version>.exe` | Windows installer (choose install folder, Start-menu + desktop shortcuts, `.lumacut` file association) |
| `LumaCut-<version>-Portable.exe` | Single-file portable app, no installation needed |

Builds come from the **Actions** tab (artifact `LumaCut-Windows`). When you push a tag `v*`, the workflow attaches them to a GitHub Release. The executables are not code-signed, so Windows SmartScreen will warn on first launch (*More info → Run anyway*).

## Features

**Editing**
- Multi-track timeline with unlimited video and audio tracks. Video tracks are layered like Resolve (V1 at the bottom).
- Drag and drop from the media bin or straight from Explorer. Double-click a clip in the bin to append it.
- Move clips between tracks, trim both edges, **split** at the playhead (`S`) or with the **Blade tool** (`B`).
- Snapping to clip edges and the playhead, ripple delete (`Shift+Del`), duplicate, copy/paste, select all.
- Track controls: hide, mute, lock and delete.
- Full undo/redo history (150 steps), autosave with crash recovery, and `.lumacut` project files.

**Viewer**
- Real-time compositor rendered at project resolution, with frame-accurate scrubbing and JKL-style transport.
- Move clips directly in the viewer by dragging (snaps to center). Scroll to scale.
- Save the current frame as a PNG.
- Project formats: 16:9 (720p/1080p/4K), 9:16 vertical for TikTok/Reels/Shorts, 1:1, 4:5, 21:9 or a custom size, at 23.976 to 60 fps.

**Color and effects**
- Per-clip grading: exposure, contrast, saturation, hue, temperature, tint, RGB gain balance and blur.
- 12 one-click looks (CapCut-style filters): Vivid, Warm, Cool, B&W, Noir, Vintage, Cinematic, Faded, Teal & Orange, Moody, Dreamy…
- What you see is what you export. The preview (SVG color matrix) and the render (FFmpeg `colorchannelmixer`/`lutrgb`) use the same color math.

**Transform, speed and audio**
- Position, scale, rotation and opacity, plus Fit/Fill frame presets.
- Speed from 0.25× to 4×, with pitch-preserving audio (`atempo`).
- Per-clip volume (up to 300%), audio fade in/out, waveforms and video filmstrips on the timeline.

**Text and transitions**
- Text titles with presets (Title, Subtitle, Lower third, Outline, Neon, Minimal), font, size, weight, italic, alignment, color, outline, shadow and background box.
- Transitions: Fade/Dissolve and Slide (left/right/up/down), as in, out or both, with adjustable duration.

**Media and export**
- Imports MP4, MOV, MKV, WebM, AVI, MXF, MTS, FLV, WMV, MPG, MP3, WAV, AAC, M4A, FLAC, OGG, PNG, JPG, WebP, BMP, GIF, TIFF and more.
- **Optimized media (proxies):** codecs the preview can't decode (ProRes, DNxHD, HEVC…) get an automatic H.264 proxy for smooth editing. Export always uses the original files.
- Export to MP4 (H.264/H.265), MOV, WebM (VP9/Opus), animated GIF, MP3 or WAV.
- Quality presets, resolution scaling (⅓× to 2×), custom in/out range, live progress and cancel.
- Hardware encoding: NVIDIA NVENC, Intel Quick Sync and AMD AMF.

## Keyboard shortcuts

| Key | Action | Key | Action |
|---|---|---|---|
| Space | Play / pause | S, Ctrl+B | Split at playhead |
| ← / → | Previous / next frame (Shift: 1 s) | Del / Shift+Del | Delete / ripple delete |
| Home / End | Go to start / end | Ctrl+D | Duplicate |
| J / K / L | Back 5 s / stop / play | Ctrl+C / Ctrl+V | Copy / paste at playhead |
| V / B | Select / Blade tool | Ctrl+Z / Ctrl+Y | Undo / redo |
| + / − or Ctrl+wheel | Zoom timeline | Ctrl+S / Ctrl+Shift+S | Save / save as |
| Ctrl+I | Import media | Ctrl+E | Export |

## Building from source

Requirements: Node.js 20+ (22 recommended) and Git.

```bash
npm install
npm run dev          # hot-reloading development build
npm test             # export-engine tests: renders real videos through FFmpeg
npm run dist:win     # -> release/LumaCut-Setup-x.y.z.exe and release/LumaCut-x.y.z-Portable.exe
```

`dist:win` downloads a static Windows `ffmpeg.exe` (`scripts/fetch-ffmpeg.js`) and bundles it into `resources/ffmpeg/`. Building the Windows installer **on Linux** needs Wine with 32-bit support (`wine64` + `wine32:i386`). On Windows, or with the included GitHub Actions workflow, nothing extra is needed. Use `npm run dist:linux` or `npm run dist:mac` for the other platforms.

## Architecture

```
electron/        main process: window, media:// protocol (range requests for seeking),
                 FFmpeg probe/thumbnail/waveform/proxy/export runner, project file I/O
src/lib/         pure logic shared by preview and export
  model.js       project / track / clip data model
  store.js       Zustand store: editing operations, undo/redo, import, save/load
  engine.js      real-time preview compositor (canvas + <video> pool + WebAudio)
  color.js       color-grading math → SVG filter (preview) and FFmpeg filters (export)
  animation.js   transitions & audio fades (preview + FFmpeg expressions)
  text.js        text renderer (canvas; rasterized to PNG for export)
  exportGraph.js timeline → FFmpeg filter_complex graph + encoder arguments
src/components/  React UI: TopBar, MediaPanel, Viewer, Inspector, Timeline, Dialogs
test/            export.test.mjs (renders a multi-track project), e2e.cjs (drives the real app)
```

## Roadmap

LumaCut covers the core editing workflow. Some areas of Resolve and CapCut are not built yet and are the natural next steps:
- Keyframe animation for transform, opacity and color
- Color wheels (lift/gamma/gain), curves, LUT (.cube) import and scopes (waveform/vectorscope)
- More transitions (wipes, zoom, blur) and video effects (chroma key / green screen, masks, stabilization)
- Auto-captions (speech-to-text), audio denoise and audio track mixer/meters
- Linked audio/video clips, markers, and multi-clip compound clips
- Code signing and auto-update

## License

MIT, see [LICENSE](LICENSE). The bundled FFmpeg binary is GPLv3.
