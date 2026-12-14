# AGENTS.md — AI Photo Editor (original work)

## What this project is

An **original** cross-platform mobile photo/video editor with an AI-assisted
feature set. It is *inspired by* the category popularised by apps like PicsArt,
but it is not a clone and must never become one.

## Hard rules (non-negotiable)

1. **No proprietary material.** Do not copy, extract, decompile, or reimplement
   from another product's code, shaders, brushes, stickers, fonts, LUTs, UI
   assets, icons, sounds, or AI models. No PicsArt (or any other app's) assets.
2. **No trademark/brand confusion.** Do not use another product's name, logo,
   or trade dress. Pick an original name and visual identity.
3. **Interoperability only.** Reverse-engineering tools (REA/Ghidra) may be used
   to understand *behaviour* (e.g. how a filter responds), never to lift source
   or assets into this project.
4. **AI features call licensed APIs** with the user's own keys. Do not scrape,
   bundle, or redistribute third-party models.
5. Every dependency must have a compatible licence recorded in
   `docs/third-party.md`.

## Product scope (equivalence by capability, not by imitation)

Non-destructive editor core:

- Project model: layer stack + ordered edit graph, 16-bit-capable pipeline,
  undo/redo, autosave, reopen.
- Geometry: crop (aspect + free), rotate, straighten, flip, perspective.
- Adjustments: exposure, contrast, highlights/shadows, whites/blacks,
  temperature/tint, vibrance/saturation, clarity, sharpness, grain, vignette.
- Colour: curves, HSL, colour balance, LUT import (own format + .cube).
- Filters: shader-based presets, intensity blending, custom shader support.
- Masking: brush, linear/radial gradients, colour/smart selection.
- Compositing: layers, blend modes, opacity, transforms.
- Text: fonts (licensed), styles, curves, shadows, stroke.
- Stickers/overlays: user-supplied assets only.
- Collage: grid + freeform layouts.
- Export: JPEG/PNG/WebP/HEIF where supported, quality, resize, metadata policy.

AI features (all through a provider interface, key supplied at runtime):

- Background removal / replace
- Object erase (inpaint)
- Upscale / enhance
- Style transfer
- Generative fill / expand
- Auto-enhance suggestions (local heuristics first)

## Suggested stack

- **Flutter 3.x / Dart 3** for one codebase (iOS + Android).
- Rendering: `FragmentProgram` (GLSL shaders) for the filter pipeline;
  native FFI only where Flutter is too slow.
- State: `riverpod` (or equivalent) + immutable edit-graph model.
- Persistence: project JSON + content-addressed asset store on disk.
- AI: an `AiProvider` interface with HTTP adapters (e.g. OpenAI images,
  Stability, Replicate) — never hard-code a vendor into the UI.
- Tests: unit tests for the edit graph, golden tests for shaders.

## Milestones

- **M1** Project model, import/export, crop/rotate, 5 adjustments, undo/redo.
- **M2** Full adjustment set, curves/HSL, LUTs, filter presets, masking.
- **M3** Layers, blend modes, text, stickers, collage.
- **M4** AI provider interface + background removal + upscale.
- **M5** Generative fill/expand, performance pass, store-ready build.

## Working agreements for an AI agent

- Work milestone by milestone; do not scaffold everything at once.
- Prefer small, reviewable commits with tests.
- State assumptions explicitly; ask before adding a dependency.
- Never invent licence terms; verify them.
