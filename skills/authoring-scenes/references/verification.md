# Verify scenes and investigate failures

## Run the content checks

Run `hub check` in a managed experiment to save and check that commit. In a manually linked worktree run `./.hub/check` at the content root. The first run and changes to dependency files can trigger a locked install. A zero exit requires a successful build, Chrome rendering, media check and type check. A build failure skips rendering. With no TypeScript or Svelte scene files, the type check can pass without inspecting a scene. The media check (the `매체 검사:` line) covers the media that this folder's decks and references point to, and also checks the reference lists and each theme's sources and reinterpretation. Open the deck separately to verify its shape and props.

To repeat build, rendering and media checks from the hub, run `pnpm check:scenes --content <content>`. This omits the content type check. A hub run without the target path does not establish that this checkout passed. If Chrome cannot launch, check the browser and development dependencies on the hub.

| Build rule | Next action |
| --- | --- |
| `scene-id-mismatch` | Match the literal ID to its folder. |
| `scene-definition` | Check field declarations, beats, version and migration. Remove DOM access, exceptions and unbounded work at module load. |
| `catalog-invalid` | Resolve duplicate IDs, including collisions with built-in scenes when turning an asset folder into a scene. Keep one renderer per scene. A duplicate ID also makes the live decks that use it show Check failed (`검사 실패`). |
| `content-declares-hub-package` | Remove host-provided Svelte and scene-kit dependencies. |
| `install-failed` | Align the content package manifest and lockfile. |
| `import-outside-scene-root` | Move relative files under `scenes/`, declare packages and remove external URLs. |
| `hub-internal-import` | Import from `@presentation-hub/scene-kit`. |
| `async-css` | Import styles statically. |
| `compile-failed` | Inspect syntax and imports at the reported location, including invalid CSS. |
| `forbidden-api` | Replace independent clocks, randomness, Svelte motion, workers and dynamic code with stage inputs and supported kit APIs. |
| `scene-css-*`, `scene-font-face`, `relative-unit`, `theme-*` | Check the reported selector, token, resource or unit against the scene and theme CSS rules. |

## Interpret Chrome comparisons

Check the list of skipped scenes. Only content scenes with `preview.json` render in this check. The hub's own scenes have separate coverage. For each scene Chrome draws the default theme first and then the content themes in ID order. Skip a `retired` theme only when no current deck uses it. Static CSS and source checks still cover all themes. Returning a theme to `candidate` or `adopted`, or using a skipped theme in a deck again, triggers both canvas checks even for unchanged scenes. Each theme is drawn on both 1280 × 720 and 1280 × 800 canvases. Every pair of theme and canvas gets two pages.

- One page visits 0, 0.5, 1, 0.5 and 0. Its first visits establish reference frames.
- A fresh page jumps directly to 1, returns to 0, revisits 1, then reaches 0.5 for the first time from above.

The corresponding frames of the same theme and canvas must match pixel for pixel. Check the named scene, theme, canvas and progress.

`preview.json` is read and its media located once per scene, and the pass line counts scenes, however many themes there are. The hub's scene view (`/w/<worktree>/scenes`) draws with the default theme. See another theme in a deck that selects it.

| Finding | How to investigate |
| --- | --- |
| `rewind-mismatch` | Look for state that persists after a visit, such as a maximum progress, a latched flag or an appended list. Recompute from the current inputs. |
| `path-mismatch` | Check direct jumps and first visits from above. Remove assumptions about first progress, earlier layout measurements or setup done during an intermediate frame. |
| `canvas-overflow` | Use measured positions and text dimensions to resize or reposition content on both canvases. Put text that is cropped on purpose in its own clipping box, apart from the scene's outer box. Leave enough room for all text, including text hidden by ellipsis. |
| `object-name` | Correct the name, number or deck place that the scene gives a thing in the picture. See [Fix object-name findings](objects.md#fix-object-name-findings). |
| `preview-media-missing` | Check the original media reference, local bytes, format and read permissions. Reimport the original and use its printed reference. |
| `render-failed` | Check every preview field, thrown errors, aborted or failed `/g/` or `/media/` requests, bad image bytes, video errors and unresolved readiness. A video request that the browser drops itself while looking for the index of the file is not reported. |

Use only paths printed by the current run. The hub's `reports/check-scenes/` directory is refreshed when rendering runs. Failed builds or browser launch failures can leave earlier PNGs. Names include scene, canvas, rule and progress percentage, with numeric suffixes for collisions. A finding from a content theme starts its message with `테마 <id>: ` and its PNG name starts with the theme ID, as in `<theme-id>-<scene>-<canvas>-<rule>-<progress-percent>.png`. Default-theme findings and problems that do not depend on a theme have neither prefix. Compare mismatch images to their `-reference.png` partners. Rendering, missing-preview-media and `object-name` errors may have no screenshot.

The checker waits for images from `src`, `srcset` and picture sources. Lazy images get checked only if already loaded by inspection time. An empty image can slip through. Register a finite readiness promise settling on load or error when a frame depends on it.

## Read overflow measurements

The stage canvas bounds every visible element, including multiple roots and SVG. A clipping ancestor with non-visible overflow exempts a descendant's position from measurement, but not its text at the canvas edge (see the first item below). Hidden or collapsed elements skip position and text checks. Descendants explicitly made visible count again.

- A clipping box that covers the whole canvas counts as the edge of the stage, not as an intended window. Text inside it fails when only part of it shows because the canvas edge cuts it by more than 1 px. A smaller clipping box, such as a card, cuts the text first, so text in a card that runs off the canvas fails and text cropped by a box within the canvas passes. A static box does not clip an absolutely positioned descendant, so it is not a window for that text. Text entirely off the canvas, text with zero opacity, text under `clip-path`, SVG text and elements without text are not reported. Hide text with `opacity: 0` or `visibility: hidden`; a transparent color or filter still counts as visible.
- Ordinary inline text fragments use their full width and a centered vertical band as tall as the larger of line height and font size, capped at the font box. Normal line height uses the full box. Zoom scales the measurement. Positioned inline elements, replaced elements, inline blocks and inline flex boxes use their entire boxes.
- Text uses its containing block even inside inline tags. Horizontal overflow over 1 px fails. SVG text is outside this check. With visible vertical overflow, all lines must fit, with up to half a font size of extra glyph height tolerated.
- For vertical clipping, each text band must fit inside the padding edges within 1 px. Check top padding, neighboring elements, large numerals, mixed-size units and zoom. Decoration or spare line spacing crossing the edge may still pass.
- For rotated, scaled or vertical blocks the checker estimates lines in local coordinates. Explicit line height uses the larger of line height and font size per line. Normal line height uses the inner content extent. Planar horizontal transforms also check a font-size band per fragment. Translation alone uses ordinary measurements.

The test approximates geometry. Tight line heights can flag intact glyphs and miss clipped descenders. Mixed sizes, perspective, 3D rotation, vertical text and motion paths can distort estimates. Inspect clipped cards and canvas edges on both layouts even after a pass.

## Read subtitle gap warnings

At arrival and every stop, `hub deck check` measures from the bottom of the subtitle to the first visible row of the figure, including labels. A gap below the theme's optional `--layout-title-clearance` (default 16 px) triggers `subtitle-gap`. The warning names the tightest stop, its gap, the minimum and how many stops fell short. Check that stop even on full-height slides and scenes marked `data-off-center`. The checker never moves a figure or blocks saving or landing. On your own scene, mark intentional overlap with `data-subtitle-overlap`. In a built-in scene such as `free-layout`, move the boxes in the editor or leave an intentional overlap as it is. A theme can disable this check with `0px`.

The checker looks for a heading or large text (at least 28 px) in the top 22% of the canvas, starting in the left half. It looks for smaller text of at least 18 px below it, with a gap from −14 px to under 22 px and a difference of less than 6 px between left edges or centers. Keep a subtitle inside the title block of `centeredBody`. Mark HTML plot legends with `data-plot-text="legend"`. The checker ignores title decorations and scans the combined width of all subtitle paragraphs plus one minimum gap on each side. A figure already touching or overlapping the title block can give a gap of zero. Repeated grid lines count from the first line. The extra width catches nearby corners without including a distant column.

When the title or subtitle falls outside those limits, an explicit subtitle or smaller nearby text can still be a candidate. The latter must be at least 14 px, start between −14 and 48 px below the title and align within 32 px at the left, center or right. The fallback also considers headings elsewhere and large text in the upper half.

In `--json`, read `clearance` by segment and stop. A `pass` or `warning` includes `gap` and `minimum` in logical pixels. A `not-applicable` stop has reason `no-subtitle`, `intentional-overlap`, `no-figure` (nothing visible in the scanned area yet) or `disabled`. Inspect `unmeasured` stops by eye. A smaller heading such as `h2` or `h3` below the title can also be a body heading. The checker records such candidates as `uncertain-subtitle` and gives the total once at the end of the text report, without adding warnings. A failed measurement on a drawn slide gives `subtitle-gap-unmeasured`. A drawing error is reported separately.

## Read off-center warnings

`hub deck check` measures the picture of each slide at its last stop, when everything has appeared. It compares the empty space above and below the figure inside the body, which runs from the title block to the source line. A difference of more than 32 px gives a warning such as `본문 위 40px, 아래 120px로 위로 40px 쏠렸습니다` (40 px above, 120 px below, 40 px too high). It never changes the exit code and never blocks a save or a landing.

Look at the slide first. If the position is an accident, center the figure as in [Center the figure in the body](styles.md#center-the-figure-in-the-body). If it is intended, leave the slide alone or mark the scene with `data-off-center`. Do not move a figure only to silence the warning.

These slides are not measured, so no warning does not prove that they are centered.

- Scenes that carry `data-off-center`, and the hub's built-in scenes.
- Slides without a title. The title is a heading near the top left or, without one, the largest text there of at least 28 px. Text inside SVG does not count.
- Slides with an empty body, and figures that reach the top or bottom of the body, such as pictures that fill the screen.
- Slides whose background pattern runs to the top or bottom of the body, such as a full-height gradient or side panel.
- A segment that the next one continues, since its picture is not complete yet.

In a scene that uses `centeredBody` the body starts below its first child, whatever that contains. In other scenes the title block is the title and one subtitle of at least 18 px within 22 px of it, so an extra line in the header counts as part of the figure.

Soft shadows, a logo in the corner and a footer drawn by the scene also count as part of the figure. A background pattern that ends inside the body does too.

## Read type warnings

`hub deck check` reads the size of every text on every stop, as it appears on the canvas, including what a viewBox or a transform shrinks or enlarges. It compares the sizes with those of the deck's theme. In text the scene marked as [text of a plot](layout-and-type.md#rank-the-text-of-a-plot) it also compares size, weight and contrast. Each rule warns at most once per slide. The warnings never change the exit code and never block a save or a landing.

| Rule | Meaning | What to do |
| --- | --- | --- |
| `text-too-small` | Smaller than 14 px, or than the theme's smallest step if that is less | Use `--font-size-xs` or larger. If a picture was shrunk to fit, drop its small labels and keep its name at full size. |
| `font-size-off-scale` | Up to 64 px and more than 3 % (at least 0.6 px) away from every size the theme defines | Use the step the message names, or undo the scaling of the picture around it. |
| `too-many-font-sizes` | More than five sizes on one screen, not counting the smallest step, the text of a plot and anything above 64 px | Give texts with the same role the same size. |
| `plot-text-bold` | An axis name, tick, legend, name or value of a plot is as heavy as the theme's semibold, or heavier. In a deck whose body text is that heavy itself, only what is heavier than the body text counts | Use the weight token of its role. If it is the value the plot is about, mark it `value-strong`. |
| `plot-legend-over-axis` | A legend or a name is larger or heavier than the strongest axis name on the screen, or has more than 1.1 times its contrast with the background | Use `--chart-legend-*` or `--chart-name-*`. |
| `plot-text-role` | `data-plot-text` holds a word that is not a role | Use a role the message lists. |

Look at the slide first. The rules behind the warnings are in [Size text](layout-and-type.md#size-text). If a size is intended, leave it alone or put `data-free-size` on the text or any element around it. Everything inside is then left out of the first three rules. The texts of a plot inside it are still compared with each other. Bind it to a prop to mark only some slides of a shared scene, as in `data-free-size={props.tiny}`. The value `false` counts as not marked. Do not change a slide only to silence a warning.

The three plot rules read only text with `data-plot-text`. Without the mark, a bold name in a diagram, a tilted picture or a map never warns. Color is not compared when the text has the color of a series or stands on a picture or a translucent background.

The check leaves these out by itself.

- Text above 64 px. In the hub's built-in scenes, everything but the three plot rules.
- Text whose size, position or font someone set in the editor. When someone moved or resized only the box around a plot, the three plot rules still read the texts in it.
- `sup`, `sub` and `math`, italic text of one or two letters, text of up to three letters attached to larger text such as a unit or an exponent, and symbols without letters or digits.
- Text on a tilted, skewed or three-dimensional surface, text that is less than half opaque, and text outside the canvas or cut off completely by a box around it.
- The page number and the source line.

Text drawn in a canvas, WebGL, a picture or a video cannot be read, so no warning does not prove that it is large enough. Apart from the plot rules, font weights are not checked.

## Inspect the intended workspace and theme

Open `/w/<worktree>/scenes` to compare the scenes in that worktree. Live has no scene view. `/slides` shows the slides made from them in every deck, and `/w/<worktree>/slides` does the same for a worktree. The bottom of live `/slides` lists scenes that no live deck, kept version, final or open request uses, and people can delete them there. Unlanded experiments are not counted, so a scene that only your experiment uses can be deleted from live. Restore it from the `장면 지우기 <id>` commit if you still need it. The header switcher shows unavailable worktrees and why. Use unique folder names up to 64 characters, with lowercase alphanumeric groups joined by single hyphens. Saving a scene rebuilds its workspace. Reload a stale workspace to restore watching when the hub reaches its watch limit.

The gallery PNG at `/scenes/<id>/thumbnail` accepts the same workspace prefix. It uses the default theme, a 1280 × 720 canvas, progress, time and seed zero, and preview props or an empty object. The hub caches the PNG. You can select a scene immediately. The list waits for the first success or failure from the selected stage or either side of a comparison. It starts immediately if the preview is invalid and after 15 seconds if the player never replies. It requests at most two visible thumbnails at a time. A failed thumbnail leaves the scene selectable and adds an accessible description to its button. Import assets with `./.hub/media-add`. Manual files under a worktree's `media/objects/` can pass local checks yet be missing from the workspace view.

Inspect custom themes in an actual deck. For offline delivery run `./.hub/bake <id>` from a manually linked content root after the checks. The bundle includes theme CSS, tokens and fonts. Font subsetting collects strings from deck data and scene fields, literals in bundled code and CSS, digits and unit labels. Inspect dynamically composed text in the baked file.

## Compare an original and a variant

Open `/w/<worktree>/scenes?scene=hello--wide` for a variant whose `variantOf` is `hello`. The left stage shows the original and the right shows the variant. The hub checks the original's `preview.json` against both schemas and uses the original's beats on both sides. If the original is missing or its input is incompatible, the stage shows only the variant with its own preview and explains why. Each gallery card and `변형만 열기` use the scene's own preview. Choose `비교로 돌아가기` to compare again or `원본만 열기` to select the original.

Drag between ticks, use the arrow keys for 1% steps and Home or End for the endpoints. Both stages share the theme and aspect ratio picked beside the progress bar. Without a pick they follow the deck chosen for `덱에 넣기`, or the default theme at 1280 × 720 when no deck is chosen. `time` and `seed` stay 0. CSS animations run independently, so drive synchronized movement with `progress`. Press `재생` to play from the current progress to the last beat, spending the scene's `beatDur` on each beat. Scenes without beats have no progress bar. The stages take no clicks or keys. Open a deck to try a scene that answers input.

Saving the selected scene keeps both stages on screen and starts the new rendering at the current progress. During `슬라이드 준비 중` the frame stays covered. The last confirmed percentage beside `반영 중` or `반영 지연` is the last progress that stage acknowledged. Check for fallback fonts and themes even in solo mode. If a stage fails, stops replying or follows a link to another page, use `다시 그리기` on that side. If the build fails, the previous successful generation remains visible. Inspect the affected card, shared error panel and `목록에서 제외한 항목` for the path and reason. Folders whose names start with `_` or `.` are not scenes and are not listed there.

## Inspect frame timing

In the visible hub audience tab, read `window.__deckFrameTiming().rows` from developer tools. Compare `drawMs` (synchronous mount or update), `readyMs` (time from return to successful readiness, including initial media), `loadMs` (code and styles) and `intervalMs` (playback tick spacing) by scene and phase. Overlapping segments and waits cannot be added. Keep clocks and extra frame requests out of the renderer.

## Diagnose live bake failures

The hub automatically bakes live decks after a save. It rechecks affected decks after changes to modules imported from other scene folders, imported CSS and files those stylesheets load. If a build fails, the preview may still show the last successful generation while the live deck list shows Check failed (`검사 실패`). The bake process also reads scenes the deck does not use. If it fails, a successful generation build triggers a retry for the affected deck without a deck save. Even when only an intermediate symlink changes, the hub checks the previous successful inputs and the current link targets. Restoring a link triggers another check without a deck save. If the parent of a linked theme file disappears and the hub cannot determine which themes it affects, it rechecks all themes, so other decks may temporarily show Check failed. Check nested `@import` rules, image and font paths, link targets and their parents, then confirm the updated verdict in the deck list.

Using the same browser, the verifier compares every stop from the hub capture with HTML and ZIP. If HTML exceeds its size limit, the verifier checks ZIP alone. A redraw within one document allows up to 128 changed pixels with a maximum difference of 4 per RGBA channel. After the redraw, each available format must match the hub capture at every RGBA pixel. `다르게 그려진 곳` identifies differences on redraw or comparison. `확인하지 못한 곳` covers readiness, capture and similar failures. The list shows a slide number and, for slides with multiple stops, scene numbers within that slide. Follow the link to inspect the affected slide, including a neighboring slide that failed during preloading.

To reproduce a failure with `window.__deck.seek(i)`, find the deck in `/decks.json`. Subtract one from a deck-wide number in `bake.different` or `bake.unchecked`. You can also read `bakes/<id>/latest/completion.json` in the hub data directory. Match `inputHash` to `bake.input` and check the verifier version. Each non-null `verdict.comparison.failures[].stop` is already a zero-based `i`. Skip null stops and diagnose those failures at the document level.

Open `/decks/<id>/capture` and each available output with `#capture` appended to the file URL. For ZIP, extract the entire archive and open `index.html#capture`. Run `await window.__deck.seek(i)` and `await window.__deck.ready()` on each. Check that fonts and media finish loading and that the frame is independent of the file URL and the order in which stops were drawn.
