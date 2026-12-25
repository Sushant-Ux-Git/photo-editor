# Feature inventory

Last verified 2026-12-25 against the preview build with type-check, 114 unit
tests, browser checks for the Photos tray and Copy/Paste Preset flow (including
offline reload), and a hardened CSP.

## Import and projects

- Import with the toolbar **Import** button, the empty-state **Import image**
  button, drag and drop anywhere, or paste from the clipboard. Pick or drop
  several images at once to fill the Photos tray.
- Reopen a saved `.photo.json` project (also by dropping it).
- **Photos tray** under the preview for up to 24 imported photos, with a
  thumbnail, edit count, **Editing** badge on the active photo and a selection
  checkbox (all selected by default). **Select all** toggles the tray and shows
  an indeterminate state for partial selections; **Add photos** appends more
  without leaving the current photo; click a card to switch photos.
- Autosave to IndexedDB with a localStorage fallback; restore the tray,
  selection, active photo and copied preset on reload, including offline. The
  legacy single-photo autosave is upgraded into the tray on first run.
- Remove the loaded photo with the **×** on the image box. A confirmation lists
  what will be discarded first. With other photos left, the tray keeps them and
  opens the neighbour; removing the last photo clears the autosave and restores
  the empty workspace.
- Status line shows dimensions, edit count, file name and autosave state.

## Copy Preset / Paste Preset

- **More → Copy Preset** captures the active layer's edits (adjust, curves, HSL,
  balance, wheel, LUT, looks, geometry, masks, wobble, distortion, enhance) into
  an offline browser cache: IndexedDB `copiedPreset` key `current` plus a
  `localStorage` mirror. Copying keeps the menu open and flips the item to
  **Paste Preset** with an edit-count badge; copying a photo with no edits warns
  instead of caching an empty preset.
- While the source photo is open, further edits refresh the cached preset
  automatically. Opening a different edited photo adds **Copy preset from this
  photo** to replace the cached preset.
- **More → Paste Preset** applies the cached preset to every ticked photo, one
  photo at a time, with a visible progress bar (current photo, `done / total`
  count, fill and ARIA progressbar values) instead of a blocking spinner.
  Targets whose edits already match the preset (typically the source) are
  skipped; the bar finishes with applied, matched and failed counts, then hides
  after a few seconds.
- Pasting replaces only the target's active-layer edit stack with fresh op ids;
  each photo keeps its own source bitmap, dimensions, name and other layers.
  Editing controls, tray checkboxes and keyboard shortcuts lock while the batch
  runs and unlock when it finishes.
- Each pasted photo keeps its own undo step, including photos edited while not
  open; switch to a photo and press Undo to revert its paste. A zero-selection
  paste shows a warning and does not start a batch.

## Editing tools (always visible)

The **Editing tools** tray shows all six tools at once; one click switches tools.

- **Adjust**
  - **Smart suggestions** panel (on-device, model-free): up to four ranked
    one-tap actions — tuned Smart enhance via the tiled worker, exposure,
    highlight recovery, shadow lift, contrast, vibrance, temperature and tint —
    from local histograms and colour-cast statistics, refreshed after each edit
    and applied as normal undoable edits. Balanced photos show a no-fixes hint.
  - Light: exposure, contrast, highlights, shadows, whites, blacks.
  - Colour: saturation, vibrance, temperature, tint.
  - Detail: clarity, sharpness.
  - Finish: grain, vignette.
- **Colour**
  - RGB/R/G/B curves with histogram.
  - Colour wheel: drag the ring to pick a hue, strength 0–100 %, preserves HSL
    lightness and saturation, arrow-key nudging, reset, undo and mask support.
  - HSL mixer by colour band.
  - Colour balance with shadow/midtone/highlight ranges and preserve-luminosity.
  - User `.cube` LUT import, strength slider and removal.
- **Looks**
  - Built-in looks: Original, Bright, Vivid, Solar Flare, Golden, Cool, Mono,
    Fade, Dramatic, Neon, Moody.
  - Live thumbnails built from the loaded photo, intensity blend and one look at
    a time.
  - Save, apply and delete custom looks in this browser.
- **Transform**
  - Rotate 90° left/right and flip horizontally/vertically.
  - Drag crop with Free, 1:1, 4:3, 3:4, 16:9, 9:16, 3:2 and 2:3 presets.
  - Apply or cancel crop; crop is non-destructive and undoable.
- **Effects**
  - Local distortion spot: Swirl, Bulge/pinch and Ripple with radius, intensity,
    soft edge, ripple frequency and **Place centre**.
  - Wobble with amplitude and frequency.
  - On-device **Enhance** in a Web Worker (tiled, OffscreenCanvas) with strength,
    removal and undo.
  - Local model-file storage for licensed ONNX/WASM models.
- **Mask**
  - Brush, linear gradient and radial gradient.
  - Size, hardness, opacity, erase mode.
  - Invert and clear mask, show-mask overlay.
  - Mask targets and preview.

Every group is collapsible, one group open per tool, with a live changed-value
count. All edits are non-destructive and undoable.

## History and editing flow

- Undo and redo buttons plus Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y.
- 30-step history.
- **Reset edits** behind the **More** menu, with confirmation.
- Undoable crop, wobble, distortion, enhance, smart suggestion, look, curves,
  LUT and mask changes.

## Export and compare

- **Export** dialog: PNG or JPEG, resolution Original / 75 % / 50 % / 25 %, and a
  final size estimate.
- **Save project** downloads the complete `.photo.json` project.
- **Before / after…** dialog:
  - On-image draggable vertical divider line with a drag grip; drag, tap or use
    the keyboard. Left of the line shows the original, right shows the edit —
    far left = full edited photo, far right = full original.
  - Live percentage readout below the photo; `role="slider"` semantics on the
    overlay.
  - Optional collapsed **Export animation** panel with **Play sweep**,
    GIF export, and browser-native video export with a fallback when
    unsupported.
  - Mobile layout.

## Document scanner (preserved)

- **Scan** in the toolbar and **More → Document scanner** open the same dialog.
- Live camera preview with switch-camera support.
- Capture, review, retake and use-document steps.
- Edge crop, perspective straightening, text sharpening and upscaling, all in
  original code with no OpenCV, jsPDF or third-party scanner library.
- **Use a photo** fallback when the camera is blocked.
- Works offline and fits mobile viewports.

## Metadata cleaner

- Standalone `/metadata.html?from=editor` page with the same theme.
- Reads JPEG APP1 EXIF, XMP, IPTC, ICC and comments; PNG eXIf/text/ICC; WebP
  EXIF/XMP/ICC.
- Shows camera, date, software, rights, location and technical fields with a
  GPS warning.
- **Clean on every download** preference, persisted.
- Clean copy re-encodes pixels to drop metadata; original download is offered
  only when the toggle is off.
- Editor handoff reads the current project from IndexedDB.
- Offline cleaning supported.

## Themes, offline and shell

- Three-position theme slider in the toolbar: moon on the left (dark), sun on
  the right (light), knob resting in the centre for the system default. Drag to
  pick a side, tap to spring back to system, with `role="slider"` semantics and
  arrow/Home/End/Enter keyboard support. Persisted.
- Range sliders in the tools panel show an accent-filled track, squash slightly
  while active and preview edits live via frame-coalesced lightweight renders.
- Same tokens shared by editor, dialogs, camera, compare and metadata.
- Installable PWA: manifest, service worker shell cache, runtime asset cache and
  cached `.wasm` / `.onnx` models.
- **Offline ready** badge and offline reload support.
- Responsive layout: one-row desktop toolbar, mobile fixed bottom action bar,
  scrollable tools panel and 320 px support.

## Accessibility and feedback

- `?` help dialog plus the full keyboard shortcut list.
- Tab/tablist semantics, arrow-key tool navigation and focus-visible outlines.
- Escape closes dialogs and cancels crop/placement; Enter confirms dialogs.
- Confirmation dialogs for destructive actions.
- Short toasts confirm imports, edits, theme changes, exports and errors.

## Verification

```powershell
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run
node scripts/verify-m1.mjs
node scripts/verify-theme.mjs
node scripts/verify-scroll.mjs
node scripts/verify-effects.mjs
node scripts/verify-offline.mjs
node scripts/verify-ui.mjs
node scripts/verify-camera.mjs
node scripts/verify-compare.mjs
node scripts/verify-suggest.mjs
node scripts/verify-preset.mjs
node scripts/verify-metadata.mjs
node node_modules/vite/bin/vite.js build
```
