# Set up the checkout and declare a scene

## Environment

From the hub checkout run `pnpm build` followed by `pnpm content:link <content>`, or have the operator restore the links. Relinking removes obsolete hub skill links. The host provides `.hub/scene-kit`, `.hub/svelte` and the `check`, `media-add`, `pdf` and `bake` commands under `.hub/`. Leave machine-specific paths out of the content files. Ignore the following generated links in the content checkout's `.gitignore`.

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

## Lay out the files

Inside `scenes/<id>/` put `scene.ts`, exactly one of `Scene.svelte` and `mount.ts`, and optionally `preview.json` containing the props object itself. Avoid device paths. The hub ignores incomplete or invalidly named folders during discovery. Put shared code in `scenes/_shared/`. Reserve `title`, `section`, `two-column`, `big-number`, `chart`, `full-image`, `pan-board` and `placeholder` for the built-ins.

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
| `number({ label, min, max, step })` | Finite number. Bounds and step are optional. Keep `min ≤ max` and a positive step. |
| `color({ label })` | Theme color name. Use it as `style:color="var({props.accent})"`. |
| `select({ label, options })` | One of a nonempty list of unique strings |
| `list(field)` | Array of the inner field type, including nested lists |

Use a readable label for each field. `kind` is `slide` or `continuous` for catalog filtering. For a scene that can resume after a split, separately set `continuable: true`. Optional default `beats` increase strictly from above 0 to 1 and end at 1. `beatDur` defaults to 800 ms and must be positive and at most `Number.MAX_SAFE_INTEGER`. Optional `anchors` are unique nonempty element names. Morph transitions currently crossfade.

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

Import kit APIs from `@presentation-hub/scene-kit`. Its `/core` path belongs to the engine. Use host `svelte` and supported subpaths, declared packages, or relative paths resolving inside `scenes/` after following links. Avoid hidden folders and direct files under `node_modules`.

Keep hub internals (`$app/*`, `$lib/*`, `#…`, source paths), external URLs, data URLs and workers (`Worker`, `SharedWorker`, `?worker`) out of the import graph. Apply the same local path rules to CSS `@import`, `url()`, `image-set()` and `composes … from`. Avoid root-absolute paths. Use literal strings or template literals for dynamic imports. Import CSS statically from the scene. Dynamically loaded code containing styles fails with `async-css`.
