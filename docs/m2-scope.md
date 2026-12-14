# M2 scope — colour, looks, and local edits

Planned work for M2, in build order. Each item is a normal entry in the
non-destructive edit list, so undo/redo, autosave and project files keep working.

## 1. Expanded tonal controls

Extends the M1 adjustment op with:

| Control | Range | Notes |
|---|---|---|
| Highlights | -1..1 | Recovers/boosts upper tones |
| Shadows | -1..1 | Recovers/boosts lower tones |
| Whites | -1..1 | White-point trim |
| Blacks | -1..1 | Black-point trim |
| Clarity | -1..1 | Local midtone contrast |
| Grain | 0..1 | Amount + size |
| Vignette | -1..1 | Amount, midpoint, feather |
| Tint | -1..1 | Green↔magenta, complements temperature |

**Acceptance:** sliders are live, undoable, serialised in the project, and each
has a deterministic unit test on synthetic pixels.

## 2. Curves editor

- RGB composite curve plus independent R, G, B channels.
- Add/move/remove control points, monotone cubic interpolation.
- Per-channel reset and full reset; histograms behind the curve.
- Stored as a `curves` op with normalised control points.

**Acceptance:** identity curve leaves pixels unchanged; a lifted curve raises
the expected channel; project round-trip preserves points exactly.

## 3. HSL / colour mixer

- 8 bands (red, orange, yellow, green, aqua, blue, purple, magenta).
- Per band: hue shift, saturation, luminance.
- Smooth band weighting so adjacent hues blend instead of banding.

**Acceptance:** shifting one band leaves a neutral grey untouched and does not
hard-cut at band edges.

## 4. Colour balance

- Shadows / midtones / highlights ranges with cyan-red, magenta-green and
  yellow-blue axes.
- Optional "preserve luminosity" toggle.

**Acceptance:** neutral greys stay neutral at 0; extremes move only their range.

## 5. LUT support

- Import `.cube` (1D and 3D), trilinear interpolation, strength 0..100 %.
- Store the LUT *data* in the project (so a project reopens without the file),
  with a size cap and a clear error above it.
- No bundled third-party LUTs — user-supplied only (licensing rule in
  `AGENTS.md`).

**Acceptance:** identity `.cube` is a no-op; a known 3D LUT produces the expected
sample values within tolerance; oversized files are rejected with a message.

## 6. Filter presets

- A preset is a named recipe of existing ops (curves + HSL + LUT + basics).
- Intensity blends the recipe result with the input at 0..100 %.
- Built-in presets are authored from scratch for this project (no copied looks).
- Thumbnail grid, apply, and "save current look as preset" (stored locally).

**Acceptance:** intensity 0 equals the untouched image; 100 equals the recipe;
custom presets survive reload.

## 7. Masking (local adjustments)

- Brush mask: size, hardness/feather, opacity, erase.
- Linear and radial gradient masks with on-canvas handles.
- Invert mask; mask preview overlay.
- Any adjustment op can carry a mask; masked ops composite over the unmasked result.

**Acceptance:** mask edges feather smoothly; inverting produces the complement;
a masked op changes only pixels inside the mask.

## 8. Rendering pipeline upgrade

- Move the pixel pipeline from CPU `ImageData` loops to WebGL2 fragment shaders,
  with the CPU path kept as a fallback.
- Preview at screen resolution, export at full resolution.
- Curves and LUTs uploaded as textures (256-wide curve LUT, 3D LUT texture).

**Acceptance:** identical output to the CPU reference within a small tolerance;
slider interaction stays smooth on a 12 MP image; export matches preview.

## Ordering and dependencies

1 → 2 → 3 → 4 are pure colour math and can ship together.
5 (LUT) and 6 (presets) build on 1–4.
7 (masking) depends on the op model only.
8 (shaders) should land before 7 if preview performance becomes a problem.

## Out of scope for M2

Text/stickers/collage (M3), AI features (M4–M5), layer blend modes beyond
opacity (M3), cloud sync.
