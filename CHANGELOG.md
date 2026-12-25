# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-25

### Added

- **Copy Preset / Paste Preset** in the **More** menu, with a multi-photo
  **Photos** tray. Import or drop several images (up to 24) and each gets a
  thumbnail, edit count, selection checkbox and per-photo undo. Edit a photo and
  choose **More → Copy Preset**: the item flips to **Paste Preset** with an edit
  count, and the active layer's edits are cached in IndexedDB (`copiedPreset`)
  and a `localStorage` mirror so pasting works offline and across reloads.
  Later edits to the source refresh the cache; editing another photo offers
  **Copy preset from this photo**. **Select all** (with indeterminate partial
  state) picks targets, and **Paste Preset** applies the cached edits one photo
  at a time with a visible progress bar, skipping targets that already match.
  Pasting replaces only the target's active-layer ops with fresh ids, keeps its
  pixels, dimensions, name and layers, locks editing while it runs, and leaves
  each photo with its own undo step (`History.seedPast` covers photos edited
  while not open). Pure logic in `src/core/batch.ts`, IndexedDB schema v2,
  18 new unit tests, `verify:preset` browser check and ADR-011.
- **Smart suggestions** at the top of Adjust. A pure, model-free analysis
  (`src/core/suggest.ts`) samples up to 16,000 evenly spaced preview pixels and
  reads brightness, tonal range, clipped shadows/highlights, saturation and the
  colour cast of near-neutral tones. It offers up to four ranked one-tap
  actions: tuned **Smart enhance** through the existing tiled worker, exposure,
  highlight recovery, shadow lift, contrast, vibrance, temperature and tint.
  The panel refreshes after every edit, shows a "looks balanced" note when no
  strong fix applies, runs fully offline with no new dependency, and every tap
  applies as a normal undoable edit. 16 new unit tests cover the analysis rules
  and clamping.

### Changed

- Replaced the toolbar theme control with a three-position squash slider:
  moon on the left (dark), knob resting in the centre (system default) and sun
  on the right (light). Drag to choose a side; a plain tap springs back to the
  centred system theme. `role="slider"` with `aria-valuetext` and
  Arrow/Home/End/Enter keyboard support, on both the editor and metadata
  cleaner pages.
- Reworked the **Before / after** dialog into an on-image comparison: a long
  vertical divider line with a drag grip overlays the photo, draggable by mouse,
  pen, touch or keyboard. Left of the line shows the original and right shows
  the edit, so the far left edge reveals the full edited image and the far right
  edge the full original. The separate range slider is gone; GIF/video export
  and the two-second sweep remain available in a collapsed **Export animation**
  panel. Menu item renamed from "Before / after video…" to "Before / after…".
- Tool sliders now fill their track with the accent colour, squash on press and
  preview live through a `requestAnimationFrame`-coalesced fast render (lower
  preview cap, skipping histogram and full UI sync) before committing a full
  render on release.
- Service worker cache bumped to `v18`.

## [0.2.0] — 2026-12-14

### Added

- **Colour wheel** in the Colour tool, beside Curves: drag the ring to pick a
  hue, strength 0–100 %, keyboard nudging, reset, mask support, undo and
  autosave. Saturation and HSL lightness are preserved, so it tints colour
  without flattening contrast.
- Unit tests for the wheel and for HSL degree-to-RGB conversion.
- Open-source project files: MIT licence, contributing guide, security policy,
  code of conduct, issue and pull-request templates, CI workflow and this
  changelog.

### Fixed

- `hslToRgb` treated degree hues as 0–1 turns, so the HSL mixer turned pixels
  black for every hue other than red. It now normalises degrees correctly,
  which also makes the new colour wheel accurate.

### Security

- Content-Security-Policy with SHA-256 script hashes, HSTS, `X-Frame-Options`,
  `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin` and
  a camera-only Permissions-Policy.

## [0.1.0] — 2026-12-13

Baseline of the working editor.

- Import by button, drag-and-drop, paste or `.photo.json` project.
- Non-destructive edits: rotate, flip, crop, wobble, local distortion, light and
  colour adjustments, curves, HSL mixer, colour balance, `.cube` LUTs, masks.
- Built-in looks with live thumbnails, intensity blending and custom looks.
- Document camera with page detection, perspective crop, sharpening and
  upscaling — original code, no OpenCV/jscanify.
- On-device Enhance in a Web Worker with OffscreenCanvas tiles.
- Before/after wipe with GIF and browser-native video export.
- EXIF/XMP/IPTC metadata cleaner with GPS warning and tag-free downloads.
- Installable PWA: manifest, versioned service worker, offline badge, IndexedDB
  autosave and offline exports.
- Light, dark and system themes across editor, camera, compare and metadata
  pages, including 320 px layouts.
- Cloudflare Pages deployment with hardened headers.

[0.3.0]: https://github.com/Sushant-Ux-Git/photo-editor/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Sushant-Ux-Git/photo-editor/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Sushant-Ux-Git/photo-editor/releases/tag/v0.1.0
