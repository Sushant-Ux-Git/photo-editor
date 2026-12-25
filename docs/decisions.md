# Decisions

## ADR-001 — Web-first prototype for M1 (2026-12-01)

**Context.** The target product is a mobile editor (Flutter in `AGENTS.md`), but the
machine had no Flutter, Dart or Android SDK. Installing that stack is ~6 GB and its
output could only be validated on an emulator.

**Decision.** Build M1 as a TypeScript + Canvas web app.

**Consequences.**

- M1 behaviour is verifiable now (unit tests + headless browser script +
  screenshots in `docs/m1-*.png`).
- The core (`src/core/adjust.ts`, `history.ts`, `project.ts`) is DOM-free and
  portable; the edit-graph and project schema carry over to Flutter.
- Rendering is CPU `ImageData`; a Flutter port should move the pipeline to
  fragment shaders (M2).
- The web app is a prototype harness, not the shipping client.

## ADR-002 — Offline PWA with IndexedDB and a tiled enhance worker (2026-12-02)

**Context.** The editor must keep working after the first successful load and
persist edits without a server. Model files and image data can exceed the
localStorage quota, and per-pixel work on full-size photos blocks the UI thread.

**Decision.**

- Ship a service worker (`public/sw.js`) with a versioned cache. Production is
  cache-first; development is network-first for Vite modules so HMR edits are not
  masked by stale cache, with the cache as the offline fallback.
- Ask the page to post its first-paint resource URLs to the worker, because the
  worker cannot observe requests made before it took control. Warm the enhance
  worker during that step so its script is cached as well.
- Store the project JSON in IndexedDB (`projects`) and keep localStorage as a
  fallback. Model files go into a separate `models` object store as Blobs.
- Run enhance in a dedicated worker with OffscreenCanvas, processing ~512 px
  tiles with a small overlap. Fall back to the same tiled pass on the main thread
  if workers or OffscreenCanvas are unavailable.

**Consequences.**

- One online load is enough for a subsequent offline reload; `verify:offline`
  proves the app shell, CSS, worker and saved edits all come from cache.
- The default enhance pass is model-free and works offline. Licensed ONNX models
  can reuse the tile plumbing later; no model is bundled, preserving rule 4.
- Cache-first production requires bumping `VERSION` in `sw.js` for releases.
- IndexedDB is asynchronous, so autosave reports success only after the write;
  localStorage remains the synchronous unload fallback.

## ADR-003 — Progressive disclosure and a thumb-reachable action bar (2026-12-02)

**Context.** The editor accumulated many always-visible buttons and sliders. The
toolbar had six peer actions, every adjustment was on screen at once, and the
Effects panel mixed wobble, distortion, enhance and model storage. On phones the
actions were also far from the thumb.

**Decision.**

- Keep only Import, Export, Undo and Redo in the primary row. Move Save project
  and Reset edits into a `More` disclosure that closes after a choice or an
  outside click.
- Present adjustment families and the Effects/Colour/Mask sections as native
  `<details>` groups with one open group per panel. Show a control count, and a
  changed count for adjustments, in each summary.
- Pin the tool tab bar to the top of the scrolling panel.
- On viewports up to 860 px, turn the primary row into a fixed bottom bar with
  icon-only Undo/Redo/More and open the More menu upward.
- Add `verify:ui` to assert the menu, group state, tab pinning, mobile bottom bar
  and horizontal fit.

**Consequences.**

- A first view shows one adjustment family instead of the whole list; the other
  families are one click away and remain keyboard accessible through `<details>`.
- The mobile action bar consumes about 76 px at the bottom; the layout reserves
  that space so the photo and panel never hide behind it.
- New tool sections should reuse `details.section` so the accordion behaviour and
  styling apply automatically.

## ADR-004 - One-row toolbar and a single tool switcher (2026-12-04)

**Context.** ADR-003 grouped the panel contents, but the first screen still showed
seven toolbar buttons, a second empty toolbar row, and a permanent six-tab grid.
On a 320 px panel the tabs and their indicator consumed roughly 100 px before any
control appeared, and the toolbar wrapped More away from the other actions.

**Decision.**

- On desktop the toolbar is a single flex row: brand, Import, Export, Undo, Redo,
  More, then the theme and help controls pushed to the far right.
- Replace the visible tab grid with one `Editing tool` disclosure that names the
  active tool. Opening it shows a two-column list of the six tools with a short
  description; selecting one closes it. The trigger stays sticky at the top of
  the scrolling panel.
- Move Rotate & flip (Transform) and Save current look (Looks) into collapsed
  `details.section` groups, matching the rest of the panel.
- Widen the panel to 340 px and increase gaps and hit areas (10-12 px between
  adjacent buttons, 10 px grid gutters).
- Extend `verify:ui` to assert the closed tool list, its six visible options in
  two columns, the single toolbar row, and that choosing a tool closes the list.
  `verify:scroll` now accepts a panel that fits without scrolling.

**Consequences.**

- The first screen shows one tool name and one open group instead of a wall of
  tabs and controls. Switching tools costs one extra click; the list always
  states which tool is active, so the current context is never hidden.
- Any author `display` rule inside a closed `<details>` must be paired with an
  explicit `:not([open])` rule, or it overrides the browser's hiding behaviour.
  This bit `.tool-list` during the pass and is now covered by a test.

## ADR-005 — In-editor document camera without OpenCV (2026-12-04, revised 2026-12-12)

**Context.** The roadmap's scanner recipe suggested OpenCV.js/jscanify for edge
detection and jsPDF/pdf-lib for a PDF. The first implementation was a separate
`/scan.html` page with manual corner handles, presets and a multi-page PDF. That
was heavier than the actual request: a small camera button in the editor that
captures a document, removes the background and makes the text readable. OpenCV.js
and a PDF library would still add licence review, download size and offline-cache
weight for a single-page capture.

**Decision.**

- Put the tool in the editor ribbon. `src/ui/camera.ts` owns a modal camera preview
  (`getUserMedia`), a file-picker fallback for blocked/absent cameras, a review
  step and the hand-off to the existing project/import pipeline. No separate tool
  page or scanner navigation entry.
- Keep the image maths in original code: `src/core/scanner.ts`, pure and unit
  tested. Detection: border-based bright-region threshold → largest connected
  component → extreme corners, plus a strong-gradient candidate; each side is
  then fitted to the strongest nearby edge and adjacent sides are intersected. If
  no plausible page is found, keep the full frame instead of guessing.
- Straightening: solve the 8×8 projective system, then inverse-map destination
  pixels with bilinear sampling.
- Readability: neutralise the paper cast, flatten uneven illumination with a local
  background estimate, stretch the 2–98.5 % tonal range and apply an unsharp pass
  to luminance. Upscale the cropped page to a 1800–3000 px long side.
- Remove the standalone scanner files (`scan.html`, `src/tools/scan.ts`,
  `src/core/document.ts`, `src/scan.css`, its tests, verifier and screenshots).
  Shared shell styles used by the metadata page moved to `src/metadata.css`.
- No OpenCV, jscanify, jsPDF, pdf-lib or other scanner code. No PDF writer and no
  multi-page tray.

**Consequences.**

- No new runtime or build dependencies, no new licence obligations, and the
  camera works offline because it is part of the editor bundle.
- Camera permission, a missing camera and a decode/processing failure all have a
  visible fallback; the current editor photo is replaced only after **Use
  document**.
- Detection is less robust than a contour library on cluttered backgrounds, and
  there are no manual corner handles yet. OCR, multi-page scans and searchable
  PDFs are out of scope.
- The warp/enhancement is CPU-bound on the main thread and capped at 3000 px, with
  room to move it to a worker later.
- `verify:camera` covers the ribbon icon, live capture, auto-crop/upscale,
  post-scan import, mobile layout and an offline reopen.

## ADR-006 — Original GIF encoder and browser-native video for before/after (2026-12-05)

**Context.** The roadmap's second feature turns an edit into a shareable
before/after clip. A JavaScript GIF encoder or an ffmpeg.wasm build would add a
licence review, a large download and another offline-cache entry for a fixed
two-second wipe. Browsers already expose a video encoder through `MediaRecorder`,
but it is not present everywhere and its first start-up can be slow on software
encoders.

**Decision.**

- Load the compare dialog behind a dynamic `import()`; the editor's first paint
  does not fetch the GIF encoder or the recorder code.
- Render the preview at up to 900 px. **After** is the normal `renderProject`
  output; **before** is the same project with every layer op removed, cover-fitted
  to the edited frame's dimensions. A range slider sets the split and **Play**
  animates it from 0 to 1 over two seconds.
- Write GIF in original code (`src/core/gif.ts`): a fixed 256-colour palette from a
  6 × 6 × 6 RGB cube plus 40 grays, 4 × 4 Bayer ordered dithering, GIF LZW, 20
  frames at 10 cs, loop forever. No GIF.js, gifshot, ffmpeg or other encoder.
- Record video with `canvas.captureStream` + `MediaRecorder` (VP9/VP8 WebM, or MP4
  where supported). Submit frames explicitly at 30 fps. If the first recorder
  session produces no data, retry once on the same canvas. If `MediaRecorder` is
  missing, disable the video choice and keep GIF.
- Cap video at 1280 px and GIF at 720 px. Keep the optional credit line off by
  default.

**Consequences.**

- No new runtime dependencies or licence obligations. `tests/gif.test.ts` checks
  the GIF structure and an LZW round-trip; `verify:compare` covers the dialog,
  slider, play loop, both exports, the MediaRecorder fallback, mobile layout and
  an offline GIF export.
- GIF output is limited to 20 frames and a 256-colour palette; dithering reduces
  banding but cannot match video quality.
- Video format depends on the browser, and the first export in a tab can spend an
  extra two-second warm-up pass. Clips are silent.
- The before side shows the imported pixels with all ops removed, rather than
  replaying the edit history backwards.
- The compare chunk is cached after first use, matching the project's "cache big
  files after first use" rule. The service worker version must still be bumped for
  releases.

## ADR-007 — Original metadata reader and a separate cleaner page (2026-12-05)

**Context.** The roadmap's third feature surfaces the hidden information in a
photo and removes it in one tap. The suggested reader is `exifr`. The app has no
runtime dependencies, and adding one would require a licence review, another
offline-cache entry and a new posture for the "nothing leaves this device"
promise. The editor already stores the original import as a data URL, so its
normal exports are canvas re-encodes with no source metadata.

**Decision.**

- Write the reader in original code (`src/core/exif.ts`) for JPEG APP1 EXIF,
  XMP, APP13 IPTC, APP2 ICC and COM; PNG eXIf, iTXt/tEXt and iCCP; and WebP
  EXIF/XMP/ICC chunks. Surface only recognisable camera, date, software, rights,
  location and technical fields; never invent a tag. GPS gets a warning colour.
- Ship the cleaner as a standalone Vite entry (`metadata.html` +
  `src/tools/metadata.ts`), linked from **More → Metadata cleaner**. It reuses
  the shell, theme, buttons, panel and drop/paste patterns rather than adding a
  second editor. Opening from the editor (`?from=editor`) reads the current
  project from IndexedDB, so the original file is not uploaded into a URL or
  posted anywhere.
- Clean by decoding with
  `createImageBitmap(file, { imageOrientation: "from-image" })`, drawing at the
  decoded size on a fresh canvas, and encoding JPEG or PNG with `toBlob`.
  `<img>` decoding is the fallback for engines that reject the options object.
  JPEG fills white first so transparency cannot turn black.
- Store **Clean on every download** in
  `localStorage` (`photo-editor:clean-on-download`), defaulting to on. The setting
  is scoped to the cleaner's own downloads: when on, the untouched original is
  never offered; when off, a clearly labelled original download appears. The
  editor's exports are always canvas re-encodes, so they remain clean regardless.
- Cache `/metadata.html` in the same versioned shell, with its own navigation
  cache entry, and register the service worker from the tool page.

**Consequences.**

- No runtime dependency, no `exifr` licence or API surface, and the reader is
  unit tested with synthetic JPEG, PNG and WebP containers plus corrupt input.
- The displayed list is a curated subset: maker-note internals, arbitrary XMP
  namespaces and unusual TIFF types may not be decoded field-by-field. Cleaning
  still removes the entire source container because the pixels are re-encoded,
  not because every field was understood.
- The browser encoder may add a standard sRGB ICC profile to the clean output.
  That is a colour profile, not personal information; the source ICC block is
  still dropped. The UI says this explicitly instead of promising an empty file.
- The preference does not make editor downloads preserve EXIF when switched off.
  Offering a metadata-writing export path would be a privacy regression and a
  new container-splicing surface; the setting only governs the cleaner's explicit
  original escape hatch.
- `verify:metadata` covers the GPS warning, tag list, orientation swap, byte-level
  absence of EXIF/GPS in the clean file, preference persistence, the editor
  handoff, the 360 px layout and an offline clean export. `tests/exif.test.ts` and
  `tests/privacy.test.ts` cover the pure pieces.

## ADR-008 - Mobile reference palette across the whole editor (2026-12-12)

**Context.** A two-page mobile UI reference (`photo-editor-mobile-ui.pdf`) shows
the intended visual language: page 1 is a lavender-white canvas with indigo
primary actions, white rounded cards, outlined pills and a 2x3 tool tray; page 2
repeats the composition on near-black surfaces with periwinkle accents. The
editor already had working light/dark/system themes and a feature set that had to
survive unchanged, including the in-editor document camera.

**Decision.**

- Treat the PDF as a visual reference, not a literal desktop layout. Keep the
  existing desktop toolbar/stage/panel and the mobile bottom action bar; translate
  the palette, radii, pill buttons, outlined badges, accordion groups, tool tray
  and two-column slider grid instead of rebuilding the information architecture.
- Drive both themes from the same token set (`--bg`, `--panel`, `--line`,
  `--accent`, `--field`, `--track`, `--range-thumb`, radius and shadow tokens) in
  `src/styles.css`. Light uses a `#f5f4fa` canvas and indigo primary; dark uses a
  `#101117` canvas, `#17181f` panels and a lighter periwinkle accent. Curves and
  metadata continue to read the same variables.
- Keep one markup path: theme changes only swap `data-theme`, never duplicate
  controls. The ribbon camera button and the new **More -> Document scanner** item
  both open the existing camera dialog, so the scanner flow is unchanged.
- Mobile keeps a three-column tool grid and the fixed bottom bar; at 320 px the
  ribbon buttons shrink just enough to fit without horizontal page overflow.

**Consequences.**

- Every surface, dialog, toast, camera stage and metadata card follows the
  reference in both themes, with no runtime dependency or generated stylesheet.
- `verify:ui`, `verify:theme`, `verify:camera`, `verify:scroll`, `verify:effects`,
  `verify:metadata`, `verify:offline`, `verify:compare` and `verify:m1` are the
  regression net; final evidence lives in `docs/m9-*.png`.
- The reference's literal phone frame is not reproduced on desktop. The panel
  remains a working sidebar, and the mobile bottom bar remains the primary action
  surface.

## ADR-009 - Always-visible tool tray replaces the tool dropdown (2026-12-13)

**Context.** ADR-004 hid the six editing tools behind one disclosure to keep the
panel compact. In use that added a second click to every tool change: one click
to open the list, another to pick the tool. It also hid the available tools from
first-time users. The supplied sketch shows the tray expanded directly under an
*Editing tools* label, with a note to let it scroll with the rest of the panel.

**Decision.**

- Replace the `<details>` switcher with a permanent three-column, two-row tray in
  the same panel card. The *Editing tools* label and all six buttons are always
  visible; the selected tool keeps its accent state. The 3x2 grid keeps the tray
  shorter than the reference's 2x3 arrangement, leaving more room for controls.
- Keep the existing tab semantics (`role="tablist"`, `aria-selected`, arrow-key
  navigation, `aria-controls`) so keyboard and screen-reader behaviour does not
  regress. A click now selects immediately with no intermediate state.
- Let the tray scroll in normal panel flow instead of pinning it to the top. With
  all six buttons visible, a sticky tray would permanently consume panel height.
- Update `verify:ui` to assert six visible tools in three columns, a single-click
  tool switch, and that the tray moves with the panel when it scrolls. The other
  verifiers now pick tools with one click; `verify:theme` records the tray label
  and visibility instead of the old summary label.

**Consequences.**

- Tool changes cost one click on every viewport, and the panel still contains
  only one collapsible group per tool.
- The tray scrolls out of view when working further down a long tool; users
  scroll up to change tools. This is the trade-off requested by the sketch.
- ADR-004's single-switcher decision is superseded; the one-row toolbar from that
  ADR still stands.

## ADR-010 - Smart enhance suggestions use local statistics, not a bundled model (2026-12-24)

**Context.** The app targets low-end phones (2-4 GB RAM, no reliable WebGPU) and
must stay offline-first, zero-runtime-dependency and strict-CSP. A neural model
would add a multi-megabyte download, WASM runtime, `wasm-unsafe-eval` CSP change
and licensing review, while a usable suggestion list only needs coarse light and
colour measurements from the rendered preview.

**Decision.**

- Add `src/core/suggest.ts`: pure, DOM-free, deterministic analysis that samples
  up to 16,000 evenly spaced pixels of the preview (about 4 ms on desktop) and
  returns brightness, tonal percentiles, clipped shadow/highlight shares,
  saturation and a white-balance cast measured only from near-neutral pixels.
- Map statistics to at most four ranked suggestions: tuned **Smart enhance**
  (reuses the existing tiled enhance worker with per-photo parameters) plus
  adjustment deltas for exposure, highlights, shadows, contrast, vibrance,
  temperature and tint. Suggest white balance only when near-neutral samples
  exist; never vibrance for black-and-white photos.
- Recompute after every full render, show the panel at the top of Adjust and
  apply a tapped suggestion as a normal undoable edit (`commit` or the worker
  path), adding deltas to the existing adjustment op and clamping to slider
  limits. Suggestions never auto-apply; a balanced photo shows no fixes.
- No runtime dependency, model file, network call or CSP change is introduced.

**Consequences.**

- Suggestions work offline on every device and stay safe for low-end hardware;
  the cost is a small, immediate render-time scan and a re-render after a tap.
- Heuristics can be wrong on deliberately stylised or heavily filtered photos;
  that is acceptable because suggestions are optional, labelled as on-device
  hints, and undoable.
- Upgrading to a licensed model later stays possible behind the worker API
  without changing the UI card format.

## ADR-011 - Multi-photo tray and offline Copy/Paste Preset batch (2026-12-25)

**Context.** Users often apply one look or correction across a set of photos.
The editor was single-photo: importing replaced the open image, and there was no
way to reuse edits without saving and reopening project files. The feature has
to work offline, stay safe on low-end phones with 2-4 GB RAM, keep every
existing single-photo flow (import, autosave, remove, undo, export), and show
clear progress instead of a blocking spinner.

**Decision.**

- Extend the existing IndexedDB database `photo-editor` from v1 to v2 with two
  stores: `library` (one validated project per tray entry plus `selected`,
  `order`, `createdAt`, `updatedAt`) and `copiedPreset` (key `current`). Keep
  `projects` and `models` untouched so the metadata handoff and existing
  autosave keep working. Mirror the preset into `localStorage`
  (`photo-editor:copied-preset:v1`) as a fast offline fallback; IndexedDB
  remains the durable copy when a payload is too large for the localStorage
  quota. On startup the newest `copiedAt` wins and both caches are refreshed.
- Cap the tray at 24 photos. New imports start selected; **Select all** shows an
  indeterminate state for partial selections. Single-file import keeps its
  original toast and autosave behaviour; extra files append to the tray.
  Removing the last photo follows the legacy empty-workspace flow, while
  removing one of several opens a neighbour.
- Model the preset as the active layer's ordered ops only, deep-cloned with no
  pixels. `applyPresetToProject` replaces the target's active-layer ops with
  fresh op ids and leaves the target's source bitmap, dimensions, name and other
  layers alone. `opsFingerprint` ignores op ids so a target that already matches
  (usually the source) is skipped instead of re-rendered.
- **More → Copy Preset** captures the open photo, stays in the menu and flips
  the item to **Paste Preset** with an edit-count badge. While the source is
  active, `persist()` keeps the cached preset in step with later edits. Editing
  a different photo reveals **Copy preset from this photo**. A zero-edit copy
  warns and caches nothing.
- **Paste Preset** walks the selected targets sequentially, awaiting a painted
  frame (`requestAnimationFrame` + `setTimeout 0`) before and after each photo.
  The tray's progress bar (`role="progressbar"`, label, `done / total`, fill)
  updates per step and remains briefly at 100 %. Editing surfaces become `inert`
  and shortcuts are paused until the batch finishes. Rendering the 224 px
  thumbnail first validates the decode and supplies the tray preview without a
  second full render.
- Per-photo undo: the active photo uses its normal history; switching photos
  stashes histories in memory (up to 8). Inactive batch targets store their
  pre-paste project in `pendingPast`, and `History.seedPast` seeds the undo
  target when the photo is next opened.

**Consequences.**

- Pasting N photos costs N small renders plus N in-memory thumbnail caches and
  one IndexedDB write per target, bounded by the 24-photo tray. The batch is
  deliberately paced rather than parallel, so progress is visible and the UI
  stays responsive on slow devices.
- A preset is not a pixel template: crop, rotate, distortion centres and masks
  reuse the source's normalized geometry, so a crop framed for one photo can
  frame another differently. Presets are browser-local and are not synced
  between devices.
- The tray adds memory and IndexedDB usage proportional to photo count; the
  24-photo cap and lazy thumbnail pump bound it. Existing verifiers (`m1`,
  `offline`, `ui`, `scroll`, `suggest`, `compare`) remain the regression net,
  and `verify:preset` covers the new flow end-to-end including an offline
  reload.
