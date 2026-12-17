# Contributing

Thanks for taking the time to improve Photo Editor. This project is an original,
offline-first browser photo editor with **zero runtime dependencies** — every
algorithm (scanner, EXIF parser, GIF encoder, LUT, colour maths) is written in
this repository.

## Getting started

```powershell
git clone https://github.com/Sushant-Ux-Git/photo-editor.git
cd photo-editor
npm install
npm run dev        # http://localhost:5173
```

Requirements: Node.js 22 or newer and npm. `playwright-core` drives an installed
Chromium-based browser (Chrome, Edge or Brave) for the feature verifiers; no
browser is downloaded during install.

## Checks before a pull request

```powershell
npm test           # vitest unit tests
npm run build      # tsc --noEmit + production bundle
npm run verify     # browser feature run (needs `npm run dev` in another terminal)
```

`scripts/verify-*.mjs` cover the UI tray, theme, scrolling, effects, offline PWA,
camera, compare/export and metadata cleaner. Run the ones that touch your change.

## Project rules

- **Zero runtime dependencies.** No OpenCV, jsScanify, jsPDF, exifr, GIF.js,
  colour libraries or analytics. Dev-only tooling is listed in `devDependencies`.
- **Original code and assets only.** Do not copy code, icons, presets, LUTs or
  models from another product. Every dependency needs a compatible licence noted
  in `docs/third-party.md`.
- **No HTML-injection sinks.** Use `textContent`, `value`, DOM APIs and canvas
  drawing. `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`,
  `eval` and `new Function` are not allowed in `src/` or `dist/`.
- **Photos stay on the device.** Do not add network calls, telemetry or remote
  fonts. The Content-Security-Policy is `default-src 'self'`.
- **Keep the UI contract.** The tool tray stays 3 × 2, tools switch with one
  click, light/dark/system themes must both work, and 320 px layouts must not
  overflow.
- **Pure logic goes in `src/core/`.** It must not touch the DOM, so it stays
  testable in Node and portable.
- **Service worker version.** Bump `VERSION` in `public/sw.js` when you change
  the app shell or assets, otherwise installed copies keep the old cache.
- **CSP hashes.** If you edit the inline theme `<script>` in `index.html` or
  `metadata.html`, recompute both SHA-256 hashes in `public/_headers`.

## Commits and pull requests

- Keep commits small and focused; write the message in the imperative mood
  ("Add colour wheel", "Fix HSL conversion").
- Add or update a unit test in `tests/` for changes to `src/core/`.
- Describe what you changed and how you verified it. Screenshots help for UI
  changes.
- By contributing you agree that your work is released under the [MIT License](LICENSE).
