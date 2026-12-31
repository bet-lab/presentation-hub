# Build and compare candidates

## Write the theme folders

For a variation of an existing theme in live or a hub-managed experiment, use `상세`, then `초안 편집`. Enter a fresh ID and name and choose `새 후보로 저장`. Use `후보 열기` to check the same stop. The candidate inherits the source theme’s languages, origins, fonts and notices. Its `derivedFrom` points to the original. The decks stay unchanged. A file-managed workspace only previews these edits. Use the file workflow below there.

Follow “Create a theme” in `presentation-hub-authoring-scenes` and give each folder a `theme.css` and the fonts you may use with their notices (`fonts/`). Name things after the theme ID, and match colors, fonts, proportions and spacing to your take, change and drop lines. Generate `tokens.ts` from the CSS. Repeat this for each candidate, with `HUB` set to the absolute path of the hub folder.

```sh
pnpm --dir "$HUB" themes:fill <theme-id> --check
pnpm --dir "$HUB" themes:fill <theme-id>
pnpm --dir "$HUB" themes:fill <theme-id> --check
```

Run the second line only when the first check reports missing contract names or tokens to generate. For any other error, check the reason first. Confirm that the last check passes and that the filled values are what you intend. Even when only one file changes, compare both `theme.css` and `tokens.ts` before and after. If edits overlapped, check the latest text and start again from the first check. If you are told that a restore cannot be confirmed, first compare the recovery copies in `.theme-fill` with `hub status`.

## Check and compare

1. Run `hub check` to save remaining edits and check them. Confirm that `commit` in `hub themes` is the checked version and that each candidate has `status: ready` and `themeStatus: candidate`. `issues` and each row's `errors` must be empty. If you fix a file or a source, start again from the check.
2. At `/w/<name>/themes` in the workspace, choose the set. Use `격자` for the grid, `나란히` for a pair and `상세` for one theme. On a narrow screen these buttons can sit below the stop selector. Compare stop 0 (cover), 1 (two columns), 2 (big number), 3 and 4 (bar and line charts), 5 to 7 (free layout and page frame), 8 (full image), 9 (image grid), 10 (comparison), 11 (table) and 12 and 13 (timeline) of the built-in specimen. The specimen follows each theme's language; `lang=ko` or `lang=en` in the address holds one language for every theme. In `상세`, open `스펙` to read the fonts, weights, sizes, colors and layout values the built theme resolves to, and check any weight marked as substituted (`파일로 대신`) or synthesized (`파일을 굵게`). Check Korean line breaks, fonts and citations. Remove production notes, single-side accent lines on rounded boxes and decorative arrows beside link and button text.
3. Follow “Compare themes on the same deck” in `presentation-hub-authoring-decks` to compare at heights 720 and 800, holding the generation and input fixed for each. Also check the same stop of the same content deck. Do not edit the deck's `theme` or a segment's public `source` in order to compare.

## What the specimen does not show

The specimen's two-column layout is fixed, and its charts draw with the series colors. For the column count (`--layout-columns`) and the highlight color (`--chart-highlight-color`), record the token value and whether it is actually applied as two separate things. Check their effect in scenes that use them directly.

When the text on a cover is taller than its line height, look at the original size for clipped tops or bottoms of strokes. Changing the theme in a comparison address does not change the PDF, which comes out in the theme set on the deck.
