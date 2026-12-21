# Verify scenes and investigate failures

## Run the content checks

Run `./.hub/check` at the content root. The first run and changes to dependency files can trigger a locked install. A zero exit requires a successful build, Chrome rendering, deck media check and type check. A build failure skips rendering. With no TypeScript or Svelte scene files, the type check can pass without inspecting a scene. The media check scans deck references. Open the deck separately to verify its shape and props.

To repeat build, rendering and media checks from the hub, run `pnpm check:scenes --content <content>`. This omits the content type check. A hub run without the target path does not establish that this checkout passed. If Chrome cannot launch, check the browser and development dependencies on the hub.

| Build rule | Next action |
| --- | --- |
| `scene-id-mismatch` | Match the literal ID to its folder. |
| `scene-definition` | Check field declarations, beats, version and migration. Remove DOM access, exceptions and unbounded work at module load. |
| `catalog-invalid` | Resolve duplicate IDs and keep one renderer per scene. |
| `content-declares-hub-package` | Remove host-provided Svelte and scene-kit dependencies. |
| `install-failed` | Align the content package manifest and lockfile. |
| `import-outside-scene-root` | Move relative files under `scenes/`, declare packages and remove external URLs. |
| `hub-internal-import` | Import from `@presentation-hub/scene-kit`. |
| `async-css` | Import styles statically. |
| `compile-failed` | Inspect syntax and imports at the reported location, including invalid CSS. |
| `forbidden-api` | Replace independent clocks, randomness, Svelte motion, workers and dynamic code with stage inputs and supported kit APIs. |
| `scene-css-*`, `scene-font-face`, `relative-unit`, `theme-*` | Check the reported selector, token, resource or unit against the scene and theme CSS rules. |

## Interpret Chrome comparisons

Check the list of skipped scenes. Only content scenes with `preview.json` render in this check. The hub's own scenes have separate coverage. Chrome uses the default theme on both 1280 × 720 and 1280 × 800 canvases.

- One page visits 0, 0.5, 1, 0.5 and 0. Its first visits establish reference frames.
- A fresh page jumps directly to 1, returns to 0, revisits 1, then reaches 0.5 for the first time from above.

The corresponding frames must match pixel for pixel. Check the named scene, canvas and progress.

| Finding | How to investigate |
| --- | --- |
| `rewind-mismatch` | Look for state that persists after a visit, such as a maximum progress, a latched flag or an appended list. Recompute from the current inputs. |
| `path-mismatch` | Check direct jumps and first visits from above. Remove assumptions about first progress, earlier layout measurements or setup done during an intermediate frame. |
| `canvas-overflow` | Use measured positions and text dimensions to resize or reposition content on both canvases. Clip intentional offstage motion within a wrapper. Leave enough room for all text, including text hidden by ellipsis. |
| `preview-media-missing` | Check the original media reference, local bytes, format and read permissions. Reimport the original and use its printed reference. |
| `render-failed` | Check every preview field, thrown errors, aborted or failed `/g/` or `/media/` requests, bad image bytes, video errors and unresolved readiness. |

Use only paths printed by the current run. The hub's `reports/check-scenes/` directory is refreshed when rendering runs. Failed builds or browser launch failures can leave earlier PNGs. Names include scene, canvas, rule and progress percentage, with numeric suffixes for collisions. Compare mismatch images to their `-reference.png` partners. Rendering and missing-preview-media errors may have no screenshot.

The checker waits for images from `src`, `srcset` and picture sources. Lazy images get checked only if already loaded by inspection time. An empty image can slip through. Register a finite readiness promise settling on load or error when a frame depends on it.

## Read overflow measurements

The stage canvas bounds every visible element, including multiple roots and SVG. A clipping ancestor with non-visible overflow exempts a descendant's position from measurement. Hidden or collapsed elements skip position and text checks. Descendants explicitly made visible count again.

- Ordinary inline text fragments use their full width and a centered vertical band as tall as the larger of line height and font size, capped at the font box. Normal line height uses the full box. Zoom scales the measurement. Positioned inline elements, replaced elements, inline blocks and inline flex boxes use their entire boxes.
- Text uses its containing block even inside inline tags. Horizontal overflow over 1 px fails. SVG text is outside this check. With visible vertical overflow, all lines must fit, with up to half a font size of extra glyph height tolerated.
- For vertical clipping, each text band must fit inside the padding edges within 1 px. Check top padding, neighboring elements, large numerals, mixed-size units and zoom. Decoration or spare line spacing crossing the edge may still pass.
- For rotated, scaled or vertical blocks the checker estimates lines in local coordinates. Explicit line height uses the larger of line height and font size per line. Normal line height uses the inner content extent. Planar horizontal transforms also check a font-size band per fragment. Translation alone uses ordinary measurements.

The test approximates geometry. Tight line heights can flag intact glyphs and miss clipped descenders. Mixed sizes, perspective, 3D rotation, vertical text and motion paths can distort estimates. Inspect clipped cards and canvas edges on both layouts even after a pass.

## Inspect the intended workspace and theme

Use `/scenes/` for live content or `/w/<worktree>/scenes` for that worktree's files. The header switcher shows unavailable worktrees and why. Use unique folder names up to 64 characters, with lowercase alphanumeric groups joined by single hyphens. Saving a scene rebuilds its workspace. Reload a stale workspace to restore watching when the hub reaches its watch limit.

The gallery PNG at `/scenes/<id>/thumbnail` accepts the same workspace prefix. It uses the default theme, a 1280 × 720 canvas, progress, time and seed zero, and preview props or an empty object. The hub caches the PNG. Import assets with `./.hub/media-add`. Manual files under a worktree's `media/objects/` can pass local checks yet be missing from the workspace view.

Inspect custom themes in an actual deck. For offline delivery run `./.hub/bake <id>` from the linked content root after the checks. The bundle includes theme CSS, tokens and fonts. Font subsetting collects strings from deck data and scene fields, literals in bundled code and CSS, digits and unit labels. Inspect dynamically composed text in the baked file.
