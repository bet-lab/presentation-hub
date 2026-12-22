---
name: presentation-hub-authoring-scenes
description: Use when building, migrating or debugging Presentation Hub scenes or themes in a content checkout, including Svelte, canvas, WebGL, scene.ts, preview.json, media readiness, theme CSS and rendering checks.
---

# Author a Presentation Hub scene or theme

Work in the content checkout. A scene declares its inputs and draws one presentation frame from the values the stage supplies. A theme supplies values shared across scenes. Use the deck authoring skill for segment order, stops and presentation exports.

## Pick a starting point

- **Set up a checkout, declare fields or change prop versions.** Read [Setup and scene declarations](references/declarations.md) for the exact TypeScript configuration, dependencies, imports, variants and migrations.
- **Implement or debug movement.** Read [Rendering and replay](references/rendering.md) for all seven inputs, Svelte, imperative mounts, CSS motion, morph anchors, seeded randomness and WebGL cleanup.
- **Load an image, video or texture.** Read [Media and readiness](references/readiness.md) before writing a load handler or investigating a stalled capture.
- **Style a scene or build a theme.** Read [Scene CSS and themes](references/styles.md) for selector scope, units, fonts, tokens and CSS diagnostics. For a theme-only change, start there and proceed to verification.
- **Compare variants or investigate a failed check.** Use [Verification and diagnostics](references/verification.md) for build errors, Chrome comparisons, overflow measurements, workspace previews and live bake failures.

## Create or edit a scene

1. Inspect the current declaration and any decks using it. To start a new scene, copy the bundled `examples/scenes/hello/` folder into `scenes/`. See its [declaration](examples/scenes/hello/scene.ts), [Svelte renderer](examples/scenes/hello/Scene.svelte) and [preview props](examples/scenes/hello/preview.json).
2. Match the folder name and literal `id` in `scene.ts`. Use lowercase alphanumeric groups joined by single hyphens. For a distinct variation, create `<original>--<variant>` and set `variantOf` to the original ID. Preserve the original.
3. Default-export `defineScene(...)`. Start at version 1. On a prop shape change, raise the version and provide a synchronous `migrate(props, from)` that brings any supported old version directly to the current one.
4. Supply exactly one renderer, `Scene.svelte` or `mount.ts`. Show meaningful content at progress zero, including when mounted out of order. Draw narrative changes from `progress` and ambient motion from `time` or CSS keyframes. Use the supplied `seed` and canvas dimensions. Leave navigation to the hub.
5. Keep `preview.json` in sync with the declared props. Use a JSON object with real presentation copy and original media references. Without it the solo preview is unavailable and Chrome skips the render check for that scene.

## Check the audience view

- Use logical pixels or stage-relative percentages. Check both 1280 × 720 and 1280 × 800. Reserve room for deck overlays when enabled.
- Separate rounded surfaces with spacing, backgrounds or even borders. Use a single accent line only on square-cornered surfaces. Omit decorative navigation arrows beside buttons and links. Arrows conveying content, such as a process flow, are fine.
- Keep production notes, mockup numbers and draft labels out of the presentation, including preview props, alternative text, accessible labels, titles and canvas text.

## Verify the result

Run `./.hub/check` at the content root. Confirm a zero exit and review the build, render, media and type results. Verify the scene was actually rendered. Inspect the default-theme preview at `/scenes/` or `/w/<worktree>/scenes`. Open a deck using the intended theme to check the real props, both canvas layouts, navigation, backward seeks and any media. For distribution, check the baked file too. Report errors, skipped checks and anything you could not inspect.
