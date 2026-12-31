---
name: presentation-hub-authoring-scenes
description: Use when building, migrating or debugging Presentation Hub scenes or themes in a content checkout, including Svelte, canvas, WebGL, scene.ts, preview.json, media readiness, theme CSS and rendering checks.
---

# Author a Presentation Hub scene or theme

Work in the content checkout. A scene declares its inputs and draws one presentation frame from the values the stage supplies. A theme supplies values shared across scenes. Use the deck authoring skill for segment order, stops and presentation exports.

## Choose a checkout

Leave live `main` untouched. On the hub device, run `hub try <name>` and edit files in the folder it returns. The hub manages links, staging, commits and branch changes. It saves after five seconds of inactivity by default. Use `hub save` before reading the last saved scene declarations and theme status with `hub scenes` and `hub themes`. Check `hub status` for unsaved changes, build errors and conflicts.

- Import originals with `hub media add cover.png`. The import also saves pending edits. Put the returned `media:<sha256>` in the appropriate prop. To continue on another device, run `hub share` here, then `hub sync` and `hub shared` there. Confirm the name and commit before opening the experiment there with `hub try <name>`.
- After editing a deck named `forum`, run `hub deck check forum` before `hub save` and fix what it lists. It reads the current files and writes nothing. Then run `hub check` and `hub shot forum 0`. Each saves first. Compare both commit IDs and inspect the PNG. Run `hub land` to validate the merge with live. Existing presentation windows keep their original version.
- Run `hub save` after adding a scene and before `hub deck segment`. That command checks decks against the last saved scene declarations.
- For conflicts, follow “Resolve conflicts” in `presentation-hub-landing-content`. Previews may show the previous deck or return 503 until you finish. For removal, stop editing and review the pending paths and unlanded commits with `hub drop <name> --preview`. Deleting a shared branch needs separate confirmation. Use `hub restore` to list local archives. Follow “Archive and restore an experiment” in the same skill.

In a worktree you manage yourself, use `./.hub/media-add <file>...` and `./.hub/check` at the root after linking it with `pnpm content:link <content>` from the hub. Commit your intended changes yourself. Only committed changes reach live.

## Pick a starting point

- **Set up a checkout, declare fields or change prop versions.** Read [Setup and scene declarations](references/declarations.md) for the exact TypeScript configuration, dependencies, imports, variants and migrations.
- **Implement or debug movement.** Read [Rendering and replay](references/rendering.md) for the seven required inputs, optional `marks`, Svelte, imperative mounts, CSS motion, morph anchors, seeded randomness and WebGL cleanup.
- **Load an image, video or texture.** Read [Media and readiness](references/readiness.md) before writing a load handler or investigating a stalled capture. Mark a blank fallback for an unreadable image or video with `data-media-unread` so the presenter can see which slide is affected.
- **Move the camera between two pictures.** Start from the bundled `examples/scenes/still-move/` folder and follow [Rest on stills and move with a clip](references/readiness.md#rest-on-stills-and-move-with-a-clip). It shows a still at each stop and plays a clip in between.
- **Let people point at one bar, building or sensor.** The line that drew it reaches the agent without any work. Read [Let people point at what they see](references/objects.md) when things in one picture have their own number or value. For a canvas start from the bundled `examples/scenes/named-bars/` folder.
- **Arrange a slide, draw a chart or choose text sizes.** Read [Layout and type](references/layout-and-type.md) before drawing a new slide or changing where things sit. It separates what is read from what is looked at and gives the theme step for each role. It ranks the text of a plot, says where its legend goes and how to mark each role for the deck check. It also tells names from explanations in an isometric picture.
- **Style a scene or build a theme.** Read [Scene CSS and themes](references/styles.md) for selector scope, units, fonts, tokens, filling missing theme values and CSS diagnostics. For a theme-only change, start there and proceed to verification. To build candidates from a reference set, start with `presentation-hub-absorbing-themes`.
- **Compare variants or investigate a failed check.** Use [Verification and diagnostics](references/verification.md) for build errors, Chrome comparisons, overflow measurements, workspace previews and live bake failures.

## Create or edit a scene

1. Inspect the current declaration and any decks using it. A segment whose `scene` is `<scene>@<commit>` is drawn with that commit's code, so editing the files under `scenes/` leaves it unchanged. To edit that picture, run `hub scenes copy <scene>@<commit> <new scene>` and point the segment at the copy. When the work starts from a request, `hub request show <request id>` prints the scene's files, the stop, the marked region and the current props of that segment. To start a new scene, copy the bundled `examples/scenes/hello/` folder into `scenes/`. See its [declaration](examples/scenes/hello/scene.ts), [Svelte renderer](examples/scenes/hello/Scene.svelte) and [preview props](examples/scenes/hello/preview.json).
2. Match the folder name and literal `id` in `scene.ts`. Use lowercase alphanumeric groups joined by single hyphens. For a distinct variation, run `hub scenes copy <original> <original>--<variant>`, which also sets `variantOf` to the original ID. Preserve the original.
3. Default-export `defineScene(...)`. Start at version 1. On a prop shape change, raise the version and provide a synchronous `migrate(props, from)` that brings any supported old version directly to the current one.
4. Supply exactly one renderer, `Scene.svelte` or `mount.ts`. Show meaningful content at progress zero, including when mounted out of order. Draw narrative changes from `progress` and ambient motion from `time` or CSS keyframes. Use the supplied `seed` and canvas dimensions. Leave navigation to the hub.
5. Keep `preview.json` in sync with the declared props. Use a JSON object with real presentation copy and original media references. Without it the solo preview is unavailable and Chrome skips the render check for that scene.

## Check the audience view

- Use logical pixels or stage-relative percentages. Check both 1280 × 720 and 1280 × 800. Reserve room for deck overlays when enabled.
- Center the whole figure between the title block and the source line. Leave its starting height out of the code, because a fixed start sends all the spare room to the bottom and the slide looks top-heavy. `centeredBody` from the kit does this from the theme's values. See [Center the figure in the body](references/styles.md#center-the-figure-in-the-body). Slides that fill the screen or break the frame on purpose are outside this rule. Keep them as designed.
- Let things people read use the full width. Keep things people look at at their own size, centered, with the space around them empty. Take text sizes from the theme's steps, at most five on one screen and none below 14 px. Text above 64 px is free. In a plot, only the values it is about may be bold, and sizes step down from the axis name to the tick to the legend. See [Layout and type](references/layout-and-type.md).
- Judge alignment on the rendered slide, by the edges and centers the eye sees. Equal coordinates are not enough when sizes or shapes differ. See rule 9 in [Place things](references/layout-and-type.md#place-things).
- Separate rounded surfaces with spacing, backgrounds or even borders. Use a single accent line only on square-cornered surfaces. Omit decorative navigation arrows beside buttons and links. Arrows conveying content, such as a process flow, are fine.
- Keep production notes, mockup numbers and draft labels out of the presentation, including preview props, alternative text, accessible labels, titles and canvas text.

## Verify the result

Run `hub check` in a managed experiment or `./.hub/check` at the root of a manually linked worktree. Confirm a zero exit and review the build, render, media and type results. Verify the scene was actually rendered. Inspect the default-theme preview at `/scenes/` or `/w/<worktree>/scenes`. Run `hub deck check <id>` on a deck that uses the scene to find text that is cut or leaves the canvas with the real props at every stop, figures or labels too close to the subtitle, slides whose figure sits off center, and text sizes that are too small, off the theme's scale or too many. Open a deck using the intended theme to check the real props, both canvas layouts, navigation, backward seeks and any media. For distribution, check the baked file too. Report errors, skipped checks and anything you could not inspect.

## Check media fields in the deck editor

The `pixels` option on a `media` field describes pixel access. The editor infers image or video choices from a recognized label, branch or key. Use an unambiguous label such as `Image` or `Video` and check the picker with the intended asset. When the kind is unclear the picker offers both. Verify rendering in a new presentation after saving, including any required pixel access.

## Check adjacent steps at presentation and editor sizes

In `pan-board`, each step uses `--color-surface` as its background. Keep the next step's number and text fully opaque in `--color-text-primary`. The current step uses `--color-accent` for its number and outline. Check both text colors against the actual card background in your theme. In the public `demo` deck, stop at 40% in the first segment and read steps 03 and 04 in both the presentation and the smaller editor preview.
