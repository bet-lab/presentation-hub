# Deck format and diagnostics

## Write keys in this order

A question mark here marks an optional key. Omit it from the JSON name. Keep only the listed keys. Preserve unfamiliar transitions when editing an existing file.

**Deck**

| Key | Value |
| --- | --- |
| `v` | `1`, the only current file version |
| `id` | Folder name, such as `year-review` or `talk-2` |
| `title` | Nonblank string |
| `canvas` | `{ "w": 1280, "h": 720 }` or `{ "w": 1280, "h": 800 }` |
| `theme` | `default` or a theme folder ID. Use lowercase alphanumeric groups joined by hyphens and at most one `--` variant suffix, as in `brand--dark`. Opening checks syntax only. `./.hub/check` does not check from this key that the theme exists either. Inspect the rendered result for fallback to `default`. |
| `derivedFrom`? | ID of the deck this one was cloned from directly. Clone `a` to `b` and `b` to `c`, and `c` records `b`. |
| `pageFrame`? | Boolean, off by default |
| `segments` | Array in presentation order. An empty array is valid but cannot play. |

**Segment**

| Key | Value |
| --- | --- |
| `id` | Nonempty string unique within this deck |
| `scene` | Built-in ID or content scene folder name |
| `sceneVersion` | Positive integer matching the declaration used to create these props |
| `seed` | Integer from 0 through 4294967295. Preserve it across copies and splits. |
| `props` | Object with exactly the declared fields |
| `range`? | `[start, end]` with `0 ≤ start ≤ end ≤ 1`. Defaults to `[0, 1]`. |
| `beats` | Ordered array, possibly empty |
| `enter`? | Transition into this segment. Defaults to a cut. |
| `part`? | Nonempty name shared by pieces of one scene |
| `notes`? | Presenter text for all stops in the segment. Blank text counts as absent. |
| `source`? | Nonblank citation. Omit when unused. |
| `pageFrame`? | Only `false` is valid here. It hides both overlays on this segment. |

**Beat**

Write `at`, then optional `dur`, `ease`, `auto` and `notes`. Each `at` must exceed the range start and every preceding beat, and stay at or below the range end. The arrival already covers the start. Set `dur` for travel to this beat and `auto` for the wait after arrival before advancing. Omit `auto` to wait for input. Beat notes appear above segment notes at this stop only.

Use milliseconds from 0 through 9007199254740991 for durations and waits. Beat travel defaults to the scene's `beatDur`, then 800 ms, including for a missing scene. Beats and transitions accept CSS curves `linear`, `ease`, `ease-in`, `ease-out` and `ease-in-out`. An omitted or unrecognized name uses `ease-in-out`.

## Choose and populate a scene

Read `scenes/<id>/scene.ts` for a custom scene. A field's `description` says what to put in it and a number's `unit` says what the number measures. Store the number alone, without the unit. Supply strings for `text`, original `media:<64 lowercase hex digits>` references for `media`, finite numbers within declared bounds for `number`, `true` or `false` for `boolean`, theme color names such as `--color-accent` for `color`, an exact option for `select`, and arrays of the declared item type for `list`.

A `beat` field stores an integer from 0 through this segment's `beats.length`. Number 0 is arrival at the start of the range. With `range: [0.1, 1]` and beats at 0.17 and 0.83, number 2 means progress 0.83. Count again for each segment. A `variant` field stores the discriminator and exactly the fields of its selected case.

In the scene list, choose a variant to compare it with its original using the original's preview and beats. Choose `변형만 열기` to inspect its own preview. To use the variant, set the segment's `scene` and `sceneVersion` and check its actual props, range and beats in the deck.

The twelve built-ins use version 1. Fields below are strings unless marked otherwise.

| Scene | Required props | Layout |
| --- | --- | --- |
| `title` | `title` | Cover, closing or single statement |
| `section` | `index` (e.g. `"01"`), `title`, `subtitle` | Divider on `--color-surface` |
| `two-column` | `title`, `points` (array of strings), `image` (image media), `caption` | Points beside an image |
| `big-number` | `value`, `unit`, `description` | Keep the unwrapped value short |
| `chart` | `title`, `form` (`bar` or `line`), `categories` and `series` (strings in arrays), `values` (rows of numbers) | Put units in the title |
| `full-image` | `image` (image media), `caption` | Image to top and sides, caption above the default frame |
| `pan-board` | `title`, `steps` (array of strings), `clip` (video media), `caption` | Continuous, splittable, beats at 0.2, 0.4, 0.6, 0.8 and 1 |
| `free-layout` | `boxes` (array of tagged objects) | Position text, shapes, images and video and reveal them by stop |
| `placeholder` | `name`, `note` | Reserve a scene still in development |
| `key-question` | `label`, `question` | One question to put to the audience |
| `comparison` | `title`, then `leftName`, `leftText`, `leftPicture` (tagged object), `leftConclusion`, `leftColor` (color) and the same five for `right` | Two options in matching rows |
| `timeline` | `title`, `items` (array of tagged objects), `now` | Past and planned items along one line |

In a pan board, the current step stands out by its number and a border on all sides. The text of neighboring steps is visible from the start, so order the steps so that reading ahead does no harm. After changing the theme, check in both the presentation and the smaller editor stage that numbers and text stand out from the card background.

For a chart, use one row per series in category order. Two series over three categories need a matrix like `[[2, 4, 6], [3, 5, 7]]`. Missing cells in short rows stay blank. Empty `series` hides the legend. Bars include zero, lines follow the data extent, ticks use 1, 2 or 5 times powers of ten, and six theme colors cycle.

### Effect scenes

Use `two-column` when one side is text and the other a picture, `comparison` when both sides share a structure, and `free-layout` only when you have to place boxes yourself.

- `key-question` places the whole question faintly from the start and sharpens its letters in order, so lines do not move. Leave `label` empty to show the question alone. It declares one beat at progress 1 lasting 2200 ms.
- `comparison` starts the name, text, picture and conclusion of both sides at the same height. A picture is `{ "kind": "none" }` or `{ "kind": "image", "src": "media:…", "alt": "…" }`. It has no beats.
- `timeline` lays items out left to right in the order written, alternating above and below the line. Each item is `{ "kind": "done", "date": "…", "name": "…", "text": "…" }` or the same with `"kind": "ahead"`. The `now` marker stands after the last done item. The line grows to it, done items sharpen as the line passes and planned ones stay dim. Keep four to seven items. It declares one beat at progress 1 lasting 1800 ms.

A declared beat drives the scene list preview. A deck has to write its own, for example `"beats": [{ "at": 1 }]`. With `beats: []` the question stays faint and the timeline stays at its start.

### Position free-layout boxes

Give every box a `kind`, upper-left `x` and `y`, positive `width` and `height` in logical pixels, a `rotation` in degrees around its center and an `appear` beat number. Later boxes paint on top. Use theme color names.

| Kind | Additional fields |
| --- | --- |
| `text` | `text`, `color` and `font` (`--font-heading`, `--font-sans` or `--font-mono`) |
| `shape` | `shape` (`rect` or `ellipse`), `fill` and `stroke` |
| `image` or `video` | `src` with the original media reference and `alt` describing it |

A picture or video keeps its proportions inside its box, and the scene paints nothing behind it. The boxes behind it show in the space left over and through the transparent pixels of a picture. A video is always opaque because the hub plays a copy without transparency. To tuck a title behind a building, list the text box first, then an image box with the building cut out.

The gallery starts at arrival and uses default beats at 0.17, 0.83 and 1. Write those beats into the segment to use them in a deck. A video appears at the frame for its scene time and plays muted. Captures and PDF pages use the frame at the stop.

## Choose the transition and timeline

Write `kind` followed by optional `dur`, `ease` and `params` (an object). A `cut` accepts only `kind` and takes 0 ms. Other transitions default to 500 ms.

- `fade` spends the first half fading out and the second fading in. `crossfade` fades the incoming scene in over the previous one.
- `push` brings the next scene in from the right and moves the previous scene one canvas width (1280 logical pixels) to the left. `zoom` fades the incoming scene in over the previous one as it grows from 90% to 100% around its center. Both move the page number and source with the scene. Direction and scale are fixed. The file retains `params`. Unknown kinds crossfade.
- `morph` moves matching anchors between the previous segment's last stop and the next segment's arrival. Give both scenes the same anchor name and make it visible at those stops. Try `heading` between stops 4 and 5 of `demo`. The incoming easing controls position and size. When HTML titles differ, the incoming text becomes legible early. Both endpoints show the originals.
- For `continue`, split into contiguous ranges with the same `part`, scene, seed, props and source. Give each piece its own ID. Set `"enter": { "kind": "continue" }` on the later piece. The scene must declare `continuable: true`. End the first piece with an actual stop at the next start. With no beats the last stop is the range **start**.
- The hub checks the continuable flag first for known scenes, then considers only the nearest earlier segment with that part. A missing part, missing match, wrong scene or mismatched stop produces a timeline warning and a crossfade. A different seed can silently cause a crossfade even when pairing succeeds. Keep props and citations synchronized by hand.

Without a shared anchor declaration, `morph` immediately uses an ordinary crossfade. With candidates, the stage holds both reference frames during preparation and travel. It moves every usable pair. If no pair survives, preparation fails or it reaches 15 seconds, those fixed frames crossfade. The next scene's clock resumes from its reference time at arrival. Warnings and runtime fallbacks leave `enter` intact.

A successful continuation fades away the intervening slide to reveal the earlier reference frame. Each arrival still counts as a stop. Reference time in seconds is the sum of beat travel times so far for this part divided by 1000. Without a part, count only this segment. Arrivals, transitions, waits and unrelated slides contribute zero. A seek restores that time. During forward playback and dwell, ambient motion follows elapsed time. Only progress-driven content must match after a seek.

## Check the footer

The player overlays the frame. Keep scene content above `--layout-margin-bottom`. The theme sets `align`, `bottom`, `font-size` and `color` under `--layout-page-number-` and `--layout-source-`. The default puts the number at lower right and citation at lower left. Shorten long citations that wrap upward. Inspect edge-to-edge content and disable the frame locally if needed. Each split gets its own number. Without a deck frame, citations remain in the file and stay hidden.

## Resolve catalog diagnostics

Use the reported JSON pointer. For example, `/segments/1/beats/0` means the first beat in the second segment. A rejection leaves the file intact and other decks available.

| Rule | Repair |
| --- | --- |
| `invalid-deck-id`, `deck-not-found`, `deck-unreadable` | Check the folder name, file location, file type and read permissions. |
| `deck-shape` | Fix JSON, key spelling, ID, types and limits. The reader reports only the first unknown key per object. Reopen after each fix. Numbers must be finite doubles. Limit each prop or transition parameter value to 64 nested arrays or objects. |
| `deck-version-newer` | Open with a compatible hub. Reading does not rewrite the file. |
| `beat-order`, `beat-out-of-range`, `beat-at-range-start` | Sort, remove duplicates and keep beats strictly after arrival within the range. |
| `duplicate-segment-id` | Rename the later duplicate. |
| `prop-field` | Supply all and only the declared fields. Check types, bounds and the indicated list item. A `boolean` field takes `true` or `false`, not `0`, `"true"` or `null`. |

Two warnings allow opening but skip prop checks. For `unknown-scene` restore the scene or correct its ID. For `scene-version-newer` install a compatible scene. The player shows an error in that segment alone. Matching versions get strict prop checks. Older props pass through the scene's migration once on a copy at mount. A failed migration affects only that segment. Update the saved props and version together before baking.
