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
| `scene-css-var` | Reference only `THEME_CONTRACT` tokens or `--scene-*` properties declared in this scene's CSS or Svelte style directives. Register only `--scene-*` using `@property`. Registration counts as a declaration and its initial value is checked. |
| `scene-css-font` | Use `var(--font-sans)`, `var(--font-heading)`, `var(--font-mono)` or generic families. Remove device font names and system font shorthands. Local font variables and fallbacks must resolve in CSS. A runtime style directive alone cannot establish a font family. |
| `scene-css-keyframes` | Declare keyframes in the same file and use their name literally so Svelte can rewrite both. Duration and easing may use variables. |
| `scene-font-face` | Define fonts in the theme and consume its tokens. |
| `relative-unit` | Use logical pixels or stage percentages. Replace viewport and font-relative units, including `vw`, `vh`, `vmin`, `vmax`, `vi`, `vb`, `svh`, `lvh`, `dvh`, `em`, `rem`, `rex` and `rlh`. |

### Fix scene-css-global

Keep styles within the scene. The checker examines Svelte's emitted selectors.

- Use `:global` only below a scoped element. For example, `.board :global(strong)` and `.board > :global(p) + :global(p)` stay inside. Remove selectors for outside ancestors, siblings of top-level scene elements, `body`, `:root`, `:host` and `::view-transition-*`. Wrapper pseudos cannot make external conditions safe.
- In plain CSS, start with a compound selector containing a scene class directly, such as `.board h1`. A class only inside `:is()` is insufficient.
- Keep keyframes outside global blocks and remove global name prefixes such as `-global-`. Remove document-wide rules such as `@page` and `@counter-style`. Imports, charset, namespace and layer order declarations are supported subject to import rules.
- Use one top-level Svelte style block. Remove style tags in markup or head content, dynamic style elements, injected HTML styles, `css="injected"` and `customElement` options.

## Create a theme

1. Obtain the hub's `src/themes/default/theme.css` as a starting point. Copy it to `themes/brand/theme.css`. Use lowercase alphanumeric groups separated by hyphens and at most one variant suffix such as `brand--dark`. A content theme named `default` causes `duplicate-theme-id` and fails the whole build.
2. Replace the root ID with the folder ID. Rename `default__` font families and keyframes and their uses to `brand__` names. Put licensed fonts and their licenses under `themes/brand/fonts/`, or remove unused faces and update font tokens.
3. Declare every name in `THEME_CONTRACT` from `@presentation-hub/scene-kit` on the exact theme root outside conditions. Compare against `.hub/scene-kit/theme-contract.ts`. The current contract contains 120 names. Set the root typography and color there as well.
4. Run `hub check` in a managed experiment or `./.hub/check` in a manually linked worktree. Correct CSS before looking for missing font files. A rejected theme is normally omitted from that generation and the deck can silently appear in the default theme. Verify the result in a deck selecting the new ID.

Keep `themes/` as a real directory. A theme link may pass through an intermediate link outside the root if the final target is a tracked item inside the same real theme root. The build ignores the editing file `theme.json`. Compare the resolved root and target with `realpath themes` and `realpath themes/brand/theme.css`, replacing `brand` with your theme ID. When resolving scene or theme paths, preserve case and Korean Unicode composition. Resolve directory symlinks before interpreting any following `..` component.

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
| `theme-font-family` | Use this theme's declared faces or generic families in `font`, `font-family` and font tokens. Remove installed family names and system shorthands such as `menu` or `caption`. |
| `theme-root-type` | Set unconditional `font-family`, `font-size` and `color` on the root. Values, including conditional overrides, must resolve to concrete nonempty values. Remove `currentColor`, CSS-wide keywords and root `all` declarations. |
| `theme-contract` | Supply every missing token unconditionally. Diagnostics list the first ten missing names and a count of the rest. |
| `theme-url` | Limit resource URLs to relative font sources. Use gradients or colors for decoration. |
| `theme-outside-root` | Restore missing or escaping links and make sure the `theme.css` link resolves to a file. |
| `theme-font-file` | Supply the actual file under the theme directory, outside hidden folders and `node_modules`. |

**Selectors.** Avoid `:root`, `:host`, `:scope` and `:has()`. Keep combinators out of functional selector arguments, including `of` clauses. Allowed functional pseudos are `:is()`, `:where()`, `:not()`, `:nth-child()`, `:nth-last-child()`, `:nth-of-type()`, `:nth-last-of-type()`, `:nth-col()`, `:nth-last-col()`, `:lang()`, `:dir()`, `:state()`, `:heading()`, `:active-view-transition-type()`, `::part()`, `::highlight()` and `::picker()`.

**Resources.** Use `url(fonts/brand-regular.woff2)` only in a face's `src`. Use ASCII letters, digits, dots, underscores and hyphens in path components. An initial `./` is allowed. Avoid parent traversal, absolute or remote paths, `local()`, queries and fragments. Use fonts licensed for web embedding and subsetting. Give each face a unique combination of family, weight, style, stretch and Unicode range. Duplicate descriptors can confuse loading diagnostics even when CSS passes.

Keep file strings and direct `var()` arguments out of `image-set()`, `-webkit-image-set()` and `image()`. Nested color variables inside a gradient are allowed.
