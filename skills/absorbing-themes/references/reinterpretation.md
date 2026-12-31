# Record sources and reinterpretation

## Write `theme.json`

Write `languages` after `set` only once the fonts are checked: `["ko"]`, `["en"]` or `["ko", "en"]`. For each language, confirm that the shipped font files contain the letters, digits and punctuation the decks use, at the title and body weights, and look at the title, body and numbers in the specimen with `lang=ko` and `lang=en`. Omit the key when this is not confirmed. The hub then shows the theme as `미확인` and does not block it. Do not infer it from a `--ko` or `--en` suffix.

In each candidate's new `themes/<id>/theme.json`, write `v: 1`, an `id` equal to the folder name, `name`, `status: "candidate"` and `set` with the set ID. When you change an adopted theme substantially, keep the original and put its ID in the new candidate's `derivedFrom`. Do not copy a person's judgments (`marks`) over.

`sources` holds the item ID as `item`, the chosen piece as `piece` when there is one, and the relationship you took as `took`. `reinterpret` holds one line each for the original value and where it came from (`from`), the decision (`how`), the value to apply (`ours`) and the reason tied to the audience (`why`). Fill both arrays. “Theme sources and status” in `presentation-hub-landing-content` has a sample file.

Record reference names and addresses in `theme.json`. Never write them in `theme.css`, neither in ordinary comments nor in `/*! … */` comments. Strings, URLs, font names and notices that reach the output can become public.

You can keep collecting unrelated references after saving candidates with `hub save`. If collecting again breaks an existing source, check the item and piece that the diagnostic names. Keep that piece, or correct the source first and then collect.

## Take, change or drop

| Decision | Paper register (`종이 색인`) | Night field (`밤의 시야`) |
| --- | --- | --- |
| `take` | Make the chart axis stand out more than the gridlines, so the eye moves easily from title to axis. | Take the order that widens downward from one point and center the cover title, which shows where the eye starts. |
| `change` | Turn a screen comparing two equally wide pictures into 64px side margins and a 16px column gap. Put a bold title on off-white to keep the baseline clear. | Widen to 128px side margins and a 40px column gap. Set a large thin title on navy so the strokes do not run together. |
| `drop` | Remove the original section markers, wording and pictures and keep only the reading order. | Leave out the repeating grid video. The deck decides transition timing and curves. |

Leave `ours` an empty string only on a `drop` line. Also drop the original's logos and names, and decorations that break our rules. For movement, judge separately whether the reference point stays fixed, and what changes for how long.

Hide the names and wording in the original and in your candidate and view them side by side. If you cannot tell at once which is the original, or the candidates' first pages look alike, start over from layout and hierarchy.
