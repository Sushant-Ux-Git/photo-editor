# Photo Editor — offline-capable web prototype

[![CI](https://github.com/Sushant-Ux-Git/photo-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/Sushant-Ux-Git/photo-editor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/demo-photo--editor--m3.pages.dev-4f8cff)](https://photo-editor-m3.pages.dev)
[![Version](https://img.shields.io/github/v/release/Sushant-Ux-Git/photo-editor)](https://github.com/Sushant-Ux-Git/photo-editor/releases)

Original photo editor prototype (web-first). Not affiliated with, and not a copy of,
any existing product. Zero runtime dependencies, fully on-device, open source
under the MIT licence.

- **Live demo:** https://photo-editor-m3.pages.dev
- **Source:** https://github.com/Sushant-Ux-Git/photo-editor
- **Releases:** https://github.com/Sushant-Ux-Git/photo-editor/releases
- **Latest release:** [v0.3.0](https://github.com/Sushant-Ux-Git/photo-editor/releases/tag/v0.3.0) — 25 December 2026

## Run

```powershell
git clone https://github.com/Sushant-Ux-Git/photo-editor.git
cd photo-editor
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests
npm run build    # typecheck + production bundle
npm run verify   # headless-browser feature run (needs the dev server)
npm run verify:theme  # pulls Light/Dark/System screenshots (needs the dev server)
npm run verify:scroll # asserts the photo never moves while tools scroll
npm run verify:effects # exercises swirl, bulge/pinch, ripple and centre placement
npm run verify:offline # installs the worker, goes offline, checks IndexedDB + enhance
npm run verify:ui      # checks the organised toolbar, menus and collapsible groups
npm run verify:camera  # ribbon camera, capture, page crop/upscale, mobile and offline
npm run verify:compare # before/after slider, GIF + video export, fallback, mobile and offline
npm run verify:suggest # smart suggestions refresh, undo, slider fill and tuned enhance worker
npm run verify:preset  # Photos tray, Copy/Paste Preset cache, batch progress bar and per-photo undo
npm run verify:metadata # EXIF list, GPS warning, clean download, handoff, preference and offline
npm run icons    # regenerates the original PWA icons
```

## Release highlights (v0.3.0)

- **Copy Preset / Paste Preset** with a multi-photo **Photos** tray (up to 24
  photos): cache the open photo's edits in the browser for offline use, select
  targets with **Select all**, and paste one photo at a time with a progress bar
  and per-photo undo.
- **Smart suggestions** at the top of Adjust: model-free, on-device analysis
  offers up to four one-tap fixes and a tuned **Smart enhance**.
- **On-image Before / after divider** with mouse, touch and keyboard control;
  GIF/video animation export stays available in a collapsed panel.
- **Three-position theme slider** (dark / system / light) with keyboard support,
  plus smoother filled tool sliders that preview live while dragging.
- Service worker cache `v18`, 114 unit tests and 11 browser verifiers.

See [CHANGELOG.md](CHANGELOG.md) for the full release notes.

## M1 scope (implemented)

The complete, current inventory lives in [docs/features.md](docs/features.md).

- Import one image or several at once — button, **drag and drop**, or the empty-state button
- **Photos** tray for up to 24 imported photos, with selection checkboxes, **Select all**, **Add photos**, live thumbnails, edit counts and per-photo undo
- **Copy Preset / Paste Preset** in the **More** menu: capture the edited photo's
  edits into an offline browser cache, then paste them one-by-one onto the
  selected tray photos with a visible progress bar
- **Document camera** in the toolbar: take a photo of a page (or choose one),
  auto-crop everything outside the document, straighten it, sharpen the text and
  upscale it before it opens in the editor
- Remove the loaded image with the **×** button in the top-right corner of the
  image box; a dialog lists what will be discarded before anything happens
- Reopen a saved `.photo.json` project (also by dropping it)
- Non-destructive edit list per layer (rotate / flip / crop / wobble /
  distortion / colour / look)
- Rotate 90° both ways, flip H/V
- Crop with drag, plus aspect presets: Free, 1:1, 4:3, 3:4, 16:9, 9:16, 3:2, 2:3
- Wobble distortion: adjustable amplitude and frequency, removable
- Local distortion placed anywhere on the photo: **Swirl** (spiral),
  **Bulge / pinch**, and **Ripple**, inside a circle with adjustable radius,
  intensity, soft edge and (for Ripple) frequency; click **Place centre** and
  then the photo to move it. Removable and undoable.
- Adjustments: exposure, contrast, highlights, shadows, whites, blacks,
  saturation, vibrance, temperature, tint, clarity, sharpness, grain, vignette
- Curves (RGB + R/G/B), **colour wheel**, HSL mixer, colour balance,
  user-supplied `.cube` LUTs, and masks (brush / linear / radial)
- Built-in looks — Original, Bright, Vivid, Solar Flare, Golden, Cool, Mono,
  Fade, Dramatic, Neon, Moody — with live thumbnails and an intensity slider,
  plus saved custom looks
- Undo/redo (buttons + Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y), 30-step history
- Autosave to IndexedDB with a localStorage fallback; restore on reload
- **Smart suggestions** in Adjust: model-free on-device light and colour
  analysis offers one-tap fixes (tuned smart enhance, exposure, highlight
  recovery, shadow lift, contrast, vibrance, white balance) that refresh after
  each edit and apply as normal undoable steps
- On-device **Enhance** in a Web Worker (OffscreenCanvas, tiled) with strength
  control, removal and undo
- Installable offline app: web manifest, service worker shell cache, offline
  badge, and cached `.wasm` / `.onnx` responses
- Export from a dialog that asks for file format (PNG/JPEG) and resolution
  (Original, 75 %, 50 %, 25 %); save project JSON
- An always-visible **Editing tools** tray keeps all six tools (Adjust / Colour /
  Looks / Transform / Effects / Mask) one click away; each panel opens one
  collapsible group at a time, plus `?` shortcut help
- Light, dark, or system theme from the toolbar slider
- Destructive actions ask first and list their consequences; every action
  confirms itself with a short toast

## Colour wheel

The **Colour** panel opens with **Curves** and a **Colour wheel** side by side.

- Drag anywhere around the ring to pick a target hue; the handle follows the
  pointer and the arrow keys nudge it by 5° when the wheel has focus.
- **Strength** (0–100 %) is how far every coloured pixel is steered toward that
  hue. 0 % is a true no-op — the photo is untouched, not round-tripped.
- Saturation and HSL lightness are preserved, so the wheel tints colour without
  flattening contrast or turning the image monochrome. Grey pixels have no hue
  and are left alone.
- A first drag at 0 % sets strength to 35 %, so the ring never feels dead. The
  slider and **Reset** behave like every other colour op: one undo step, saved
  with the project, and available as a mask target.
- The maths lives in `src/core/wheel.ts` and reuses the project's own HSL
  conversion — no third-party colour library.

## Built-in looks

The **Filters** tab shows one live thumbnail per look, built from the image
currently loaded, so you can see the result before committing.

| Look | What it does |
|---|---|
| Bright | Lifts the whole image (exposure +0.45) |
| Vivid | Stronger colour and contrast |
| Solar Flare | Warm glow from the top-right corner + warm cast |
| Golden | Subtle warm shift, no flare |
| Cool | Blue shift |
| Mono | Full desaturation with extra contrast |
| Fade | Lifted blacks, softer contrast, less colour |
| Dramatic | Punchy contrast and a little sharpening |
| Neon | Cooler shadows, lifted magenta/blue colour |
| Moody | Darker, desaturated with a lifted-black curve and vignette |

- Only **one look at a time** — picking another swaps it rather than stacking.
- **Intensity** (0–100 %) blends between the original and the full look; 0 % is
  a true no-op, so it restores the previous pixels exactly.
- **Original** removes the look.
- Every change is a normal undoable op, saved with the project and cleared by
  **Reset edits**.

All recipes are plain arithmetic on top of the existing adjustment op
(`src/core/filters.ts`); no third-party LUTs, presets or image assets are used.

## Copy Preset / Paste Preset and the Photos tray

Import several photos at once (picker or drag and drop) and they line up in the
**Photos** tray below the preview. Up to 24 photos stay in the tray, each with a
checkbox (all selected by default), a live thumbnail, its edit count and an
**Editing** badge on the open photo. **Select all** toggles the whole tray and
shows an indeterminate state for a partial selection; **Add photos** appends
more without leaving the current photo. Click a thumbnail or name to switch.

- Edit a photo and open **More → Copy Preset**. The active layer's edit stack
  (adjustments, curves, HSL, balance, wheel, LUT, looks, geometry, masks,
  wobble, distortion, enhance) is captured as a preset. The menu stays open and
  the item becomes **Paste Preset** with an edit-count badge.
- The preset is cached in the browser immediately: IndexedDB (`copiedPreset` →
  `current`) plus a `localStorage` mirror (`photo-editor:copied-preset:v1`), so
  it survives reloads and works offline. While the source photo is open, later
  edits refresh the cached preset automatically. Editing a different photo adds
  **Copy preset from this photo** to the menu.
- Tick the photos to receive it (or **Select all**) and choose **More → Paste
  Preset**. Paste applies the preset to the selected photos one at a time, with
  a visible progress bar showing the current photo and `done / total` count —
  no blocking spinner. Targets that already match the preset are skipped; the
  source photo is usually skipped this way.
- Pasting replaces only the target's active-layer edit stack, with fresh op
  ids; each photo keeps its own pixels, dimensions, name and other layers.
  Controls lock while the batch runs, and each pasted photo gets its own undo
  step (switch to it and press Undo).
- The tray, selection, active photo and cached preset restore after a reload,
  including offline. The legacy single-photo autosave is upgraded into the tray
  on first run, and removing the last photo keeps the original empty-workspace
  behaviour.

The pure logic lives in `src/core/batch.ts` (capture, validation, fingerprint,
apply with fresh ids and selection summary) and is covered by
`tests/batch.test.ts`; `verify:preset` drives the full flow in a browser,
including an offline reload.

![Copy Preset in the More menu, flipped to Paste Preset with an edit count](docs/preset-01-copy-menu.png)

![Paste Preset applying edits one photo at a time with a progress bar](docs/preset-02-batch-progress.png)

## Document camera

The small camera icon next to **Export…** opens the document camera without
leaving the editor. The browser asks for camera access; **Use a photo** falls back
to the normal file picker if there is no camera or permission is blocked.

- **Capture → review → Use document.** The page fills the preview, capture takes
  the frame, and the processed result appears for a quick check before it becomes
  the editor's photo. **Retake** tries again without changing the project.
- **Auto-crop.** Detection looks for the largest bright page region, checks its
  extreme corners against strong image edges, then fits the four page sides and
  intersects them for a perspective-correct crop. If no page is clear it keeps
  the whole frame rather than guessing destructively.
- **Readability.** The cropped page gets a gentle paper white-balance, uneven
  lighting is flattened, the tonal range is stretched, and an unsharp pass makes
  text crisper. It is then upscaled to a 1800–3000 px long side, depending on the
  captured page size, so small camera frames stay legible when exported.
- **No external scanner code.** Detection, the 8×8 projective transform,
  enhancement and upscaling are original code in `src/core/scanner.ts`, covered by
  `tests/scanner.test.ts`. OpenCV.js, jscanify, jsPDF and pdf-lib are not bundled.
- The camera code ships in the editor bundle, so it also opens after an offline
  reload. `verify:camera` covers the ribbon icon, live capture, automatic crop and
  upscale, import, mobile layout and offline reopening.

## Before / after comparison

Open **More → Before / after…** after loading a photo. The dialog overlays the
imported image with the current edit, so adjustments, looks, masks and effects
all appear in the result. **Before** is the same project with its layer ops
removed, cover-fitted to the edited frame so the two sides line up.

- A long **vertical divider line** sits on the photo with a round drag grip.
  Drag it (mouse, pen or touch) or tap anywhere on the photo to move it there.
- **Left of the line** shows the original; **right of the line** shows the edit.
  Slide the line fully to the **left edge** to see the whole edited photo, or
  fully to the **right edge** to see the whole original. The divider percentage
  is shown below the photo, and the line is keyboard accessible
  (`←`/`→` step, `PageUp`/`PageDown`, `Home` = all edited, `End` = all
  original).
- **Export animation (optional)** is collapsed below the photo and keeps the
  original GIF and browser-native video export for anyone who still wants a
  shareable clip: **Play sweep** animates the divider over two seconds,
  **Format** offers **Video · 2 s** (WebM or MP4, whichever `MediaRecorder`
  supports, up to 1280 px on the long side) and **Animated GIF · 2 s** (20
  frames at 100 ms, up to 720 px), and the **Made with Photo Editor** credit is
  off by default.
- Video uses `canvas.captureStream` + `MediaRecorder`. If recording is unavailable
  the video option is disabled and the dialog stays on GIF. If the first recorder
  session cannot warm up, export retries once on the same canvas, which covers
  slow software encoders on low-end devices.
- The GIF is written by an original GIF89a encoder in `src/core/gif.ts`: a
  6 × 6 × 6 RGB cube plus 40 grays (256 colours), ordered dithering and LZW. No
  GIF.js, ffmpeg, gifshot or video library is bundled.
- The dialog and both exporters sit behind a dynamic import. The editor's first
  paint does not download the compare chunk; after one use the service worker
  caches it and export works offline.

## Metadata (EXIF) cleaner

Open **More → Metadata cleaner** after loading a photo, or go straight to
`/metadata.html`. The tool opens with the editor's current photo through
IndexedDB, so there is no second file picker. It is also a normal drop/paste
page for any JPEG, PNG or WebP.

- **See what is attached before sharing.** The list groups camera, date,
  software, rights, technical and location fields. GPS rows and the warning block
  are highlighted; the badge reads **GPS found**. Embedded blocks (EXIF, XMP,
  IPTC, ICC, comments, maker notes) are shown as chips.
- **Clean & download** decodes the photo with
  `createImageBitmap(file, { imageOrientation: "from-image" })`, draws the
  oriented pixels on a fresh canvas and encodes JPEG or PNG. Phone photos keep
  their intended orientation, and the source EXIF, GPS, XMP and IPTC blocks do
  not survive the canvas. The browser may add a standard sRGB colour profile to
  the new file.
- **Clean on every download** is stored in
  `localStorage` under `photo-editor:clean-on-download` and defaults to on. With
  it on, the cleaner never offers the untouched original. Turning it off shows a
  deliberately labelled **Download original · keeps metadata** button for the
  cases where the original is actually wanted.
- Reading is original code in `src/core/exif.ts` (JPEG APP1/APP13/APP2/COM, PNG
  eXIf/iTXt/tEXt/iCCP and WebP EXIF/XMP chunks). The roadmap suggested `exifr`;
  avoiding it keeps the app at zero runtime dependencies, offline-safe and free
  of an extra licence review. `tests/exif.test.ts` builds synthetic containers
  for all three formats. See ADR-007.
- The page is a separate Vite entry with its own lazy-loaded weight, registers
  the same service worker and works offline after one visit. `verify:metadata`
  checks the tag list, GPS warning, orientation-correct tag-free output, the
  preference, the editor handoff, the phone layout and an offline clean export.

## Layout

```
public/     manifest.json, sw.js, original PWA icons
src/core/   pure logic (adjust, balance, batch, crop, curves, distort, enhance,
            enhance-runner, exif, filters, gif, history, hsl, idb, lut, mask,
            presets, privacy, project, render, resample, scanner, suggest,
            types, wheel, wobble)
src/ui/     DOM wiring, document camera and theme resolution
src/tools/  metadata.ts — standalone metadata page
src/workers/enhance.worker.ts  OffscreenCanvas tile worker
tests/      vitest unit tests for the pure core
```

`src/core/*` has no DOM dependency, so it ports to another host (e.g.
Flutter/Dart) with the same behaviour.

## Organised workspace

The dashboard keeps frequent actions visible and moves everything else one click
away:

- On desktop the whole toolbar is **one row**: brand, **Import**, **Export…**,
  **Undo**, **Redo**, the **More** menu, then theme and help at the far right.
- **Copy Preset / Paste Preset**, **Save project** and **Reset edits** live behind
  the **More** menu, so the toolbar stays short.
- **Editing tools** is an always-visible 3x2 tray, not a dropdown. All six tools
  are shown at once, so changing tools takes one click and the controls below
  swap immediately. Three columns keep the tray short, leaving more room for the
  controls without scrolling.
- **One group is open at a time** in Adjust, Colour, Looks, Transform, Effects
  and Mask. Groups show what they contain (for example *Light · 6 controls*), so
  a long panel reads as a short list of summaries.
- Similar secondary actions are grouped too: **Rotate & flip** in Transform and
  **Save current look** in Looks are collapsed into their own sections.
- Adjustment groups show **how many values are changed** (for example
  *Light · 2 changed*), so you can see edits without opening every group.
- The **Editing tools tray scrolls with the panel** rather than staying pinned,
  so the controls get the full panel height once you scroll down.
- On phones and narrow windows the primary action row becomes a **fixed bottom
  bar**, within thumb reach, with icon-only Undo/Redo/More; the photo and tools
  above it keep their own scroll areas.
- Buttons use larger hit areas and wider gaps, and the **More** menu opens
  upward from the bottom bar so it never leaves the screen.

## Navigating

- The image is centred in the free area, with its status line (size · edits ·
  autosave) directly underneath it.
- The app shell is exactly one viewport tall: the photo and status line stay
  still, and **only the tools panel scrolls** when its content is taller than the
  screen. Scrolling past the last tool cannot drag the photo off screen.
- **More** holds Copy Preset / Paste Preset, Save project, Reset edits, the
  document scanner, Before / after and the metadata cleaner; it closes after a
  choice or when you click elsewhere, except that copying a preset keeps it open
  so the switch to **Paste Preset** is visible.
- **Export…** opens a dialog for format and resolution before anything is
  downloaded; Cancel leaves the image untouched.
- The **Editing tools** tray keeps Adjust, Colour, Looks, Transform, Effects and
  Mask visible at all times; the panel stays in view while you scroll.
- The stage starts with an **Import image** button; dropping a file anywhere on
  the page works too.
- **?** (or the `?` toolbar button) lists every keyboard shortcut; **Esc**
  cancels crop mode or closes a dialog.
- Notifications stay in one place: repeated actions (choosing look after look)
  replace the previous message instead of stacking, and at most three toasts are
  on screen at once.

## Theme

The **theme slider** in the toolbar is a three-position squash switch:

- **Centre (default)** — system theme: follows the operating system's
  light/dark preference and updates live if the OS switches while the app is
  open. Fresh installs start here.
- **Drag right toward the sun** — light theme.
- **Drag left toward the moon** — dark theme.
- **Tap without dragging** — springs back to the centre and returns to the
  system theme. The knob squashes while dragged and snaps with a spring on
  release; the choice is stored in `localStorage`.
- Keyboard: `ArrowLeft`/`ArrowRight` step between dark, system and light,
  `Home`/`End` jump to the ends, and `Enter`/`Space` reset to system. The
  control exposes `role="slider"` with `aria-valuetext`.
- The same slider appears on the editor and the metadata cleaner page.

A tiny inline script resolves the theme before first paint, which avoids a dark
flash for light-mode users.

## Offline, install and on-device enhance

The app is a PWA and works after one successful load:

- **`manifest.json`** gives it a standalone name, theme colour and original
  192/512 px icons. Install it from the browser's app menu; `scripts/make-icons.mjs`
  regenerates the PNGs without any third-party art. It also adds a **Clean photo
  metadata** shortcut straight to the metadata page; the document camera lives
  inside the editor.
- **`sw.js`** caches the app shell, including `/metadata.html`. Navigations are
  cached under their own URL, so visiting the metadata page cannot overwrite the
  editor entry; offline, each page falls back to its own cached document.
- **Strategy:** production is cache-first; development uses network-first for Vite
  modules so edits are never hidden by a stale cache, then falls back to the cached
  copy when offline. Same-origin `.wasm` and `.onnx` responses are cached like any
  other asset.
- Because a new worker cannot see requests made before it took control, the page
  sends the URLs from `performance.getEntriesByType("resource")` once the worker
  is ready. It also warms the enhance worker first, so its script is cached too.
- **IndexedDB** (`photo-editor`) stores the current project as validated JSON
  (`projects`), the multi-photo **Photos** tray (`library`) and the copied preset
  (`copiedPreset`); `localStorage` remains a fast fallback, including the preset
  mirror. The status line shows **autosaved** when either store has the latest
  edit, and the tray plus copied preset restore offline.
- The toolbar badge shows **Offline ready** while online and **Offline · cached**
  after the network drops. If service workers are unavailable the badge stays
  hidden and the rest of the editor still works.
- **Smart suggestions** at the top of Adjust read the rendered preview locally
  (at most 16,000 evenly sampled pixels, no network, no model). They measure
  brightness, tonal range, clipped shadows/highlights, colourfulness and the
  cast of near-neutral tones, then offer up to four ranked one-tap actions:
  tuned **Smart enhance** (same worker pipeline as Enhance), exposure, highlight
  recovery, shadow lift, contrast, vibrance, temperature or tint. Suggestions
  refresh after every edit and each tap becomes a normal undoable edit.
- **Enhance · on-device** applies a model-free pass (opens shadows, recovers
  highlights, lifts muted colour) in a Web Worker using OffscreenCanvas and
  ~512 px tiles, so the page stays responsive. It is a normal undoable op and is
  saved with the project. The default pass is intentionally not called "AI":
  there is no bundled model. A licensed model can be wired into the same worker
  and tile loop.
- **Licensed model files** can be added in the Effects panel. They are stored as
  Blobs in the `models` object store and survive reloads and offline use. Nothing
  is bundled or redistributed; only add files you are licensed to use. Inference
  is not implemented yet, so adding a file does not change the enhance result.

## Consequences (destructive actions)

- **Remove image (×)** asks first, lists the edits that will be discarded, warns
  that the autosave is cleared, and offers **Save project first**.
- **Reset edits** asks first and states that it is undoable.
- **Remove wobble** asks first and states that other edits are untouched.
- **Remove distortion** asks first and states that wobble and other edits stay.
- **Remove enhance** asks first and states that other edits stay.
- **Clear models** asks first and leaves project edits untouched.
- Every import, save, export, crop and removal raises a short toast confirming
  what happened.

## Hosting

The site is deployed to Cloudflare Pages as a static build.

- **Live:** https://photo-editor-m3.pages.dev
- **Pages project:** `photo-editor-m3` (production branch `main`)

Ship a change with:

```powershell
node node_modules/vite/bin/vite.js build
node node_modules/wrangler/bin/wrangler.js pages deploy dist --project-name photo-editor-m3 --branch main
```

`npm run deploy` runs both steps. Wrangler is a dev-only dependency and nothing
is added to the runtime bundle.

`public/_headers` sets the production cache policy: hashed files under
`/assets/` are cached for a year as `immutable`, while `/index.html`,
`/metadata.html` and `/sw.js` always revalidate, so a new build is picked up
without a stale service worker.

Pages serves pretty URLs, so `/metadata.html?from=editor` answers with a 308 to
`/metadata?from=editor`; the query is preserved, which is what the cleaner reads
to open the current editor photo.

`HTTPS` on `*.pages.dev` is what unlocks the camera scanner, the service worker
and the installable PWA. No custom domain is configured yet.

## Open source

- **Licence:** [MIT](LICENSE) — use, modify and redistribute freely with
  attribution.
- **Contributing:** see [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the checks
  to run and the project rules (zero runtime dependencies, original code, no
  HTML-injection sinks, photos stay on-device).
- **Security:** see [SECURITY.md](SECURITY.md) for private reporting and the
  guarantees the app is tested against.
- **Community:** [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) (Contributor Covenant
  2.1), GitHub issue templates and a pull-request template.
- **Changes:** [CHANGELOG.md](CHANGELOG.md) lists every release; tags and
  release notes live under
  [Releases](https://github.com/Sushant-Ux-Git/photo-editor/releases).
- **CI:** `.github/workflows/ci.yml` runs `npm test` and `npm run build` on every
  push and pull request.

## Security

The site is a static client: there is no backend, no account system, no
analytics and no third-party origin. Every import in `src` is relative,
`dependencies` is empty, and the bundles contain only this project's code.

- **No secrets ship to the browser.** Nothing in the repository matches a
  credential pattern, so there is nothing to leak through view-source, DevTools
  or the network panel. No source maps are emitted.
- **No HTML-injection sinks.** There is no `innerHTML`, `outerHTML`,
  `insertAdjacentHTML`, `document.write`, `eval` or `new Function` anywhere in
  `src` or `dist`, so imported project files, EXIF strings and filenames cannot
  become markup.
- **Photos stay local.** Imports, edits and exports run in canvas, IndexedDB and
  blob URLs. A production load makes six same-origin `GET` requests and no
  cross-origin request; no cookies are set.
- **Headers** in `public/_headers`: a Content-Security-Policy
  (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`,
  `base-uri 'none'`), HSTS, `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin` and
  a Permissions-Policy that allows only the camera.
- `script-src` allows the two pre-paint theme scripts by SHA-256 hash, not
  `'unsafe-inline'`. **If you edit either inline `<script>` in `index.html` or
  `metadata.html`, recompute both hashes** or the browser blocks that script and
  the page flashes the wrong theme. `style-src` still needs `'unsafe-inline'`
  because the editor sets inline styles from script.
- Unknown paths return the app shell rather than a directory listing, so stray
  files such as `_headers` or `.env` are never served.
- Cloudflare Pages preview deployments (`<branch>.<project>.pages.dev`) are
  public URLs; the content is the same public app.

## Not yet

The rest of the M3 roadmap: signature maker, PWA share target, Nepal/South Asia
pack, auto blur, layers/brush with autosave, and AI eraser/upscaler. Also
outstanding: circle, polygon and freehand compare modes, blend modes,
text/stickers/collage, and licensed ONNX inference. Rendering is still CPU
`ImageData` based; a WebGL2 pass is next.

## Known limits

- The document camera's auto-detect works best with a bright page on a darker
  surface. When the edges are unclear it keeps the full frame; there are no manual
  corner handles yet.
- Scanning is single-page and replaces the current editor photo after **Use
  document**. It runs on the main thread and outputs at most 3000 px on the long
  side, so a high-resolution capture can take a moment on a low-end phone. There
  is no OCR, PDF export or multi-page tray.
- The metadata list covers the common JPEG, PNG and WebP blocks. A maker note or
  a vendor-specific layout may not be decoded field-by-field, but cleaning still
  re-encodes the whole image, so every source container is dropped. The browser
  encoder may write a standard sRGB ICC profile into the clean copy.
- The cleaner opens the original import from IndexedDB, not the edited canvas;
  editor exports are already metadata-free. HEIC/AVIF cleaning depends on the
  browser's own decoder and is not guaranteed.
- IndexedDB is the primary autosave; localStorage is a fallback and can hit the
  ~5 MB quota on large images. Either failure shows "not autosaved" in the status
  bar so you can download a project file instead.
- The service worker cache name is versioned. Bump `VERSION` in `public/sw.js`
  when shipping asset changes, otherwise cache-first can serve the previous build.
- Model files are stored for offline use but are not executed yet; the current
  Enhance pass and smart suggestions are model-free local heuristics. The
  white-balance suggestion only appears when enough near-neutral pixels exist,
  and suggestions are optional hints — they never auto-apply.
- Development mode deliberately uses network-first for Vite modules. The
  cache-first path is the production bundle.
- Rendering is CPU `ImageData` based; fine for the prototype, with a WebGL2
  pass planned next.
- Crop is axis-aligned and applied to the post-transform image.
- Aspect presets snap the selection to the ratio; after integer rounding the
  exported pixel dimensions can differ from the exact ratio by at most 1 px.
- Tool sliders preview live through a `requestAnimationFrame`-coalesced fast
  render (lower preview cap, no histogram or full UI sync) and commit a full
  render on release, so dragging stays responsive; wobble and local distortion
  still re-sample every pixel, so they remain the heaviest controls on very
  large images.
- Before/after animation clips are a fixed two-second divider sweep with no
  audio. Video is encoded
  by the browser and capped at 1280 px; GIF is capped at 720 px, 20 frames and a
  256-colour palette, so smooth gradients can band despite dithering.
- The first video export in a tab can spend an extra two-second pass warming up
  the browser's recorder; later exports in the same tab start faster.
- The **Photos** tray holds at most 24 photos, and **Paste Preset** processes
  selected targets one at a time with a paint between photos (thumbnails are
  rendered at 224 px), so a full tray takes a few seconds on purpose and editing
  stays locked until it finishes. Presets carry edit operations only — no pixels
  — so a crop or mask is reused in the target's own normalized coordinates and
  may frame a different composition. The copied preset is cached in this
  browser only and is not synced across devices; if a very large LUT makes the
  `localStorage` mirror exceed quota, IndexedDB still keeps it.
