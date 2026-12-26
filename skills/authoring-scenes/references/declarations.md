# Set up the checkout and declare a scene

## Environment

In a managed experiment, `hub try` prepares dependencies, types and links. Run `hub check` and ask the operator about broken links. Leave the setup intact.

For a manually linked worktree, from the hub checkout run `pnpm build` followed by `pnpm content:link <content>`, or have the operator restore the links. Relinking removes obsolete hub skill links. The host provides `.hub/scene-kit`, `.hub/svelte` and the `check`, `media-add`, `pdf` and `bake` commands under `.hub/`. Leave machine-specific paths out of the content files. Ignore the following generated links in the content checkout's `.gitignore`.

```text
.hub/
.agents/skills/presentation-hub-*
.claude/skills/presentation-hub-*
```

Keep `package.json` and `pnpm-lock.yaml` together. Run `pnpm add <package>` in the content checkout for additional dependencies. The hub supplies a single copy of `svelte` and `@presentation-hub/scene-kit`. Declaring either in the content package fails the build.

Use the following `tsconfig.json` so type checking resolves the host packages and imported image and font URLs.

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "verbatimModuleSyntax": true,
    "allowImportingTsExtensions": true,
    "types": [],
    "paths": {
      "@presentation-hub/scene-kit": ["./.hub/scene-kit/index.ts"],
      "svelte": ["./.hub/svelte"],
      "svelte/*": ["./.hub/svelte/*"]
    }
  },
  "include": ["scenes/**/*.ts", "scenes/**/*.svelte", ".hub/scene-kit/assets.d.ts"]
}
```

Keep this configuration, and keep type-only imports inside `scenes/` as well. A save that changes only decks, references or media metadata then skips the type check and the scene drawings. Otherwise every save repeats the type check.

## Lay out the files

Inside `scenes/<id>/` put `scene.ts`, exactly one of `Scene.svelte` and `mount.ts`, and optionally `preview.json` containing the props object itself. Avoid device paths. The hub ignores incomplete or invalidly named folders during discovery. Put shared code in `scenes/_shared/`. Reserve `title`, `section`, `two-column`, `big-number`, `chart`, `full-image`, `pan-board`, `placeholder`, `free-layout`, `key-question`, `comparison` and `timeline` for the built-ins.

```ts
import { defineScene, list, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
    id: 'title-card',
    version: 1,
    name: 'Title card',
    kind: 'slide',
    props: {
        title: text({ label: 'Title' }),
        photo: media({ label: 'Photo' }),
        points: list(text({ label: 'Point' }))
    }
});
```

Node loads this file during the build. Keep DOM access and rendering in the renderer. Export the call result directly or through a local constant. Use the literal folder name for `id`. A computed ID, a constant ID, or a later spread or computed key can prevent static validation. Declare enumerable own fields directly in `props` and avoid `__proto__`.

| Field | Value and constraints |
| --- | --- |
| `text({ label })` | String |
| `media({ label, pixels })` | Original media reference. Set `pixels: true` for pixel reads and WebGL textures. |
| `number({ label, min, max, step, unit })` | Finite number. Bounds, step and unit are optional. Keep `min ≤ max` and a positive step. |
| `boolean({ label })` | `true` or `false` |
| `color({ label })` | Theme color name. Use it as `style:color="var({props.accent})"`. |
| `select({ label, options })` | One of a nonempty list of unique strings |
| `list(field, { description })` | Array of the inner field type, including nested lists. The second argument is optional. |
| `beat({ label })` | Integer stop number in the file. The stage passes the corresponding progress. |
| `variant({ label, tag, cases })` | Object containing the string discriminator and exactly the fields of the selected case |

Every field also accepts an optional `description`. The editor shows it under the field name and reads it to screen readers, so write one short sentence for the person filling in the deck. A list has no name of its own, so its description goes in the second argument and appears once above the items. `unit` is text shown at the end of a number input, such as `px`, `°` or `%`. The saved value stays a bare number. Descriptions and units must be nonempty strings. Leave them out when the label says enough. The editor menu shows `select` options and `variant` cases as written. Only the values the built-in scenes use, such as `text`, `image` and `bar`, have Korean display names, so choose strings a person can read.

A `boolean` field accepts only `true` or `false`. A new item in a list of booleans starts at `false`. A new field in a variant case starts at the value that `preview.json` gives for that case, or at `false` when it gives none. Adding one to a scene that decks already use changes its fields, so raise `version` and fill it in `migrate`.

```ts
props: {
    name: text({ label: 'Name' }),
    value: number({ label: 'Value', unit: '%', min: 0, max: 100, description: 'Share of the work that is done.' }),
    showGoal: boolean({ label: 'Show goal line', description: 'Draws a vertical line at the goal.' }),
    goal: number({ label: 'Goal', unit: '%', min: 0, max: 100 })
}
```

Give `cases` at least one entry. Keep the `tag` key out of every case's fields. Nest fields as needed, including `list(variant(...))`. Use the discriminator to narrow `PropsOf`. Diagnostics include the path into the nested value.

After migration the stage resolves beat numbers against the segment's original stops. For beats at 0.17 and 0.83, `appear: 2` becomes 0.83 in `props`. Test `progress >= props.appear` on every redraw. Number 0 is arrival. Keep the integer in the saved file. In `preview.json` count from arrival using the scene's default beats. The Chrome checker inserts probes at 0, 0.5 and 1 and remaps numbers only in its temporary deck to preserve the authored progress.

The kit also has `centeredBody(canvas)`, the outer style that [centers the figure in the body](styles.md#center-the-figure-in-the-body).

Use a readable label for each field. `kind` is `slide` or `continuous` for catalog filtering. For a scene that can resume after a split, separately set `continuable: true`. Optional default `beats` increase strictly from above 0 to 1 and end at 1. `beatDur` defaults to 800 ms and must be positive and at most `Number.MAX_SAFE_INTEGER`. Optional `anchors` are unique nonempty element names. Use [morph anchors](rendering.md#morph-anchors) to pair visible marks across scenes.

## Migrate old props

Use a positive safe integer for `version`. Every version above 1 requires `migrate`. For example, when renaming the sole text prop `heading` to `title` in version 2, supply this method in the definition alongside the new field.

```ts
migrate(props, from) {
    if (from !== 1 || typeof props.heading !== 'string') {
        throw new Error('Expected a version 1 heading');
    }
    return { title: props.heading };
}
```

Handle each supported starting version in one synchronous call. Carry forward all remaining fields and return a JSON object. At mount, the stage passes a copy of older props and the segment's original version. It leaves the saved deck unchanged. A throw, invalid result or newer segment version affects that segment alone. Test old segments and current preview props. Before baking, update saved props and `sceneVersion` together.

## Resolve imports

Import kit APIs from `@presentation-hub/scene-kit`. Its `/core` path belongs to the engine. Use host `svelte` and supported subpaths, declared packages, or relative paths whose intermediate links and final targets stay inside `scenes/`. A link that leaves the root and comes back is skipped. For absolute links the hub accepts spelling differences in the root only when each differing directory is the same physical directory on this filesystem. An intervening symlink cannot stand in for the root. Avoid hidden folders and direct files under `node_modules`.

Keep hub internals (`$app/*`, `$lib/*`, `#…`, source paths), external URLs, data URLs and workers (`Worker`, `SharedWorker`, `?worker`) out of the import graph. Apply the same local path rules to CSS `@import`, `url()`, `image-set()` and `composes … from`. Avoid root-absolute paths. Use literal strings or template literals for dynamic imports. Import CSS statically from the scene. Dynamically loaded code containing styles fails with `async-css`.
