# Style scenes and build themes

## Style a scene

Use contract tokens for shared design choices and `--scene-*` properties for scene-local values. Both normal builds and offline baking check Svelte styles and CSS files, including nested rules and keyframes. Follow the reported scene, file and line.

```svelte
<div class="card" style:--scene-lift="{progress * 24}px"><strong>Roadmap</strong></div>

<style>
    .card {
        --scene-gap: var(--spacing-4);
        --scene-face: var(--font-heading);
        padding: var(--scene-gap);
        color: var(--color-text-primary);
        font: 700 32px/1.2 var(--scene-face), sans-serif;
        transform: translateY(var(--scene-lift));
        animation: rise var(--transition-fast) both;
    }
    .card :global(strong) {
        font-family: var(--font-mono);
    }
    @keyframes rise {
        from { opacity: 0; }
        to { opacity: 1; }
    }
</style>
```

| Rule | Repair |
| --- | --- |
| `scene-css-var` | Reference only `THEME_CONTRACT` tokens, the optional tokens in `THEME_CONTRACT_DEFAULTS` or `--scene-*` properties declared in this scene's CSS or Svelte style directives. Register only `--scene-*` using `@property`. Registration counts as a declaration and its initial value is checked. |
| `scene-css-font` | Use `var(--font-sans)`, `var(--font-heading)`, `var(--font-mono)` or generic families. Remove device font names and system font shorthands. Local font variables and fallbacks must resolve in CSS. A runtime style directive alone cannot establish a font family. |
| `scene-css-keyframes` | Declare keyframes in the same file and use their name literally so Svelte can rewrite both. Duration and easing may use variables. |
| `scene-font-face` | Define fonts in the theme and consume its tokens. |
| `relative-unit` | Use logical pixels or stage percentages. Replace viewport and font-relative units, including `vw`, `vh`, `vmin`, `vmax`, `vi`, `vb`, `svh`, `lvh`, `dvh`, `em`, `rem`, `rex` and `rlh`. |

For where things go and which size each text takes, see [Layout and type](layout-and-type.md).

### Size the title

Use `--font-size-xl` for the title of a slide that has content below it, as the hub's own scenes do. Use `--font-size-3xl` when the title is the whole slide, such as a cover or a section opener. `--font-title-large` is the theme's size for one sentence that fills the screen. Some themes set it to more than three times the body text, so above a chart or a table it draws more attention than the content. A number, a question or a phrase that is the content of the slide may be larger.

### Center the figure in the body

The body runs from the bottom of the title block (the title and its subtitle) to the top of the source line. Put the whole figure, with its labels and notes, in the vertical middle of the body. Do not write the height where it starts. When the content is short, a fixed start leaves all the spare room below and the slide looks top-heavy.

`centeredBody(canvas)` returns the inline style for the scene's outer element. Its first child is the title block and its second child is the figure.

```svelte
<script lang="ts">
    import { centeredBody, type SceneInput } from '@presentation-hub/scene-kit';

    let { props, canvas }: SceneInput = $props();
    // The part of the drawing that holds the figure, labels included, in the coordinates it is drawn in.
    const [x, y, width, height] = [80, 180, 1120, 380];
</script>

<section style={centeredBody(canvas)}>
    <header><h1>{props.title}</h1><p>{props.subtitle}</p></header>
    <svg class="figure" viewBox="{x} {y} {width} {height}" {width} {height}>…</svg>
</section>

<style>
    h1, p { margin: 0; }
</style>
```

- The style reads the title position, the margins, the title gap and the source line from the theme, so a two-line title, another theme or the 1280 × 800 canvas needs no change. It sets the size, padding, grid and vertical alignment of the element. Leave those out of your own CSS for it.
- Reset the browser's margins on the title and the subtitle as above. A leftover margin counts as part of the title block and pushes the figure down.
- Keep exactly two children in the grid. Wrap everything that belongs to the figure in the second one, and position extra decorations absolutely.
- The figure's box starts at the theme's left margin. Cut the drawing to its own box as above. A box as wide as the canvas is pushed to the right by the margin.
- Give the figure its final height from the start and reveal its parts inside it. A figure that grows with `progress` moves while it is being presented.
- An imperative scene sets the same string with `element.style.cssText`. Draw a 2D canvas or WebGL figure in an element as tall as the figure.
- A figure taller than the body starts below the title and runs past the source line. Make it smaller.

Do not force this on slides that break the frame on purpose: a picture or 3D view that fills the screen, a slide without a title, a baseline shared with the next slide. Use your own layout there. A scene that does not call `centeredBody` is drawn as before.

`hub deck check` warns when a figure sits off center (`body-off-center`). To keep an intended position and stop the warning, put `data-off-center` on any element of the scene. The check looks for it on the last stop of each slide, so it may come and go with `props` or `progress`. When several slides share the scene, bind it to a prop and mark only the slides that need it, as in `data-off-center={props.offCenter}`. The value `false` counts as not marked.

Keep the top of the figure, including its labels, at least `--layout-title-clearance` (16 px by default) below the subtitle at every stop. The check covers visible pixels under the subtitle and extends by the minimum on either side. A theme can set the minimum to `0px` to turn off this check. Keep using `--layout-title-gap` for layout. Mark an intentional overlap with `data-subtitle-overlap` on any scene element only while it is intended. A value of `false` keeps the check on. `data-off-center` only affects centering.

### Let a deck override your type

A deck can change the type of the whole deck and lay a size, weight, alignment, position or width over a single element. The hub does this from outside, so a scene needs no code for it. Two habits make it reliable.

- Take sizes, weights and families from theme tokens such as `--font-size-xl`, `--font-size-lg`, `--font-weight-title`, `--font-weight-body` and `--font-heading`. A number written in the scene ignores the deck's `type`.
- Put `data-object-from` with a JSON pointer into the props on elements whose prop cannot be recognized by its text, such as a picture, a clip or a number that counts up. For example, `<img data-object-from="/image" …>` and `<strong data-object-from="/values/{i}">`. The hub matches text on screen with the props by itself, also when the scene drops `**`, `[ ]`, `{ }` or `$ $` or draws the text word by word, so a title or a list item needs no mark. When a scene works out a number and draws it one digit at a time, put the mark on the element that holds the whole number; without it the editor picks single digits. The mark covers everything inside the element until an inner element declares its own.

A property that the scene changes inline as progress moves stops moving once a deck overrides it. Animate a wrapper instead when both should work.

### Fix scene-css-global

Keep styles within the scene. The checker examines Svelte's emitted selectors.

- Use `:global` only below a scoped element. For example, `.board :global(strong)` and `.board > :global(p) + :global(p)` stay inside. Remove selectors for outside ancestors, siblings of top-level scene elements, `body`, `:root`, `:host` and `::view-transition-*`. Wrapper pseudos cannot make external conditions safe.
- In plain CSS, start with a compound selector containing a scene class directly, such as `.board h1`. A class only inside `:is()` is insufficient.
- Keep keyframes outside global blocks and remove global name prefixes such as `-global-`. Remove document-wide rules such as `@page` and `@counter-style`. Imports, charset, namespace and layer order declarations are supported subject to import rules.
- Use one top-level Svelte style block. Remove style tags in markup or head content, dynamic style elements, injected HTML styles, `css="injected"` and `customElement` options.

### Order cascade layers

You may declare an order such as `@layer base, top;` and use named and anonymous layer blocks. After expanding `@import`, the build gathers the scene's layer declarations and blocks inside `@layer ph-scene-<scene-id>`, so another scene can use the same names in the opposite order. The order of nested layers and dotted names is kept. Standalone shared CSS and styles created while running are outside this wrapper. It does not separate unscoped class names either, so keep those distinct.

## Create a theme

When you start from a reference set, use `presentation-hub-absorbing-themes` to find the original items and pieces and record for each candidate the relationships to take, the values to change and what to drop. Build the candidate to the contract below, generate its tokens with [Fill missing theme values](#fill-missing-theme-values) and compare the candidates on both canvases of the same specimen.

A theme folder holds these files.

```text
themes/<theme-id>/
  theme.css     the theme (required)
  tokens.ts     contract values generated from the CSS
  theme.json    name, status, sources, reinterpretation and optional judgments
  fonts/…       font files that theme.css loads, with their licenses
```

1. Obtain the hub's `src/themes/default/theme.css` as a starting point. Copy it to `themes/brand/theme.css`. Use lowercase alphanumeric groups separated by hyphens and at most one variant suffix such as `brand--dark`. A content theme named `default` causes `duplicate-theme-id` and fails the whole build.
2. Replace the root ID with the folder ID. Rename `default__` font families and keyframes and their uses to `brand__` names. Put licensed fonts and their licenses under `themes/brand/fonts/`, or remove unused faces and update font tokens.
3. Declare every name in `THEME_CONTRACT` from `@presentation-hub/scene-kit` on the exact theme root outside conditions. Compare against `.hub/scene-kit/theme-contract.ts`. The current contract contains 120 names. The names in `THEME_CONTRACT_DEFAULTS` in the same file, which set the text of plots, are optional. Declare one only to change its default. Set the root typography and color there as well.
4. Run `hub check` in a managed experiment or `./.hub/check` in a manually linked worktree. Correct CSS before looking for missing font files. A rejected theme is normally omitted from that generation and the deck can silently appear in the default theme. Verify the result in a deck selecting the new ID.

Keep `themes/` as a real directory. A theme link may pass through an intermediate link outside the root if the final target is a tracked item inside the same real theme root. The build ignores the editing file `theme.json`. `./.hub/check`, `hub check` and `hub land` read it to check theme sources. Compare the resolved root and target with `realpath themes` and `realpath themes/brand/theme.css`, replacing `brand` with your theme ID. When resolving scene or theme paths, preserve case and Korean Unicode composition. Resolve directory symlinks before interpreting any following `..` component.

Use the exact names `theme.css` and `tokens.ts`. Match the spelling and case of every folder, file and symlink named in a CSS font URL, even on case-insensitive file systems. The build follows each symlink to the actual target name supplied by the file system. An incorrectly named `theme.css` can leave the theme out of the list. A font URL with an incorrect name gives `theme-font-file`.

Keep font licenses and notices alongside the actual font files, including the target files if you use symlinks. Both baked formats embed the text from matching `LICENSE`, `LICENCE`, `OFL`, `NOTICE` and `COPYRIGHT` files, such as `OFL.txt`. Identical notice text is included once. Adding, changing or removing a notice beside a font triggers a check of the live decks using that theme.

This fragment illustrates scope. Retain the rest of the contract from the starter.

```css
.ph-theme[data-theme="brand"] {
    --color-accent: #155449;
    font-family: var(--font-sans);
    font-size: var(--font-size-base);
    color: var(--color-text-primary);
}

.ph-theme[data-theme="brand"] h1 {
    background: linear-gradient(90deg, var(--color-accent), transparent);
}
```

## Fill missing theme values

Run these at the root of the file-editing checkout that `hub try` opened. Resolve any conflicts first by following `presentation-hub-landing-content`. Set `HUB` to the absolute path of the hub folder and replace `brand` with your theme ID. If your server is not the default, append `--server <address>` to each command.

```sh
pnpm --dir "$HUB" themes:fill brand --check
pnpm --dir "$HUB" themes:fill brand
pnpm --dir "$HUB" themes:fill brand --check
```

`--check` leaves the files as they are and exits with code 1 when contract names are missing or `tokens.ts` needs to be regenerated. Confirm that the report is about these two before you fill. Filling keeps existing values, adds only the missing contract names to `theme.css` with default values and regenerates `tokens.ts`. Missing body and heading fonts are filled with `sans-serif`. A content theme's token file holds only tables of string constants.

- Even when only one file is written, read both again to see whether someone else edited them. After a conflict, check the changed files and run the check again.
- If `.theme-fill` remains after an interruption, compare the current CSS and tokens, the recovery copies and `hub status` before overwriting any file.
- The command does not work on the `default` theme.
- After filling, look at the font names and files and at the layout of real scenes, then confirm with `hub check`.
- Write `theme.json` yourself. An existing theme without it reads as adopted. “Theme sources and status” in `presentation-hub-landing-content` has an example for a new candidate and explains how to record sources.

## Resolve theme diagnostics

| Rule | Repair |
| --- | --- |
| `theme-syntax` | Correct CSS syntax, including forms like `:nth-child(2n+1 of .item)`. |
| `theme-selector` | Begin every selector at the exact `.ph-theme[data-theme="brand"]` root. Add only a child or descendant after it. Keep root modifiers, siblings, other themes and document selectors out. |
| `theme-at-rule` | Use only top-level `@font-face` and `@keyframes`, plus `@media` and `@supports` containing selector rules. Remove `@import`. |
| `theme-var-place` | Put custom properties only on the exact root. |
| `theme-var` | Define every referenced variable on that root. Remove cycles and dependencies on hub variables. |
| `theme-keyword` | Replace CSS-wide keywords such as `inherit`, `initial` and `unset` in variables and fallbacks with concrete values. |
| `theme-scene-var` | Leave `--scene-*` declarations to scenes. |
| `theme-resource-name`, `theme-animation-name` | Prefix faces and keyframes with `<theme-id>__`. Update references and use only this theme's animations. |
| `theme-font-face-duplicate` | The `@font-face` rules on the two reported lines have the same family, weight, style, stretch and Unicode range. A different `src` or `font-display` alone still makes them duplicates. Merge them into one rule. |
| `theme-font-family` | Use this theme's declared faces or generic families in `font`, `font-family` and font tokens. Remove installed family names and system shorthands such as `menu` or `caption`. |
| `theme-root-type` | Set unconditional `font-family`, `font-size` and `color` on the root. Values, including conditional overrides, must resolve to concrete nonempty values. Remove `currentColor`, CSS-wide keywords and root `all` declarations. |
| `theme-contract` | Supply every missing token unconditionally. Diagnostics list the first ten missing names and a count of the rest. |
| `theme-url` | Limit resource URLs to relative font sources. Use gradients or colors for decoration. |
| `theme-outside-root` | Restore missing or escaping links and make sure the `theme.css` link resolves to a file. |
| `theme-font-file` | Supply the actual file under the theme directory, outside hidden folders and `node_modules`. |

**Selectors.** Avoid `:root`, `:host`, `:scope` and `:has()`. Keep combinators out of functional selector arguments, including `of` clauses. Allowed functional pseudos are `:is()`, `:where()`, `:not()`, `:nth-child()`, `:nth-last-child()`, `:nth-of-type()`, `:nth-last-of-type()`, `:nth-col()`, `:nth-last-col()`, `:lang()`, `:dir()`, `:state()`, `:heading()`, `:active-view-transition-type()`, `::part()`, `::highlight()` and `::picker()`.

**Resources.** Use `url(fonts/brand-regular.woff2)` only in a face's `src`. Use ASCII letters, digits, dots, underscores and hyphens in path components. An initial `./` is allowed. Avoid parent traversal, absolute or remote paths, `local()`, queries and fragments. Use fonts licensed for web embedding and subsetting. Give each face a unique combination of family, weight, style, stretch and Unicode range, since the build rejects a repeat. For weight, stretch and `oblique` angles, a range whose two ends are equal and written in the same unit counts as a single value: `400`, `normal` and `400 400` are the same weight, while `400 450` is different. List fallback files for one face in the `src` list of a single rule. When files split the characters between them, give each rule its own `unicode-range`.

Keep file strings and direct `var()` arguments out of `image-set()`, `-webkit-image-set()` and `image()`. Nested color variables inside a gradient are allowed.
